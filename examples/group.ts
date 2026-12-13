import { createFauxCore, fauxAssistantMessage, type Message } from "@earendil-works/pi-ai";
import { createChat } from "../src/chat.ts";
import type { Target } from "../src/owner.ts";

export const room = { appId: "demo", scene: "group", groupId: "garden", memberId: "reader", mentionsBot: true };

// 只使用合成事件和内存模型。记录 Pi 真正送往模型的消息和模拟 QQ 出站结果。
export function replay(options: NonNullable<Parameters<typeof createChat>[4]> = {}) {
  const model = createFauxCore({});
  const requests: Message[][] = [];
  const sent: { target: Target; replyTo: string; text: string }[] = [];
  const chat = createChat({
    model: model.getModel(),
    stream(m, context, options) {
      requests.push(structuredClone(context.messages));
      return model.streamSimple(m, context, options);
    },
  }, async (target, replyTo, text) => {
    sent.push({ target, replyTo, text });
    return "answer-" + replyTo;
  }, new Set(["garden", "lake"]), undefined, { mergeMs: 0, ...options });
  const send = (messageId: string, text: string, peer: object = room) => chat({ ...peer, messageId, text });
  return { send, sent, requests, model };
}

export async function replayDiscussion() {
  const { send, sent, requests, model } = replay();
  model.setResponses([
    "先看负载", "另群", "私聊", "其他成员", "午饭", "咖啡", "电影", "可以先观察任务的等待时间与 CPU 使用率。",
  ].map(text => fauxAssistantMessage(text)));
  for (const [peer, index, topic] of [
    [room, "old", "线程池核心线程数怎么设"],
    [{ ...room, groupId: "lake" }, "old", "其他群标记"],
    [{ appId: "demo", scene: "private", userId: "reader" }, "old", "私聊标记"],
    [{ ...room, memberId: "guest" }, "guest", "同群其他成员标记"],
  ] as const) {
    await send("agree-" + index, "/agree", peer);
    await send(index, "/ask " + topic, { ...peer, msgIdx: "index-" + index });
  }
  await send("lunch", "/ask 午饭吃什么");
  await send("coffee", "/ask 咖啡豆怎么选");
  await send("movie", "/ask 电影票怎么买");
  const quote = { ...room, quoted: true, refMsgIdx: "index-old" };
  await send("follow-up", "/ask 你觉得呢", quote);
  await send("follow-up", "/ask 你觉得呢", quote);
  await send("other-quote", "/ask 你觉得呢", { ...room, refMsgIdx: "index-guest" });
  return { requests, sent };
}

if (import.meta.main) {
  const { requests, sent } = await replayDiscussion();
  console.log(JSON.stringify({
    modelInput: requests.at(-1)?.map(({ role, content }) => ({ role, content })),
    replies: sent.filter(r => r.replyTo === "follow-up" || r.replyTo === "other-quote"),
    modelRequests: requests.length,
  }, null, 2));
}
