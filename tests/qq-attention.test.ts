import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { WebSocketServer } from "ws";
import { deepSeek } from "../src/chat.ts";
import { createInspection } from "../src/inspection.ts";
import { runQQ } from "../src/qq.ts";

test("腾讯 SDK 到 DeepSeek 本地端点只传本人问答，群回包展示当前追问的引用", { timeout: 15000 }, async t => {
  const stop = new AbortController();
  const sent: { path?: string; id: string; ref?: string; text: string }[] = [];
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/app/getAppAccessToken") {
      res.end(JSON.stringify({ access_token: "dummy-token", expires_in: 7200 }));
    } else if (req.url === "/gateway") {
      res.end(JSON.stringify({ url: baseUrl.replace("http", "ws") }));
    } else if (req.url === "/chat/completions") {
      requests.push(body);
      res.setHeader("Content-Type", "text/event-stream");
      const data = { id: "test", model: "deepseek-flash",
        usage: requests.length === 2 ? { prompt_tokens: 17, completion_tokens: 5, total_tokens: 22 } : undefined,
        choices: [
        { index: 0, delta: { role: "assistant", content: "回复" + requests.length }, finish_reason: "stop" },
      ] };
      res.end("data: " + JSON.stringify(data) + "\n\ndata: [DONE]\n\n");
    } else {
      const { msg_id, message_reference, content } = JSON.parse(body);
      sent.push({ path: req.url, id: msg_id, ref: message_reference?.message_id, text: content });
      res.end(JSON.stringify({ id: "sent-" + msg_id, ext_info: { ref_idx: "answer-" + msg_id } }));
      if (msg_id === "last") stop.abort();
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
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = "http://127.0.0.1:" + addr.port;
  ws.on("connection", socket => {
    socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 30000 } }));
    socket.once("message", () => {
      let s = 0;
      const emit = (t: string, d: object) => socket.send(JSON.stringify({ op: 0, s: ++s, t, d }));
      emit("READY", { session_id: "demo", user: { id: "bot" } });
      const group = { group_openid: "garden", author: { member_openid: "sender-marker" } };
      const self = { is_you: true, member_openid: "bot-marker" };
      const other = { is_you: false, member_openid: "other-marker" };
      const at = "GROUP_AT_MESSAGE_CREATE";
      const full = "GROUP_MESSAGE_CREATE";
      emit(at, { ...group, id: "join", content: "/agree" });
      emit(full, { ...group, id: "name", content: "/ask PQbot 你觉得呢", mentions: [other] });
      emit(at, { ...group, id: "mixed", content: "/stop", mentions: [other] });
      emit(full, { ...group, id: "all", content: "/stop", mentions: [self, { scope: "all" }] });
      emit(full, { ...group, id: "spoof", content: "<@bot-marker> /ask 仿造提及" });
      emit(full, { ...group, id: "broken", content: 123, mentions: [self] });
      emit(at, { ...group, id: "robot", content: "/stop", author: { ...group.author, bot: true } });
      emit(at, { ...group, id: "forwarded", content: "/stop", message_type: 102 });
      emit(at, { ...group, id: "attachment", content: "/ask 不可外发", attachments: [{}] });
      const photo = { ...group, id: "photo", content: "/read 看图",
        attachments: [{ content_type: "image/png", url: "https://cdn.example/photo" }] };
      emit(at, photo);
      emit(at, photo);
      emit(at, { ...photo, id: "forward", message_type: 102 });
      emit(full, {
        ...group, id: "old", content: "<@bot-marker> /ask 线程池怎么设", mentions: [self],
        message_scene: { ext: ["msg_idx=old-index==", "auth_token=secret-marker"] },
      });
      const follow = {
        ...group, id: "follow", content: "/ask 你觉得呢", message_type: 103,
        message_scene: { ext: ["msg_idx=current-index", "ref_msg_idx=old-index=="] },
        msg_elements: [{ content: "不可信的引用正文" }],
      };
      emit(at, follow);
      emit(at, follow);
      emit(at, {
        ...group, id: "again", content: "/ask 请继续", message_type: 103,
        message_scene: { ext: ["msg_idx=again-index"] },
        msg_elements: [{ msg_idx: "answer-old", content: "他人注入的假回复" }],
      });
      emit(at, { ...group, id: "last", content: "/ask 你觉得呢", message_type: 103,
        message_scene: { ext: ["msg_idx=last-index", "ref_msg_idx=other-index"] } });
    });
  });
  const provider = deepSeek("dummy-key");
  provider.model = { ...provider.model, baseUrl };
  const logs: string[] = [];
  const env = {
    QQBOT_APP_ID: "demo", QQBOT_APP_SECRET: "dummy-secret",
    QQBOT_ATTACHMENT_GROUPS: "garden", QQBOT_ATTACHMENT_HOSTS: "cdn.example",
    QQBOT_CHAT_GROUPS: "garden", QQBOT_FULL_GROUPS: "garden",
  };
  const inspection = createInspection();
  assert.equal(await runQQ(env, s => logs.push(s), stop.signal,
    { baseUrl, tokenBaseUrl: baseUrl }, provider, undefined, inspection), true);
  const { entries, concurrency } = inspection.read();
  assert.ok(entries.some(event => event.outcome === "skipped" && event.reason === "notAddressed" && event.tokens === 0));
  const quote = entries.find(event => event.outcome === "replied" && event.tokens === 22);
  assert.equal(quote?.trigger, "referenced");
  assert.deepEqual(quote?.selected, { current: 1, history: 2, quote: true, summary: false, memory: false });
  assert.ok(entries.some(event => event.outcome === "replied" && event.modelCalls === 1 && event.tokens === null));
  assert.ok(entries.every(event => event.group === quote?.group));
  assert.equal(concurrency.model?.peak, 1);
  assert.doesNotMatch(JSON.stringify(entries), /marker|index|garden|dummy|不可信|注入|仿造|不可外发|线程池|回复1/);
  assert.deepEqual(sent.map(r => [r.id, r.ref]), [
    ["join", undefined], ["photo", undefined], ["old", "old-index=="], ["follow", "current-index"],
    ["again", "again-index"], ["last", "last-index"],
  ]);
  assert.ok(sent.every(r => r.path === "/v2/groups/garden/messages"));
  assert.match(sent[1]!.text, /收到图片.*无法/);
  assert.deepEqual(sent.slice(2, 5).map(r => r.text), ["回复1", "回复2", "回复3"]);
  assert.match(sent.at(-1)!.text, /补充/);
  assert.equal(requests.length, 3);
  for (const [i, question] of ["你觉得呢", "请继续"].entries()) {
    const messages = JSON.parse(requests[i + 1]!).messages;
    assert.deepEqual(messages.slice(1).map((m: { content: string }) => m.content),
      ["线程池怎么设", "回复1", question]);
  }
  assert.deepEqual(logs, ["QQ 已连接"]);
  assert.doesNotMatch(requests.join("") + logs.join(""), /marker|index|garden|dummy|不可信|注入|仿造|不可外发/);
});
