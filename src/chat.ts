import { setTimeout as delay } from "node:timers/promises";
import { runAgentLoop, type AgentLoopConfig, type AgentTool, type StreamFn } from "@earendil-works/pi-agent-core";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import type { Message } from "@earendil-works/pi-ai";
import { parseMessage } from "./help.ts";
import { groupHistory, selectGroupTurns, type Turn } from "./attention.ts";
import { createAccess, type Target } from "./owner.ts";
import { createSlots } from "./slots.ts";

const persona = "你是 PQbot，友好、简明、诚实。只用纯文本回答，没有操作权限，不声称已执行任何操作。";
const notice = "发送 /agree 同意把本会话自己的 /ask 问题和至多两轮相关问答交给 DeepSeek 生成回复。群内可引用自己在本群 15 分钟内的问答。请勿提交隐私或密钥。/cancel 取消当前任务。/stop 撤回并清空本地上下文，已发送的数据无法撤回。";
const failure = "未能生成可用回复，请稍后重试。";
const clarify = "请补充原问题，或引用自己在本群的提问。";
const lifetime = 15 * 60_000;

export function deepSeek(apiKey: string) {
  const models = builtinModels();
  return {
    model: models.getModel("deepseek", "deepseek-flash")!,
    apiKey,
    stream: models.streamSimple.bind(models),
  };
}

type Session = {
  scene: Target["scene"];
  owner: boolean;
  history: Turn[];
  pending: Set<AbortController>;
  expires: number;
};
type Batch = {
  session: Session;
  question: string;
  indices: string[];
  refMsgIdx?: string;
  signal: AbortSignal;
  sealed: boolean;
  done: Promise<void>;
};
type Provider = { model: AgentLoopConfig["model"]; apiKey?: string; stream: StreamFn };
type ChatOptions = {
  modelLimit?: number;
  toolLimit?: number;
  maxTurns?: number;
  mergeMs?: number;
  timeoutMs?: number;
  now?: () => number;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  tools?: readonly AgentTool[];
};

function allowed(text: string) {
  return text.length > 0 && text.length <= 1500 &&
    !/sk-[\w-]{8,}|bearer\s+|密码|私钥|密钥|password|api[_ -]?key|token|<@|@全体成员|[\x00-\x08\x0b-\x1f]/i.test(text);
}

function discardExpired({ scene, history }: Session, now: number) {
  if (scene !== "group") return;
  while (history[0] && history[0].question.timestamp + lifetime <= now) history.shift();
}

