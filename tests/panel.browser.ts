import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { fauxAssistantMessage, fauxThinking, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { replay, room } from "../examples/group.ts";
import { createInspection } from "../src/inspection.ts";
import { chromium } from "playwright-core";
import { listenPanel, type Status } from "../src/panel.ts";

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
