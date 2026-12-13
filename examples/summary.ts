import { fauxAssistantMessage, type Message } from "@earendil-works/pi-ai";
import { replay, room } from "./group.ts";

export const proposal = "线程池备选方案是固定八个，尚未压测。" + "合成背景".repeat(50);
export const digest = JSON.stringify({
  归属: "第一轮成员建议固定八个", 分歧: "机器人建议动态扩容", 结论: "第二轮双方先压测", 待解: "峰值延迟",
});

function bytes(messages: Message[]) {
  return Buffer.byteLength(messages.flatMap(m => typeof m.content === "string" ? [m.content]
    : m.content.flatMap(block => block.type === "text" ? [block.text] : [])).join(""));
}

export async function replaySummary(fail: boolean) {
  let time = 0;
  const { send, sent, requests, model } = replay({ now: () => time });
  const summaries: number[] = [];
  model.setResponses(Array.from({ length: 45 }, () => (context) => {
    const messages = context.messages;
    const input = JSON.stringify(messages);
    if (String(messages[0]?.content).includes("生成话题摘要")) {
      summaries.push(bytes(messages));
      if (fail) throw new Error("模拟摘要服务失败");
      return fauxAssistantMessage(digest);
    }
    const question = messages.at(-1)?.content;
    if (question === proposal) return fauxAssistantMessage("我建议动态扩容。");
    if (question === "先压测，峰值延迟待定") return fauxAssistantMessage("同意先压测。");
    if (question === "线程池还有哪些待办" || question === "还有哪些待办") {
      return fauxAssistantMessage(input.includes("峰值延迟") ? "先压测，关注峰值延迟" : "请补充细节");
    }
    return fauxAssistantMessage("好");
  }));
  await send("agree", "/agree");
  await send("root", "/ask " + proposal);
  await send("decision", "/ask 先压测，峰值延迟待定", { ...room, refMsgIdx: "root" });
  for (let i = 0; i < 34; i++) await send("chat" + i, "/ask hello" + i);
  time = 6 * 60_000;
  await send("resume", "/ask 线程池还有哪些待办");
  await send("quote", "/ask 还有哪些待办", { ...room, refMsgIdx: "answer-decision" });
  time = 15 * 60_000;
  await send("expired", "/ask 线程池还有哪些待办");
  const replies = sent.filter(r => ["resume", "quote"].includes(r.replyTo));
  const report = {
    mode: fail ? "failure" : "success",
    maxContextBytes: Math.max(...requests.map(bytes)),
    summaryRequests: summaries.length,
    summaryInputBytes: summaries,
    resumeBytes: requests.filter(m => m.at(-1)?.content === "线程池还有哪些待办").map(bytes),
    hits: replies.filter(r => r.text.includes("峰值延迟")).length,
    attempts: replies.length,
    expiredHit: sent.at(-1)?.text.includes("峰值延迟"),
  };
  return { report, requests, sent };
}

if (import.meta.main) {
  for (const fail of [false, true]) console.log(JSON.stringify((await replaySummary(fail)).report));
}
