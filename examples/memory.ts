import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFauxCore, fauxAssistantMessage, type Message } from "@earendil-works/pi-ai";
import { createChat } from "../src/chat.ts";
import { openMemberMemory, type MemberMemory } from "../src/memory.ts";
import type { Target } from "../src/owner.ts";

export const member = {
  appId: "demo", scene: "group", groupId: "room", memberId: "member-a",
  nickname: "小蓝", mentionsBot: true,
};

export function memoryReplay(options: Omit<NonNullable<Parameters<typeof createChat>[4]>, "memory"> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pqbot-memory-"));
  const path = join(dir, "test.sqlite");
  const binding = join(dir, "owner.json");
  const bind = (userId: string) => writeFileSync(binding, JSON.stringify({ appId: "demo", userId }));
  bind("user-a");
  const faux = createFauxCore({});
  const sent: { target: Target; id: string; text: string }[] = [];
  const inputs: Message[][] = [];
  let memory: MemberMemory;
  function start() {
    memory = openMemberMemory(path, new Set(["room", "other"]));
    return createChat({
      model: faux.getModel(),
      stream(model, context, options) {
        inputs.push(structuredClone(context.messages));
        return faux.streamSimple(model, context, options);
      },
    }, async (target, id, text) => {
      sent.push({ target, id, text });
      return "answer-" + id;
    },
    new Set(["room", "other", "chat-only"]), binding, { mergeMs: 0, ...options, memory });
  }
  let chat = start();
  let id = 0;
  const send = async (text: string, sender: object = member, messageId = String(++id)) => {
    const before = sent.length;
    await chat({ ...sender, messageId, text });
    return sent[before]?.text;
  };
  return {
    faux, sent, inputs, send, bind,
    restart() { memory.close(); chat = start(); },
    close() { memory.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}

if (import.meta.main) {
  // 只打开新建的临时库，忽略部署配置。第二轮回答取决于 Pi 实际发给合成模型的内容。
  const { send, sent, faux, restart, close } = memoryReplay();
  try {
    faux.setResponses([
      fauxAssistantMessage("收到"),
      context => fauxAssistantMessage(JSON.stringify(context.messages).includes("绿茶") ? "推荐绿茶" : "未知"),
    ]);
    await send("/agree");
    await send("/memory on", member, "on");
    await send("/ask 我喜欢喝绿茶。", member, "original");
    await send("/memory show", { ...member, memberId: "member-b" }, "namesake");
    const namesake = sent.at(-1);
    restart();
    await send("/agree");
    await send("/ask 推荐一杯饮品", member, "recommendation");
    const afterRestart = sent.at(-1);
    await send("/memory set 饮品 红茶", member, "change");
    await send("/memory show", member, "corrected");
    const afterCorrection = sent.at(-1);
    await send("/memory delete");
    restart();
    await send("/agree");
    const count = sent.length;
    await send("/memory on", member, "on");
    await send("/ask 我喜欢喝绿茶。", member, "original");
    await send("/memory set 饮品 红茶", member, "change");
    const replayedReplies = sent.length - count;
    await send("/memory show", member, "deleted");
    console.log(JSON.stringify({ namesake, afterRestart, afterCorrection, replayedReplies, afterDeletion: sent.at(-1) }, null, 2));
  } finally {
    close();
  }
}
