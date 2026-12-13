import type { AssistantMessage, Message, TextContent, UserMessage } from "@earendil-works/pi-ai";

export type Turn = {
  messageId: string;
  indices: string[];
  answerIndex?: string;
  rootId: string;
  expires: number;
  attempted?: boolean;
  question: UserMessage & { content: string };
  answer: AssistantMessage & { content: [TextContent] };
};

// 以 UTF-8 字节保守估算文本用量。当前问题和直接引用各限 1500 个 UTF-16 单元，
// 两者加人格可完整保留。空间不足时只保留直接引用的那条，不截断原文。
export function groupHistory(turns: Turn[], persona: string, question: string, refMsgIdx?: string, summary?: string) {
  let remaining = 10 * 1024 - Buffer.byteLength(persona) - Buffer.byteLength(question);
  const history: Message[] = [];
  for (const turn of turns.toReversed()) {
    const size = Buffer.byteLength(turn.question.content) + Buffer.byteLength(turn.answer.content[0].text);
    if (size > remaining) {
      if (!history.length) {
        const direct = refMsgIdx && refMsgIdx === turn.answerIndex ? turn.answer : turn.question;
        history.push(direct);
        remaining -= Buffer.byteLength(direct.role === "user" ? direct.content : direct.content[0].text);
      }
      break;
    }
    history.unshift(turn.question, turn.answer);
    remaining -= size;
  }
  const summaryIncluded = !!summary && Buffer.byteLength(summary) <= remaining;
  if (summary && summaryIncluded) {
    history.unshift({ role: "user", content: summary, timestamp: 0 });
  }
  return { history, summaryIncluded };
}

// 去掉常见问法再取汉字双字组或完整英文单词，避免只因“怎么设置”相同就串话。
export function terms(text: string) {
  const result = new Set<string>();
  const normalized = text.normalize("NFKC").toLowerCase()
    .replace(/请问|怎么|如何|什么|设置|觉得|一下|这个|那个|多少|可以|应该|继续|还是|之前|解释/gu, " ");
  for (const word of normalized.match(/\p{Script=Han}+|[a-z][a-z0-9_]+/gu) ?? []) {
    if (/^[a-z]/.test(word)) result.add(word);
    else {
      const chars = [...word];
      for (let i = 1; i < chars.length; i++) result.add(chars[i - 1]! + chars[i]!);
    }
  }
  return result;
}

// 只有整句都是追问时才按时间续接。“你觉得午饭吃什么”仍然有独立的内容。
const continuation = /^(?:那(?:么)?|所以|请)?(?:你觉得|你怎么看|怎么样|为什么|怎么做|然后|还有|继续|再说说|展开说说|具体点|more|continue)(?:呢|吗)?[?？。！!]*$/iu;

// 调用方已经按应用、群、发言人和本次授权隔离。找不到明确引用时不能退回最近消息。
export function selectGroupTurns(history: Turn[], question: string, now: number, refMsgIdx?: string) {
  function withRoot(turn: Turn) {
    // 只存原问题的 ID。淘汰原文后，追问不能把它重新带回。
    const root = history.find(t => t.messageId === turn.rootId);
    return root && root !== turn ? [root, turn] : [turn];
  }
  if (refMsgIdx) {
    const matches = history.filter(turn => turn.indices.includes(refMsgIdx) || turn.answerIndex === refMsgIdx);
    return matches.length === 1 ? withRoot(matches[0]!) : undefined;
  }
  const vague = continuation.test(question);
  const windowMs = (vague ? 2 : 5) * 60_000;
  const keywords = [...terms(question)];
  const candidates = new Map<string, Turn>();
  let score = 0;
  for (const turn of history) {
    if (now - turn.question.timestamp >= windowMs) continue;
    if (vague) {
      candidates.set(turn.rootId, turn);
      continue;
    }
    const topic = terms(turn.question.content);
    const overlap = keywords.filter(word => topic.has(word)).length;
    if (!overlap || overlap < score) continue;
    if (overlap > score) candidates.clear();
    score = overlap;
    candidates.set(turn.rootId, turn);
  }
  if (!vague && !score) return [];
  return candidates.size === 1 ? withRoot(candidates.values().next().value!) : undefined;
}
