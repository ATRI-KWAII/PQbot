import assert from "node:assert/strict";
import test from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { replay, replayDiscussion, room } from "../examples/group.ts";

test("群内追问按远处引用选中线程池，回到追问所在的群和消息", async () => {
  const { requests, sent } = await replayDiscussion();
  assert.equal(requests.length, 8);
  assert.deepEqual(requests.at(-1)!.slice(1).map(m => m.content), [
    "线程池核心线程数怎么设", [{ type: "text", text: "先看负载" }], "你觉得呢",
  ]);
  assert.equal(sent.length, 13);
  assert.deepEqual(sent.at(-2), {
    target: { appId: "demo", scene: "group", groupId: "garden" },
    replyTo: "follow-up", text: "可以先观察任务的等待时间与 CPU 使用率。",
  });
  assert.equal(sent.at(-1)?.replyTo, "other-quote");
  assert.match(sent.at(-1)!.text, /补充/);
});

test("没有引用时按同一发言人的相关内容续问，切换话题不携带上一轮", async () => {
  const { send, requests, model } = replay();
  model.setResponses(["观察任务耗时", "面条", "同名成员的答案", "限定长度"].map(text => fauxAssistantMessage(text)));
  await send("start", "/agree");
  await send("a", "/ask 线程池怎么设置");
  await send("b", "/ask 午饭怎么设置提醒");
  const guest = { ...room, memberId: "guest", nickname: "小李" };
  await send("join", "/agree", guest);
  await send("c", "/ask 线程池队列标记", guest);
  await send("d", "/ask 那线程池的队列呢", { ...room, nickname: "小李" });
  assert.deepEqual(requests[1]!.slice(1).map(m => m.content), ["午饭怎么设置提醒"]);
  assert.deepEqual(requests[3]!.slice(1).map(m => m.content), [
    "线程池怎么设置", [{ type: "text", text: "观察任务耗时" }], "那线程池的队列呢",
  ]);
});

test("完整新问题含有追问用语时单独处理，不靠通用问法关联话题", async () => {
  const { send, requests, model } = replay();
  model.setResponses(["负载", "面条", "咖啡"].map(text => fauxAssistantMessage(text)));
  await send("join", "/agree");
  await send("old", "/ask 你觉得线程池怎么配置");
  await send("food", "/ask 你觉得午饭吃什么");
  await send("drink", "/ask 咖啡要怎么冲呢");
  assert.deepEqual(requests.slice(1).map(messages => messages.slice(1).map(m => m.content)), [
    ["你觉得午饭吃什么"], ["咖啡要怎么冲呢"],
  ]);
});

test("引用上一次追问时，保留该追问和最初的问题，不附带中途的午餐讨论", async () => {
  const { send, requests, model } = replay();
  model.setResponses(["先测耗时", "测并发峰值", "面条", "继续"].map(text => fauxAssistantMessage(text)));
  await send("join", "/agree");
  await send("root", "/ask 线程池核心数");
  await send("follow-up", "/ask 那最大值呢", { ...room, refMsgIdx: "root" });
  await send("lunch", "/ask 午餐吃什么");
  await send("last", "/ask 举个例子", { ...room, refMsgIdx: "follow-up" });
  assert.deepEqual(requests.at(-1)!.slice(1).map(m => m.content), [
    "线程池核心数", [{ type: "text", text: "先测耗时" }],
    "那最大值呢", [{ type: "text", text: "测并发峰值" }], "举个例子",
  ]);
});

test("模糊追问只接唯一的近期话题，同时存在多个候选时在本地澄清", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { send, sent, requests, model } = replay();
  model.setResponses(["观察负载", "面条", "继续吃面", "不应外发"].map(text => fauxAssistantMessage(text)));
  await send("start", "/agree");
  await send("work", "/ask 线程池参数");
  t.mock.timers.tick(60_000);
  await send("food", "/ask 午饭菜单");
  await send("unclear", "/ask 你觉得呢？");
  assert.equal(requests.length, 2);
  assert.equal(sent.at(-1)?.replyTo, "unclear");
  assert.match(sent.at(-1)!.text, /引用/);
  t.mock.timers.tick(70_000);
  await send("recent", "/ask 你觉得呢？");
  assert.deepEqual(requests.at(-1)!.slice(1).map(m => m.content), [
    "午饭菜单", [{ type: "text", text: "面条" }], "你觉得呢？",
  ]);
  t.mock.timers.tick(120_000);
  await send("stale", "/ask 你觉得呢？");
  assert.equal(requests.length, 3);
  assert.match(sent.at(-1)!.text, /引用/);
});

