import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { WebSocketServer } from "ws";
import { runQQ } from "../src/qq.ts";
import { deepSeek } from "../src/chat.ts";

test("腾讯 SDK 在同一连接内区分主动开题、原消息接话和明确命令，普通聊天不进模型", { timeout: 15000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), "pqbot-gateway-"));
  const file = join(dir, "updates.json");
  const stop = new AbortController();
  const logs: string[] = [];
  const sent: [string, string | undefined, string | undefined, string][] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/app/getAppAccessToken") {
      res.end(JSON.stringify({ access_token: "dummy-token", expires_in: 7200 }));
    } else if (req.url === "/gateway") {
      res.end(JSON.stringify({ url: baseUrl.replace("http", "ws") }));
    } else {
      const { msg_id, message_reference, content } = JSON.parse(body);
      sent.push([req.url ?? "", msg_id, message_reference?.message_id, content]);
      res.end('{"id":"sent"}');
      if (sent.length === 4) setTimeout(() => stop.abort(), 200);
    }
  });
  const ws = new WebSocketServer({ server });
  const timer = setTimeout(() => stop.abort(), 10000);
  t.after(() => {
    clearTimeout(timer);
    stop.abort();
    for (const socket of ws.clients) socket.terminate();
    ws.close();
    server.close();
    server.closeAllConnections();
    rmSync(dir, { recursive: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = "http://127.0.0.1:" + addr.port;
  ws.on("connection", socket => {
    socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 30000 } }));
    socket.once("message", () => {
      const updates = ["garden", "lake", "quiet"].map(groupId => ({
        groupId, topic: "校车", news: "末班改为九点", source: "校园公告", announce: true, publishedAt: Date.now(),
      }));
      writeFileSync(file, JSON.stringify({ appId: "demo", updates }));
      let s = 0;
      const emit = (t: string, d: object) => socket.send(JSON.stringify({ op: 0, s: ++s, t, d }));
      emit("READY", { session_id: "demo", user: { id: "bot" } });
      const group = { group_openid: "garden", author: { member_openid: "person-marker" } };
      const full = "GROUP_MESSAGE_CREATE";
      const at = "GROUP_AT_MESSAGE_CREATE";
      emit(at, { ...group, id: "agree", content: "/agree" });
      // 同意 /ask 后仍只在本地判断普通发言。
      setTimeout(() => {
        const question = { ...group, id: "question", content: "大家知道校车几点吗？", timestamp: new Date().toISOString(),
          message_scene: { ext: ["msg_idx=question-index"] } };
        emit(full, { ...question, author: { bot: true, member_openid: "robot-marker" }, id: "bot" });
        emit(full, { ...question, id: "other", mentions: [{ is_you: false }] });
        emit(full, { ...question, group_openid: "quiet" });
        emit(full, question);
        emit(full, question);
        emit(full, { ...group, id: "cmd", content: "/help" });
        emit(at, { ...group, id: "cmd", content: "/help" });
      }, 100);
    });
  });
  const provider = deepSeek("dummy-key");
  provider.model = { ...provider.model, baseUrl };
  const env = {
    QQBOT_APP_ID: "demo", QQBOT_APP_SECRET: "dummy-secret", QQBOT_UPDATES_FILE: file,
    QQBOT_FULL_GROUPS: "garden,lake,quiet", QQBOT_PARTICIPATE_GROUPS: "garden,lake",
    QQBOT_CHAT_GROUPS: "garden", QQBOT_PROACTIVE_GROUPS: "lake,quiet",
  };
  assert.ok(await runQQ(env, s => logs.push(s), stop.signal, { baseUrl, tokenBaseUrl: baseUrl }, provider));
  const news = "校车：末班改为九点（来源：校园公告）";
  assert.equal(sent.length, 4, logs.join());
  assert.deepEqual(sent.find(r => !r[1]), ["/v2/groups/lake/messages", undefined, undefined, news]);
  assert.deepEqual(sent.find(r => r[1] === "question"), ["/v2/groups/garden/messages", "question", "question-index", news]);
  assert.match(sent.find(r => r[1] === "cmd")![3], /agree/);
  assert.match(sent.find(r => r[1] === "agree")![3], /已同意/);
  assert.doesNotMatch(logs.join(), /garden|lake|marker|校车|dummy/);
});
