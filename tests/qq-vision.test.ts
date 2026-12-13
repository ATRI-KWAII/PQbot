import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, IncomingMessage } from "node:http";
import { Socket } from "node:net";
import test from "node:test";
import sharp from "sharp";
import { WebSocketServer } from "ws";
import { deepSeek } from "../src/chat.ts";
import { runQQ } from "../src/qq.ts";

// 从实际 HTTP 请求里取像素。自检答案和群附件的颜色均由本机端点读图决定。
async function colors(url: string) {
  const { data, info } = await sharp(Buffer.from(url.split(",")[1]!, "base64")).removeAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  const names = new Map([["ff0000", "红"], ["00ff00", "绿"], ["0000ff", "蓝"], ["ffff00", "黄"]]);
  return Array.from({ length: 8 }, (_, i) => {
    const x = Math.floor(info.width * (i + 0.5) / 8);
    const offset = (Math.floor(info.height / 2) * info.width + x) * 3;
    return names.get(data.toString("hex", offset, offset + 3)) ?? "?";
  }).join("");
}

for (const scenario of ["通过", "通过后服务拒绝图片", "通过后下载中停机", "忽略图片", "文本模型", "未配置视觉密钥", "未指定视觉模型",
  "群未同意外发", "未开启聊天", "群未开启附件", "群未开启看图"]) {
  test("腾讯 SDK 群图片到 Pi 本机端点，视觉自检" + scenario, { timeout: 15000 }, async t => {
    const chatOff = scenario === "未开启聊天" || scenario === "群未同意外发";
    const verified = scenario.startsWith("通过");
    const stop = new AbortController();
    const sent: [string | undefined, string, string | undefined, string][] = [];
    const requests: string[] = [], downloads: string[] = [], logs: string[] = [];
    let transfer: IncomingMessage | undefined;
    const keys: boolean[] = [];
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/app/getAppAccessToken") {
        res.end(JSON.stringify({ access_token: "dummy-token", expires_in: 7200 }));
      } else if (req.url === "/gateway") {
        res.end(JSON.stringify({ url: baseUrl.replace("http", "ws") }));
      } else if (req.url?.endsWith("/chat/completions")) {
        requests.push(body);
        keys.push(req.headers.authorization === "Bearer vision-test-key" && req.url === "/vision/chat/completions");
        if (scenario === "通过后服务拒绝图片" && requests.length > 1) {
          res.writeHead(503);
          res.end('{"error":{"message":"synthetic-marker"}}');
          return;
        }
        const parts = JSON.parse(body).messages.at(-1).content;
        const url = Array.isArray(parts) && parts.find(p => p.type === "image_url")?.image_url.url;
        const answer = !verified || !url ? "没有看到图片" : await colors(url);
        const data = { id: "test", model: "deepseek-flash", choices: [
          { index: 0, delta: { role: "assistant", content: answer }, finish_reason: "stop" },
        ] };
        res.setHeader("Content-Type", "text/event-stream");
        res.end("data: " + JSON.stringify(data) + "\n\ndata: [DONE]\n\n");
      } else {
        const { msg_id, message_reference, content } = JSON.parse(body);
        sent.push([req.url, msg_id, message_reference?.message_id, content]);
        res.end('{"id":"sent"}');
        if (sent.length === (chatOff ? 1 : 2)) stop.abort();
      }
    });
    const ws = new WebSocketServer({ server });
    const timer = setTimeout(() => stop.abort(), 10000);
    t.after(() => {
      clearTimeout(timer);
      stop.abort();
      for (const socket of ws.clients) socket.terminate();
      ws.close();
      server.close();
      server.closeAllConnections();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    const baseUrl = "http://127.0.0.1:" + addr.port;
    ws.on("connection", socket => {
      socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 30000 } }));
      socket.once("message", () => {
        let s = 0;
        const emit = (t: string, d: object) => socket.send(JSON.stringify({ op: 0, s: ++s, t, d }));
        emit("READY", { session_id: "demo", user: { id: "bot" } });
        const group = { group_openid: "garden", author: { member_openid: "sender-marker" } };
        const at = "GROUP_AT_MESSAGE_CREATE";
        emit(at, { ...group, id: "join", content: "/agree" });
        const photo = {
          ...group, id: "photo-marker", content: "/vision 报告颜色",
          attachments: [{ content_type: "image/png", url: "https://cdn.example/photo?signature=hidden" }],
          message_scene: { ext: ["msg_idx=current-index", "auth_token=secret-marker"] },
        };
        emit(at, { ...photo, id: "forward", message_type: 102 });
        emit(at, { ...photo, id: "quote", message_type: 103 });
        emit(at, photo);
        emit(at, photo);
      });
    });
    const provider = deepSeek("text-test-key");
    provider.model = { ...provider.model, baseUrl };
    const env = {
      QQBOT_APP_ID: "demo", QQBOT_APP_SECRET: "dummy-secret", QQBOT_ATTACHMENT_HOSTS: "cdn.example",
      DEEPSEEK_API_KEY: scenario === "未开启聊天" ? "" : "text-test-key",
      QQBOT_CHAT_GROUPS: scenario === "群未同意外发" ? "park" : "garden",
      QQBOT_ATTACHMENT_GROUPS: scenario === "群未开启附件" ? "park" : "garden",
      QQBOT_VISION_GROUPS: scenario === "群未开启看图" ? "park" : "garden",
      QQBOT_VISION_MODEL: scenario === "未指定视觉模型" ? "" :
        scenario === "文本模型" ? "deepseek/deepseek-v4-pro" : "deepseek/deepseek-flash",
      QQBOT_VISION_API_KEY: scenario === "未配置视觉密钥" ? "" : "vision-test-key",
    };
    const endpoints = {
      baseUrl, tokenBaseUrl: baseUrl, visionBaseUrl: baseUrl + "/vision",
      async download(url: URL) {
        downloads.push(url.pathname);
        const stream = new IncomingMessage(new Socket());
        stream.statusCode = 200;
        stream.headers = { "content-type": "image/png" };
        if (scenario === "通过后下载中停机") {
          transfer = stream;
          t.after(() => { stream.destroy(); });
          setImmediate(() => stop.abort());
          return stream;
        }
        stream.push(await sharp({ create: { width: 80, height: 40, channels: 3, background: "blue" } }).png().toBuffer());
        stream.push(null);
        stream.complete = true;
        return stream;
      },
    };
    const chat = scenario === "未开启聊天" ? undefined : provider;
    assert.equal(await runQQ(env, s => logs.push(s), stop.signal, endpoints, chat), true);
    if (scenario === "通过后下载中停机") {
      assert.ok(transfer?.destroyed);
      assert.equal(requests.length, 1);
      assert.ok(sent.every(r => r[1] === "join"));
      return;
    }
    assert.equal(sent.length, chatOff ? 1 : 2);
    const reply = sent.find(r => r[1] === "photo-marker")!;
    assert.deepEqual(reply.slice(0, 3), ["/v2/groups/garden/messages", "photo-marker", "current-index"]);
    assert.doesNotMatch(requests.join("") + logs.join(""), /marker|index|garden|hidden|dummy|test-key|cdn.example/);
    assert.ok(keys.every(Boolean));
    if (verified) {
      assert.deepEqual(downloads, ["/photo"]);
      assert.equal(requests.length, 2);
      assert.doesNotMatch(requests[0]!, /报告颜色/);
      const body = JSON.parse(requests[1]!);
      assert.equal(body.model, "deepseek-flash");
      assert.equal(body.tools, undefined);
      assert.equal(body.messages.length, 2);
      const parts = body.messages[1].content;
      assert.equal(parts.length, 2);
      assert.deepEqual(parts[0], { type: "text", text: "报告颜色" });
      assert.match(parts[1].image_url.url, /^data:image\/png;base64,/);
      if (scenario === "通过") assert.equal(reply[3], "蓝蓝蓝蓝蓝蓝蓝蓝");
      else {
        assert.match(reply[3], /未能解读图片/);
        assert.doesNotMatch(reply[3], /marker/);
      }
    } else {
      assert.deepEqual(downloads, []);
      assert.equal(requests.length, scenario === "忽略图片" ? 1 : 0);
      assert.match(reply[3], /无法解读图片/);
    }
  });
}