test("他人、外群、其他应用、已撤回及已过期的引用只提示补充，不能借最近一轮外发", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { send, sent, requests, model } = replay();
  model.setResponses(Array.from({ length: 9 }, () => fauxAssistantMessage("合成回复")));
  for (const [id, sender] of [
    ["guest", { ...room, memberId: "other", nickname: "同名" }],
    ["lake", { ...room, groupId: "lake" }],
    ["app", { ...room, appId: "another" }],
    ["old", room],
  ] as const) {
    await send("agree-" + id, "/agree", sender);
    await send(id, "/ask 谁的消息 " + id, sender);
  }
  t.mock.timers.tick(10 * 60_000);
  await send("new", "/ask 午饭吃什么");
  t.mock.timers.tick(5 * 60_000);
  await send("third", "/ask 线程池的大小");
  for (const refMsgIdx of ["guest", "lake", "app", "unknown", "old"]) {
    await send("quote-" + refMsgIdx, "/ask 你觉得呢", {
      ...room, nickname: "同名", refMsgIdx, quoted: true, quote: { text: "不可采信的引用正文" },
    });
    assert.equal(sent.at(-1)?.replyTo, "quote-" + refMsgIdx);
    assert.match(sent.at(-1)!.text, /补充/);
  }
  await send("stop", "/stop");
  await send("restart", "/agree");
  await send("after-stop", "/ask 你觉得呢", { ...room, refMsgIdx: "third" });
  assert.match(sent.at(-1)!.text, /补充/);
  assert.equal(requests.length, 6);
});

test("旧问题在排队期间到期，即使会话仍活跃也不能再送往模型", async () => {
  let time = 0;
  const { send, sent, requests, model } = replay({ now: () => time });
  model.setResponses(["原答案", "新答案", "不应外发"].map(text => fauxAssistantMessage(text)));
  await send("start", "/agree");
  await send("old", "/ask 旧问题");
  time = 10 * 60_000;
  await send("new", "/ask 新话题");
  time = 15 * 60_000 - 1;
  const pending = send("quote", "/ask 你觉得呢", { ...room, refMsgIdx: "old" });
  time++;
  await pending;
  assert.equal(requests.length, 2);
  assert.match(sent.at(-1)!.text, /补充/);
});

test("群内引用的时限不缩短持续活跃的私聊历史", async () => {
  let time = 0;
  const { send, requests, model } = replay({ now: () => time });
  const peer = { appId: "demo", scene: "private", userId: "reader" };
  model.setResponses(["一", "二", "三"].map(text => fauxAssistantMessage(text)));
  await send("agree", "/agree", peer);
  await send("old", "/ask 第一问", peer);
  time += 10 * 60_000;
  await send("second", "/ask 第二问", peer);
  time += 10 * 60_000;
  await send("third", "/ask 第三问", peer);
  assert.deepEqual(requests.at(-1)!.filter(m => m.role === "user").map(m => m.content),
    ["第一问", "第二问", "第三问"]);
});

test("超过 32 轮只淘汰最旧原文，重复的引用索引不猜测来源", async () => {
  const { send, sent, requests, model } = replay();
  model.setResponses(Array.from({ length: 36 }, () => fauxAssistantMessage("合成回答")));
  await send("join", "/agree");
  for (let i = 0; i < 33; i++) {
    await send("m" + i, "/ask topic" + i, { ...room, msgIdx: i >= 31 ? "same" : "i" + i });
  }
  for (const refMsgIdx of ["i0", "same"]) {
    await send("missing-" + refMsgIdx, "/ask 你觉得呢", { ...room, refMsgIdx });
    assert.match(sent.at(-1)!.text, /补充/);
  }
  await send("oldest", "/ask 你觉得呢", { ...room, refMsgIdx: "i1" });
  assert.equal(requests.length, 34);
  assert.equal(requests.at(-1)![1]!.content, "topic1");
});

