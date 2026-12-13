import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createParticipation } from "../src/participation.ts";

function replay(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "pqbot-updates-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const path = join(dir, "updates.json");
  let time = Date.UTC(2026, 0, 1);
  const logs: string[] = [];
  const sent: unknown[][] = [];
  const proactive = new Set(["lake", "quiet", "blocked"]);
  const busy = new Set<string>();
  const handler = createParticipation({
    appId: "demo", path, full: new Set(["lake", "garden", "quiet"]),
    participate: new Set(["lake", "garden", "blocked"]), proactive,
    send: async (...args) => { sent.push(args); }, log: s => logs.push(s),
    now: () => time, busy: group => busy.has(group),
  });
  const update = (groupId = "garden", overrides = {}) => ({
    groupId, topic: "图书馆", news: "今天延长开放到九点", source: "校方公告",
    publishedAt: time, announce: true, ...overrides,
  });
  function publish(...updates: unknown[]) {
    writeFileSync(path, JSON.stringify({ appId: "demo", updates }));
    handler.refresh();
  }
  function receive(group = "garden", overrides = {}) {
    handler.receive(group, {
      author: { id: "person-marker" }, content: "有人知道图书馆几点关门吗？",
      timestamp: new Date(time).toISOString(), messageId: "question", msgIdx: "index", ...overrides,
    });
  }
  return { receive, publish, update, logs, sent, proactive, busy, advance(ms: number) { time += ms; } };
}

const body = "图书馆：今天延长开放到九点（来源：校方公告）";

test("全量接收、选择参与、主动开题各自授权，主动和接话共用去重", t => {
  const { advance, publish, receive, update, sent, logs, proactive } = replay(t);
  advance(100);
  publish(...["quiet", "blocked", "lake", "garden"].map(group => update(group)));
  for (const group of ["quiet", "blocked", "lake", "garden"]) receive(group);
  assert.deepEqual(sent, [["lake", body, undefined, undefined], ["garden", body, "question", "index"]]);
  advance(61_000);
  proactive.delete("lake");
  publish(update("lake", { topic: "运动会", news: "比赛改在周日" }));
  assert.equal(sent.length, 2);
  assert.deepEqual(logs, ["participation/new-update", "participation/proactive-off",
    "participation/duplicate", "participation/open-question", "participation/proactive-off"]);
});

test("机器人、其他交流对象、命令、附件、无关或过期消息都沉默，日志无原文和身份", t => {
  const { publish, receive, update, sent, logs } = replay(t);
  publish(update());
  for (const event of [
    { author: { id: "robot", isBot: true } }, { mentions: [{ is_you: false }] },
    { msgType: 102 }, { refMsgIdx: "ref" }, { attachments: [{}] }, { msgElements: [{}] },
    { timestamp: "invalid" }, { timestamp: "2025-12-31T23:59:30Z" }, { messageId: "" },
    { content: "/ask 大家图书馆？" }, { content: "小李，图书馆？" }, { content: "大家午饭吃什么？" },
    { content: "大家图书馆的密码是什么？" }, { content: "大家<@person>图书馆？" },
  ]) receive("garden", event);
  assert.deepEqual(sent, []);
  assert.match(logs.join(), /bot/);
  assert.match(logs.join(), /stale-message/);
  assert.doesNotMatch(logs.join(), /marker|garden|图书馆|question|person|robot/);
});

test("跨成员刷屏、同消息重投、改标点和换标题不能绕过冷却和去重，明确请求忙时让路", t => {
  const { publish, receive, update, sent, logs, advance, busy } = replay(t);
  publish(update());
  receive();
  for (let i = 0; i < 25; i++) receive("garden", { author: { id: "user" + i }, messageId: String(i) });
  const next = { topic: "运动会", news: "比赛改在周日" };
  const question = { messageId: "new", content: "大家知道运动会哪天开吗？" };
  publish(update("garden", next));
  receive("garden", question);
  assert.equal(logs.at(-1), "participation/cooldown");
  advance(60_000);
  receive("garden", { ...question, messageId: "question" });
  assert.equal(logs.at(-1), "participation/duplicate");
  publish(update("garden", { topic: "运动会", news: "今天延长开放到九点！" }));
  receive("garden", question);
  assert.equal(sent.length, 1);
  publish(update("garden", next));
  busy.add("garden");
  receive("garden", question);
  assert.equal(logs.at(-1), "participation/busy");
  busy.clear();
  receive("garden", { ...question, messageId: "later" });
  assert.deepEqual(sent.at(1), ["garden", "运动会：比赛改在周日（来源：校方公告）", "later", "index"]);
});

test("启动前的候选不补发，失效、来源缺失和撤下的消息不能用于接话或开题", t => {
  const { publish, receive, update, sent, logs, advance } = replay(t);
  const old = update("lake");
  publish(old);
  advance(900_000);
  receive("lake");
  publish(update("lake", { publishedAt: Date.UTC(2026, 0, 2) }));
  receive("lake");
  publish(update("lake", { source: "" }));
  receive("lake");
  publish(update("lake", { announce: false }));
  publish();
  receive("lake");
  assert.deepEqual(sent, []);
  for (const code of ["before-start", "stale-update", "invalid-file", "no-update"]) {
    assert.ok(logs.includes("participation/" + code));
  }
});
