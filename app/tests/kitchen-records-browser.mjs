// TEST_URL can point to the local app or the published GitHub Pages project.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";

const root = process.env.TEST_URL || "http://127.0.0.1:4186/";
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const legacyKey = "yl-floor-exercise-v1";
const cacheKey = "yl-floor-exercise-v2";
const hold = { job: "SO-08", command: "hold" };
const attach = { job: "SO-08", command: "attach", arg: "RC-A8" };
const receive = { job: "SO-08", command: "receive" };
let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined),
    args: ["--disable-webgl"],
  });
});
after(() => browser?.close());

async function open(t, area, setup) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  if (setup) await setup(page);
  const site = new URL(root);
  const backend = site.origin === "https://cuic19053-hue.github.io" ? "https://yl-kitchen-records.cuic19053.workers.dev" : site.origin;
  const api = new URL("/api/workspaces/" + area + "/", backend).href;
  const request = page.waitForRequest(api + "snapshot");
  await page.goto(new URL(area + ".html", root).href);
  const authorization = await (await request).headerValue("authorization");
  const get = async path => {
    const response = await page.request.get(api + path, { headers: { authorization } });
    assert.equal(response.status(), 200);
    return response.json();
  };
  return { page, get };
}
const floorReady = page => page.locator("#floor-workspace:not([inert])").waitFor();
const act = (page, command) => page.locator('[data-act="' + command + '"]').click();
const saved = page => page.locator("#save, [data-workspace-status]").filter({ hasText: "已保存到数据库" }).first().waitFor({ state: "attached" });
const floorAPI = "**/api/workspaces/floor/**";

test("failed floor migration keeps the original, resumes offline and reconciles exactly once", async t => {
  const { page, get } = await open(t, "floor", async page => {
    await page.addInitScript(({ legacyKey, hold }) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem(legacyKey, JSON.stringify([hold]));
        sessionStorage.setItem("seeded", "1");
      }
    }, { legacyKey, hold });
    await page.route(floorAPI, route => route.request().method() === "POST"
      ? route.fulfill({ status: 503, json: { error: "测试数据库暂不可用" } }) : route.continue());
  });
  await floorReady(page);
  assert.match(await page.locator("#save").innerText(), /本机/);
  assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), legacyKey), [hold]);
  assert.equal((await get("snapshot")).revision, 0);

  await page.unroute(floorAPI);
  await page.route(floorAPI, route => route.abort("connectionrefused"));
  await page.reload();
  await floorReady(page);
  assert.match(await page.locator("#message").innerText(), /复核中/);
  await page.getByLabel("选择待核验的回单").selectOption("RC-A8");
  await act(page, "attach");
  await act(page, "receive");
  await page.reload();
  await floorReady(page);
  assert.match(await page.locator("#message").innerText(), /仍缺 60 份/);

  await page.unroute(floorAPI);
  await page.reload();
  await floorReady(page);
  const latest = await get("snapshot");
  assert.deepEqual(latest.state.commands, [hold, attach, receive]);
  assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), legacyKey), [hold]);
  await page.evaluate(key => localStorage.removeItem(key), cacheKey);
  await page.reload();
  await floorReady(page);
  assert.match(await page.locator("#message").innerText(), /仍缺 60 份/);
  assert.equal((await get("snapshot")).revision, latest.revision);
  await page.locator("#reset").click();
  await saved(page);
  assert.deepEqual((await get("snapshot")).state.commands, []);
  assert.deepEqual((await get("history/" + latest.revision)).state.commands, [hold, attach, receive]);
  await page.reload();
  await floorReady(page);
  assert.match(await page.locator("#message").innerText(), /系统显示已签收/);
});

test("two independently edited floor ledgers require a choice and preserve the earlier revision", async t => {
  const { page, get } = await open(t, "floor");
  await floorReady(page);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await floorReady(other);
  await act(page, "hold");
  await saved(page);
  await other.getByLabel("选择待核验的回单").selectOption("RC-A8");
  await act(other, "attach");
  await other.locator("#save").filter({ hasText: "另一页面已更新" }).waitFor();
  await act(page, "attach"); // RC-B4 in the first tab
  await saved(page);
  const before = await get("snapshot");
  await other.reload();
  await other.locator("#use-local").waitFor();
  assert.equal((await get("snapshot")).revision, before.revision);
  await other.locator("#use-local").click();
  await floorReady(other);
  assert.deepEqual((await get("snapshot")).state.commands, [attach]);
  assert.deepEqual((await get("history/" + before.revision)).state.commands,
    [hold, { ...attach, arg: "RC-B4" }]);
});

test("a malformed legacy log is preserved when the database is unavailable", async t => {
  const { page } = await open(t, "floor", async page => {
    await page.addInitScript(key => localStorage.setItem(key, "legacy raw"), legacyKey);
    await page.route(floorAPI, route => route.abort());
  });
  await floorReady(page);
  assert.match(await page.locator("#feedback").innerText(), /旧版原件已保留/);
  await act(page, "hold");
  assert.equal(await page.evaluate(key => localStorage.getItem(key), legacyKey), "legacy raw");
});

