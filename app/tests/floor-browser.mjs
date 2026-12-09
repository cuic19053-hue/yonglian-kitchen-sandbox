import { chromium } from "playwright-core";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
});
try {
  const ctx = await browser.newContext({
    viewport: { width: 1430, height: 845 },
    offline: !process.argv[2],
  });
  const page = await ctx.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto(
    process.argv[2] || pathToFileURL(resolve("dist/floor.html")).href,
  );
  const loc = (s) => page.locator(s),
    click = (s) => loc(s).click(),
    text = (s) => loc(s).innerText(),
    act = (t) => click('[data-act="' + t + '"]');
  await loc("#pins button").first().waitFor();
  assert.equal(await loc("#world canvas").count(), 1);
  await page.waitForTimeout(400);
  if (process.env.FLOOR_SHOT)
    await page.screenshot({ path: process.env.FLOOR_SHOT });
  await click("#case-context");
  assert.match(await text("#quote"), /480 份/);
  await click("#close");
  await click("[data-doc=MSG-08]");
  assert.match(await text("#quote"), /七箱/);
  await click("#close");
  if (process.argv[2]?.startsWith("http://127.0.0.1:4187")) {
    await loc(".ai summary").filter({ hasText: "本机模型" }).click();
    await loc(".ai input").fill("系统为什么写了八箱？");
    await click(".ai form button");
    await loc(".ai p").filter({ hasText: "装车单" }).waitFor();
    assert.match(await text(".ai p"), /POD-08/);
  }
  await act("attach");
  assert.match(await text("#feedback"), /不符/);
  assert.ok(await loc("[data-act=receive]").isDisabled());
  await act("hold");
  await act("attach");
  await act("receive");
  assert.match(await text("#message"), /仍缺 60 份/);
  await act("follow");
  assert.match(await text("#message"), /调度已接手/);
  await page.reload();
  await loc("#pins button").first().waitFor();
  await click("[data-st=dock]");
  await click("[data-job=SO-08]");
  assert.match(await text("#message"), /尚待交付/);
  await loc("#time").evaluate((e) => {
    e.value = 677;
    e.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.match(await text("#title"), /在途/);
  assert.equal(await loc("[data-doc=RC-A8]").count(), 0);
  await click("#live");
  await click("#reset");
  await loc("#pins button").filter({ hasText: "备货区" }).click();
  await act("pick");
  assert.match(await text("#title"), /等待发车/);
  await act("depart");
  await act("arrive");
  await act("receive");
  assert.match(await text("#stats"), /实收\s*4 箱/);
  await click("#reset");
  await page.setViewportSize({ width: 390, height: 844 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS 3D 工位、AI/凭证、错单隔离、短收待补、跨岗交接、历史回放、刷新恢复、窄屏",
  );
} finally {
  await browser.close();
}
