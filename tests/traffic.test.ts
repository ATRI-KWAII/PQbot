import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { replay, room } from "../examples/group.ts";
import { createInspection } from "../src/inspection.ts";

test("两群和两个私聊在突发重投中保持目标、内容和顺序", async () => {
  const inspection = createInspection();
  const { send, sent, requests, model } = replay({ inspection, modelLimit: 2 });
  const peers = [
    room, { ...room, groupId: "lake" },
    { appId: "demo", scene: "private", userId: "reader" },
    { appId: "demo", scene: "private", userId: "guest" },
  ];
  for (const peer of peers) await send("agree", "/agree", peer);
  sent.length = 0;

  const rounds = 40;
  const expected = new Set<string>();
  const pending = [];
  model.setResponses(Array.from({ length: rounds * peers.length }, () => context =>
    fauxAssistantMessage(String(context.messages.at(-1)?.content))));
  for (let i = 0; i < rounds; i++) {
    for (const peer of peers) {
      const id = "q" + i;
      const scope = "groupId" in peer ? peer.groupId : peer.userId;
      const marker = peer.scene + "-" + scope + "-" + id;
      expected.add(marker);
      pending.push(send(id, "/ask " + marker, peer), send(id, "/ask " + marker, peer));
      if ("groupId" in peer) pending.push(send("silent" + i, "/ask ignored", { ...peer, mentionsBot: false }));
    }
  }
  await Promise.all(pending);

  let unexpected = 0, wrong = 0, unordered = 0;
  const next = new Map<string, number>();
  for (const { target, replyTo, text } of sent) {
    const scope = target.scene === "group" ? target.groupId : target.userId;
    const key = target.scene + "-" + scope + "-" + replyTo;
    if (!expected.delete(key)) unexpected++;
    if (target.appId !== "demo" || text !== key) wrong++;
    const index = next.get(scope) ?? 0;
    if (replyTo !== "q" + index) unordered++;
    next.set(scope, index + 1);
  }
  const { entries, concurrency } = inspection.read();
  const calls = entries.reduce((sum, e) => sum + e.modelCalls, 0);
  const tokens = entries.reduce((sum, e) => sum + (e.tokens ?? 0), 0);
  const errors = { missed: expected.size, unexpected, wrong, unordered };
  console.log(JSON.stringify({ events: pending.length, replies: sent.length, ...errors, calls, tokens, peak: concurrency.model?.peak }));
  assert.deepEqual(errors, { missed: 0, unexpected: 0, wrong: 0, unordered: 0 });
  assert.equal(requests.length, rounds * peers.length);
  assert.equal(calls, requests.length);
  assert.ok(tokens > 0 && entries.every(e => e.tokens !== null));
  assert.equal(concurrency.model?.peak, 2);
});
