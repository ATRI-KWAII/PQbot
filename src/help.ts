import { createAccess, type Target } from "./owner.ts";

type Reply = { target: Target; replyTo: string; text: string; msgIdx?: string };

export const visionCommand = /^\/vision(?:\s|$)/;
export const visionUnavailable = "当前没有获准的视觉能力，无法解读图片内容。";

function nonBlank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function parseMessage(event: unknown) {
  if (!event || typeof event !== "object" || Array.isArray(event)) return;
  const {
    appId, scene, messageId, text, userId, groupId, memberId,
    mentionsBot, mentionsOthers, msgIdx, refMsgIdx, quoted,
  } = event as Record<string, unknown>;
  if (!nonBlank(appId) || !nonBlank(messageId) || !nonBlank(text)) return;
  if (quoted !== undefined && typeof quoted !== "boolean") return;
  if (refMsgIdx !== undefined && !nonBlank(refMsgIdx)) return;
  if (quoted && !refMsgIdx) return;

  if (scene === "private") {
    if (!nonBlank(userId) || groupId !== undefined || memberId !== undefined || refMsgIdx) return;
    const target: Target = { appId, scene, userId };
    return { target, messageId, text, addressed: true };
  }
  if (scene === "group") {
    if (!nonBlank(groupId) || !nonBlank(memberId) || userId !== undefined) return;
    if (typeof mentionsBot !== "boolean" || (msgIdx !== undefined && !nonBlank(msgIdx))) return;
    if (mentionsOthers !== undefined && typeof mentionsOthers !== "boolean") return;
    const target: Target = { appId, scene, groupId };
    return { target, messageId, text, memberId, addressed: mentionsBot && !mentionsOthers, msgIdx, refMsgIdx };
  }
}

export function createHelpHandler(
  send: (reply: Reply, redact?: boolean) => void,
  access = createAccess(),
  probe?: () => void,
) {
  const seen = new Set<string>();

  return function handle(event: unknown) {
    const message = parseMessage(event);
    if (!message || message.refMsgIdx) return "invalid-event";
    const { target, messageId, text, addressed } = message;

    // 群 @ 与普通群消息共享会话，重投时不按成员或提及方式另算一次。
    const key = JSON.stringify([target, messageId]);
    if (seen.has(key)) return "duplicate";
    seen.add(key);

    if (!addressed) return "not-mentioned";
    const command = text.trim();
    if (target.scene === "group" && visionCommand.test(command)) {
      send({ target, replyTo: messageId, text: visionUnavailable, msgIdx: message.msgIdx });
      return;
    }
    if (command === "/whoami") {
      send({ target, replyTo: messageId, text: access.identity(target) }, true);
      return;
    }
    if (command === "/probe" && probe) {
      const allowed = access.runProbe(target, probe);
      send({ target, replyTo: messageId, text: allowed ? "测试动作已执行" : "拒绝执行" }, true);
      return;
    }
    if (command !== "/help") return "not-help";
    send({ target, replyTo: messageId, text: "PQbot 帮助：私聊发送 /help，或在群里 @我并发送 /help。" });
  };
}
