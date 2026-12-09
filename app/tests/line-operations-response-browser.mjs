// Run against the kitchen server with TEST_URL=http://127.0.0.1:<port>/ node --test <this file>.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";

const url = new URL("line.html", process.env.TEST_URL || "http://127.0.0.1:4186/");
const endpoint = new URL("/api/workspaces/line/", url.origin === "https://cuic19053-hue.github.io"
  ? "https://yl-kitchen-records.cuic19053.workers.dev"
  : url.origin);
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined),
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
});
after(async () => browser?.close());

async function openLine(t) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.route("**/api/status", route => route.fulfill({ json: { lineModel: false } }));
  const initial = page.waitForResponse(endpoint + "snapshot");
  await page.goto(url.href);
  const authorization = await (await initial).request().headerValue("authorization");
  async function read(path = "snapshot") {
    const res = await page.request.get(endpoint + path, { headers: { authorization } });
    assert.equal(res.status(), 200);
    return res.json();
  }
  async function saved() {
    await page.locator("#line-workspace [data-workspace-status]").filter({
      hasText: "已保存到数据库",
    }).waitFor({ state: "attached" });
    return read();
  }
  return { page, saved, read };
}

const tab = (p, name) => p.locator('#ops-tabs [data-tab="' + name + '"]').click();
const action = (p, name) => p.locator('#ops-body [data-action="' + name + '"]').click();

test("issued tasks and fault handling survive reload and opening an older revision", async t => {
  const { page, saved, read } = await openLine(t);
  await page.locator("#ops-open").click();
  await tab(page, "tasks");
  const owner = page.locator('[data-owner="0"]');
  await owner.fill("早班 张工");
  await owner.press("Tab");
  await action(page, "issue");
  await action(page, "step-0");
  await action(page, "fault-0");
  const fault = await saved();
  assert.deepEqual(fault.state.operations.tasks[0], { owner: "早班 张工", status: "异常", previous: "已接单" });
  assert.equal(fault.state.operations.issued, true);
  assert.match((await read("history"))[0].label, /异常/);

  await page.reload();
  await page.locator("#ops-open").click();
  await tab(page, "tasks");
  assert.match(await page.locator("#ops-body tbody tr").first().innerText(), /早班 张工\s+异常/);
  assert.equal((await read()).revision, fault.revision);
  await tab(page, "alerts");
  await action(page, "resolve-0");
  await action(page, "resolve-0");
  await tab(page, "tasks");
  assert.match(await page.locator("#ops-body tbody tr").first().innerText(), /早班 张工\s+已接单/);
  await action(page, "step-0");
  await action(page, "step-0");
  const done = await saved();
  assert.equal(done.state.operations.tasks[0].status, "已完成");
  assert.equal(done.state.operations.issues[0].status, "已关闭");

  await page.locator("#ops-close").click();
  await page.locator("#source-tag").click();
  await page.locator("#line-workspace [data-history]").click();
  await page.getByLabel("历史版本").selectOption(String(fault.revision));
  await page.locator("#line-workspace [data-open]").click();
  await page.locator("#ops-open").click();
  await tab(page, "tasks");
  assert.match(await page.locator("#ops-body tbody tr").first().innerText(), /早班 张工\s+异常/);
  assert.equal((await read()).revision, done.revision);
});

test("temperature, recall scope, release and meal accounts survive reload", async t => {
  const { page, saved, read } = await openLine(t);
  await page.locator("#ops-open").click();
  await tab(page, "trace");
  await page.locator('[name="inspector"]').fill("品控 王敏");
  await action(page, "temp");
  await action(page, "recall");
  const held = await saved();
  const ops = held.state.operations;
  assert.deepEqual(held.state.dashboard.holds, [ops.recalls[0].code]);
  assert.ok(ops.recalls[0].affected.length > 0);
  assert.ok(ops.recalls[0].affected[0].evidence.length > 0);
  assert.deepEqual(ops.issues.map(row => row.type), ["批次召回", "温控超限"]);
  assert.match(ops.temps[1][3], /超限/);

  await page.reload();
  await page.locator("#ops-open").click();
  await tab(page, "trace");
  assert.match(await page.locator("#ops-body").innerText(), /品控 王敏/);
  await action(page, "recall");
  await tab(page, "value");
  const cost = page.locator('[name="actualCost"]');
  await cost.fill("1234.50");
  await cost.press("Tab");
  const released = await saved();
  assert.deepEqual(released.state.dashboard.holds, []);
  assert.ok(released.state.operations.recalls[0].released);
  assert.match(released.state.operations.temps[0][3], /解除/);
  await page.reload();
  await page.locator("#ops-open").click();
  await tab(page, "value");
  assert.equal(Number(await cost.inputValue()), 1234.5);
  assert.equal((await read()).revision, released.revision);
});

test("emergency decisions resume with their follow-up history, selected plan and adoption", async t => {
  const { page, saved, read } = await openLine(t);
  await page.locator("#insert-live").click();
  await page.locator("#inc-result [data-choice]").first().waitFor();
  const choices = page.locator("#inc-result [data-choice]");
  assert.ok(await choices.count() >= 2);
  await choices.nth(1).click();
  await page.locator("#inc-question").fill("为什么这样选？");
  await page.locator("#inc-question").press("Enter");
  const reply = await page.locator("#inc-result .plan-note").first().innerText();
  const turns = await page.locator("#inc-history button").allTextContents();
  assert.equal(turns.length, 2);
  await page.locator("#inc-apply").click();
  const adopted = await saved();
  assert.equal(adopted.state.incident.index, 1);
  assert.equal(adopted.state.incident.adopted, true);
  assert.match(adopted.state.incident.history[0].text, /此刻插单/);

  await page.reload();
  await page.locator("#emergency").click();
  assert.deepEqual(await page.locator("#inc-history button").allTextContents(), turns);
  assert.equal(await page.locator("#inc-result .plan-note").first().innerText(), reply);
  assert.equal(await page.locator("#inc-result .chosen").getAttribute("data-choice"), "1");
  assert.match(await page.locator("#inc-state").innerText(), /已采用/);
  assert.equal((await read()).revision, adopted.revision);
  await page.locator("#inc-history [data-history='0']").click();
  assert.equal((await saved()).state.incident.history.length, 1);
  assert.equal((await read("history/" + adopted.revision)).state.incident.history.length, 2);
  await page.locator("#inc-close").click();
  await page.locator("#reset").click();
  assert.equal((await saved()).state.incident, null);
});
