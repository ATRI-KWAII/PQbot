import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { listenPanel } from "../src/panel.ts";

test("panel initialization is explicit, private and exclusive", t => {
  const cwd = mkdtempSync(join(tmpdir(), "pqbot-panel-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (...args: string[]) => spawnSync(process.execPath,
    ["--experimental-strip-types", import.meta.dirname + "/../src/panel.ts", ...args], { cwd, encoding: "utf8" });
  assert.equal(run().status, 1);
  const first = run("--init");
  assert.equal(first.status, 0);
  const key = readFileSync(join(cwd, "credentials/panel.key"), "utf8");
  assert.ok(/^[a-f0-9]{64}$/.test(key));
  const second = run("--init");
  assert.equal(second.status, 1);
  assert.ok(readFileSync(join(cwd, "credentials/panel.key"), "utf8") === key);
  assert.ok(![first, second].some(result => (result.stdout + result.stderr).includes(key)));
});

test("HTTPS proxy login requires the configured Host and Origin and issues Secure cookies", async t => {
  const key = randomBytes(32).toString("hex");
  for (const invalid of ["", "http://panel.example.test", "https://panel.example.test/path", "https://name@panel.example.test"]) {
    await assert.rejects(listenPanel(key, () => "online", 0, { publicOrigin: invalid }));
  }
  const publicOrigin = "https://panel.example.test";
  const { server, origin } = await listenPanel(key, () => "online", 0, { publicOrigin });
  t.after(() => { server.close(); server.closeAllConnections(); });
  assert.equal(origin, publicOrigin);
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const login = (host: string, source: string) => new Promise<{
    status: number | undefined;
    cookie: string | undefined;
  }>((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port: address.port, path: "/login", method: "POST",
      headers: { host, origin: source, "content-type": "application/x-www-form-urlencoded",
        "x-forwarded-host": "panel.example.test", "x-forwarded-proto": "https" } }, res => {
      res.resume();
      resolve({ status: res.statusCode, cookie: res.headers["set-cookie"]?.[0] });
    });
    req.on("error", reject);
    req.end("key=" + key);
  });
  assert.deepEqual(await login("other.example.test", publicOrigin), { status: 403, cookie: undefined });
  assert.deepEqual(await login("panel.example.test", "http://panel.example.test"), { status: 403, cookie: undefined });
  assert.deepEqual(await login("panel.example.test", "https://other.example.test"), { status: 403, cookie: undefined });
  const accepted = await login("panel.example.test", publicOrigin);
  assert.equal(accepted.status, 303);
  assert.match(accepted.cookie ?? "", /; HttpOnly; SameSite=Strict; Secure$/);
});

test("only local authenticated sessions can read status and no session can run operations", async t => {
  const key = randomBytes(32).toString("hex");
  const { server, origin } = await listenPanel(key, () => "online", 0);
  t.after(() => { server.close(); server.closeAllConnections(); });
  assert.match(origin, /^http:\/\/127\.0\.0\.1:/);
  const post = (path: string, cookie = "", source = origin, password = key) =>
    fetch(origin + path, { method: "POST", headers: { origin: source, cookie },
      body: new URLSearchParams({ key: password }), redirect: "manual" });
  const status = (cookie = "") => fetch(origin + "/api/status", { headers: { cookie } });
  assert.doesNotMatch(await (await fetch(origin)).text(), /在线|离线|未配置/);
  assert.equal((await status("pq_session=" + key)).status, 401);
  assert.equal((await post("/logout")).status, 403);
  assert.equal((await post("/login", "", "https://example.org")).status, 403);
  assert.equal((await post("/login", "", origin, "wrong")).status, 401);
  const login = await post("/login");
  assert.equal(login.status, 303);
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const result = await status(cookie);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.deepEqual(await result.json(), { status: "online" });
  for (const path of ["/api/status", "/ops", "/api/owner", "/api/exec"]) {
    assert.equal((await post(path, cookie)).status, 403);
  }
  assert.equal((await post("/logout", cookie, "null")).status, 403);
  assert.equal((await status(cookie)).status, 200);
  assert.equal((await post("/logout", cookie)).status, 303);
  assert.equal((await status(cookie)).status, 401);
});
