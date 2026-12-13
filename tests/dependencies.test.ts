import assert from "node:assert/strict";
import { test } from "node:test";
import { agentLoop } from "@earendil-works/pi-agent-core";
import { createFauxCore, fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import { QQBot } from "@tencent-connect/qqbot-nodejs";

test("腾讯 SDK 提供机器人入口，不启动网络连接", () => {
  assert.equal(typeof QQBot, "function");
  assert.equal(typeof QQBot.prototype.sendText, "function");
});

test("Pi 原生循环使用内存模型完成一轮，无需凭证", async () => {
  const model = createFauxCore({});
  model.setResponses([fauxAssistantMessage("pong")]);
  const events = agentLoop(
    [{ role: "user", content: "ping", timestamp: 0 }],
    { messages: [], tools: [] },
    { model: model.getModel(), convertToLlm: messages => messages },
    AbortSignal.timeout(5000),
    model.streamSimple,
  );

  const reply = (await events.result()).at(-1);
  assert.equal(reply?.role, "assistant");
  assert.deepEqual(reply.content, [fauxText("pong")]);
});
