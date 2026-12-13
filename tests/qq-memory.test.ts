import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { WebSocketServer } from "ws";
import { deepSeek } from "../src/chat.ts";
import { runQQ } from "../src/qq.ts";

test("记忆库损坏时不启动 QQ，不输出私有路径或凭证", async t => {
  const dir = mkdtempSync(join(tmpdir(), "pqbot-sdk-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "private-marker.sqlite");
  writeFileSync(path, "invalid-database");
  const logs: string[] = [];
  const started = await runQQ({
    QQBOT_APP_ID: "fake-id", QQBOT_APP_SECRET: "fake-secret", DEEPSEEK_API_KEY: "fake-key", QQBOT_MEMORY_DB: path,
  }, text => logs.push(text), AbortSignal.abort(), { baseUrl: "http://127.0.0.1", tokenBaseUrl: "http://127.0.0.1" });
  assert.equal(started, false);
  assert.match(logs.join(""), /QQBOT_MEMORY_DB/);
  assert.doesNotMatch(logs.join(""), /private-marker|invalid-database|fake-/);
});

test("腾讯 SDK 在本地网关收发记忆指令，重启后仅向本地 DeepSeek 端点发送本人的偏好", { timeout: 15000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), "pqbot-sdk-"));
  const env = {
    QQBOT_APP_ID: "fiction", QQBOT_APP_SECRET: "dummy-secret",
    QQBOT_CHAT_GROUPS: "room,chat-only", QQBOT_MEMORY_GROUPS: "room", QQBOT_MEMORY_DB: join(dir, "test.sqlite"),
  };
  const logs: string[] = [];
  const requests: string[] = [];
  let stop: AbortController;
  let steps: [string, string, string?][];
  let next: () => void;
  const sent: { path?: string; id: string; text: string }[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.setHeader("content-type", "application/json");
    if (req.url === "/app/getAppAccessToken") return res.end('{"access_token":"dummy","expires_in":7200}');
    if (req.url === "/gateway") return res.end(JSON.stringify({ url: baseUrl.replace("http", "ws") }));
    if (req.url === "/chat/completions") {
      requests.push(body);
      res.setHeader("content-type", "text/event-stream");
      const event = { id: "demo", model: "deepseek-flash", choices: [
        { index: 0, delta: { role: "assistant", content: "示例回答" }, finish_reason: "stop" },
      ] };
      return res.end("data: " + JSON.stringify(event) + "\n\ndata: [DONE]\n\n");
    }
    const { msg_id, content } = JSON.parse(body);
    sent.push({ path: req.url, id: msg_id, text: content });
    res.end('{"id":"sent"}');
    next();
  });
  const ws = new WebSocketServer({ server });
  t.after(() => {
    stop?.abort();
    for (const socket of ws.clients) socket.terminate();
    ws.close();
    server.close();
    server.closeAllConnections();
    rmSync(dir, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = "http://127.0.0.1:" + addr.port;
  const provider = deepSeek("dummy-key");
  provider.model = { ...provider.model, baseUrl };
  ws.on("connection", socket => {
    let s = 0;
    const emit = (type: string, data: object) => socket.send(JSON.stringify({ op: 0, s: ++s, t: type, d: data }));
    next = () => {
      const step = steps.shift();
      if (!step) return stop.abort();
      const [id, content, group = "room"] = step;
      emit("GROUP_AT_MESSAGE_CREATE", {
        id, content, group_openid: group, author: { member_openid: "member-marker" },
      });
    };
    socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 30_000 } }));
    socket.once("message", () => {
      emit("READY", { session_id: "demo", user: { id: "bot" } });
      next();
    });
  });
  async function play(events: typeof steps) {
    steps = events;
    stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 6000);
    try {
      assert.equal(await runQQ(env, s => logs.push(s), stop.signal, { baseUrl, tokenBaseUrl: baseUrl }, provider), true);
      assert.equal(steps.length, 0);
    } finally {
      clearTimeout(timer);
    }
  }
  await play([["blocked", "/memory on", "chat-only"], ["on", "/memory on"],
    ["agree", "/agree"], ["learn", "/ask 我喜欢喝绿茶。"]]);
  await play([["show", "/memory show"], ["again", "/agree"], ["ask", "/ask 推荐什么饮品？"],
    ["delete", "/memory delete"], ["check", "/memory show"]]);
  assert.deepEqual(sent.map(r => r.id), ["blocked", "on", "agree", "learn", "show", "again", "ask", "delete", "check"]);
  assert.equal(sent[0]?.path, "/v2/groups/chat-only/messages");
  assert.match(sent[0]!.text, /未开放/);
  assert.ok(sent.slice(1).every(r => r.path === "/v2/groups/room/messages"));
  assert.match(sent[4]!.text, /绿茶/);
  assert.equal(sent[6]?.text, "示例回答");
  assert.match(sent[8]!.text, /暂无/);
  assert.equal(requests.length, 2);
  assert.match(requests[1]!, /绿茶/);
  assert.doesNotMatch(requests[1]!, /我喜欢喝|member-marker|fiction|room|dummy|\/memory/);
  assert.doesNotMatch(logs.join(""), /绿茶|member-marker|fiction|room|dummy|sqlite/);
});
