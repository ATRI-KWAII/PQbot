import type { InspectionStore, Reason } from "./inspection.ts";
import { createSlots } from "./slots.ts";
import { createOperations } from "./operations.ts";
import { webSearch } from "./search.ts";
import { createParticipation } from "./participation.ts";
import { createChat, deepSeek } from "./chat.ts";
import { verifyVision } from "./vision.ts";
import type { AttachmentPolicy } from "./attachments.ts";
import { QQBot, type QQBotInboundMessage } from "@tencent-connect/qqbot-nodejs";
import { createHelpHandler, visionCommand } from "./help.ts";
import type { MemberMemory } from "./memory.ts";
import { groupList, openPanelManagement, type GroupOption, type PanelManagement } from "./panel-management.ts";

function toEvent(appId: string, msg: QQBotInboundMessage, groups: Pick<ReadonlySet<string>, "has">) {
  if (typeof msg.content !== "string" || msg.author.isBot) return;
  if (msg.attachments != null && !Array.isArray(msg.attachments)) return;
  if (msg.attachments?.length && (msg.kind !== "group" || msg.refMsgIdx != null || msg.msgType === 103)) return;
  const common = {
    appId, messageId: msg.messageId, text: msg.content,
    quoted: msg.msgType === 103 || msg.refMsgIdx != null,
  };
  if (msg.kind === "c2c") return { ...common, scene: "private", userId: msg.author.id };
  if (msg.kind !== "group" || !msg.groupOpenid) return;
  const at = msg.rawEventType === "GROUP_AT_MESSAGE_CREATE";
  if (!at && !groups.has(msg.groupOpenid)) return;
  const mentions = msg.mentions ?? [];
  if (!Array.isArray(mentions)) return;
  const self = mentions.find(m => m?.is_you === true);
  // 全量事件可能在正文保留提及。只有 SDK 确认是本机器人的前缀才可移除。
  const prefix = typeof self?.member_openid === "string" && `<@${self.member_openid}>`;
  const text = msg.content.trimStart();
  return {
    ...common, scene: "group", groupId: msg.groupOpenid, memberId: msg.author.id,
    attachments: msg.attachments ?? [], msgIdx: msg.msgIdx, refMsgIdx: msg.refMsgIdx,
    text: prefix && text.startsWith(prefix) ? text.slice(prefix.length) : text,
    mentionsBot: at || !!self,
    mentionsOthers: mentions.some(m => m?.is_you !== true || m.scope === "all"),
  };
}

