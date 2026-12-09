import { chromium } from "playwright-core";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
try {
  const ctx = await browser.newContext({
    offline: !process.argv[2],
    viewport: { width: 1366, height: 768 },
  });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await p.goto(
    process.argv[2] || pathToFileURL(resolve("dist/show.html")).href,
  );
  const text = (s) => p.locator(s).innerText();
  const click = (k) => p.locator('[data-key="' + k + '"]').click();
  const mode = (m) => p.locator('[data-mode="' + m + '"]').click();
  await p.locator("#visual canvas").waitFor();
  assert.ok(await p.locator("#fallback").isHidden());
  assert.match(await text("#readout"), /11:28/);
  assert.match(await text("#quantity"), /480 \/ 480/);
  await click("delay");
  assert.match(await text("#readout"), /11:31/);
  assert.match(await text("#quantity"), /^0 \/ 480/);
  await p.locator("#wipe").focus();
  await p.keyboard.press("ArrowRight");
  assert.equal(await p.locator("#wipe").getAttribute("aria-valuenow"), "55");
  const handle = await p.locator("#wipe").boundingBox(),
    area = await p.locator("#visual").boundingBox();
  await p.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await p.mouse.down();
  await p.mouse.move(area.x + 0.31 * area.width, handle.y + handle.height / 2, {
    steps: 3,
  });
  await p.mouse.up();
  assert.equal(await p.locator("#wipe").getAttribute("aria-valuenow"), "31");
  await click("compare");
  assert.ok(await p.locator("#comparison").isHidden());
  await click("compare");
  assert.ok(await p.locator("#comparison").isVisible());
  await p.locator("#timeline").focus();
  await p.keyboard.press("ArrowRight");
  assert.match(await text("#quantity"), /480 \/ 480/);
  await click("ring");
  assert.match(await text("#quantity"), /^0 \/ 480/);
  await click("backup");
  assert.match(await text("#readout"), /停驶/);
  await p.locator("summary").click();
  assert.match(await text("#proof-body"), /备用点调拨.+车辆停用/);
  await click("central");
  assert.match(await text("#readout"), /11:44/);
  await mode("cargo");
  assert.match(await text("#verdict"), /学校 A、园区食堂/);
  await click("B08");
  assert.match(await text("#verdict"), /复检通过.+社区餐站/);
  assert.match(await text("#quantity"), /300 份/);
  await mode("replay");
  assert.match(await text("#verdict"), /已签收/);
  await click("back");
  assert.match(await text("#verdict"), /在途.+待签收/);
  await click("C24");
  await click("event");
  assert.match(await text("#verdict"), /已到末站.+待核查/);
  await click("back");
  await p.locator("#play").click();
  await p.waitForTimeout(370);
  await p.locator("#play").click();
  const paused = await text("#time-value");
  await p.waitForTimeout(350);
  assert.equal(await text("#time-value"), paused);
  await p.locator("#reset").click();
  assert.match(await text("#readout"), /11:28/);
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    p.url(),
    "WebGL / deadline boundary / vehicle disable / separate batches / historic rewind / missing receipt / pause / reset / mobile",
  );
} finally {
  await browser.close();
}
