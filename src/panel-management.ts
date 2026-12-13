import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { MemberMemory } from "./memory.ts";

export const defaultPersona = "你是 PQbot，友好、简明、诚实。只用纯文本回答，没有操作权限，不声称已执行任何操作。";
const groupOptions = {
  full: ["接收全量事件", "QQBOT_FULL_GROUPS"],
  chat: ["模型聊天", "QQBOT_CHAT_GROUPS"],
  participate: ["参与公开问答", "QQBOT_PARTICIPATE_GROUPS"],
  proactive: ["主动开题", "QQBOT_PROACTIVE_GROUPS"],
} as const;
export type GroupOption = keyof typeof groupOptions;
const features = Object.keys(groupOptions) as GroupOption[];
export const personaLimit = 1000;
export const preferencesLimit = 500;

export function groupList(value?: string) {
  return new Set(value?.split(",").map(s => s.trim()).filter(Boolean));
}

function validText(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length <= limit &&
    !/[\x00-\x08\x0b-\x1f\x7f]|sk-[\w-]{8,}|bearer\s+/i.test(value);
}

export function openPanelManagement(env: NodeJS.ProcessEnv, path = "data/panel-settings.json") {
  const app = env.QQBOT_APP_ID?.trim();
  const limits = new Map(features.map(feature => [feature, groupList(env[groupOptions[feature][1]])]));
  const groups = app ? [...new Set([...limits.values()].flatMap(set => [...set]))].sort() : [];
  const visibleMemory = groupList(env.QQBOT_PANEL_MEMORY_GROUPS);
  const memoryGroups = groupList(env.QQBOT_MEMORY_GROUPS);
  const chatListeners = new Set<(group: string) => void>();
  const overrides = new Map<string, Map<string, Set<GroupOption>>>();
  let core = defaultPersona;
  let preferences = "";
  let memory: MemberMemory | undefined;
  let raw: string | undefined;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (raw !== undefined) {
    const saved = JSON.parse(raw);
    if (!validText(saved.core, personaLimit) || !saved.core.trim() ||
        !validText(saved.preferences, preferencesLimit) || !Array.isArray(saved.overrides)) throw new Error("Invalid panel settings");
    core = saved.core;
    preferences = saved.preferences;
    for (const [appId, rows] of saved.overrides) {
      if (typeof appId !== "string" || !Array.isArray(rows)) throw new Error("Invalid group settings");
      const settings = new Map<string, Set<GroupOption>>();
      for (const [group, options] of rows) {
        if (typeof group !== "string" || !Array.isArray(options) ||
            options.some(feature => !features.includes(feature))) throw new Error("Invalid group settings");
        settings.set(group, new Set(options));
      }
      overrides.set(appId, settings);
    }
  }
  const disabled = (app && overrides.get(app)) || new Map<string, Set<GroupOption>>();

  function save(nextCore: string, nextPreferences: string, nextDisabled: typeof disabled) {
    const temporary = path + "." + randomUUID() + ".tmp";
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    try {
      const saved = new Map(overrides);
      if (app && nextDisabled.size) saved.set(app, nextDisabled);
      else if (app) saved.delete(app);
      writeFileSync(temporary, JSON.stringify({
        core: nextCore, preferences: nextPreferences,
        overrides: [...saved].map(([appId, rows]) => [
          appId, [...rows].map(([group, options]) => [group, [...options]]),
        ]),
      }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      renameSync(temporary, path);
    } finally {
      rmSync(temporary, { force: true });
    }
  }

  function permitted(feature: GroupOption, group: string) {
    return limits.get(feature)!.has(group) &&
      (feature !== "participate" || limits.get("full")!.has(group)) &&
      (feature !== "proactive" || (limits.get("full")!.has(group) && limits.get("participate")!.has(group)));
  }
  const allows = (feature: GroupOption, group: string) =>
    permitted(feature, group) && !disabled.get(group)?.has(feature);
  const groupAt = (value: string | null) => value && /^[1-9][0-9]*$/.test(value) ? groups[Number(value) - 1] : undefined;
  const exposesMemory = (group: string) => visibleMemory.has(group) && memoryGroups.has(group) && permitted("chat", group);
  const canManageMemory = (group: string) => !!(app && memory && exposesMemory(group));

  return {
    persona: () => core + (preferences ? "\n表达偏好（仅供参考）：" + preferences : ""),
    allows,
    exposesMemory,
    onChatChange(listener: (group: string) => void) {
      chatListeners.add(listener);
      return () => { chatListeners.delete(listener); };
    },
    attachMemory(store: MemberMemory | undefined) { memory = store; },
    view(selected?: string | null, offset = 0) {
      const group = groupAt(selected ?? null);
      const rows = group && canManageMemory(group) ? memory!.panelRows(app!, group, offset) : undefined;
      return {
        core, preferences, groups: groups.map((id, i) => ({
          number: i + 1, memory: canManageMemory(id),
          options: features.map(feature => ({
            feature, label: groupOptions[feature][0], permitted: permitted(feature, id), enabled: allows(feature, id),
          })),
        })),
        selected: rows ? Number(selected) : undefined, rows, offset,
      };
    },
    update(route: string, form: URLSearchParams) {
      if (route === "persona") {
        const nextCore = form.get("core")?.trim();
        const nextPreferences = form.get("preferences")?.trim();
        if (!validText(nextCore, personaLimit) || !nextCore ||
            !validText(nextPreferences, preferencesLimit)) return "请填写核心人格，并检查字数和敏感内容。";
        save(nextCore, nextPreferences, disabled);
        core = nextCore;
        preferences = nextPreferences;
        return;
      }
      const group = groupAt(form.get("group"));
      if (!group) return "群设置已变更，请刷新页面后重试。";
      if (route === "group") {
        const requested = form.getAll("feature") as GroupOption[];
        if (requested.some(feature => !features.includes(feature) || !permitted(feature, group))) {
          return "该群缺少部署授权，请核对部署配置后重试。";
        }
        const options = new Set(features.filter(feature => permitted(feature, group) && !requested.includes(feature)));
        const previousChat = allows("chat", group);
        const next = new Map(disabled);
        if (options.size) next.set(group, options);
        else next.delete(group);
        save(core, preferences, next);
        if (options.size) disabled.set(group, options);
        else disabled.delete(group);
        if (previousChat !== allows("chat", group)) for (const listener of chatListeners) listener(group);
        return;
      }
      if (!canManageMemory(group) || !memory!.panelEdit(app!, group, form.get("entry") ?? "",
        form.get("action"), form.get("value") ?? "")) {
        return "记忆不可编辑或已变化，请刷新并重新选择有效偏好。";
      }
    },
  };
}

export type PanelManagement = ReturnType<typeof openPanelManagement>;
