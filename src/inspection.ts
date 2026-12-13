import { createHmac, randomBytes } from "node:crypto";
import type { createSlots } from "./slots.ts";

export const reasons = {
  mentioned: "明确提及机器人",
  private: "私聊请求",
  referenced: "明确引用",
  groupActivity: "收到群消息",
  updateCheck: "检查公开资料更新",
  notAddressed: "未单独提及机器人",
  unsupported: "消息类型或指令不支持",
  disabled: "会话未开放此能力",
  duplicate: "重复投递",
  consent: "缺少聊天授权",
  invalid: "输入未通过校验",
  control: "本地指令",
  clarify: "无法确定引用或追问对象",
  merged: "已合入同一批补充",
  cancelled: "任务已取消",
  expired: "授权或上下文已失效",
  timeout: "运行超时",
  unavailable: "未获得可用结果",
  bot: "来自机器人",
  excluded: "不符合接话条件",
  "stale-message": "消息已过期",
  "no-update": "没有可用的公开资料",
  "stale-update": "公开资料已过期",
  unrelated: "与已知公开话题无关",
  "proactive-off": "主动发言未启用",
  "before-start": "资料早于本次启动",
  cooldown: "群内发言冷却中",
  busy: "群内已有任务",
  "open-question": "公开问题匹配已核实话题",
  "new-update": "允许主动分享新资料",
};

export type Reason = keyof typeof reasons;
export type Outcome = "skipped" | "replied" | "notice" | "sendFailed";
type Tool = { kind: "search" | "attachment" | "other"; state: "ok" | "failed" | "cancelled"; ms: number };

export type Inspection = {
  id: number;
  at: number;
  group: string | null;
  trigger: Reason;
  reason: Reason;
  outcome: Outcome;
  ms: number;
  selected: { current: number; history: number; quote: boolean; summary: boolean; memory: boolean } | null;
  modelCalls: number;
  tokens: number | null;
  tools: Tool[];
};

export function createInspection(now = Date.now) {
  const key = randomBytes(32);
  const entries: Inspection[] = [];
  const lifetime = 15 * 60_000;
  let sequence = 0;
  let models: ReturnType<typeof createSlots> | undefined;
  let tools: ReturnType<typeof createSlots> | undefined;
  const prune = () => {
    const cutoff = now() - lifetime;
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i]!.at <= cutoff) entries.splice(i, 1);
    }
  };

  function start(app: string, group: string | undefined, trigger: Reason) {
    const at = now();
    const id = ++sequence;
    const alias = group === undefined ? null : createHmac("sha256", key)
      .update(JSON.stringify([app, group])).digest("hex").slice(0, 12);
    const entry: Inspection = {
      id, at, group: alias, trigger, reason: trigger, outcome: "skipped", ms: 0,
      selected: null, modelCalls: 0, tokens: 0, tools: [],
    };
    let reports = 0;
    let totalTokens = 0;
    return {
      selection(value: Inspection["selected"]) { entry.selected ??= value; },
      model() { entry.modelCalls++; },
      usage(total?: number) {
        // Pi uses an all-zero default when the provider omits usage.
        if (total !== undefined && Number.isSafeInteger(total) && total > 0) {
          reports++;
          totalTokens += total;
        }
      },
      async tool<T>(kind: Tool["kind"], signal: AbortSignal, run: () => Promise<T>, usable?: (value: T) => boolean) {
        const started = now();
        const record = (state: Tool["state"]) => {
          if (entry.tools.length < 32) entry.tools.push({ kind, state, ms: Math.max(0, now() - started) });
        };
        const cancel = () => record("cancelled");
        signal.addEventListener("abort", cancel, { once: true });
        try {
          const value = await run();
          if (!signal.aborted) record((usable?.(value) ?? true) ? "ok" : "failed");
          return value;
        } catch (error) {
          if (!signal.aborted) record("failed");
          throw error;
        } finally {
          signal.removeEventListener("abort", cancel);
        }
      },
      finish(outcome: Outcome, reason = trigger) {
        if (at + lifetime <= now()) return;
        prune();
        const tokens = reports === entry.modelCalls ? totalTokens : null;
        entries.push({ ...entry, outcome, reason, tokens, ms: Math.max(0, now() - at), tools: [...entry.tools] });
        if (entries.length > 256) entries.shift();
      },
    };
  }

  return {
    start,
    observe(model?: ReturnType<typeof createSlots>, tool?: ReturnType<typeof createSlots>) {
      if (model) models = model;
      if (tool) tools = tool;
    },
    read() {
      prune();
      return {
        concurrency: { model: models?.stats() ?? null, tool: tools?.stats() ?? null },
        entries: entries.toSorted((a, b) => b.at - a.at || b.id - a.id),
      };
    },
  };
}

export type InspectionStore = ReturnType<typeof createInspection>;
