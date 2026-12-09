import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
const macChrome =
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const executablePath =
  process.env.CHROME_PATH || (existsSync(macChrome) ? macChrome : undefined);
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const loc = (s) => page.locator(s);
  const txt = (s) => loc(s).innerText();
  const reset = async () => {
    await loc("#reset").click();
    await page.waitForTimeout(900);
  };
  const range = async (id, v) => {
    await loc("#" + id).fill(String(v));
    await loc("#" + id).dispatchEvent("input");
  };
  const changeBatch = async (batch) => {
    await loc("#batch-switch").click();
    await loc("#choose-batch").selectOption(batch);
    await loc("#params button").click();
  };
  await page.goto(process.env.TEST_URL || "http://127.0.0.1:4186");
  await loc(".op-cover-actions [data-desk]").click();
  await loc(".map-label.chosen.danger").waitFor();
  assert.equal(await loc(".map-label.danger").count(), 2);
  assert.equal(
    await loc(".map-label.danger").filter({ hasText: "社区餐站" }).count(),
    0,
  );
  await loc(".truck-label").click();
  assert.match(await txt("#dialog-body"), /B08[\s\S]*同车独立批次/);
  await loc("#close").click();
  await changeBatch("B08");
  assert.match(await txt(".sites"), /社区餐站/);
  assert.doesNotMatch(await txt(".sites"), /学校 A/);
  assert.equal(await loc(".map-label.danger").count(), 0);
  await changeBatch("C24");
  await loc("[data-site=school]").first().click();
  assert.match(await txt("#aside-body"), /签收记录缺失 · 待核查/);
  await reset();
  await loc(".map-label.chosen").click();
  assert.match(await txt(".chain"), /PR-017/);
  assert.match(await txt(".chain"), /OUT-171/);
  assert.match(await txt(".chain"), /RC-171/);
  assert.doesNotMatch(await txt(".chain"), /OUT-081|OUT-172/);
  await loc('.chain [data-record="RC-171"]').click();
  assert.match(await txt(".ticket"), /收餐验收岗/);
  assert.equal(await txt("#readout"), "10:15");
  await reset();
  const finalTruck = await loc(".truck-label").getAttribute("style");
  await range("time", 605);
  assert.equal(await txt("#readout"), "10:05");
  assert.match(await txt("#eventline"), /在途/);
  await page.waitForTimeout(250);
  assert.notEqual(await loc(".truck-label").getAttribute("style"), finalTruck);
  assert.match(await txt(".map-label.chosen"), /待签收/);
  await reset();
  await loc("#backup").uncheck();
  assert.match(await txt(".plan.reserve"), /备用车已停用/);
  assert.equal(
    await txt(".plan.reserve .plan-metrics div:nth-child(2) strong"),
    "0",
  );
  assert.match(await txt(".judgment"), /无法足额/);
  await loc("#backup").check();
  await range("dispatch", 680);
  assert.equal(
    await txt(".central .plan-metrics div:first-child strong"),
    "11:44",
  );
  assert.equal(
    await txt(".reserve .plan-metrics div:first-child strong"),
    "11:35",
  );
  await range("capacity", 320);
  assert.match(await txt(".reserve .reason"), /限载 320/);
  assert.match(await txt(".central .reason"), /限载 320/);
  await reset();
  await loc("#q").fill("A17 备用车延迟 22 分钟，学校A 11:30 能赶上吗？");
  await loc("#run").click();
  await loc("#notice").filter({ hasText: "11:30" }).waitFor();
  await loc('.chain [data-record="RC-171"]').waitFor({ timeout: 18000 });
  assert.equal(await txt("#readout"), "10:40");
  await reset();
  await loc(".reserve [data-preview]").click();
  await loc("#play").click();
  await loc('[data-clock="678"]').click();
  assert.equal(await txt("#readout"), "11:18");
  assert.match(await txt(".forecast-state"), /交接中/);
  await range("time", 670);
  assert.match(await txt(".forecast-state"), /在途/);
  assert.match(await txt(".forecast-state"), /600 份/);
  await loc("#backup").uncheck();
  assert.match(await txt("#eventline"), /无补供班次/);
  await loc("#exit-preview").click();
  assert.equal(await txt("#readout"), "10:40");
  await reset();
  const before = await loc(".map-label.chosen").getAttribute("style");
  const canvas = await loc("#stage canvas").boundingBox();
  await page.mouse.move(
    canvas.x + canvas.width * 0.5,
    canvas.y + canvas.height * 0.8,
  );
  await page.mouse.down();
  await page.mouse.move(
    canvas.x + canvas.width * 0.5 + 95,
    canvas.y + canvas.height * 0.8,
    { steps: 8 },
  );
  await page.mouse.up();
  await page.waitForTimeout(700);
  assert.notEqual(await loc(".map-label.chosen").getAttribute("style"), before);
  await loc("#demo").click();
  await loc("#demo").filter({ hasText: "暂停演示" }).click();
  const paused = await txt("#readout");
  await page.waitForTimeout(2600);
  assert.equal(await txt("#readout"), paused);
  await loc("#demo").click();
  await page.waitForFunction(
    () => document.querySelector("#demo").textContent.trim() === "开始演示",
    {},
    { timeout: 27000 },
  );
  assert(await loc("#plan-results").isVisible());
  await reset();
  await page.screenshot({ path: "/tmp/yl-verified-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await loc("#batch-switch").click();
  await loc("#close").click();
  const portable = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  const remote = [];
  portable.on("request", (r) => {
    if (/^https?:/.test(r.url())) remote.push(r.url());
  });
  await portable.context().setOffline(true);
  await portable.goto(
    pathToFileURL(resolve("dist/永联央厨异常处置沙盘.html")).href,
  );
  await portable.locator(".op-cover-actions [data-desk]").click();
  await portable.locator(".map-label.chosen.danger").waitFor();
  await portable.locator("#backup").uncheck();
  assert.match(
    await portable.locator(".reserve .reason").innerText(),
    /备用车已停用/,
  );
  assert.deepEqual(remote, []);
  assert.deepEqual(errors, []);
  console.log(
    "PASS 桌面交互、回放与镜头、证据定位、三个批次、双方案联算、离线指令、演示暂停与续播、窄屏、断网单文件",
  );
} finally {
  await browser.close();
}
