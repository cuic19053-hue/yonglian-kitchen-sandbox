// Start the app with the workspace API, then run node --test tests/line-import-browser.mjs.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { buffer } from "node:stream/consumers";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";

const url = new URL("line.html", process.env.TEST_URL || "http://127.0.0.1:4186/");
const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || (existsSync(macChrome) ? macChrome : undefined),
    args: ["--disable-webgl"],
  });
});
after(async () => browser?.close());

async function kitchen(t, offline = false) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  if (offline) await page.route("**/api/workspaces/**", route => route.abort());
  await page.goto(url.href);
  await page.locator("#source-tag").click();
  return page;
}
const saved = page => page.locator("[data-workspace-status]").filter({ hasText: "已保存到数据库" }).waitFor({ state: "attached" });
const name = (page, text) => page.locator("#feed-name").filter({ hasText: text }).waitFor();
const lunch = { name: "午餐.csv", mimeType: "text/csv", buffer: Buffer.from("订单号,客户,份数,状态,每台人数\nL-2,二校,267,正常,3\nL-3,三校,10,已取消,") };

test("custom lunch order, original bytes, parameters and timeline survive refresh and history", async t => {
  const page = await kitchen(t);
  assert.ok(await page.getByText(/上传的订单原件.*本项目数据库/).isVisible());
  await page.locator("#upload").setInputFiles(lunch);
  await name(page, lunch.name);
  await saved(page);
  assert.match(await page.locator("#feed-note").innerText(), /267.*排除 1 笔/);
  await page.locator("#settings-tab").click();
  assert.equal(await page.locator("#workers").inputValue(), "3");
  await page.locator("#rate").fill("18");
  await page.locator("#scrub").fill("1500");
  await saved(page);
  await page.reload();
  await page.locator("#rate:visible").waitFor();
  assert.equal(await page.locator("#rate").inputValue(), "18");
  assert.equal(await page.locator("#scrub").inputValue(), "1500");
  await page.locator("#orders-tab").click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#source-original").click()]);
  assert.equal(download.suggestedFilename(), lunch.name);
  assert.deepEqual(await buffer(await download.createReadStream()), lunch.buffer);
  await page.locator("#upload").setInputFiles({ ...lunch, name: "错误.csv", buffer: Buffer.from("订单号,份数\nX,-1") });
  await page.locator("#import-error").waitFor();
  assert.equal(await page.locator("#feed-name").innerText(), lunch.name);
  await page.locator("#pull-order").click();
  await name(page, "第 1 批");
  await saved(page);
  assert.ok(await page.locator("#source-original").isHidden());
  await page.getByRole("button", { name: "查看历史" }).click();
  const revisions = page.getByLabel("历史版本");
  await revisions.selectOption(await revisions.locator("option").filter({ hasText: "导入订单 · 午餐.csv" }).getAttribute("value"));
  let writes = 0;
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/line/snapshot")) writes++; });
  await page.getByRole("button", { name: "打开版本" }).click();
  await name(page, lunch.name);
  assert.equal(await page.locator("#order-list").innerText(), "L-2 · 二校\n267 份");
  assert.equal(writes, 0);
});

test("automatic feed resumes its saved interval and next batch, and a pause survives reload", async t => {
  const page = await kitchen(t);
  await page.locator("#interval").selectOption("5");
  await page.locator("#auto-import").click();
  await name(page, "第 1 批");
  await saved(page);
  await page.reload();
  await name(page, "第 1 批");
  assert.equal(await page.locator("#interval").inputValue(), "5");
  assert.equal(await page.locator("#auto-import").innerText(), "暂停自动导入");
  await name(page, "第 2 批");
  await page.locator("#auto-import").click();
  await saved(page);
  await page.reload();
  await name(page, "第 2 批");
  assert.equal(await page.locator("#auto-import").innerText(), "继续自动导入");
  await page.locator("#pull-order").click();
  await name(page, "第 3 批");
  assert.match(await page.locator("#feed-note").innerText(), /二校 改单 \+60/);
});

test("database outage leaves file import and manual simulations available with an unsaved status", async t => {
  const page = await kitchen(t, true);
  assert.match(await page.locator("[data-workspace-status]").innerText(), /无法读取/);
  await page.locator("#upload").setInputFiles(lunch);
  await name(page, lunch.name);
  assert.match(await page.locator("#import-error").innerText(), /原件未保存/);
  await page.locator("#pull-order").click();
  await name(page, "第 1 批");
  assert.match(await page.locator("[data-workspace-status]").innerText(), /未保存/);
});

test("a slower earlier upload cannot replace a newly committed order", async t => {
  const page = await kitchen(t);
  let started, release;
  const intercepted = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  await page.route("**/api/workspaces/line/files", async route => {
    if (decodeURIComponent(route.request().headers()["x-file-name"]) === lunch.name) {
      started();
      await gate;
    }
    await route.continue();
  });
  await page.locator("#upload").setInputFiles(lunch);
  await intercepted;
  const replacement = { ...lunch, name: "换单.json", buffer: Buffer.from('[{"id":"L-7","quantity":48}]') };
  await page.locator("#upload").setInputFiles(replacement);
  await name(page, replacement.name);
  await saved(page);
  const previous = page.waitForResponse(r => r.url().endsWith("/line/files"));
  release();
  await previous;
  await page.reload();
  await name(page, replacement.name);
  assert.match(await page.locator("#order-list").innerText(), /L-7.*\s+48 份/);
});

test("missing original on restore keeps the last confirmed orders and reports the missing file", async t => {
  const page = await kitchen(t);
  await page.locator("#upload").setInputFiles(lunch);
  await name(page, lunch.name);
  await saved(page);
  await page.route("**/api/workspaces/line/files/*", route => route.fulfill({ status: 404, json: { error: "无原件" } }));
  await page.reload();
  await name(page, lunch.name);
  assert.match(await page.locator("#import-error").innerText(), /原件读取失败/);
  assert.match(await page.locator("#order-list").innerText(), /267 份/);
  assert.ok(await page.locator("#source-original").isHidden());
});
