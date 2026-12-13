import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { QQBotInboundMessage } from "@tencent-connect/qqbot-nodejs";
import { WebSocketServer } from "ws";
import { createOperations } from "../src/operations.ts";
import { runQQ } from "../src/qq.ts";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "pq-ops-"));
  t.after(() => {
    for (const name of readdirSync(dir)) unlinkSync(join(dir, name));
    rmdirSync(dir);
    assert.ok(!existsSync(dir));
  });
  const binding = join(dir, "owner.json");
  const config = join(dir, "ops.json");
  const file = join(dir, "service.txt");
  const logs = join(dir, "service.log");
  const marker = join(dir, "marker");
  writeFileSync(binding, JSON.stringify({ appId: "demo", userId: "owner" }));
  writeFileSync(file, "before");
  writeFileSync(logs, "INFO started password=private-marker\nprivate-marker\nWARN ready private-marker\n");
  const actions = {
    "logs demo": logs, "write demo": file,
    "run fail": [process.execPath, "-e", "console.error('private-marker');process.exit(1)"],
    "run wait": [process.execPath, "-e", "require('fs').writeFileSync(process.argv[1],String(process.pid));setTimeout(()=>{},15000)", marker],
  };
  writeFileSync(config, JSON.stringify(actions));
  return { binding, config, file, marker, actions };
}

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  return "http://127.0.0.1:" + addr.port;
}

test("腾讯 SDK 仅从原始主人私聊修改临时文件、执行命令、重启本地 HTTP 服务并返回脱敏结果", { timeout: 20000 }, async t => {
  const { config, binding, actions, file, marker } = setup(t);
  const stop = new AbortController();
  let service: Server;
  let url = "";
  let restarts = 0;
  async function start() {
    const version = readFileSync(file, "utf8");
    service = createServer((_, res) => res.end(version));
    url = await listen(service);
  }
  await start();
  const control = createServer(async (req, res) => {
    if (req.url === "/restart") {
      service.closeAllConnections();
      await new Promise<void>(resolve => service.close(() => resolve()));
      await start();
      restarts++;
    }
    res.end(await (await fetch(url)).text());
  });
  const host = await listen(control);
  const command = (path: string) => [process.execPath, "-e",
    "fetch(process.argv[1]).then(r=>{if(!r.ok)process.exit(1)})", host + path];
  writeFileSync(config, JSON.stringify({
    ...actions, "status demo": command("/status"), "restart demo": command("/restart"),
    "run check": [process.execPath, "-e",
      "if(process.env.QQBOT_APP_SECRET || process.env.DEEPSEEK_API_KEY)process.exit(1);require('fs').appendFileSync(process.argv[1],'ok')", marker],
  }));
  const sent: unknown[] = [];
  const logs: string[] = [];
  const server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/app/getAppAccessToken") return res.end('{"access_token":"dummy","expires_in":7200}');
    if (req.url === "/gateway") return res.end(JSON.stringify({ url: baseUrl.replace("http", "ws") }));
    let body = "";
    for await (const chunk of req) body += chunk;
    const { content, msg_id } = JSON.parse(body);
    sent.push([req.url, msg_id, content]);
    res.end('{"id":"sent"}');
    if (msg_id === "finish") stop.abort();
  });
  const ws = new WebSocketServer({ server });
  t.after(() => {
    stop.abort();
    for (const socket of ws.clients) socket.terminate();
    ws.close();
    for (const s of [server, control, service]) {
      s.close();
      s.closeAllConnections();
    }
  });
  const baseUrl = await listen(server);
  ws.on("connection", socket => {
    let s = 0;
    const emit = (type: string, data: object) => socket.send(JSON.stringify({ op: 0, s: ++s, t: type, d: data }));
    socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 30_000 } }));
    socket.once("message", () => {
      emit("READY", { session_id: "demo", user: { id: "bot" } });
      const dm = (id: string, content: string, extra = {}) =>
        emit("C2C_MESSAGE_CREATE", { id, content, author: { user_openid: "owner" }, ...extra });
      const check = "/ops run check";
      emit("GROUP_AT_MESSAGE_CREATE", { id: "group", content: check, group_openid: "room",
        author: { member_openid: "owner", role: "owner" } });
      dm("fake", check, { author: { user_openid: "other", nickname: "owner" } });
      dm("forward", check, { forwarded: true });
      dm("file", check, { attachments: [{}] });
      dm("quote", check, { message_type: 103 });
      dm("wrong", "/ops write ../demo private-marker");
      dm("status", "/ops status demo");
      dm("log", "/ops logs demo");
      dm("edit", "/ops write demo after");
      dm("run", check);
      dm("run", check);
      dm("restart", "/ops restart demo");
      dm("finish", "/ops run fail");
    });
  });
  const env = { QQBOT_APP_ID: "demo", QQBOT_APP_SECRET: "private-marker", QQBOT_OWNER_FILE: binding,
    QQBOT_OPS_FILE: config, QQBOT_CHAT_GROUPS: "room", DEEPSEEK_API_KEY: "private-marker" };
  const model: string[] = [];
  const { deepSeek } = await import("../src/chat.ts");
  const provider = deepSeek("dummy");
  provider.stream = () => { model.push("called"); throw new Error(); };
  assert.equal(await runQQ(env, x => logs.push(x), stop.signal, { baseUrl, tokenBaseUrl: baseUrl }, provider), true);
  assert.deepEqual(model, []);
  assert.doesNotMatch(logs.join(""), /private-marker|owner|demo|room/);
  assert.deepEqual(sent, [
    ["wrong", "未授权的目标或指令格式错误。"], ["status", "服务运行中。"],
    ["log", "脱敏日志：INFO started\nWARN ready"], ["edit", "文件已更新。"],
    ["run", "运维命令执行成功。"], ["restart", "运维命令执行成功。"], ["finish", "运维失败，请在受信环境核查。"],
  ].map(row => ["/v2/users/owner/messages", ...row]));
  assert.equal(readFileSync(marker, "utf8"), "ok");
  assert.equal(restarts, 1);
  assert.equal(await (await fetch(url)).text(), "after");
});

