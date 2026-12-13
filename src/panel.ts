import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { page, inspectionPage, inspectionQuery } from "./panel-page.ts";
import { createInspection, type InspectionStore } from "./inspection.ts";
import { openPanelManagement, type PanelManagement } from "./panel-management.ts";

export type Status = "online" | "offline" | "unconfigured";
const lifetime = 30 * 60_000;
const randomKey = () => randomBytes(32).toString("hex");
const keyFile = "credentials/panel.key";

export async function listenPanel(key: string, status: () => Status, port = 8787, {
  inspection = createInspection(), now = Date.now, management, publicOrigin,
}: { inspection?: InspectionStore; now?: () => number; management?: PanelManagement; publicOrigin?: string } = {}) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid panel key");
  const publicUrl = publicOrigin === undefined ? undefined : new URL(publicOrigin);
  if (publicUrl && (publicUrl.protocol !== "https:" || publicUrl.origin !== publicOrigin)) {
    throw new Error("Invalid panel HTTPS origin");
  }
  const sessions = new Map<string, number>();
  let origin: string;
  let host: string;
  const server = createServer(async (req, res) => {
    const reply = (code: number, body = "", type = "text/html") => {
      res.writeHead(code, { "Content-Type": type + "; charset=utf-8" });
      res.end(body);
    };
    const redirect = (location = "/") => {
      res.setHeader("Location", location);
      reply(303);
    };
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    if (req.headers.host !== host) return reply(403);

    const id = req.headers.cookie?.match(/(?:^|;\s*)pq_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    const time = now();
    for (const [token, expiry] of sessions) if (expiry <= time) sessions.delete(token);
    const active = id && sessions.has(id);
    if (!req.url?.startsWith("/")) return reply(400);
    const url = new URL(origin + req.url);
    const memoryGroup = url.searchParams.get("group");
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const view = (group = memoryGroup) => management?.view(group,
      Number.isSafeInteger(offset) && offset >= 0 ? offset : 0);
    const render = (code: number, error?: string, group?: string | null) => {
      try {
        reply(code, page(status(), false, view(group), error, url.searchParams.get("saved") === "1"));
      } catch {
        reply(503, page(status(), false, undefined, "暂时无法读取管理数据，请刷新后重试。"));
      }
    };
    if (req.method === "GET") {
      if (url.pathname === "/") return active ? render(200) : reply(200, page());
      if (req.url === "/api/status") {
        if (!active) return reply(401);
        return reply(200, JSON.stringify({ status: status() }), "application/json");
      }
      const path = url.pathname;
      if (path === "/inspection" || path === "/api/inspection") {
        if (!active) return reply(401, path === "/inspection" ? page() : "");
        const data = inspectionQuery(inspection, url.searchParams);
        if (!data) return reply(400, "筛选条件无效。", "text/plain");
        return path === "/inspection" ? reply(200, inspectionPage(data))
          : reply(200, JSON.stringify({ concurrency: data.concurrency, entries: data.entries }), "application/json");
      }
      return reply(404);
    }
    if (req.method !== "POST" || req.headers.origin !== origin) return reply(403);
    const cookie = (token: string, seconds: number) => res.setHeader("Set-Cookie",
      `pq_session=${token}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Strict${publicUrl ? "; Secure" : ""}`);
    if (req.url === "/logout" && active) {
      sessions.delete(id);
      cookie("", 0);
      return redirect();
    }
    const edit = /^\/manage\/(persona|group|memory)$/.exec(req.url ?? "")?.[1];
    if (req.url !== "/login" && (!edit || !management || !active)) return reply(403);
    if (req.headers["content-type"]?.split(";")[0]?.trim() !== "application/x-www-form-urlencoded") return reply(415);
    let body = "";
    try {
      for await (const chunk of req) {
        if (body.length + chunk.length > (edit ? 16_384 : 256)) return reply(413);
        body += chunk.toString("latin1");
      }
    } catch {
      return reply(400);
    }
    const form = new URLSearchParams(body);
    if (edit && management) {
      if (!id || (sessions.get(id) ?? 0) <= now()) return reply(403);
      const group = edit === "memory" ? form.get("group") : null;
      try {
        const error = management.update(edit, form);
        if (error) return render(400, error, group);
        return redirect("/?" + new URLSearchParams(group ? { group, saved: "1" } : { saved: "1" }));
      } catch {
        return render(503, "无法保存，请检查本地存储权限或稍后重试。", group);
      }
    }
    const supplied = form.get("key") ?? "";
    if (!/^[a-f0-9]{64}$/.test(supplied) || !timingSafeEqual(Buffer.from(key), Buffer.from(supplied))) {
      return reply(401, page(undefined, true));
    }
    if (id) sessions.delete(id);
    if (sessions.size >= 16) sessions.delete(sessions.keys().next().value!);
    const token = randomKey();
    sessions.set(token, now() + lifetime);
    cookie(token, lifetime / 1000);
    redirect();
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing panel address");
  host = publicUrl?.host ?? "127.0.0.1:" + address.port;
  origin = publicUrl?.origin ?? "http://" + host;
  return { server, origin };
}

if (import.meta.main) {
  const mode = process.argv[2];
  try {
    if (mode === "--init") {
      mkdirSync("credentials", { recursive: true, mode: 0o700 });
      writeFileSync(keyFile, randomKey(), { flag: "wx", mode: 0o600 });
      console.log("已创建本地管理密钥，请从 credentials/panel.key 读取。");
    } else {
      if (mode && mode !== "--with-qq") throw new Error("Unknown option");
      let connected = () => false;
      const enabled = mode === "--with-qq" && process.env.QQBOT_APP_ID?.trim() && process.env.QQBOT_APP_SECRET?.trim();
      const inspection = createInspection();
      const management = openPanelManagement(process.env);
      const { server } = await listenPanel(readFileSync(keyFile, "utf8"),
        () => !enabled ? "unconfigured" : connected() ? "online" : "offline",
        8787, { inspection, management, publicOrigin: process.env.PANEL_PUBLIC_ORIGIN });
      const shutdown = new AbortController();
      const stop = () => {
        shutdown.abort();
        server.close();
        server.closeAllConnections();
      };
      process.once("SIGTERM", stop);
      process.once("SIGINT", stop);
      console.log("管理面板监听 127.0.0.1:8787");
      if (enabled) {
        try {
          const { runQQ } = await import("./qq.ts");
          await runQQ(process.env, console.error, shutdown.signal, undefined, undefined,
            read => { connected = read; }, inspection, management);
        } catch (error) {
          stop();
          throw error;
        }
      }
    }
  } catch {
    console.error(mode === "--init" ? "无法初始化，请检查目录权限或已有密钥。" :
      "无法启动，请检查参数、管理密钥、本地端口和 PANEL_PUBLIC_ORIGIN。");
    process.exitCode = 1;
  }
}
