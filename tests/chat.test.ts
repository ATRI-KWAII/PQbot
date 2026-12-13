import assert from "node:assert/strict";
import { test } from "node:test";
import { createFauxCore, fauxAssistantMessage, type Message } from "@earendil-works/pi-ai";
import { createChat, deepSeek } from "../src/chat.ts";
import type { Target } from "../src/owner.ts";

const dm = (userId: string) => ({ scene: "private", userId });
const group = (groupId: string, memberId = "member") =>
  ({ scene: "group", groupId, memberId, mentionsBot: true });

function setup() {
  const faux = createFauxCore({});
  const sent: { target: Target; id: string; text: string }[] = [];
  const inputs: Message[][] = [];
  const chat = createChat({
    model: faux.getModel(),
    stream(model, context, options) {
      inputs.push(structuredClone(context.messages));
      return faux.streamSimple(model, context, options);
    },
  }, async (target, id, text) => { sent.push({ target, id, text }); },
  new Set(["a", "b"]), "examples/owner.json");
  let id = 0;
  const send = (sender: object, text: string, messageId = String(++id)) =>
    chat({ appId: "demo", ...sender, text, messageId });
  return { faux, sent, inputs, send };
}

test("Pi 跨群、成员、普通私聊及主人私聊交错追问，共享人格且只回原会话", async () => {
  assert.equal(deepSeek("synthetic").model.provider, "deepseek");
  const { faux, sent, inputs, send } = setup();
  const peers = [group("a"), group("b"), dm("one"), dm("two"), dm("user-a"), group("a", "other")];
  faux.setResponses(Array.from({ length: 12 }, (_, i) => fauxAssistantMessage("answer" + i)));
  for (const [i, peer] of peers.entries()) {
    await send(peer, "/agree");
    await send(peer, "/ask topic" + i);
  }
  for (const [i, peer] of peers.entries()) {
    await send(peer, "/ask more", "next" + i);
    await send(peer, "/ask more", "next" + i);
    const messages = inputs[6 + i]!;
    assert.equal(messages[0]?.role, "system");
    assert.deepEqual(messages[0], inputs[0]![0]);
    assert.deepEqual(messages.slice(1).map(m => m.content), [
      "topic" + i, [{ type: "text", text: "answer" + i }], "more",
    ]);
    const target = "groupId" in peer ? { scene: "group", groupId: peer.groupId } : peer;
    assert.deepEqual(sent.at(-1), {
      target: { appId: "demo", ...target }, id: "next" + i, text: "answer" + (6 + i),
    });
  }
  assert.equal(sent.length, 18);
  assert.equal(inputs.length, 12);
});

test("未授权、引用、附件、敏感内容及撤回后均不外发，故障恢复不带失败轮次", async () => {
  const { faux, sent, inputs, send } = setup();
  const peer = dm("one");
  await send(peer, "/ask blocked");
  assert.match(sent.at(-1)!.text, /DeepSeek.*stop/);
  await send(peer, "/agree");
  for (const source of [group("c"), { ...peer, quoted: true }, { ...peer, attachments: [{}] }]) {
    await send(source, "/agree");
    await send(source, "/ask blocked");
  }
  await send(peer, "/ask password=synthetic");
  assert.equal(inputs.length, 0);
  faux.setResponses([
    fauxAssistantMessage("before"),
    () => { throw Error("synthetic-error"); },
    fauxAssistantMessage("sk-syntheticsecret"),
    fauxAssistantMessage("after"),
  ]);
  await send(peer, "/ask first");
  await send(peer, "/stop");
  await send(peer, "/ask blocked");
  assert.equal(inputs.length, 1);
  await send(peer, "/agree");
  for (const q of ["fault", "unsafe", "retry"]) await send(peer, "/ask " + q);
  assert.deepEqual(sent.slice(-3).map(r => r.text), [
    "未能生成可用回复，请稍后重试。", "未能生成可用回复，请稍后重试。", "after",
  ]);
  assert.deepEqual(inputs.at(-1)?.slice(1).map(m => m.content), ["retry"]);
});

test("撤回打断正在生成的回复", async () => {
  const { faux, sent, send } = setup();
  function gate() {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    return { promise, resolve };
  }
  const started = gate();
  const release = gate();
  faux.setResponses([async () => {
    started.resolve();
    await release.promise;
    return fauxAssistantMessage("late");
  }]);
  const peer = dm("one");
  await send(peer, "/agree");
  const pending = send(peer, "/ask wait");
  await started.promise;
  await send(peer, "/stop");
  release.resolve();
  await pending;
  assert.equal(sent.length, 2);
  assert.match(sent.at(-1)!.text, /已停止/);
});

test("DeepSeek 适配器向本地模拟端点仅发送人格和问题", async t => {
  const { createServer } = await import("node:http");
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(body);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const data = { id: "test", model: "deepseek-flash", choices: [
      { index: 0, delta: { role: "assistant", content: "pong" }, finish_reason: "stop" },
    ] };
    res.end("data: " + JSON.stringify(data) + "\n\ndata: [DONE]\n\n");
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const provider = deepSeek("fake-test-key");
  provider.model = { ...provider.model, baseUrl: "http://127.0.0.1:" + address.port };
  const sent: string[] = [];
  const chat = createChat(provider, async (_, __, text) => { sent.push(text); }, new Set());
  const event = { ...dm("private-marker"), appId: "app-marker" };
  await chat({ ...event, messageId: "1", text: "/agree" });
  await chat({ ...event, messageId: "2", text: "/ask ping" });
  assert.equal(requests.length, 1);
  assert.doesNotMatch(requests[0]!, /private-marker|app-marker|fake-test-key/);
  assert.equal(JSON.parse(requests[0]!).messages[1].content, "ping");
  assert.equal(sent.at(-1), "pong");
});