test("提到人名、仿造 @、问其他成员或多人时不触发命令，真正单独提及时只回一次", async () => {
  const { send, sent, requests, model } = replay();
  model.setResponses([fauxAssistantMessage("正常回答"), fauxAssistantMessage("不应触发")]);
  await send("start", "/agree");
  await send("name", "/ask PQbot 帮帮我", { ...room, mentionsBot: false });
  await send("fake", "/ask <@!demo> 你觉得呢", { ...room, mentionsBot: false });
  await send("guest", "/ask 你觉得呢", { ...room, mentionsBot: false, mentionsOthers: true });
  await send("mixed", "/stop", { ...room, mentionsOthers: true });
  await send("quoted-stop", "/stop", { ...room, refMsgIdx: "guest" });
  await send("real", "/ask 小李说的线程池是什么意思", { ...room, mentionsBot: false });
  await send("real", "/ask 小李说的线程池是什么意思");
  await send("real", "/ask 小李说的线程池是什么意思");
  assert.deepEqual(sent.map(r => r.replyTo), ["start", "real"]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.at(-1)?.content, "小李说的线程池是什么意思");
});

test("群聊工作上下文含人格最多 10 KiB，先保留当前问题和引用原文，再考虑旧答案", async () => {
  const { send, sent, requests, model } = replay();
  const old = "线程池" + "甲".repeat(1497);
  const current = "乙".repeat(1496) + "你觉得呢";
  model.setResponses([fauxAssistantMessage("丙".repeat(1500)), fauxAssistantMessage("回答")]);
  await send("agree", "/agree");
  await send("old", "/ask " + old);
  await send("now", "/ask " + current, { ...room, refMsgIdx: "old" });
  assert.equal(sent.at(-1)?.replyTo, "now");
  const messages = requests[1]!;
  const texts = messages.flatMap(m => typeof m.content === "string" ? [m.content]
    : m.content.flatMap(block => block.type === "text" ? [block.text] : []));
  assert.ok(Buffer.byteLength(texts.join("")) <= 10 * 1024);
  assert.deepEqual(texts.slice(1), [old, current]);
});

test("直接引用机器人的旧答案时优先保留答案，即使放不下当时的完整问答", async () => {
  const { send, requests, model } = replay();
  const answer = "乙".repeat(1500);
  model.setResponses([fauxAssistantMessage(answer), fauxAssistantMessage("回复")]);
  await send("join", "/agree");
  await send("old", "/ask " + "甲".repeat(1500));
  const current = "丙".repeat(1500);
  await send("now", "/ask " + current, { ...room, refMsgIdx: "answer-old" });
  const context = JSON.stringify(requests.at(-1));
  assert.ok(context.includes(answer));
  assert.ok(context.includes(current));
  assert.ok(!context.includes("甲"));
  assert.ok(Buffer.byteLength(context) <= 10 * 1024);
});

test("同一成员连续补充可合并，引用任一补充都能定位，引用不同问题时分别回包", async () => {
  const { send, sent, requests, model } = replay({
    mergeMs: 300,
    wait: ms => ms === 300 ? Promise.resolve() : new Promise(() => {}),
  });
  model.setResponses(["观察负载", "面条", "池大小", "菜单"].map(text => fauxAssistantMessage(text)));
  await send("join", "/agree");
  await Promise.all([
    send("thread", "/ask 线程池"),
    send("size", "/ask 怎么定大小", { ...room, msgIdx: "size-index" }),
  ]);
  await send("food", "/ask 午饭吃什么");
  await Promise.all([
    send("follow-thread", "/ask 你觉得呢", { ...room, refMsgIdx: "size-index" }),
    send("follow-food", "/ask 再说说", { ...room, refMsgIdx: "food" }),
  ]);
  assert.deepEqual(sent.map(r => r.replyTo), ["join", "thread", "food", "follow-thread", "follow-food"]);
  assert.deepEqual(requests.map(messages => messages.slice(1).filter(m => m.role === "user").map(m => m.content)), [
    ["线程池\n怎么定大小"], ["午饭吃什么"], ["线程池\n怎么定大小", "你觉得呢"], ["午饭吃什么", "再说说"],
  ]);
});
