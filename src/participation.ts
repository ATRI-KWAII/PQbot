import type { InspectionStore, Reason } from "./inspection.ts";
import { readFileSync } from "node:fs";
import type { QQBotInboundMessage } from "@tencent-connect/qqbot-nodejs";

const lifetime = 15 * 60_000;
const cooldown = 60_000;

type Update = {
  groupId: string;
  topic: string;
  news: string;
  source: string;
  publishedAt: number;
  announce: boolean;
};

function clean(value: unknown, min: number, max: number): value is string {
  return typeof value === "string" && value.trim() === value && value.length >= min && value.length <= max &&
    !/[@<>\p{C}]|sk-[\w-]{8,}|bearer\s+|密码|私钥|密钥|password|api[_ -]?key|token/iu.test(value);
}

// 只从部署者维护的文件读取可公开的事实。每群一条，替换文件即可撤下旧信息。
function readUpdates(raw: string, appId: string) {
  const data = JSON.parse(raw.replace(/^\uFEFF/, ""));
  if (data.appId !== appId || !Array.isArray(data.updates)) throw new Error();
  const updates = new Map<string, Update>();
  for (const item of data.updates) {
    const { groupId, topic, news, source, publishedAt, announce } = item;
    if (typeof groupId !== "string" || !groupId.trim() || updates.has(groupId) ||
        !clean(topic, 2, 40) || normalize(topic).length < 2 ||
        !clean(news, 4, 300) || normalize(news).length < 4 || !clean(source, 2, 100) || !normalize(source) ||
        typeof announce !== "boolean" || !Number.isSafeInteger(publishedAt)) throw new Error();
    updates.set(groupId, { groupId, topic, news, source, publishedAt, announce });
  }
  return updates;
}

function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[\p{P}\s]/gu, "");
}

type Incoming = Pick<QQBotInboundMessage, "author" | "messageId" | "timestamp" | "content" |
  "msgType" | "refMsgIdx" | "mentions" | "attachments" | "msgIdx" | "msgElements">;

type Options = {
  appId: string;
  path: string;
  full: Pick<ReadonlySet<string>, "has">;
  participate: Pick<ReadonlySet<string>, "has">;
  proactive: Pick<ReadonlySet<string>, "has">;
  send: (group: string, body: string, replyTo?: string, index?: string) => Promise<unknown>;
  log: (reason: string) => void;
  now?: () => number;
  inspection?: InspectionStore;
  busy?: (group: string) => boolean;
};

export function createParticipation({
  appId, path, full, participate, proactive, send, log, now = Date.now, busy, inspection,
}: Options) {
  const started = now();
  let updates = new Map<string, Update>();
  const rooms = new Map<string, { until: number; seen: Map<string, number> }>();
  const reason = (code: string) => log("participation/" + code);

  function consider(group: string, message?: Incoming) {
    if (!full.has(group) || !participate.has(group)) return;
    const trigger = message ? "open-question" : "new-update";
    const entry = inspection?.start(appId, group, message ? "groupActivity" : "updateCheck");
    const skip = (code: Reason) => {
      reason(code);
      entry?.finish("skipped", code);
    };
    const time = now();
    if (message) {
      if (message.author.isBot) return skip("bot");
      if (typeof message.author.id !== "string" || !message.author.id.trim() ||
          typeof message.messageId !== "string" || !message.messageId.trim() || typeof message.content !== "string" ||
          (message.msgIdx != null && typeof message.msgIdx !== "string") ||
          (message.msgType != null && message.msgType !== 0) || message.refMsgIdx != null ||
          [message.msgElements, message.mentions, message.attachments].some(a => a != null && (!Array.isArray(a) || a.length)) ||
          !clean(message.content.trim(), 3, 150)) return skip("excluded");
      const age = typeof message.timestamp === "string" ? time - Date.parse(message.timestamp) : NaN;
      if (!(age >= 0 && age < 30_000)) return skip("stale-message");
    }
    const update = updates.get(group);
    if (!update) return skip("no-update");
    const { publishedAt, topic, news, source } = update;
    if (publishedAt > time || time - publishedAt >= lifetime) return skip("stale-update");
    if (message) {
      // 限定公开提问的句首和话题，避免把人名、斜杠命令或相邻对话当成请求。
      const text = message.content.trim();
      if (!/^(?:大家|请问大家|有人知道|有谁知道|请问群里).+[?？]$/u.test(text) ||
          !normalize(text).includes(normalize(topic))) return skip("unrelated");
    } else {
      if (!update.announce || !proactive.has(group)) return skip("proactive-off");
      if (publishedAt <= started) return skip("before-start");
    }

    const room = rooms.get(group) ?? { until: 0, seen: new Map<string, number>() };
    rooms.set(group, room);
    for (const [key, expiry] of room.seen) if (expiry <= time) room.seen.delete(key);
    const keys = ["news:" + normalize(news), "topic:" + normalize(topic)];
    if (message) keys.push("id:" + message.messageId);
    if (keys.some(key => room.seen.has(key))) return skip("duplicate");
    if (room.until > time) return skip("cooldown");
    if (busy?.(group)) return skip("busy");
    // 在异步出口前占位，避免并发投递和发送结果不明时重复发言。
    room.until = time + cooldown;
    for (const key of keys) room.seen.set(key, time + lifetime);
    reason(trigger);
    void send(group, topic + "：" + news + "（来源：" + source + "）", message?.messageId, message?.msgIdx)
      .then(() => entry?.finish("replied", trigger), () => {
        entry?.finish("sendFailed", trigger);
        reason("send-failed");
      });
  }

  let invalid = false;
  function refresh() {
    const previous = updates;
    try {
      updates = readUpdates(readFileSync(path, "utf8"), appId);
      invalid = false;
    } catch {
      updates.clear();
      if (!invalid) reason("invalid-file");
      invalid = true;
      return;
    }
    for (const update of updates.values()) {
      const old = previous.get(update.groupId);
      if (update.announce && (!old?.announce || old.publishedAt !== update.publishedAt)) {
        consider(update.groupId);
      }
    }
  }

  return { refresh, receive: (group: string, message: Incoming) => consider(group, message) };
}
