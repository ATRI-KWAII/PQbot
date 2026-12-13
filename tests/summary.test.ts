import { createInspection } from "../src/inspection.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { replay, room } from "../examples/group.ts";
import { memoryReplay } from "../examples/memory.ts";
import { digest, proposal, replaySummary } from "../examples/summary.ts";

test("同一高峰回放仅压缩一次，原文淘汰后按主题和旧回复索引恢复，安静至来源到期后彻底遗忘", async () => {
  for (const failed of [false, true]) {
    const { report, sent, requests } = await replaySummary(failed);
    assert.equal(report.summaryRequests, 1);
    assert.ok(report.maxContextBytes <= 10 * 1024);
    assert.equal(report.hits, failed ? 0 : 2);
    assert.equal(report.attempts, 2);
    assert.equal(report.expiredHit, false);
    assert.equal(sent.length, 40);
    assert.deepEqual(sent.slice(-3).map(r => [r.replyTo, r.target]), ["resume", "quote", "expired"]
      .map(id => [id, { appId: "demo", scene: "group", groupId: "garden" }]));
    const resumed = JSON.stringify(requests.filter(m => m.at(-1)?.content === "线程池还有哪些待办")[0]);
    assert.doesNotMatch(resumed, /合成背景|hello/);
    if (failed) {
      assert.doesNotMatch(resumed, /话题摘要/);
      assert.match(sent.at(-2)!.text, /补充/);
    } else {
      for (const value of Object.values(JSON.parse(digest)) as string[]) assert.ok(resumed.includes(value));
    }
    assert.doesNotMatch(JSON.stringify(requests.at(-1)), /压测|峰值延迟|话题摘要/);
  }
});

test("长时间安静后同成员可恢复，其他成员及跨群不可见，撤回后不能恢复", async () => {
  let time = 0;
  const inspection = createInspection(() => time);
  const { send, model, requests } = replay({ inspection, now: () => time });
  model.setResponses(["动态扩容", "压测", digest, "未知", "未知", "恢复", "未知"].map(s => fauxAssistantMessage(s)));
  await send("join", "/agree");
  await send("root", "/ask " + proposal);
  await send("next", "/ask 继续");
  time = 10 * 60_000;
  for (const peer of [{ ...room, memberId: "second" }, { ...room, groupId: "lake" }]) {
    await send("join-" + peer.groupId, "/agree", peer);
    await send("ask-" + peer.groupId, "/ask 线程池进度", peer);
    assert.doesNotMatch(JSON.stringify(requests.at(-1)), /合成背景|峰值延迟/);
  }
  await send("mine", "/ask 线程池进度");
  assert.match(JSON.stringify(requests.at(-1)), /峰值延迟/);
  const entries = inspection.read().entries;
  assert.equal(entries[0]?.selected?.summary, true);
  assert.equal(entries.filter(entry => entry.selected?.summary).length, 1);
  assert.doesNotMatch(JSON.stringify(entries), /合成背景|峰值延迟/);
  await send("stop", "/stop");
  await send("again", "/agree");
  await send("new", "/ask 线程池进度");
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /峰值延迟|合成背景/);
});

test("错误结构和超长摘要降级，直接引用优先保留原文", async () => {
  for (const invalid of ["非 JSON", "{}", digest.replace("峰值延迟", "甲".repeat(400))]) {
    let time = 0;
    const { send, model, requests } = replay({ now: () => time });
    model.setResponses(["动态扩容", "压测", invalid, "未知", "原文"].map(s => fauxAssistantMessage(s)));
    await send("join", "/agree");
    await send("root", "/ask " + proposal);
    await send("next", "/ask 继续");
    time = 6 * 60_000;
    await send("later", "/ask 线程池进度");
    assert.deepEqual(requests.at(-1)!.slice(1).map(m => m.content), ["线程池进度"]);
    await send("quote", "/ask 展开说说", { ...room, refMsgIdx: "root" });
    assert.equal(requests.at(-1)![1]?.content, proposal);
  }
});

test("删除偏好同步清空已生成的话题摘要和来源", async t => {
  let time = 0;
  const { send, inputs, faux, close } = memoryReplay({ now: () => time });
  t.after(close);
  faux.setResponses(["动态扩容", "压测", digest, "恢复", "未知"].map(s => fauxAssistantMessage(s)));
  await send("/agree");
  await send("/memory on");
  await send("/ask " + proposal);
  await send("/ask 继续");
  time = 6 * 60_000;
  await send("/ask 线程池进度");
  assert.match(JSON.stringify(inputs.at(-1)), /峰值延迟/);
  await send("/memory delete");
  await send("/ask 线程池进度");
  assert.doesNotMatch(JSON.stringify(inputs.at(-1)), /峰值延迟|合成背景|恢复/);
});

test("单轮讨论在容量淘汰时才压缩，仍可引用，重复索引则澄清", async () => {
  const { send, model, requests, sent } = replay();
  model.setResponses([...Array(33).fill("合成回答"), digest, "峰值延迟"].map(s => fauxAssistantMessage(s)));
  await send("join", "/agree");
  await send("root", "/ask " + proposal);
  for (let i = 0; i < 31; i++) await send("f" + i, "/ask lunch" + i);
  assert.equal(requests.length, 32);
  await send("last", "/ask hello", { ...room, msgIdx: "root" });
  assert.equal(requests.length, 34);
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /hello|lunch/);
  await send("conflict", "/ask 你觉得呢", { ...room, refMsgIdx: "root" });
  assert.match(sent.at(-1)!.text, /补充/);
  await send("quote", "/ask 你觉得呢", { ...room, refMsgIdx: "answer-root" });
  assert.match(JSON.stringify(requests.at(-1)), /峰值延迟/);
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /合成背景|lunch/);
});

test("回复发出后撤回在途摘要，迟到结果不会写回新会话", async () => {
  const { send, sent, model, requests } = replay({ modelLimit: 1 });
  let start!: () => void;
  let finish!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const release = new Promise<void>(resolve => { finish = resolve; });
  model.setResponses([
    fauxAssistantMessage("动态扩容"), fauxAssistantMessage("压测"),
    async () => {
      start();
      await release;
      return fauxAssistantMessage(digest);
    },
    fauxAssistantMessage("未知"),
  ]);
  await send("join", "/agree");
  await send("root", "/ask " + proposal);
  const pending = send("next", "/ask 继续");
  await started;
  assert.equal(sent.at(-1)?.replyTo, "next");
  await send("stop", "/stop");
  await pending;
  await send("again", "/agree");
  finish();
  await send("resume", "/ask 线程池进度");
  assert.equal(sent.at(-1)?.text, "未知");
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /合成背景|峰值延迟/);
});
