import { createServer } from "node:http";
import { registerHooks } from "node:module";

// Test-only adapter: retain the real Tencent SDK and change only its network endpoints.
const baseUrl = "http://127.0.0.1:18787";
if (!import.meta.main) {
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "./qq.ts" && context.parentURL?.endsWith("/src/panel.ts")) {
        return { url: import.meta.url, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
}

export async function runQQ(env, log, signal, _endpoints, ...options) {
  const bot = await import("./qq.ts");
  return bot.runQQ(env, log, signal, { baseUrl, tokenBaseUrl: baseUrl }, ...options);
}

if (import.meta.main) {
  const { WebSocketServer } = await import("ws");
  let paused = false;
  const sessions = [];
  const hello = socket => socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 30000 } }));
  const server = createServer((req, res) => {
    req.resume();
    res.setHeader("Content-Type", "application/json");
    switch (req.url) {
      case "/app/getAppAccessToken":
        return res.end(JSON.stringify({ access_token: "rehearsal-token", expires_in: 7200 }));
      case "/gateway":
        return res.end(JSON.stringify({ url: baseUrl.replace("http:", "ws:") }));
      case "/pause":
        paused = true;
        for (const socket of gateway.clients) socket.terminate();
        return res.end("{}");
      case "/resume":
        if (paused) for (const socket of gateway.clients) hello(socket);
        paused = false;
        return res.end("{}");
      case "/sessions":
        return res.end(JSON.stringify(sessions));
      default:
        res.writeHead(404).end();
    }
  });
  const gateway = new WebSocketServer({ server });
  gateway.on("connection", socket => {
    socket.on("error", () => socket.terminate());
    socket.on("message", data => {
      const { op } = JSON.parse(data.toString());
      if (op === 1) return socket.send('{"op":11}');
      if (op !== 2 && op !== 6) return;
      const t = op === 6 ? "RESUMED" : "READY";
      sessions.push(t);
      socket.send(JSON.stringify({ op: 0, s: sessions.length, t,
        d: { session_id: "synthetic", user: { id: "rehearsal-bot" } } }));
    });
    if (!paused) hello(socket);
  });
  server.listen(18787, "127.0.0.1");
}
