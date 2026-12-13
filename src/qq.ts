import { createChat, deepSeek } from "./chat.ts";
import { QQBot, type QQBotInboundMessage } from "@tencent-connect/qqbot-nodejs";
import { createHelpHandler } from "./help.ts";

function toEvent(appId: string, msg: QQBotInboundMessage, groups: Set<string>) {
  const common = {
    appId, messageId: msg.messageId, text: msg.content,
    quoted: msg.msgType === 103 || msg.refMsgIdx != null,
    attachments: msg.attachments ?? [],
  };
  if (msg.kind === "c2c") return { ...common, scene: "private", userId: msg.author.id };
  if (msg.kind !== "group" || !msg.groupOpenid || msg.author.isBot) return;
  const at = msg.rawEventType === "GROUP_AT_MESSAGE_CREATE";
  if (!at && !groups.has(msg.groupOpenid)) return;
  return {
    ...common, scene: "group", groupId: msg.groupOpenid, memberId: msg.author.id,
    mentionsBot: at || Array.isArray(msg.mentions) && msg.mentions.some(m => m?.is_you === true) === true,
  };
}

export async function runQQ(
  env: NodeJS.ProcessEnv,
  log: (status: string) => void,
  signal?: AbortSignal,
  endpoints?: { baseUrl: string; tokenBaseUrl: string },
) {
  const appId = env.QQBOT_APP_ID?.trim();
  const appSecret = env.QQBOT_APP_SECRET?.trim();
  if (!appId || !appSecret) {
    if (!appId) log("缺少 QQBOT_APP_ID");
    if (!appSecret) log("缺少 QQBOT_APP_SECRET");
    return false;
  }
  const groups = new Set(env.QQBOT_FULL_GROUPS?.split(",").map(s => s.trim()).filter(Boolean));
  try {
    const bot = new QQBot({ appId, appSecret, ...endpoints, intents: 1 << 25 });
    const send: Parameters<typeof createChat>[1] = async (target, replyTo, text) => {
      const peer = target.scene === "private"
        ? { scope: "c2c" as const, targetId: target.userId }
        : { scope: "group" as const, targetId: target.groupId };
      await bot.sendText({ ...peer, msgId: replyTo }, text);
    };
    const failed = () => log("回复失败");
    const handle = createHelpHandler(({target, replyTo, text}) => {
      void send(target, replyTo, text).catch(failed);
    });
    const authorized = new Set(env.QQBOT_CHAT_GROUPS?.split(",").map(s => s.trim()).filter(Boolean));
    const key = env.DEEPSEEK_API_KEY?.trim();
    const chat = key ? createChat(deepSeek(key), send, authorized, env.QQBOT_OWNER_FILE) : undefined;
    bot.on("ready", () => log("QQ 已连接"));
    bot.on("resumed", () => log("QQ 已恢复"));
    bot.on("error", () => log("QQ 连接异常，请检查网络及认证配置"));
    bot.on("message", (_, msg) => {
      const event = toEvent(appId, msg, groups);
      // 全量事件可能早于同一条 @ 到达。只让明确请求占用去重记录。
      if (typeof event?.text !== "string" || event.quoted || event.attachments.length) return;
      if ("mentionsBot" in event && !event.mentionsBot) return;
      if (chat && (!("groupId" in event) || authorized.has(event.groupId!))) {
        if (!msg.author.isBot && (msg.msgType == null || msg.msgType === 0)) void chat(event).catch(failed);
      } else if (event.text.trim() === "/help") handle(event);
    });
    await bot.start(signal);
    return true;
  } catch {
    log("QQ 认证或连接失败，请检查 QQBOT_APP_ID、QQBOT_APP_SECRET 和网络");
    return false;
  }
}

if (import.meta.main && !await runQQ(process.env, console.error)) process.exitCode = 1;
