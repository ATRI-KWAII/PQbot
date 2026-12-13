import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

function replay(input?: string) {
  const args = ["--experimental-strip-types", "src/replay.ts"];
  if (input !== undefined) args.push("-");
  const result = spawnSync(process.execPath, args, { input, encoding: "utf8", timeout: 5000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split(/\r?\n/).map((line): unknown => JSON.parse(line));
}

const help = "PQbot 帮助：私聊发送 /help，或在群里 @我并发送 /help。";

test("默认回放按原会话发送三次，普通群消息、重投和畸形事件不发送", () => {
  assert.deepEqual(replay(), [
    { line: 1, sent: { target: { appId: "demo", scene: "private", userId: "user-a" }, replyTo: "m1", text: help } },
    { line: 2, sent: { target: { appId: "demo", scene: "group", groupId: "group-a" }, replyTo: "m1", text: help } },
    { line: 3, silent: "not-mentioned" },
    { line: 4, silent: "duplicate" },
    { line: 5, silent: "invalid-event" },
    { line: 6, sent: { target: { appId: "demo", scene: "private", userId: "user-b" }, replyTo: "m3", text: help } },
  ]);
});

const direct = { appId: "demo", scene: "private", userId: "a", messageId: "m", text: "/help" };
const group = {
  appId: "demo", scene: "group", groupId: "a", memberId: "x",
  mentionsBot: true, messageId: "m", text: "/help",
};

function lines(...events: unknown[]) {
  return events.map(event => JSON.stringify(event)).join("\n");
}

test("同一消息 ID 按应用、场景和会话隔离，群成员变化不创建新会话", () => {
  const records = replay(lines(
    direct, group, { ...direct, userId: "b" }, { ...group, groupId: "b" },
    { ...direct, appId: "other" }, { ...group, memberId: "y" }, direct,
  ));
  const targets = [
    { appId: "demo", scene: "private", userId: "a" },
    { appId: "demo", scene: "group", groupId: "a" },
    { appId: "demo", scene: "private", userId: "b" },
    { appId: "demo", scene: "group", groupId: "b" },
    { appId: "other", scene: "private", userId: "a" },
  ];
  assert.deepEqual(records, [
    ...targets.map((target, i) => ({ line: i + 1, sent: { target, replyTo: "m", text: help } })),
    { line: 6, silent: "duplicate" },
    { line: 7, silent: "duplicate" },
  ]);
});

test("损坏的 JSON 和无效字段不外发、不占用消息 ID，也不阻断下一行", () => {
  const invalid = [
    null, [], { ...direct, scene: "other" }, { ...direct, appId: " " },
    { ...direct, messageId: 1 }, { ...direct, userId: "" }, { ...direct, text: null },
    { ...direct, groupId: "b" }, { ...group, userId: "b" },
    { ...group, groupId: undefined }, { ...group, memberId: " " }, { ...group, mentionsBot: "true" },
  ];
  assert.deepEqual(replay("{broken\r\n" + lines(...invalid, direct)), [
    { line: 1, silent: "invalid-json" },
    ...invalid.map((_, i) => ({ line: i + 2, silent: "invalid-event" })),
    { line: invalid.length + 2, sent: { target: { appId: "demo", scene: "private", userId: "a" }, replyTo: "m", text: help } },
  ]);
});

test("支持带 BOM 的 UTF-8 输入，跳过空行时保留原行号", () => {
  const input = "\uFEFF" + lines(direct) + "\r\n  \r\n" + lines(direct);
  assert.deepEqual(replay(input), [
    { line: 1, sent: { target: { appId: "demo", scene: "private", userId: "a" }, replyTo: "m", text: help } },
    { line: 3, silent: "duplicate" },
  ]);
});

test("只响应明确的帮助指令，正文不能伪造群提及或指定回复目标", () => {
  assert.deepEqual(replay(lines(
    { ...direct, text: "请解释 /help" },
    { ...group, text: "@PQbot /help", mentionsBot: false },
    { ...group, messageId: "m2", text: "你好" },
    { ...group, messageId: "m3", text: " /help ", target: "other", owner: true },
  )), [
    { line: 1, silent: "not-help" },
    { line: 2, silent: "not-mentioned" },
    { line: 3, silent: "not-help" },
    { line: 4, sent: { target: { appId: "demo", scene: "group", groupId: "a" }, replyTo: "m3", text: help } },
  ]);
});