export async function runQQ(
  env: NodeJS.ProcessEnv,
  log: (status: string) => void,
  signal?: AbortSignal,
  endpoints?: { baseUrl: string; tokenBaseUrl: string; visionBaseUrl?: string; download?: AttachmentPolicy["download"] },
  provider?: Parameters<typeof createChat>[0],
  observeConnection?: (read: () => boolean) => void,
  inspection?: InspectionStore,
  management?: PanelManagement,
) {
  const appId = env.QQBOT_APP_ID?.trim();
  const appSecret = env.QQBOT_APP_SECRET?.trim();
  if (!appId || !appSecret) {
    if (!appId) log("缺少 QQBOT_APP_ID");
    if (!appSecret) log("缺少 QQBOT_APP_SECRET");
    return false;
  }
  const effective = (feature: GroupOption, configured: Set<string>) => ({
    has: (group: string) => configured.has(group) && (!management || management.allows(feature, group)),
  });
  const groups = effective("full", groupList(env.QQBOT_FULL_GROUPS));
  const key = env.DEEPSEEK_API_KEY?.trim();
  const path = env.QQBOT_MEMORY_DB?.trim();
  let memory: MemberMemory | undefined;
  if ((provider || key) && path) {
    try {
      const { openMemberMemory } = await import("./memory.ts");
      memory = openMemberMemory(path, groupList(env.QQBOT_MEMORY_GROUPS));
    } catch {
      log("无法打开成员记忆库，请检查 QQBOT_MEMORY_DB 和目录权限。");
      return false;
    }
  }
  let poll: NodeJS.Timeout | undefined;
  let unsubscribe: (() => void) | undefined;
  const finished = new AbortController();
  const shutdown = signal ? AbortSignal.any([signal, finished.signal]) : finished.signal;
  try {
    const { visionBaseUrl, download, ...qqEndpoints } = endpoints ?? {};
    const bot = new QQBot({ appId, appSecret, ...qqEndpoints, intents: 1 << 25 });
    const send: Parameters<typeof createChat>[1] = async (target, replyTo, text, msgIdx) => {
      if (target.scene === "private") {
        await bot.sendText({ scope: "c2c", targetId: target.userId, msgId: replyTo }, text);
        return;
      }
      const sent = await bot.send({
        target: { scope: "group", targetId: target.groupId, msgId: replyTo }, content: text,
        messageReference: msgIdx ? { message_id: msgIdx } : undefined,
      });
      return sent.ext_info?.ref_idx;
    };
    const failed = () => log("回复失败");
    const handle = createHelpHandler(({ target, replyTo, text, msgIdx }) => {
      const entry = inspection?.start(appId, target.scene === "group" ? target.groupId : undefined,
        target.scene === "group" ? "mentioned" : "private");
      void send(target, replyTo, text, msgIdx).then(
        () => entry?.finish("notice", "control"),
        () => { entry?.finish("sendFailed", "control"); failed(); },
      );
    });
    const authorized = groupList(env.QQBOT_CHAT_GROUPS);
    const enabledChat = effective("chat", authorized);
    const model = provider ?? (key ? deepSeek(key) : undefined);
    const attachments = {
      groups: groupList(env.QQBOT_ATTACHMENT_GROUPS),
      hosts: groupList(env.QQBOT_ATTACHMENT_HOSTS?.toLowerCase()), download,
    };
    const visionGroups = new Set([...groupList(env.QQBOT_VISION_GROUPS)]
      .filter(group => authorized.has(group) && attachments.groups.has(group)));
    const vision = model && attachments.hosts.size && visionGroups.size
      ? await verifyVision(env.QQBOT_VISION_MODEL?.trim() ?? "", env.QQBOT_VISION_API_KEY?.trim() ?? "",
        visionGroups, signal, visionBaseUrl)
      : undefined;
    if (visionGroups.size) log(vision ? "视觉自检通过" : "视觉未启用，请检查配置、授权和模型能力");
    const endpoint = env.QQBOT_SEARCH_URL?.trim();
    const search = endpoint ? { lookup: webSearch(endpoint), groups: groupList(env.QQBOT_SEARCH_GROUPS) } : undefined;
    const toolSlot = createSlots(2);
    if (env.QQBOT_OWNER_FILE && env.QQBOT_OPS_FILE) inspection?.observe(undefined, toolSlot);
    const operations = env.QQBOT_OWNER_FILE && env.QQBOT_OPS_FILE &&
      createOperations(appId, env.QQBOT_OWNER_FILE, env.QQBOT_OPS_FILE, send, signal, 30_000, toolSlot);
    const chat = model ? createChat(model, send, enabledChat, env.QQBOT_OWNER_FILE, {
      shutdown, memory, search, toolSlot, attachments, vision, inspection,
      persona: management?.persona,
      exposesMemory: management?.exposesMemory,
      onGroupChatChange: listener => { unsubscribe = management?.onChatChange(listener); },
    }) : undefined;
    management?.attachMemory(memory);
    const pending = new Map<string, number>();
    const file = env.QQBOT_UPDATES_FILE?.trim();
    const participation = file && createParticipation({
      appId, path: file, full: groups, log, inspection,
      participate: effective("participate", groupList(env.QQBOT_PARTICIPATE_GROUPS)),
      proactive: effective("proactive", groupList(env.QQBOT_PROACTIVE_GROUPS)),
      busy: group => pending.has(group),
      send: (groupId, body, replyTo, index) => replyTo
        ? send({ scene: "group", appId, groupId }, replyTo, body, index)
        : bot.sendText({ scope: "group", targetId: groupId }, body),
    });
    bot.on("ready", () => {
      log("QQ 已连接");
      if (participation && !poll) {
        participation.refresh();
        poll = setInterval(participation.refresh, 5000);
      }
    });
    bot.on("resumed", () => log("QQ 已恢复"));
    bot.on("error", () => log("QQ 连接异常，请检查网络及认证配置"));
    bot.on("message", (_, msg) => {
      if (typeof msg.content === "string" && /^\/ops(\s|$)/.test(msg.content.trim())) {
        if (operations) void operations(msg).catch(failed);
        return;
      }
      if (participation && msg.kind === "group" && msg.groupOpenid &&
          msg.rawEventType === "GROUP_MESSAGE_CREATE" && Array.isArray(msg.mentions ?? []) &&
          !msg.mentions?.some(m => m?.is_you === true)) {
        participation.receive(msg.groupOpenid, msg);
        return;
      }
      const event = toEvent(appId, msg, groups);
      // 全量事件可能早于同一条 @ 到达。只让明确请求占用去重记录。
      if (!event) return;
      const group = "groupId" in event ? event.groupId : undefined;
      const skip = (reason: Reason) => inspection?.start(appId, group,
        group ? reason === "notAddressed" ? "groupActivity" : event.quoted ? "referenced" : "mentioned" : "private").finish("skipped", reason);
      if ("mentionsBot" in event && (!event.mentionsBot || event.mentionsOthers)) return skip("notAddressed");
      if (chat && (!group || enabledChat.has(group))) {
        if (msg.msgType != null && msg.msgType !== 0 && msg.msgType !== 103) return skip("unsupported");
        if (group) pending.set(group, (pending.get(group) ?? 0) + 1);
        void chat(event).catch(failed).finally(() => {
          if (!group) return;
          const count = pending.get(group)! - 1;
          if (count) pending.set(group, count);
          else pending.delete(group);
        });
      } else if (!event.quoted && (msg.msgType == null || msg.msgType === 0)) {
        // 未启用模型或未获群授权时，明确的看图请求只回本地限制。
        const command = event.text.trim();
        if ((!msg.attachments?.length && command === "/help") || ("groupId" in event && visionCommand.test(command))) {
          const result = handle(event);
          if (result) skip(result === "duplicate" ? "duplicate" : "unsupported");
        } else skip("disabled");
      } else skip("disabled");
    });
    observeConnection?.(() => bot.connectionState === "connected");
    await bot.start(signal);
    return true;
  } catch {
    log("QQ 认证或连接失败，请检查 QQBOT_APP_ID、QQBOT_APP_SECRET 和网络");
    return false;
  } finally {
    finished.abort();
    clearInterval(poll);
    observeConnection?.(() => false);
    unsubscribe?.();
    management?.attachMemory(undefined);
    memory?.close();
  }
}

if (import.meta.main) {
  try {
    const management = openPanelManagement(process.env);
    if (!await runQQ(process.env, console.error, undefined, undefined, undefined, undefined, undefined, management)) process.exitCode = 1;
  } catch {
    console.error("无法启动，请检查本地管理配置。");
    process.exitCode = 1;
  }
}