function message(id: string, content: string, user = "owner") {
  return {
    kind: "c2c", rawEventType: "C2C_MESSAGE_CREATE", messageId: id, content, author: { id: user },
    raw: { id, content, author: { user_openid: user } },
  } as QQBotInboundMessage;
}

for (const mode of ["cancel", "timeout", "revoke", "retarget"]) {
  test("运维执行边界 " + mode, { timeout: 10000 }, async t => {
    const { binding, config, file, marker, actions } = setup(t);
    const replies: string[] = [];
    const stop = new AbortController();
    t.after(() => stop.abort());
    const handle = createOperations("demo", binding, config, async (target, id, text) => {
      assert.deepEqual(target, { appId: "demo", scene: "private", userId: "owner" });
      replies.push(id + text);
    }, stop.signal, mode === "timeout" ? 2000 : 8000);
    const first = handle(message("one", "/ops run wait"));
    const second = mode === "timeout" ? undefined : handle(message("two", "/ops write demo changed"));
    const limit = AbortSignal.timeout(5000);
    while (!existsSync(marker)) await delay(10, undefined, { signal: limit });
    await handle(message("fake", "/ops cancel", "other"));
    if (mode === "retarget") writeFileSync(config, JSON.stringify({ ...actions, "write demo": marker }));
    if (mode !== "timeout") await handle(message("cancel", "/ops cancel"));
    if (mode === "revoke") unlinkSync(binding);
    await Promise.all([first, second]);
    const pid = Number(readFileSync(marker, "utf8"));
    assert.ok(pid > 0);
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    if (mode === "revoke") assert.deepEqual(replies, []);
    else {
      assert.match(replies[0]!, mode === "timeout" ? /^one运维超时/ : /^one运维已取消/);
      if (second) assert.match(replies[1]!, mode === "retarget" ? /^two运维失败/ : /^two文件已更新/);
    }
    assert.equal(readFileSync(file, "utf8"), mode === "cancel" ? "changed" : "before");
  });
}
