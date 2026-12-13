import { agentLoop, type AgentLoopConfig, type StreamFn } from "@earendil-works/pi-agent-core";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import type { Message } from "@earendil-works/pi-ai";
import { parseMessage } from "./help.ts";
import { createAccess, type Target } from "./owner.ts";

const persona = "你是 PQbot，友好、简明、诚实。只用纯文本回答，没有操作权限，不声称已执行任何操作。";
const notice = "发送 /agree 同意把本会话自己的 /ask 问题和最近两轮问答交给 DeepSeek 生成回复。请勿提交隐私或密钥。/stop 撤回并清空本地上下文，已发送的数据无法撤回。";
const failure = "未能生成可用回复，请稍后重试。";

export function deepSeek(apiKey: string) {
  const models = builtinModels();
  return {
    model: models.getModel("deepseek", "deepseek-flash")!,
    apiKey,
    stream: models.streamSimple.bind(models),
  };
}

type Session = { owner: boolean; history: Message[]; active?: AbortController; expires: number };
type Provider = { model: AgentLoopConfig["model"]; apiKey?: string; stream: StreamFn };

function allowed(text: string) {
  return text.length > 0 && text.length <= 1500 &&
    !/sk-[\w-]{8,}|bearer\s+|密码|私钥|密钥|password|api[_ -]?key|token|<@|@全体成员|[\x00-\x08\x0b-\x1f]/i.test(text);
}

export function createChat(
  provider: Provider,
  send: (target: Target, id: string, text: string) => Promise<void>,
  groups: Set<string>,
  bindingPath?: string,
) {
  const sessions = new Map<string, Session>();
  const access = createAccess(bindingPath);
  const seen = new Set<string>();

  return async function chat(event: unknown) {
    const message = parseMessage(event);
    if (!message?.addressed || !event || typeof event !== "object") return;
    if ("quoted" in event && event.quoted) return;
    if ("attachments" in event && (!Array.isArray(event.attachments) || event.attachments.length)) return;
    const { target, messageId, text } = message;
    if (target.scene === "group" && !groups.has(target.groupId)) return;
    const command = text.trim();
    if (!/^\/(help|agree|stop)$|^\/ask(\s|$)/.test(command)) return;
    const id = JSON.stringify([target, messageId]);
    if (seen.has(id)) return;
    seen.add(id);
    const reply = (body: string) => send(target, messageId, body);
    const key = JSON.stringify([target, message.memberId]);
    const owner = access.isOwner(target);
    for (const [k, s] of sessions) {
      if (s.expires <= Date.now()) {
        s.active?.abort();
        sessions.delete(k);
      }
    }
    const session = sessions.get(key);
    if (command === "/stop" || (session && session.owner !== owner)) {
      session?.active?.abort();
      sessions.delete(key);
      return reply("已停止并清空本地上下文。");
    }
    if (command === "/help") return reply(notice);
    if (command === "/agree") {
      if (!session) sessions.set(key, { history: [], owner, expires: Date.now() + 900_000 });
      return reply("已同意。发送 /ask 问题，随时用 /stop 停止。");
    }
    if (!session) return reply(notice);
    const question = command.slice(4).trim();
    if (!allowed(question)) return reply("请发送不含敏感信息的简短纯文本。");
    if (session.active) return reply("上一个问题仍在处理中。");

    const controller = session.active = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
    const user = { role: "user" as const, content: question, timestamp: Date.now() };
    let result: Extract<Message, { role: "assistant" }> | undefined;
    try {
      try {
        const events = agentLoop([user],
          { messages: [{ role: "system", content: persona, timestamp: 0 }, ...structuredClone(session.history)], tools: [] },
          { model: provider.model, apiKey: provider.apiKey, maxTokens: 1024, convertToLlm: m => m },
          signal, provider.stream);
        const last = (await events.result()).at(-1);
        if (last?.role === "assistant" && last.stopReason === "stop") {
          result = last;
        }
      } catch {
        // 外部错误可能包含敏感正文。
      }
      if (sessions.get(key) !== session) return;
      const answer = result?.content.filter(c => c.type === "text").map(c => c.text).join("").trim();
      if (!result || !answer || signal.aborted || !allowed(answer) || access.isOwner(target) !== owner) {
        return reply(failure);
      }
      await reply(answer);
      const clean = { ...result, content: [{ type: "text" as const, text: answer }] };
      session.history = [...session.history, user, clean].slice(-4);
      session.expires = Date.now() + 900_000;
    } finally {
      session.active = undefined;
    }
  };
}
