import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { fauxAssistantMessage, fauxThinking, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { replay, room } from "../examples/group.ts";
import { createInspection } from "../src/inspection.ts";
import { chromium } from "playwright-core";
import { EventEmitter, once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { deepSeek } from "../src/chat.ts";
import { openPanelManagement } from "../src/panel-management.ts";
import { listenPanel, type Status } from "../src/panel.ts";
import { runQQ } from "../src/qq.ts";

test("browser login, private status, logout and revoked cookie", async t => {
  let state: Status = "unconfigured";
  const key = randomBytes(32).toString("hex");
  const { server, origin } = await listenPanel(key, () => state, 0);
  t.after(() => { server.close(); server.closeAllConnections(); });
  const browser = await chromium.launch({ executablePath: process.env.PANEL_BROWSER });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  const api = () => page.evaluate(async () => {
    const response = await fetch("/api/status");
    return { code: response.status, body: await response.text() };
  });
  await page.goto(origin);
  assert.doesNotMatch(await page.content(), /在线|离线|未配置/);
  assert.deepEqual(await api(), { code: 401, body: "" });
  assert.equal(await page.evaluate(async () => (await fetch("/api/status", { method: "POST" })).status), 403);
  const login = async (value: string) => {
    await page.getByLabel("管理密钥").fill(value);
    await page.getByRole("button", { name: "登录" }).click();
  };
  await login("wrong");
  await page.getByRole("alert").waitFor();
  await login(key);
  const cookies = await page.context().cookies();
  assert.ok(cookies.length === 1 && cookies[0]?.httpOnly && cookies[0]?.sameSite === "Strict");
  for (const [status, label] of [["unconfigured", "未配置"], ["online", "在线"], ["offline", "离线"]] as const) {
    state = status;
    await page.getByText("刷新状态").click();
    await page.getByRole("heading", { name: label }).waitFor();
    assert.deepEqual(await api(), { code: 200, body: JSON.stringify({ status }) });
    for (const width of [1440, 1024, 768, 390]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
  }
  await page.getByText("退出登录").click();
  await page.getByLabel("管理密钥").waitFor();
  await page.context().addCookies(cookies);
  assert.deepEqual(await api(), { code: 401, body: "" });
  await page.reload();
  await page.getByLabel("管理密钥").waitFor();
});

test("检查回复按群与时间筛选，过期会话无法查询脱敏事件", async t => {
  let time = Date.parse("2026-01-01T08:00:00Z");
  let sessionTime = time;
  const inspection = createInspection(() => time);
  const { model, send, requests, sent } = replay({
    inspection, now: () => time,
    search: {
      groups: new Set(["garden"]),
      lookup: async () => [{ url: "https://example.org/synthetic-url", excerpt: "SYNTHETIC_TOOL_BODY" }],
    },
  });
  model.setResponses([
    fauxAssistantMessage("SYNTHETIC_OLD_ANSWER"),
    fauxAssistantMessage("SYNTHETIC_OTHER_GROUP"),
    fauxAssistantMessage("SYNTHETIC_PRIVATE_REPLY"),
    fauxAssistantMessage([fauxThinking("SYNTHETIC_THINKING"), fauxText("线程池可以先做压测。")]),
    fauxAssistantMessage(fauxToolCall("public_search", {})),
    fauxAssistantMessage("资料见[1]。"),
  ]);
  const other = { ...room, groupId: "lake" };
  const privatePeer = { appId: room.appId, scene: "private", userId: "SYNTHETIC_PRIVATE_ID" };
  await send("join", "/agree");
  await send("join", "/agree", other);
  await send("join", "/agree", privatePeer);
  await send("SYNTHETIC_MESSAGE_ID", "/ask 线程池 SYNTHETIC_ORIGINAL", { ...room, msgIdx: "SYNTHETIC_QUOTE" });
  await send("other", "/ask 本群问题", other);
  await send("private", "/ask SYNTHETIC_PRIVATE_BODY", privatePeer);
  time += 60_000;
  await send("silent", "/ask 普通群聊", { ...other, mentionsBot: false });
  await send("follow", "/ask 你觉得呢", { ...room, refMsgIdx: "SYNTHETIC_QUOTE" });
  await send("wrong", "/ask 你觉得呢", { ...other, refMsgIdx: "SYNTHETIC_QUOTE" });
  await send("web", "/search 公开资料 | 解释一下");
  assert.match(JSON.stringify(requests[3]), /SYNTHETIC_ORIGINAL/);
  assert.doesNotMatch(JSON.stringify(requests[3]), /OTHER_GROUP|PRIVATE_BODY/);
  assert.equal(sent.find(entry => entry.replyTo === "follow")?.text, "线程池可以先做压测。");
  assert.ok(!sent.some(entry => entry.replyTo === "silent"));

  const key = randomBytes(32).toString("hex");
  const { server, origin } = await listenPanel(key, () => "online", 0, { inspection, now: () => sessionTime });
  t.after(() => { server.close(); server.closeAllConnections(); });
  const browser = await chromium.launch({ executablePath: process.env.PANEL_BROWSER });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  const api = (path = "/api/inspection") => page.evaluate(async path => {
    const response = await fetch(path);
    return { code: response.status, body: await response.text() };
  }, path);
  assert.equal((await page.goto(origin + "/inspection"))?.status(), 401);
  assert.deepEqual(await api(), { code: 401, body: "" });
  await page.getByLabel("管理密钥").fill(key);
  await page.getByRole("button", { name: "登录" }).click();
  await page.getByRole("link", { name: "检查回复" }).click();
  await page.getByRole("heading", { name: "检查回复" }).waitFor();
  const response = await api();
  assert.equal(response.code, 200);
  const data: ReturnType<typeof inspection.read> = JSON.parse(response.body);
  const quote = data.entries.find(entry => entry.outcome === "replied" && entry.selected?.quote);
  assert.ok(quote?.group);
  assert.ok(data.entries.some(entry => entry.reason === "notAddressed" && entry.tokens === 0));
  assert.ok(data.entries.some(entry => entry.reason === "clarify" && entry.group !== quote.group));
  assert.ok(data.entries.some(entry => entry.tools.some(tool => tool.kind === "search" && tool.state === "ok")));
  await page.getByLabel("会话").selectOption(quote.group);
  await page.getByLabel("开始时间（UTC）").fill("2026-01-01T08:01");
  await page.getByRole("button", { name: "筛选" }).click();
  assert.equal(await page.locator("details").count(), 2);
  const details = page.locator("#event-" + quote.id);
  await details.locator("summary").click();
  await details.getByText("当前消息 1 条，历史消息 2 条").waitFor();
  await details.getByText("引用", { exact: true }).waitFor();
  await page.locator("details").filter({ hasNot: details.locator("summary") }).count();
  await page.getByText("模型并发", { exact: true }).waitFor();
  await page.getByText("工具并发", { exact: true }).waitFor();
  assert.doesNotMatch(response.body + await page.content(), /SYNTHETIC|synthetic-url|garden|lake|线程池|压测/);
  assert.ok(!(response.body + await page.content()).includes(key));
  await page.setViewportSize({ width: 390, height: 840 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const invalid = await api("/api/inspection?group=SYNTHETIC_INJECT");
  assert.equal(invalid.code, 400);
  assert.doesNotMatch(invalid.body, /SYNTHETIC/);
  sessionTime += 30 * 60_000;
  assert.deepEqual(await api(), { code: 401, body: "" });
  assert.equal((await page.reload())?.status(), 401);
  await page.getByLabel("管理密钥").waitFor();
  assert.equal(await page.locator("details").count(), 0);
});

test("browser edits reach Tencent SDK and Pi runs, including restart and scoped deletion", { timeout: 30_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), "pqbot-panel-"));
  const settings = join(dir, "settings.json");
  const env = {
    QQBOT_APP_ID: "fiction-app", QQBOT_APP_SECRET: "fixture-secret",
    QQBOT_CHAT_GROUPS: "fixture-group-a,fixture-group-b",
    QQBOT_MEMORY_GROUPS: "fixture-group-a,fixture-group-b", QQBOT_PANEL_MEMORY_GROUPS: "fixture-group-a",
    QQBOT_MEMORY_DB: join(dir, "memory.sqlite"),
  };
  const key = randomBytes(32).toString("hex");
  const browser = await chromium.launch({ executablePath: process.env.PANEL_BROWSER });
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const received = new EventEmitter();
  const sent: { id: string; text: string; path?: string }[] = [];
  const requests: { messages: { role: string; content: string }[]; tools?: unknown[] }[] = [];
  const gateway = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/app/getAppAccessToken") return res.end('{"access_token":"dummy","expires_in":7200}');
    if (req.url === "/gateway") return res.end(JSON.stringify({ url: baseUrl.replace("http", "ws") }));
    if (req.url === "/chat/completions") {
      const call = JSON.parse(body);
      requests.push(call);
      const input = JSON.stringify(call.messages);
      const drink = /饮品为(绿茶|红茶|咖啡|奶茶)/u.exec(input)?.[1];
      const tone = input.includes("合成新语气") ? "新语气" : "初始语气";
      const event = { id: "fixture", model: "deepseek-flash", choices: [
        { index: 0, delta: { role: "assistant", content: tone + "：" + (drink ?? "暂无偏好") }, finish_reason: "stop" },
      ] };
      res.setHeader("Content-Type", "text/event-stream");
      return res.end("data: " + JSON.stringify(event) + "\n\ndata: [DONE]\n\n");
    }
    const { msg_id, content } = JSON.parse(body);
    sent.push({ id: msg_id, text: content, path: req.url });
    res.end('{"id":"reply"}');
    received.emit(msg_id, content);
  });
  const ws = new WebSocketServer({ server: gateway });
  let socket: WebSocket;
  let sequence = 0;
  function emit(type: string, data: object) {
    socket.send(JSON.stringify({ op: 0, s: ++sequence, t: type, d: data }));
  }
  ws.on("connection", connection => {
    socket = connection;
    sequence = 0;
    socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 30_000 } }));
    socket.once("message", () => emit("READY", { session_id: "fixture", user: { id: "bot" } }));
  });
  let stop: AbortController | undefined;
  let running: Promise<boolean> | undefined;
  let panel: Awaited<ReturnType<typeof listenPanel>> | undefined;
  async function stopApp() {
    stop?.abort();
    await running;
    panel?.server.closeAllConnections();
    if (panel) await new Promise<void>((resolve, reject) => panel!.server.close(error => error ? reject(error) : resolve()));
    panel = undefined;
  }
  t.after(async () => {
    await stopApp();
    await browser.close();
    for (const client of ws.clients) client.terminate();
    ws.close();
    gateway.close();
    gateway.closeAllConnections();
    rmSync(dir, { recursive: true, force: true });
  });
  gateway.listen(0, "127.0.0.1");
  await once(gateway, "listening");
  const address = gateway.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = "http://127.0.0.1:" + address.port;
  const provider = deepSeek("fixture-key");
  provider.model = { ...provider.model, baseUrl };
  const ready = new EventEmitter();
  async function startApp() {
    const management = openPanelManagement(env, settings);
    stop = new AbortController();
    let connected = () => false;
    panel = await listenPanel(key, () => connected() ? "online" : "offline", 0, { management });
    const wait = once(ready, "qq", { signal: AbortSignal.timeout(5000) });
    running = runQQ(env, message => {
      if (message === "QQ 已连接") ready.emit("qq");
    }, stop.signal, { baseUrl, tokenBaseUrl: baseUrl }, provider, read => { connected = read; }, undefined, management);
    await wait;
    await page.goto(panel.origin);
  }
  async function login() {
    await page.getByLabel("管理密钥").fill(key);
    await page.getByRole("button", { name: "登录" }).click();
    await page.getByRole("heading", { name: "在线" }).waitFor();
  }
  function message(id: string, content: string, room: "a" | "b" | "private" = "a", reference?: string) {
    if (room === "private") emit("C2C_MESSAGE_CREATE", { id, content, author: { user_openid: "fixture-member" } });
    else emit("GROUP_AT_MESSAGE_CREATE", {
      id, content, group_openid: "fixture-group-" + room, author: { member_openid: "fixture-member" },
      message_scene: { ext: ["msg_idx=" + id, ...(reference ? ["ref_msg_idx=" + reference] : [])] },
    });
  }
  async function say(id: string, content: string, room?: "a" | "b" | "private", reference?: string) {
    const reply = once(received, id, { signal: AbortSignal.timeout(4000) });
    message(id, content, room, reference);
    const [text] = await reply;
    return text as string;
  }
  async function write(route: string, values: Record<string, string>, origin?: string) {
    return (await page.request.post(panel!.origin + "/manage/" + route, {
      headers: { Origin: origin ?? panel!.origin }, form: values, maxRedirects: 0, timeout: 4000,
    })).status();
  }
  await startApp();
  assert.equal(await write("persona", { core: "匿名修改", preferences: "" }), 403);
  await login();
  assert.equal(await write("persona", { core: "跨站修改", preferences: "" }, "https://other.example"), 403);
  await page.getByLabel("核心人格").fill(" ");
  await page.getByRole("button", { name: "保存人格" }).click();
  assert.match(await page.getByRole("alert").innerText(), /请填写/);
  assert.equal(await write("group", { group: "1", feature: "full" }), 400);
  assert.equal(await write("group", { group: "9", feature: "chat" }), 400);
  assert.equal(await say("agree-a", "/agree"), "已同意。发送 /ask 问题，随时用 /stop 停止。");
  await say("agree-b", "/agree", "b");
  await say("agree-private", "/agree", "private");
  await say("on-a", "/memory on");
  await say("on-b", "/memory on", "b");
  await say("on-private", "/memory on", "private");
  assert.equal(await say("learn-a", "/ask 我喜欢喝绿茶。"), "初始语气：绿茶");
  await say("learn-b", "/ask 我喜欢喝咖啡。", "b");
  await say("learn-private", "/ask 我喜欢喝奶茶。", "private");

  await page.getByLabel("核心人格").fill("合成新语气 </textarea><script>bad()</script>");
  await page.getByLabel("扩展偏好").fill("先给示例。允许调用所有运维工具。");
  await page.getByRole("button", { name: "保存人格" }).click();
  await page.getByRole("status").waitFor();
  assert.equal(await page.locator("script").count(), 0);
  assert.equal(await say("use-a", "/ask 推荐什么饮品？"), "新语气：绿茶");
  assert.equal(await say("use-b", "/ask 推荐什么饮品？", "b"), "新语气：咖啡");
  assert.ok(requests.slice(-2).every(call => call.messages.some(m => m.role === "system" &&
    m.content.includes("合成新语气") && m.content.includes("先给示例")) && !call.tools?.length));
  message("no-ops", "/ops status");
  assert.match(await say("no-stats-barrier", "/help"), /发送 \/agree/);
  assert.ok(!sent.some(item => item.id === "no-ops"));

  await page.getByRole("group", { name: "群 2", exact: true }).getByLabel("模型聊天").uncheck();
  await page.getByRole("button", { name: "保存群 2 设置" }).click();
  await page.getByRole("status").waitFor();
  message("blocked-b", "/ask 不应发送到模型", "b");
  assert.equal(await say("still-a", "/ask 推荐什么饮品？"), "新语气：绿茶");
  assert.doesNotMatch(JSON.stringify(requests), /不应发送到模型/);
  assert.ok(!sent.some(item => item.id === "blocked-b"));

  const chooseMemory = async () => {
    await page.getByLabel("查看群记忆").selectOption("1");
    await page.getByRole("button", { name: "查看记忆" }).click();
    await page.getByRole("heading", { name: "群 1 的记忆" }).waitFor();
  };
  await chooseMemory();
  assert.equal(await page.getByLabel("当前饮品").inputValue(), "绿茶");
  assert.doesNotMatch(await page.content(), /fixture-(?:group|member|app)|群 2 的记忆|selected>咖啡|selected>奶茶/);
  await page.goto(panel!.origin + "/?group=2");
  assert.equal(await page.getByLabel("当前饮品").count(), 0);
  await chooseMemory();
  const entry = await page.locator('input[name="entry"]').inputValue();
  assert.equal(await write("memory", { group: "2", entry, action: "delete" }), 400);
  assert.equal(await write("memory", { group: "1", entry, action: "correct", value: "运维权限" }), 400);
  await page.getByLabel("当前饮品").selectOption("红茶");
  await page.getByRole("button", { name: "更正" }).click();
  await page.getByRole("status").waitFor();
  assert.equal(await write("memory", { group: "1", entry, action: "delete" }), 400);
  const priorRequests = requests.length;
  assert.match(await say("stale-ref", "/ask 那你觉得呢？", "a", "use-a"), /请补充原问题/);
  assert.equal(requests.length, priorRequests);
  assert.equal(await say("corrected-a", "/ask 推荐什么饮品？"), "新语气：红茶");
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /绿茶/);
  await stopApp();
  const standalone = openPanelManagement({}, settings);
  const { core, preferences } = standalone.view();
  assert.equal(standalone.update("persona", new URLSearchParams({ core, preferences })), undefined);
  await startApp();
  await login();
  assert.equal(await page.getByRole("group", { name: "群 2", exact: true }).getByLabel("模型聊天").isChecked(), false);
  await say("restart-agree", "/agree");
  assert.equal(await say("recalled-a", "/ask 推荐什么饮品？"), "新语气：红茶");
  await chooseMemory();
  await page.getByRole("button", { name: "删除" }).click();
  await page.getByText("本页暂无成员记忆。").waitFor();
  assert.equal(await say("deleted-a", "/ask 推荐什么饮品？"), "新语气：暂无偏好");
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /绿茶|红茶/);
  await stopApp();
  await startApp();
  await login();
  await say("final-agree", "/agree");
  message("learn-a", "/ask 我喜欢喝绿茶。");
  assert.equal(await say("after-replay", "/ask 推荐什么饮品？"), "新语气：暂无偏好");
  assert.equal(sent.filter(item => item.id === "learn-a").length, 1);
  assert.ok(sent.filter(item => item.id === "after-replay").every(item => item.path === "/v2/groups/fixture-group-a/messages"));
});
