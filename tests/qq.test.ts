import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { WebSocketServer } from "ws";
import { runQQ } from "../src/qq.ts";

const env = { QQBOT_APP_ID: "fiction", QQBOT_APP_SECRET: "dummy-secret", QQBOT_FULL_GROUPS: "room" };

test("missing configuration", async () => {
  const logs: string[] = [];
  assert.equal(await runQQ({}, s => logs.push(s)), false);
  assert.deepEqual(logs, ["缺少 QQBOT_APP_ID", "缺少 QQBOT_APP_SECRET"]);
});

test("SDK token rejection, delivery and reconnect", { timeout: 15000 }, async t => {
  let reject = true;
  const sent: unknown[] = [];
  const stop = new AbortController();
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.setHeader("Content-Type", "application/json");
    if (reject) {
      res.writeHead(401);
      res.end(JSON.stringify(env));
    } else if (req.url === "/app/getAppAccessToken") {
      res.end(JSON.stringify({ access_token: "dummy-token", expires_in: 7200 }));
    } else if (req.url === "/gateway") {
      res.end(JSON.stringify({ url: baseUrl.replace("http", "ws") }));
    } else {
      const { msg_id, content } = JSON.parse(body);
      sent.push([req.url, msg_id, content]);
      res.end('{"id":"sent"}');
      if (msg_id === "last") setTimeout(() => stop.abort(), 150);
    }
  });
  const ws = new WebSocketServer({ server });
  t.after(() => {
    stop.abort();
    for (const socket of ws.clients) socket.terminate();
    ws.close();
    server.close();
    server.closeAllConnections();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = "http://127.0.0.1:" + addr.port;
  const logs: string[] = [];
  let connected = () => false;
  const observed: boolean[] = [];
  const start = () => runQQ(env, s => {
    logs.push(s);
    if (s === "QQ 已连接" || s === "QQ 已恢复") observed.push(connected());
  }, stop.signal, { baseUrl, tokenBaseUrl: baseUrl }, undefined, read => { connected = read; });
  assert.equal(await start(), false);
  assert.equal(connected(), false);
  assert.match(logs.join(""), /认证/);
  reject = false;
  let connections = 0;
  ws.on("connection", socket => {
    connections++;
    if (connections === 2) observed.push(connected());
    socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 30000 } }));
    socket.once("message", data => {
      let s = 0;
      const emit = (t: string, d: object) => socket.send(JSON.stringify({ op: 0, s: ++s, t, d }));
      emit(JSON.parse(data.toString()).op === 6 ? "RESUMED" : "READY",
        { session_id: "fake", user: { id: "bot" } });
      const group = { id: "same", group_openid: "room", author: { member_openid: "member" }, content: "/help" };
      const dm = { id: "same", author: { user_openid: "person" }, content: "/help" };
      emit("GROUP_MESSAGE_CREATE", group);
      emit("GROUP_AT_MESSAGE_CREATE", group);
      emit("C2C_MESSAGE_CREATE", dm);
      emit("C2C_MESSAGE_CREATE", { ...dm, id: "chat", content: "hello" });
      // Owner diagnostics belong only to offline replay.
      emit("C2C_MESSAGE_CREATE", { ...dm, id: "identity", content: "/whoami" });
      emit("C2C_MESSAGE_CREATE", { ...dm, id: "probe", content: "/probe" });
      emit("GROUP_MESSAGE_CREATE", { ...group, id: "quiet" });
      emit("GROUP_MESSAGE_CREATE", { ...group, id: "blocked", group_openid: "other", mentions: [{ is_you: true }] });
      emit("C2C_MESSAGE_CREATE", { ...dm, id: "file", attachments: [{}] });
      emit("C2C_MESSAGE_CREATE", { ...dm, id: "quote", message_type: 103 });
      if (connections === 1) setTimeout(() => socket.terminate(), 200);
      else emit("GROUP_MESSAGE_CREATE", { ...group, id: "last", mentions: [{ is_you: true }] });
    });
  });
  const timer = setTimeout(() => stop.abort(), 10000);
  t.after(() => clearTimeout(timer));
  assert.equal(await start(), true);
  assert.equal(connections, 2, logs.join(","));
  assert.deepEqual(observed, [true, false, true]);
  assert.equal(connected(), false);
  const help = "PQbot 帮助：私聊发送 /help，或在群里 @我并发送 /help。";
  assert.deepEqual(sent.sort(), [
    ["/v2/groups/room/messages", "last", help],
    ["/v2/groups/room/messages", "same", help],
    ["/v2/users/person/messages", "same", help],
  ].sort());
  assert.doesNotMatch(logs.join(""), /dummy|fiction/);
});
