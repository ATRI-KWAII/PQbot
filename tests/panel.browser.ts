import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright-core";
import { listenPanel, type Status } from "../src/panel.ts";

test("browser login, private status, logout and revoked cookie", async t => {
  let state: Status = "unconfigured";
  const key = randomBytes(32).toString("hex");
  const { server, origin } = await listenPanel(key, () => state, 0);
  t.after(() => { server.close(); server.closeAllConnections(); });
  const browser = await chromium.launch({ executablePath: process.env.PANEL_BROWSER });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  const api = () => page.evaluate(async () => {
    const response = await fetch("/api/status");
    return { code: response.status, body: await response.text() };
  });
  await page.goto(origin);
  assert.doesNotMatch(await page.content(), /在线|离线|未配置/);
  assert.deepEqual(await api(), { code: 401, body: "" });
  assert.equal(await page.evaluate(async () => (await fetch("/api/status", { method: "POST" })).status), 403);
  const login = async (value: string) => {
    await page.getByLabel("管理密钥").fill(value);
    await page.getByRole("button", { name: "登录" }).click();
  };
  await login("wrong");
  await page.getByRole("alert").waitFor();
  await login(key);
  const cookies = await page.context().cookies();
  assert.ok(cookies.length === 1 && cookies[0]?.httpOnly && cookies[0]?.sameSite === "Strict");
  for (const [status, label] of [["unconfigured", "未配置"], ["online", "在线"], ["offline", "离线"]] as const) {
    state = status;
    await page.getByText("刷新状态").click();
    await page.getByRole("heading", { name: label }).waitFor();
    assert.deepEqual(await api(), { code: 200, body: JSON.stringify({ status }) });
    for (const width of [1440, 1024, 768, 390]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
  }
  await page.getByText("退出登录").click();
  await page.getByLabel("管理密钥").waitFor();
  await page.context().addCookies(cookies);
  assert.deepEqual(await api(), { code: 401, body: "" });
  await page.reload();
  await page.getByLabel("管理密钥").waitFor();
});
