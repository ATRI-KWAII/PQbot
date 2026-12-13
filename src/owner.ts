import { readFileSync } from "node:fs";

export type Target =
  | { appId: string; scene: "private"; userId: string }
  | { appId: string; scene: "group"; groupId: string };

type Binding = { appId: string; userId: string };

function validId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

// 配置路径只由受信的启动环境指定。每次检查重读，换绑或撤销立即生效。
export function readBinding(path: string): Binding | undefined {
  try {
    const data: unknown = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
    if (!data || typeof data !== "object" || Array.isArray(data)) return;
    const { appId, userId } = data as Record<string, unknown>;
    if (Object.keys(data).length === 2 && validId(appId) && validId(userId)) {
      return { appId, userId };
    }
  } catch {
    // 缺失、不可读和解析失败都撤销权限，不记录配置内容。
    return;
  }
}

export function createAccess(bindingPath?: string) {
  function isOwner(sender: Target) {
    if (!bindingPath || sender.scene !== "private") return false;
    const owner = readBinding(bindingPath);
    return !!owner && sender.appId === owner.appId && sender.userId === owner.userId;
  }

  return {
    isOwner,
    identity(sender: Target) {
      return isOwner(sender) ? "Owner · 允许受限测试动作" : "Social · 无运维权限";
    },
    // 仅供离线回放。执行时重新核对原始发送者，不接收调用方声明的模式。
    runProbe(sender: Target, effect: () => void) {
      if (!isOwner(sender)) return false;
      effect();
      return true;
    },
  };
}
