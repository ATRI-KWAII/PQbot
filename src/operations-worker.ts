import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, lstatSync, openSync, readSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { authorize, failed, resolveAction, type Request } from "./operations.ts";

function logs(path: string) {
  const fd = openSync(path, "r");
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return failed;
    const start = Math.max(0, stat.size - 8192);
    const bytes = Buffer.alloc(stat.size - start);
    const count = readSync(fd, bytes, 0, bytes.length, start);
    const events = bytes.toString("utf8", 0, count).split(/\r?\n/).slice(start ? 1 : 0)
      .flatMap(line => {
        const match = /^(INFO|WARN|ERROR) (started|stopped|ready|failed|reloaded)(?:\s|$)/.exec(line);
        return match ? [match[1] + " " + match[2]] : [];
      });
    return "脱敏日志：" + (events.slice(-10).join("\n") || "无可展示事件");
  } finally {
    closeSync(fd);
  }
}

let command: ChildProcess | undefined;
process.once("disconnect", () => {
  if (!command?.pid || command.exitCode !== null) return;
  if (process.platform === "win32") command.kill("SIGKILL");
  else {
    try { process.kill(-command.pid, "SIGKILL"); } catch { /* already exited */ }
  }
});

async function perform(request: Request, expected: string) {
  const plan = resolveAction(request);
  if (!plan || JSON.stringify(plan) !== expected || !process.connected || Date.now() >= request.expires || !authorize(request)) return failed;
  if (plan.path) {
    if (!lstatSync(plan.path).isFile()) return failed;
    if (plan.action === "logs") return logs(plan.path);
    const temp = plan.path + "." + randomUUID();
    const fd = openSync(temp, "wx", 0o600);
    try {
      try { writeFileSync(fd, plan.body!); } finally { closeSync(fd); }
      if (!process.connected || Date.now() >= request.expires || !authorize(request) || JSON.stringify(resolveAction(request)) !== expected) return failed;
      renameSync(temp, plan.path);
      return "文件已更新。";
    } finally {
      try { unlinkSync(temp); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
  }
  const argv = plan.argv!;
  return new Promise<string>(resolve => {
    command = spawn(argv[0]!, argv.slice(1), {
      shell: false, env: {}, stdio: "ignore", windowsHide: true, detached: process.platform !== "win32",
    });
    command.once("error", () => resolve(failed));
    command.once("exit", code => {
      command = undefined;
      if (plan.action === "status") {
        resolve(code === 0 ? "服务运行中。" : code === 3 ? "服务已停止。" : failed);
      } else {
        resolve(code === 0 ? "运维命令执行成功。" : failed);
      }
    });
  });
}

process.once("message", async ({ request, expected }: { request: Request; expected: string }) => {
  let result = failed;
  try { result = await perform(request, expected); } catch { /* private diagnostics stay local */ }
  if (process.connected) process.send!(result, () => {
    if (process.connected) process.disconnect();
  });
});
process.send!(null);
