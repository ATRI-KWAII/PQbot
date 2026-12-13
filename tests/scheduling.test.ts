import { createInspection } from "../src/inspection.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { createFauxCore, fauxAssistantMessage, fauxToolCall, type FauxResponseFactory } from "@earendil-works/pi-ai";
import { createChat } from "../src/chat.ts";

const group = (groupId: string, memberId = "member") =>
  ({ scene: "group", groupId, memberId, mentionsBot: true });
const a = group("a");
const b = group("b", "user-a");
const owner = { scene: "private", userId: "user-a" };
const failed = "未能生成可用回复，请稍后重试。";

function gate<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function clock() {
  let time = 0;
  const timers = new Map<() => void, number>();
  return {
    now: () => time,
    wait: (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
      function finish() {
        timers.delete(finish);
        signal.removeEventListener("abort", cancel);
        resolve();
      }
      function cancel() {
        timers.delete(finish);
        reject(signal.reason);
      }
      signal.throwIfAborted();
      signal.addEventListener("abort", cancel, { once: true });
      timers.set(finish, time + ms);
    }),
    async advance(ms: number) {
      time += ms;
      for (const [finish, at] of timers) if (at <= time) finish();
      await settle();
    },
  };
}

function setup(options: NonNullable<Parameters<typeof createChat>[4]> = {}) {
  const faux = createFauxCore({});
  const time = clock();
  const started: string[] = [];
  const sent: [string, string][] = [];
  const chat = createChat({
    model: faux.getModel(),
    stream(model, context, streamOptions) {
      const question = context.messages.findLast(m => m.role === "user")?.content;
      assert.equal(typeof question, "string");
      started.push(question as string);
      return faux.streamSimple(model, context, streamOptions);
    },
  }, async (_, id, text) => { sent.push([id, text]); }, new Set(["a", "b"]), "examples/owner.json", {
    ...time, mergeMs: 0, ...options,
  });
  let id = 0;
  const event = (peer: object, text: string, messageId = String(++id)) =>
    chat({ appId: "demo", ...peer, text, messageId });
  return { event, time, sent, started, faux };
}

const toolCall = (name: string) => fauxAssistantMessage(fauxToolCall("probe", { name }));
const probe = (execute: AgentTool["execute"]): AgentTool => ({
  name: "probe",
  label: "Synthetic probe",
  description: "Synthetic probe",
  parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
  execute,
});
const toolResult = { content: [{ type: "text" as const, text: "synthetic result" }], details: undefined };

test("慢工具挂起时另一个群能回复，同群跨成员按请求顺序发送", async () => {
  const slow = gate<typeof toolResult>();
  const executed: unknown[] = [];
  const { event, started, sent, faux } = setup({
    modelLimit: 1,
    tools: [probe(async (_, params) => {
      executed.push(params);
      return slow.promise;
    })],
  });
  const other = group("a", "different");
  for (const peer of [a, b, other]) await event(peer, "/agree");
  sent.length = 0;
  faux.setResponses([toolCall("slow"), ...["fast", "first answer", "second answer"].map(s => fauxAssistantMessage(s))]);
  const first = event(a, "/ask first", "first");
  const second = event(other, "/ask second", "second");
  const fast = event(b, "/ask parallel", "parallel");
  await settle();
  assert.deepEqual(executed, [{ name: "slow" }]);
  assert.deepEqual(started, ["first", "parallel"]);
  assert.deepEqual(sent, [["parallel", "fast"]]);
  slow.resolve(toolResult);
  await Promise.all([first, second, fast]);
  assert.deepEqual(sent, [["parallel", "fast"], ["first", "first answer"], ["second", "second answer"]]);
});

test("模型空出后主人私聊优先，群内同标识仍按普通队列等待", async () => {
  const blocked = gate<ReturnType<typeof fauxAssistantMessage>>();
  const inspection = createInspection();
  const { event, started, sent, faux } = setup({ modelLimit: 1, inspection });
  for (const peer of [a, b, owner]) await event(peer, "/agree");
  sent.length = 0;
  faux.setResponses([() => blocked.promise, fauxAssistantMessage("owner answer"), fauxAssistantMessage("group answer")]);
  const first = event(a, "/ask first", "first");
  await settle();
  const social = event(b, "/ask group", "social");
  const priority = event(owner, "/ask owner", "priority");
  await settle();
  assert.deepEqual(started, ["first"]);
  assert.deepEqual(inspection.read().concurrency.model, { limit: 1, peak: 1, active: 1, waiting: 2 });
  blocked.resolve(fauxAssistantMessage("first answer"));
  await Promise.all([first, social, priority]);
  assert.deepEqual(started, ["first", "owner", "group"]);
  assert.deepEqual(inspection.read().concurrency.model, { limit: 1, peak: 1, active: 0, waiting: 0 });
  assert.deepEqual(Object.fromEntries(sent), {
    first: "first answer", priority: "owner answer", social: "group answer",
  });
  await event(b, "/stats", "no-stats");
  assert.equal(sent.length, 3);
  await event(owner, "/stats", "stats");
  const [, stats] = sent.at(-1)!;
  const usage = stats.match(/模型调用 3，工具调用 0，已报告 Token (\d+)/);
  assert.ok(usage && Number(usage[1]) > 0);
});