test("the line plan restores its prices, resources, held lot and shipment receipt", async t => {
  const { page, get } = await open(t, "line");
  const tab = i => page.locator('#biz-nav [data-page="' + i + '"]').click();
  const price = page.locator('[data-field="price"]');
  const staff = page.locator('[data-field="staff"]');
  const stock = page.locator('[data-field="0.stock"]');
  const vehicles = page.locator('[data-field="vehicles"]');
  const receipt = page.locator('[data-receive="0"]');
  await page.locator("#business-open").click();
  await tab(1);
  await price.fill("18.75");
  await tab(2);
  await staff.fill("6");
  await tab(3);
  await stock.fill("99");
  await tab(4);
  await vehicles.fill("3");
  await tab(5);
  await page.locator("#biz-lot").selectOption("PO-01");
  await page.locator("[data-hold]").click();
  await page.locator("#biz-lot").selectOption("");
  await page.locator("#biz-order").selectOption("0");
  await receipt.click();
  await saved(page);
  const current = await get("snapshot");
  const { cfg, holds, receipts } = current.state.dashboard;
  assert.deepEqual([cfg.price, cfg.staff, cfg.ingredients[0].stock, cfg.vehicles], [18.75, 6, 99, 3]);
  assert.deepEqual(holds, ["PO-01"]);
  assert.deepEqual(receipts, [["YL-101|0", null]]);

  await page.reload();
  await page.locator("#business-open").click();
  await tab(1);
  assert.equal(await price.inputValue(), "18.75");
  await tab(2);
  assert.equal(await staff.inputValue(), "6");
  await tab(3);
  assert.equal(await stock.inputValue(), "99");
  await tab(4);
  assert.equal(await vehicles.inputValue(), "3");
  await tab(5);
  assert.equal(await receipt.getAttribute("aria-pressed"), "true");
  assert.match(await page.locator('#biz-lot option[value="PO-01"]').innerText(), /拦截/);
  assert.equal((await get("snapshot")).revision, current.revision);
  await receipt.click();
  await saved(page);
  assert.deepEqual((await get("snapshot")).state.dashboard.receipts, []);
  assert.deepEqual((await get("history/" + current.revision)).state.dashboard.receipts, receipts);
});

test("adopted vehicle reservations and fleet-signed receipts belong to the adopted plan", async t => {
  const { page, get } = await open(t, "line");
  await page.locator("#business-open").click();
  await page.locator('#biz-nav [data-page="4"]').click();
  await page.locator('[data-field="deadline"]').fill("13:00");
  await page.locator("#biz-close").click();

  await page.locator("#ops-open").click();
  await page.locator('[data-tab="order"]').click();
  await page.locator('[data-action="adopt"]').click();
  await saved(page);
  const adopted = (await get("snapshot")).state;
  assert.equal(adopted.feed.mode, "planning");
  assert.equal(adopted.dashboard.cfg.vehicles, 3);
  assert.deepEqual(adopted.dashboard.cfg.reservations, [{ vehicle: 3, fee: 120 }]);

  await page.reload();
  await page.locator("#fleet-open").click();
  await page.locator("#fleet-sign").click();
  await page.locator("#fleet-save").click();
  await saved(page);
  const signed = (await get("snapshot")).state;
  assert.equal(signed.demand, adopted.demand);
  assert.deepEqual(signed.dashboard.cfg, adopted.dashboard.cfg);
  assert.ok(signed.dashboard.receipts.length > 0);
  const [receiptKey, description] = signed.dashboard.receipts[0];
  assert.match(description, /\d{2}:\d{2} 已模拟签收/);

  await page.reload();
  await page.locator("#business-open").click();
  await page.locator('#biz-nav [data-page="5"]').click();
  const [order, index] = receiptKey.split("|");
  await page.locator("#biz-order").selectOption({
    label: await page.locator("#biz-order option").filter({ hasText: order }).first().innerText(),
  });
  const receipt = page.locator('[data-receive="' + index + '"]');
  assert.equal(await receipt.getAttribute("aria-pressed"), "true");
  assert.match(await receipt.innerText(), /\d{2}:\d{2} 已模拟签收/);
});

test("opening a line revision from before the dashboard existed clears newer business edits", async t => {
  const { page, get } = await open(t, "line");
  await page.locator("#business-open").click();
  await page.locator('#biz-nav [data-page="1"]').click();
  // Simulate a snapshot written by the previous line client.
  await page.route("**/api/workspaces/line/snapshot", route => {
    const body = route.request().postDataJSON();
    delete body.state.dashboard;
    return route.continue({ postData: JSON.stringify(body) });
  }, { times: 1 });
  const price = page.locator('[data-field="price"]');
  await price.fill("20");
  await saved(page);
  const old = await get("snapshot");
  assert.equal(old.state.dashboard, undefined);
  await price.fill("25");
  await saved(page);
  const latest = await get("snapshot");
  await page.locator("#biz-close").click();
  await page.locator("#source-tag").click();
  await page.getByRole("button", { name: "查看历史" }).click();
  await page.getByLabel("历史版本").selectOption(String(old.revision));
  await page.getByRole("button", { name: "打开版本" }).click();
  await page.locator("#business-open").click();
  await page.locator('#biz-nav [data-page="1"]').click();
  assert.equal(await price.inputValue(), "15");
  assert.equal((await get("snapshot")).revision, latest.revision);
});