export function createChat(
  provider: Provider,
  send: (target: Target, id: string, text: string, msgIdx?: string) => Promise<string | void>,
  groups: Set<string>,
  bindingPath?: string,
  {
    modelLimit = 2, toolLimit = 2, maxTurns = 4, mergeMs = 300, timeoutMs = 60_000,
    now = Date.now, wait = (ms, signal) => delay(ms, undefined, { signal }), tools = [],
  }: ChatOptions = {},
) {
  const sessions = new Map<string, Session>();
  const tails = new Map<string, Batch>();
  const access = createAccess(bindingPath);
  const seen = new Set<string>();
  const modelSlot = createSlots(modelLimit);
  const toolSlot = createSlots(toolLimit);
  const usage = { modelCalls: 0, toolCalls: 0, totalTokens: 0 };

  function removeSession(key: string, session: Session) {
    sessions.delete(key);
    for (const controller of session.pending) controller.abort();
  }

  async function chat(event: unknown) {
    const message = parseMessage(event);
    if (!message?.addressed || !event || typeof event !== "object") return;
    if ("attachments" in event && (!Array.isArray(event.attachments) || event.attachments.length)) return;
    const { target, messageId, text, refMsgIdx, msgIdx } = message;
    if (target.scene === "group" && !groups.has(target.groupId)) return;
    const command = text.trim();
    if (!/^\/(help|agree|cancel|stop|stats)$|^\/ask(\s|$)/.test(command)) return;
    if (refMsgIdx && !command.startsWith("/ask")) return;
    const id = JSON.stringify([target, messageId]);
    if (seen.has(id)) return;
    seen.add(id);
    const reply = (body: string) => send(target, messageId, body, msgIdx);
    const conversation = JSON.stringify(target);
    const key = JSON.stringify([conversation, message.memberId]);
    const owner = access.isOwner(target);
    const received = now();
    for (const [k, s] of sessions) {
      if (s.expires <= received) removeSession(k, s);
      else discardExpired(s, received);
    }
    const session = sessions.get(key);
    if (command === "/stop" || (session && session.owner !== owner)) {
      if (session) removeSession(key, session);
      return reply("已停止并清空本地上下文。");
    }
    if (command === "/help") return reply(notice);
    if (command === "/cancel") {
      const pending = session && [...session.pending].find(item => !item.signal.aborted);
      if (!pending) return reply("当前没有待取消的任务。");
      pending.abort();
      return reply("已取消当前任务。");
    }
    if (command === "/stats") {
      if (!owner) return;
      return reply(`本进程累计：模型调用 ${usage.modelCalls}，工具调用 ${usage.toolCalls}，已报告 Token ${usage.totalTokens}。`);
    }
    if (command === "/agree") {
      if (!session) sessions.set(key, {
        scene: target.scene, history: [], owner, pending: new Set(), expires: received + lifetime,
      });
      return reply("已同意。发送 /ask 问题，随时用 /stop 停止。");
    }
    if (!session) return reply(notice);
    const question = command.slice(4).trim();
    if (!allowed(question)) return reply("请发送不含敏感信息的简短纯文本。");
    const previous = tails.get(conversation);
    const index = msgIdx ?? messageId;
    if (previous && previous.session === session && previous.refMsgIdx === refMsgIdx &&
        !previous.sealed && !previous.signal.aborted) {
      const combined = previous.question + "\n" + question;
      if (allowed(combined)) {
        previous.question = combined;
        previous.indices.push(index);
        return previous.done;
      }
    }
    if (previous) previous.sealed = true;
    const controller = new AbortController();
    session.pending.add(controller);
    const batch: Batch = {
      session, question, indices: [index], refMsgIdx, signal: controller.signal, sealed: mergeMs === 0, done: schedule(),
    };
    tails.set(conversation, batch);
    return batch.done;

    async function schedule() {
      const ready = mergeMs === 0 ? undefined : wait(mergeMs, controller.signal)
        .catch(() => {})
        .then(() => { batch.sealed = true; });
      try {
        await Promise.all([ready, previous?.done.catch(() => {})]);
        if (!controller.signal.aborted) await run(batch.session, batch.question, controller.signal);
      } finally {
        batch.session.pending.delete(controller);
        if (tails.get(conversation) === batch) tails.delete(conversation);
      }
    }

    async function run(current: Session, content: string, cancelled: AbortSignal) {
      const authorized = () => sessions.get(key) === current && current.expires > now() && access.isOwner(target) === owner;
      if (!authorized()) return;
      // 同群排队和等待模型名额都可能跨过原文的保留期限。
      discardExpired(current, now());
      const selected = target.scene === "group"
        ? selectGroupTurns(current.history, content, now(), refMsgIdx)
        : current.history;
      if (!selected) return reply(clarify);
      const validUntil = target.scene === "group" && selected[0] ? selected[0].question.timestamp + lifetime : Infinity;
      const history = target.scene === "group"
        ? groupHistory(selected, persona, content, refMsgIdx)
        : selected.flatMap(turn => [turn.question, turn.answer]);
      const deadline = new AbortController();
      const signal = AbortSignal.any([cancelled, deadline.signal]);
      const timer = new AbortController();
      void wait(timeoutMs, timer.signal).then(() => deadline.abort(), () => {});
      const user = { role: "user" as const, content, timestamp: received };
      const ownerPriority = () => owner && access.isOwner(target);
      function checkAccess() {
        if (!authorized() || now() >= validUntil) throw new Error("会话授权已变更或上下文已过期");
      }
      const runTools = tools.map((tool): AgentTool => ({
        ...tool,
        execute: (id, params, _, update) => toolSlot(ownerPriority, signal, async () => {
          checkAccess();
          usage.toolCalls++;
          return tool.execute(id, params, signal, update);
        }),
      }));
      let turns = 0;
      let result: Extract<Message, { role: "assistant" }> | undefined;
      try {
        const messages = await runAgentLoop([user], {
          messages: [{ role: "system", content: persona, timestamp: 0 }, ...structuredClone(history)],
          tools: runTools,
        }, { model: provider.model, apiKey: provider.apiKey, maxTokens: 1024, convertToLlm: m => m },
        () => {}, signal, (model, context, options) => {
          if (++turns > maxTurns) throw new Error("已达到 Run 的模型调用上限");
          return modelSlot(ownerPriority, signal, async () => {
            checkAccess();
            usage.modelCalls++;
            const stream = await provider.stream(model, context, options);
            usage.totalTokens += (await stream.result()).usage.totalTokens;
            return stream;
          });
        });
        const last = messages.at(-1);
        if (last?.role === "assistant" && last.stopReason === "stop") result = last;
      } catch {
        // 外部错误可能包含敏感正文。
      } finally {
        timer.abort();
      }
      if (cancelled.aborted || !authorized()) return;
      if (now() >= validUntil) return reply(clarify);
      const answer = result?.content.filter(c => c.type === "text").map(c => c.text).join("").trim();
      if (!result || !answer || signal.aborted || !allowed(answer)) return reply(failure);
      const answerIndex = await reply(answer);
      const clean: Turn["answer"] = { ...result, content: [{ type: "text", text: answer }] };
      current.history.push({
        messageId, indices: batch.indices, answerIndex: answerIndex || undefined,
        rootId: selected.at(-1)?.rootId ?? messageId, question: user, answer: clean,
      });
      current.history = current.history.slice(target.scene === "group" ? -32 : -2);
      current.expires = now() + lifetime;
    }
  }

  return chat;
}
