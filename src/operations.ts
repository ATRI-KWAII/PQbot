import { fork } from "node:child_process";
import { readFileSync } from "node:fs";
import { createSlots } from "./slots.ts";
import { isAbsolute, resolve } from "node:path";
import type { QQBotInboundMessage } from "@tencent-connect/qqbot-nodejs";
import { createAccess, type Target } from "./owner.ts";

export type Request = {
  appId: string;
  raw: QQBotInboundMessage["raw"];
  binding: string;
  config: string;
  expires: number;
};

const fields = new Set(["id", "author", "content", "timestamp", "message_type", "attachments", "msg_elements", "message_scene"]);
const empty = (value: unknown) => value === undefined || (Array.isArray(value) && !value.length);

// Only an original plain C2C event may authorize work. Reject unknown envelopes.
export function authorize({ appId, raw, binding }: Request) {
  const userId = raw.author.user_openid;
  if (typeof userId !== "string" || typeof raw.id !== "string" || !raw.id.trim() ||
      typeof raw.content !== "string" || Object.keys(raw).some(k => !fields.has(k)) ||
      raw.author.bot || raw.author.is_bot || raw.author.member_openid != null ||
      (raw.message_type !== undefined && raw.message_type !== 0) ||
      !empty(raw.attachments) || !empty(raw.msg_elements)) return;
  if (raw.message_scene !== undefined) {
    const scene = raw.message_scene;
    if (!scene || typeof scene !== "object" || Object.keys(scene).some(k => k !== "ext") ||
        !Array.isArray(scene.ext) || !scene.ext.every(v => typeof v === "string" && /^msg_idx=[\w-]+$/.test(v))) return;
  }
  const target: Target = { appId, scene: "private", userId };
  if (!createAccess(binding).isOwner(target)) return;
  return target;
}

export function resolveAction(request: Request) {
  const match = /^\/ops (status|logs|write|run|start|stop|restart) ([a-zA-Z0-9_-]{1,48})(?: ([\s\S]+))?$/.exec(request.raw.content.trim());
  if (!match) return;
  const [, action, name, body] = match;
  if (action === "write") {
    if (!body || Buffer.byteLength(body) > 4096 || body.includes("\0")) return;
  } else if (body !== undefined) return;
  try {
    const config = JSON.parse(readFileSync(request.config, "utf8").replace(/^\uFEFF/, ""));
    const key = action + " " + name;
    if (!Object.hasOwn(config, key)) return;
    const value: unknown = config[key];
    if (action === "write" || action === "logs") {
      if (typeof value !== "string" || !isAbsolute(value)) return;
      const path = resolve(value);
      if (path === request.config || path === request.binding) return;
      return { action, path, body };
    } else if (Array.isArray(value) && value.every(v => typeof v === "string") && value.length && isAbsolute(value[0]!)) {
      return { action, argv: value as string[] };
    }
  } catch {
    // Fail closed without exposing configuration.
  }
}

export const failed = "运维失败，请在受信环境核查。";

function execute(request: Request, expected: string, signal: AbortSignal) {
  return new Promise<string>(resolve => {
    const child = fork(new URL("./operations-worker.ts", import.meta.url), [], {
      cwd: new URL(".", import.meta.url), execArgv: ["--experimental-strip-types"],
      env: {}, stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    let reply = failed;
    const cancel = () => {
      if (child.connected) child.disconnect();
    };
    signal.addEventListener("abort", cancel, { once: true });
    child.on("error", () => {
      cancel();
      if (!child.pid) resolve(failed);
    });
    child.on("message", value => {
      if (value === null) {
        if (!signal.aborted && child.connected) child.send({ request, expected });
        return;
      }
      if (typeof value === "string") reply = value;
    });
    child.once("exit", code => {
      signal.removeEventListener("abort", cancel);
      resolve(code === 0 ? reply : failed);
    });
  });
}

export function createOperations(
  appId: string, binding: string, config: string,
  send: (target: Target, id: string, text: string) => Promise<unknown>,
  shutdown?: AbortSignal, timeoutMs = 30_000, toolSlot = createSlots(1),
) {
  binding = resolve(binding);
  config = resolve(config);
  const seen = new Set<string>();
  let active: { controller: AbortController; userId: string } | undefined;
  let tail = Promise.resolve();
  return async function handle(msg: QQBotInboundMessage) {
    if (msg.kind !== "c2c" || msg.rawEventType !== "C2C_MESSAGE_CREATE" ||
        !empty(msg.attachments) || !empty(msg.msgElements) || (msg.msgType !== undefined && msg.msgType !== 0) ||
        msg.author.isBot || msg.refMsgIdx != null || msg.author.id !== msg.raw.author.user_openid ||
        msg.content !== msg.raw.content || msg.messageId !== msg.raw.id) return;
    const request = { appId, binding, config, raw: structuredClone(msg.raw), expires: Date.now() + timeoutMs };
    const target = authorize(request);
    if (!target || shutdown?.aborted) return;
    const id = JSON.stringify([target, msg.messageId]);
    if (seen.has(id)) return;
    seen.add(id);
    const reply = async (text: string) => {
      if (!shutdown?.aborted && authorize(request)) await send(target, request.raw.id, text);
    };
    if (request.raw.content.trim() === "/ops cancel") {
      if (!active || active.userId !== target.userId) return reply("没有运行中的运维任务。");
      active.controller.abort();
      return;
    }
    const action = resolveAction(request);
    if (!action) return reply("未授权的目标或指令格式错误。");
    const deadline = AbortSignal.timeout(timeoutMs);
    const job = tail.then(async () => {
      if (!authorize(request) || shutdown?.aborted) return;
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, deadline, ...(shutdown ? [shutdown] : [])]);
      active = { controller, userId: target.userId };
      let result = failed;
      let worker: Promise<string> | undefined;
      try {
        result = await toolSlot(() => !!authorize(request), signal, async () => {
          if (!authorize(request)) return failed;
          worker = execute(request, JSON.stringify(action), signal);
          return worker;
        });
      } catch {
        // The shared slot releases immediately on abort. Wait for exit before the next mutation.
        await worker?.catch(() => {});
      } finally {
        active = undefined;
      }
      await reply(controller.signal.aborted ? "运维已取消，请核查已有变更。" :
        deadline.aborted ? "运维超时，请核查已有变更。" : result);
    });
    tail = job.catch(() => {});
    return job;
  };
}
