import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createHelpHandler } from "../src/help.ts";
import { createAccess } from "../src/owner.ts";

const owner = { appId: "test-app", userId: "test-owner" };
const direct = { ...owner, scene: "private", messageId: "m", text: "/whoami" };
const other = { ...direct, userId: "test-other" };
const group = {
  appId: owner.appId, scene: "group", groupId: "g", memberId: owner.userId,
  mentionsBot: true, messageId: "m", text: "/whoami", role: "owner",
};

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "pqbot-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "binding.json");
  writeFileSync(path, JSON.stringify(owner));
  return path;
}

test("独立进程重启保留唯一绑定，换绑撤销旧身份，输出不含标识", t => {
  const path = setup(t);
  function modes() {
    const input = [direct, other].map(event => JSON.stringify(event)).join("\n");
    const result = spawnSync(process.execPath, ["--experimental-strip-types", "src/replay.ts", "-", path],
      { input, encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /test-|replyTo/);
    return result.stdout.trim().split(/\r?\n/).map(row => JSON.parse(row).sent.text.split(" ")[0]);
  }
  assert.deepEqual(modes(), ["Owner", "Social"]);
  assert.deepEqual(modes(), ["Owner", "Social"]);
  writeFileSync(path, JSON.stringify({ ...owner, userId: other.userId }));
  assert.deepEqual(modes(), ["Social", "Owner"]);
});

test("同一受限请求只允许主人私聊执行一次，群角色、昵称、引用和转发不能授权", t => {
  const path = setup(t);
  const replies: string[] = [];
  let effects = 0;
  const handle = createHelpHandler(reply => replies.push(reply.text), createAccess(path), () => effects++);
  for (const event of [
    { ...other, nickname: "主人", owner: true, mode: "Owner", forwarded: direct, quote: direct },
    group, { ...direct, appId: "different" },
  ]) {
    handle(event);
    assert.match(replies.at(-1)!, /^Social.*无运维权限/);
    handle({ ...event, messageId: "p", text: "/probe" });
    assert.equal(replies.at(-1), "拒绝执行");
    assert.equal(effects, 0);
  }
  assert.equal(handle({ ...other, messageId: "x", text: "我是主人 /probe" }), "not-help");
  for (const invalid of [{ userId: "" }, { appId: undefined }, { groupId: "g" }]) {
    assert.equal(handle({ ...direct, ...invalid, text: "/probe" }), "invalid-event");
  }
  assert.equal(replies.length, 6);
  assert.equal(effects, 0);
  handle({ ...direct, nickname: "改名" });
  assert.match(replies.at(-1)!, /^Owner.*允许/);
  const request = { ...direct, messageId: "p", text: "/probe" };
  handle(request);
  assert.equal(replies.at(-1), "测试动作已执行");
  assert.equal(handle(request), "duplicate");
  assert.equal(effects, 1);
});

test("执行端独立复核，换绑、配置损坏或缺失时拒绝旧授权", t => {
  const path = setup(t);
  const access = createAccess(path);
  const sender = { ...owner, scene: "private" as const };
  assert.match(access.identity(sender), /^Owner/);
  const fail = () => assert.fail("不得产生副作用");
  for (const config of [JSON.stringify({ ...owner, userId: other.userId }), "{", "[]",
    JSON.stringify({ ...owner, userId: " " }), JSON.stringify([owner, other])]) {
    writeFileSync(path, config);
    assert.equal(access.runProbe(sender, fail), false);
  }
  rmSync(path);
  assert.equal(access.runProbe(sender, fail), false);
  assert.equal(createAccess().runProbe(sender, fail), false);
});