test("工具超时、失败和循环上限均释放名额，主人优先，迟到结果被丢弃", async () => {
  const blocked = gate<typeof toolResult>();
  const executed: string[] = [];
  const signals: AbortSignal[] = [];
  const { event, time, sent, started, faux } = setup({
    modelLimit: 1, toolLimit: 1, maxTurns: 2, timeoutMs: 100,
    tools: [probe(async (_, params, signal) => {
      const { name } = params as { name: string };
      executed.push(name);
      signals.push(signal!);
      if (name === "hang") return blocked.promise;
      if (name === "fail") throw new Error("synthetic tool failure");
      return toolResult;
    })],
  });
  for (const peer of [a, b, owner]) await event(peer, "/agree");
  sent.length = 0;
  const response: FauxResponseFactory = context => {
    const message = context.messages.at(-1);
    if (message?.role === "user" && message.content === "hang") return toolCall("hang");
    if (message?.role === "user" && message.content === "loop") return toolCall("loop");
    if (message?.role === "user" && message.content === "failure") return toolCall("fail");
    if (message?.role === "toolResult" && message.isError) return fauxAssistantMessage("failure handled");
    if (message?.role === "toolResult") return toolCall("loop again");
    return fauxAssistantMessage("recovered");
  };
  faux.setResponses(Array.from({ length: 7 }, () => response));
  const hang = event(a, "/ask hang", "hang");
  await settle();
  await time.advance(10);
  const loop = event(b, "/ask loop", "loop");
  await settle();
  const failure = event(owner, "/ask failure", "failure");
  await settle();
  assert.deepEqual(executed, ["hang"]);
  assert.deepEqual(started, ["hang", "loop", "failure"]);
  await time.advance(90);
  await Promise.all([hang, loop, failure]);
  assert.equal(signals[0]?.aborted, true);
  assert.deepEqual(executed, ["hang", "fail", "loop", "loop again"]);
  assert.deepEqual(Object.fromEntries(sent), { hang: failed, failure: "failure handled", loop: failed });
  blocked.resolve(toolResult);
  await settle();
  assert.equal(sent.length, 3);
  await event(b, "/ask retry", "retry");
  assert.deepEqual(sent.at(-1), ["retry", "recovered"]);
  await event(owner, "/stats", "stats");
  assert.match(sent.at(-1)![1], /模型调用 6，工具调用 4/);
});

test("只合并同一成员的连续补充，撤回取消自己的排队与在途请求", async () => {
  const late = gate<ReturnType<typeof fauxAssistantMessage>>();
  const { event, time, started, sent, faux } = setup({ mergeMs: 30 });
  const other = group("a", "different");
  for (const peer of [a, other]) await event(peer, "/agree");
  sent.length = 0;
  faux.setResponses([() => late.promise, fauxAssistantMessage("other answer")]);
  const first = event(a, "/ask first", "first");
  const more = event(a, "/ask supplement", "more");
  const duplicate = event(a, "/ask supplement", "more");
  const separate = event(other, "/ask separate", "separate");
  const queued = event(a, "/ask queued", "queued");
  assert.deepEqual(started, []);
  await time.advance(30);
  assert.deepEqual(started, ["first\nsupplement"]);
  await event(a, "/stop", "stop");
  await settle();
  assert.deepEqual(started, ["first\nsupplement", "separate"]);
  assert.deepEqual(sent, [["stop", "已停止并清空本地上下文。"], ["separate", "other answer"]]);
  late.resolve(fauxAssistantMessage("late answer"));
  await Promise.all([first, more, duplicate, separate, queued]);
  assert.equal(sent.length, 2);
});

test("模型超时释放名额，旧结果不会抢在同群下一轮之前发送", async () => {
  const late = gate<ReturnType<typeof fauxAssistantMessage>>();
  const { event, time, started, sent, faux } = setup({ modelLimit: 1, timeoutMs: 100 });
  await event(a, "/agree");
  sent.length = 0;
  faux.setResponses([() => late.promise, fauxAssistantMessage("next answer")]);
  const first = event(a, "/ask hang", "hang");
  const next = event(a, "/ask next", "next");
  await settle();
  assert.deepEqual(started, ["hang"]);
  await time.advance(100);
  await Promise.all([first, next]);
  late.resolve(fauxAssistantMessage("late answer"));
  await settle();
  assert.deepEqual(sent, [["hang", failed], ["next", "next answer"]]);
});

test("主人取消自己的当前任务，保留自己后续请求和其他会话请求", async () => {
  const late = gate<ReturnType<typeof fauxAssistantMessage>>();
  const { event, started, sent, faux } = setup({ modelLimit: 1 });
  await event(owner, "/agree");
  await event(b, "/agree");
  sent.length = 0;
  faux.setResponses([() => late.promise, fauxAssistantMessage("group answer"), fauxAssistantMessage("next answer")]);
  const first = event(owner, "/ask first", "first");
  await settle();
  const next = event(owner, "/ask next", "next");
  const social = event(b, "/ask group", "group");
  await event(owner, "/cancel", "cancel");
  await settle();
  assert.deepEqual(started, ["first", "group", "next"]);
  assert.deepEqual(Object.fromEntries(sent), { cancel: "已取消当前任务。", group: "group answer", next: "next answer" });
  late.resolve(fauxAssistantMessage("late answer"));
  await Promise.all([first, next, social]);
  assert.equal(sent.length, 3);
});
