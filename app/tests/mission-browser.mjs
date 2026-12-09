import { chromium } from "playwright-core";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
});
try {
  const context = await browser.newContext({
    viewport: { width: 1200, height: 760 },
    offline: true,
  });
  const page = await context.newPage();
  const errors = [],
    requests = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url());
  });
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const loc = (s) => page.locator(s),
    text = (s) => loc(s).innerText(),
    click = (s) => loc(s).click();
  await page.goto(
    pathToFileURL(resolve("dist/永联央厨异常处置沙盘.html")).href,
  );
  assert(await loc("#op-start").isVisible());
  await click("#op-audio");
  assert.equal(await loc("#op-audio").getAttribute("aria-pressed"), "true");
  await click("#op-brief-open");
  await loc("#q").fill("A17 备用车晚到 20 分钟，学校 A 11:30 还能开餐吗？");
  await click("#run");
  await loc("#op-interact").filter({ hasText: "查验入库单" }).waitFor();
  await click("#op-menu");
  assert(await loc("#op-paused").isVisible());
  await page.keyboard.press("Escape");
  assert(!(await loc("#op-paused").isVisible()));
  const before = await loc("#op-map").evaluate((el) => el.toDataURL());
  await page.keyboard.down("d");
  await page.waitForTimeout(550);
  await page.keyboard.up("d");
  await page.waitForTimeout(250);
  assert.notEqual(
    await loc("#op-map").evaluate((el) => el.toDataURL()),
    before,
    "移动后应更新园区位置",
  );
  for (const type of ["入库", "加工", "出库", "签收"]) {
    const action = loc("#op-interact");
    await loc("#op-objective")
      .filter({ hasText: "核对" + type + "单" })
      .waitFor();
    if (!(await action.innerText()).includes("查验" + type + "单"))
      await action.click();
    await action
      .filter({ hasText: "查验" + type + "单" })
      .waitFor({ timeout: 30000 });
    if (type === "入库")
      await page.screenshot({ path: "/tmp/yl-op-scanner.png" });
    await page.keyboard.press("e");
  }
  await loc("[data-assign=reserve]").waitFor();
  assert.match(await text("[data-assign=central]"), /11:44/);
  assert.match(await text("[data-assign=reserve]"), /11:28/);
  await click("[data-assign=central]");
  await click("#op-interact");
  assert.match(await text("#op-panel"), /供餐超时[\s\S]*11:44/);
  await click("#op-rechoose");
  await click("[data-assign=reserve]");
  await loc("#op-channel").filter({ hasText: "配送调度" }).waitFor();
  await click("#op-menu");
  const paused = await text("#op-clock");
  await page.waitForTimeout(500);
  assert.equal(await text("#op-clock"), paused);
  await click("#op-resume");
  await loc("#op-ride-stops button").filter({ hasText: "发车" }).click();
  await click("#op-camera");
  assert.match(await text("#op-camera"), /外部跟拍/);
  await click("#op-interact");
  assert.match(await text("#op-panel"), /按时供餐[\s\S]*11:28/);
  await click("#op-inject");
  assert.match(
    await text("#op-panel"),
    /供餐超时[\s\S]*11:31[\s\S]*逾时 1 分钟/,
  );
  await page.screenshot({ path: "/tmp/yl-op-verdict.png" });
  await click("#op-inject");
  assert.match(await text("#op-panel"), /按时供餐/);
  await click("#op-inject");
  await click("#op-panel [data-desk]");
  assert.equal(await loc("#delay").inputValue(), "23");
  await click("#field-launch");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "/tmp/yl-op-cover-mobile.png" });
  await click("#op-start");
  await loc("#op-interact").filter({ hasText: "查验入库单" }).waitFor();
  await click("#op-menu");
  await click("#op-restart");
  await click("#op-menu");
  await click("#op-paused [data-desk]");
  await context.close();
  const touchContext = await browser.newContext({
    offline: true,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const mobile = await touchContext.newPage();
  mobile.on("pageerror", (e) => errors.push(e.message));
  mobile.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  mobile.on("request", (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url());
  });
  await mobile.goto(
    pathToFileURL(resolve("dist/永联央厨异常处置沙盘.html")).href,
  );
  await mobile.locator("#op-brief-open").tap();
  await mobile.locator("#q").fill("C24 学校 A 11:30");
  await mobile.locator("#run").tap();
  await mobile
    .locator("#op-interact")
    .filter({ hasText: "查验入库单" })
    .waitFor();
  assert.match(await mobile.locator("#op-radio").innerText(), /C24/);
  const pad = mobile.locator("#op-joystick");
  assert(await pad.isVisible());
  const rect = await pad.boundingBox();
  const cdp = await touchContext.newCDPSession(mobile);
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2;
  const image = await mobile
    .locator("#op-map")
    .evaluate((el) => el.toDataURL());
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: x + 25, y }],
  });
  await mobile.waitForTimeout(660);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  assert.notEqual(
    await mobile.locator("#op-map").evaluate((el) => el.toDataURL()),
    image,
  );
  await mobile.locator("#op-menu").tap();
  await mobile.locator("#op-paused [data-desk]").tap();
  assert.match(await mobile.locator(".case-title").innerText(), /C24/);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
  console.log(
    "PASS 断网开场、实际移动、查验四笔单据、两种发车方案、冻结时钟、翻转结局、撤回与参数带回、窄屏重入。",
  );
} finally {
  await browser.close();
}
