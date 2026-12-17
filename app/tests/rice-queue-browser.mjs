// TEST_URL accepts a local server, a public site/repository path, or its rice.html.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { buffer } from "node:stream/consumers";
import { after, before, test } from "node:test";
import Papa from "papaparse";
import { chromium } from "playwright-core";

const base = new URL(process.env.TEST_URL || "http://127.0.0.1:4186/");
if (!base.pathname.endsWith("/") && !/\.html?$/i.test(base.pathname)) base.pathname += "/";
const url = new URL("rice.html?case=multi-line", base);
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined),
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
});
after(() => browser?.close());

async function open(t, width = 1280, height = 720) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  page.setDefaultTimeout(20000);
  assert.ok((await page.goto(url.href)).ok());
  await page.locator("#queue-lines").waitFor();
  await page.locator("[data-workspace-status]").first().filter({ hasText: "数据库已连接" }).waitFor({ state: "attached" });
  return page;
}

async function saved(page) {
  await page.locator("[data-workspace-status]").first().filter({ hasText: "已保存到数据库" }).waitFor({ state: "attached" });
}

const group = (page, status) => page.getByRole("button", { name: status, exact: true });
const rows = page => page.locator("#queue-lines button");
const counts = page => page.locator(".handover-counts dd").allTextContents();
async function exportRows(page, selector = "#file-export") {
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator(selector).click()]);
  assert.equal(download.suggestedFilename(), "仓库交接清单.csv");
  const parsed = Papa.parse((await buffer(await download.createReadStream())).toString("utf8"), { header: true, skipEmptyLines: true });
  assert.deepEqual(parsed.errors, []);
  return parsed.data;
}

async function onFirstScreen(locator) {
  const box = await locator.evaluate(node => {
    const { x, y, width, height, right, bottom } = node.getBoundingClientRect();
    const target = document.elementFromPoint(x + width / 2, y + height / 2);
    return { x, y, width, height, right, bottom, vw: innerWidth, vh: innerHeight, scrollY, hit: node.contains(target) };
  });
  assert.ok(box.scrollY === 0 && box.width > 0 && box.height > 0 && box.x >= 0 && box.y >= 0 &&
    box.right <= box.vw && box.bottom <= box.vh && box.hit, JSON.stringify(box));
}

for (const [width, height] of [[1280, 720], [1024, 768], [360, 640]]) {
  test(`status shortcuts, current action and 5D locations at ${width}×${height}`, async t => {
    const page = await open(t, width, height);
    assert.deepEqual(await counts(page), ["3", "1", "1"]);
    assert.equal(await rows(page).count(), 3);
    await onFirstScreen(group(page, "需复核"));
    await onFirstScreen(page.locator("#file-confirm"));
    await onFirstScreen(page.locator("#file-route strong"));
    assert.match(await page.locator("#file-route").innerText(), /复核待退 → 退回货位[\s\S]*退回 6 袋/);
    assert.ok(await page.locator("#rice-world[data-action-zone=old] [data-zone=old]").isVisible());
    await group(page, "已完成").click();
    assert.equal(await rows(page).count(), 1);
    assert.match(await rows(page).innerText(), /行 40/);
    assert.ok(await page.locator("#file-confirm").isHidden());
    await group(page, "需复核").click();
    await onFirstScreen(page.locator("#edit-review-note"));
    const vouchers = page.locator("#review-sources tr");
    assert.equal(await vouchers.count(), 4);
    assert.match(await vouchers.nth(2).innerText(), /P-50[\s\S]*第6行[\s\S]*燕麦片[\s\S]*1 kg[\s\S]*2 包/);
    assert.match(await vouchers.nth(3).innerText(), /P-50[\s\S]*第7行[\s\S]*3 包/);
    assert.ok(await page.locator(".warehouse-metrics").isHidden());
    assert.ok(await page.locator(".timeline").isHidden());
    await group(page, "待处置").click();
    await rows(page).filter({ hasText: "行 30" }).click();
    assert.equal(await page.locator("#file-confirm").innerText(), "确认退库 3 袋");
    await page.locator("#file-line").selectOption("0");
    await page.locator("#file-confirm").click();
    await page.locator("#save-guard").waitFor({ state: "hidden" });
    assert.match(await page.locator("#file-route").innerText(), /待拣货位 → 待发区[\s\S]*补拣 12 箱/);
    await page.locator("#rice-world [data-zone=new]").click();
    assert.match(await page.locator("#file-evidence").innerText(), /新版.*第2行/s);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });
}

async function note(page, text) {
  await page.locator("#edit-review-note").click();
  await page.locator("#note-text").fill(text);
  await page.getByRole("button", { name: "保存备注" }).click();
  await saved(page);
}

test("review note persists with its order, line and physical receipts across reload, manual mode and both CSV entries", async t => {
  const page = await open(t);
  const initial = await exportRows(page);
  await group(page, "需复核").click();
  await page.locator("#edit-review-note").click();
  await page.locator("#note-text").fill("   ");
  await page.getByRole("button", { name: "保存备注" }).click();
  assert.ok(await page.locator("#review-editor").isVisible());
  assert.equal(await page.locator("#note-text").evaluate(node => node.checkValidity()), false);
  await page.locator("#cancel-note").click();
  const text = '请仓管核对 P-50 的两条记录，\n回电后注明“有效行”。';
  await note(page, text);
  await page.reload();
  await page.locator("#review-record p").filter({ hasText: "有效行" }).waitFor();
  assert.equal(await page.locator("#review-record p").textContent(), text);
  assert.deepEqual(await counts(page), ["3", "1", "1"]);
  assert.ok(await page.locator("#file-confirm").isHidden());
  const expected = initial.map(row => ({ ...row, 复核备注: row.行号 === "50" ? text : "" }));
  assert.deepEqual(await exportRows(page), expected);
  await page.locator("#open-import").click();
  assert.deepEqual(await exportRows(page, ".ri-handover"), expected);
  await page.locator(".ri-close").click();
  await page.locator("#exit-file").click();
  assert.ok(await page.locator("#review-dossier").isHidden());
  assert.ok(await page.locator("#edit-quantity").isVisible());
  await page.locator("#open-import").click();
  await page.locator(".ri-apply").click();
  assert.equal(await page.locator("#review-record p").textContent(), text);
  await page.locator("#edit-review-note").click();
  await page.locator("#note-text").fill("取消的改动");
  await page.keyboard.press("Escape");
  assert.deepEqual(await exportRows(page), expected);
});

const orderHeader = ["订单号", "行号", "品名", "单位", "数量", "版本"];
const prepHeader = ["订单号", "行号", "备货单号", "品名", "单位", "已拣数量"];
const orderTable = (id, version) => [orderHeader, ...["010", "050"].map(line => [id, line, "米", "袋", 10, version])];
const prepTable = (id, ticket) => [prepHeader, ...["010", "050"].flatMap(line => [1, 2].map(n => [id, line, ticket + line, "米", "袋", n]))];

async function upload(page, label, name, data) {
  const input = page.getByLabel(label, { exact: true });
  await input.setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(Papa.unparse(data)) });
  const card = page.locator(".ri-slot").filter({ has: input });
  await card.locator(".ri-file-status").filter({ hasText: "本地文件" }).waitFor();
  assert.equal(await card.locator(".ri-filename").innerText(), name);
  await saved(page);
}

test("all-review imports isolate two blocked lines and keep replacement drafts independent of the applied vouchers", async t => {
  const page = await open(t);
  await page.locator("#open-import").click();
  const id = "T02-双行复核";
  await upload(page, "变更前订单", "原单.csv", orderTable(id, "V1"));
  await upload(page, "变更后订单", "新版.csv", orderTable(id, "V2"));
  await upload(page, "备货记录", "重复.csv", prepTable(id, "PA-"));
  assert.ok(await page.locator(".ri-apply").isDisabled());
  await page.getByRole("button", { name: "打开复核队列" }).click();
  assert.deepEqual(await counts(page), ["0", "0", "2"]);
  assert.ok(await group(page, "待处置").isDisabled());
  assert.ok(await page.locator("#file-next").isHidden());
  await note(page, "请核实 PA-010");
  await rows(page).filter({ hasText: "行 050" }).click();
  assert.equal(await page.locator("#review-record p").innerText(), "尚未登记");
  await note(page, "请核实 PA-050");
  const applied = await exportRows(page);
  assert.deepEqual(applied.map(row => [row.订单号, row.行号, row.复核备注, row.交接状态, row.已确认退回, row.已确认补拣, row.待退回, row.待补拣]), [
    [id, "010", "请核实 PA-010", "需复核", "", "", "", ""],
    [id, "050", "请核实 PA-050", "需复核", "", "", "", ""],
  ]);
  await page.locator("#open-import").click();
  await upload(page, "备货记录", "重复.csv", prepTable(id, "PB-"));
  await page.reload();
  await page.locator(".ri-status").filter({ hasText: "核对受阻" }).waitFor();
  const draft = await exportRows(page, ".ri-handover");
  assert.ok(draft.every(row => row.复核备注 === "" && row.关联备货单.includes("PB-")));
  await page.locator(".ri-close").click();
  assert.deepEqual(await exportRows(page), applied);
  await page.locator("#open-import").click();
  await page.getByRole("button", { name: "打开复核队列" }).click();
  assert.equal(await page.locator("#review-record p").innerText(), "尚未登记");
  assert.deepEqual(await exportRows(page), draft);
});

test("a pre-queue snapshot restores its live stage and accepts its first review note", async t => {
  const page = await open(t);
  await page.locator("#file-confirm").click();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  await saved(page);
  // Recreate a snapshot written before detailed evidence rows and review notes.
  const path = "**/api/workspaces/rice/snapshot";
  await page.route(path, async route => {
    const response = await route.fetch();
    const snapshot = await response.json();
    delete snapshot.state.handover.reviewNotes;
    for (const line of snapshot.state.handover.result.lines) delete line.evidence;
    await route.fulfill({ response, json: snapshot });
  });
  await page.reload();
  await page.locator("#file-confirm").filter({ hasText: "确认补拣 12 箱" }).waitFor();
  await page.unroute(path);
  await group(page, "需复核").click();
  await note(page, "旧记录接续复核");
  const rows = await exportRows(page);
  assert.equal(rows[0].已确认退回, "6");
  assert.equal(rows[4].复核备注, "旧记录接续复核");
});

test("shift handover groups every line, retains unresolved evidence and follows live confirmations", async t => {
  const page = await open(t, 390, 844);
  await page.locator("#open-shift").click();
  assert.equal(await page.locator("#shift-summary").innerText(), "待处置 3 行 / 需复核 1 行 / 已完成 1 行");
  const first = page.locator('#shift-lines [data-status="待处置"] button').first();
  assert.match(await first.innerText(), /待退.*6 袋.*待补拣.*12 箱/s);
  await page.locator('#shift-lines [data-status="需复核"] button').click();
  await note(page, "交早班核查备货原件");
  await page.locator("#open-shift").click();
  assert.match(await page.locator('#shift-lines [data-status="需复核"]').innerText(), /交早班核查备货原件/);
  await first.click();
  await page.locator("#file-confirm").click();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  await page.locator("#open-shift").click();
  assert.match(await first.innerText(), /已退.*6 袋.*待补拣.*12 箱/s);
  assert.doesNotMatch(await first.innerText(), /待退/);
  await page.locator("#copy-shift").click();
  await page.locator("#shift-message").filter({hasText:/复制/}).waitFor();
  assert.match(await page.locator("#shift-text").inputValue(), /交早班核查备货原件/);
  assert.ok(await page.locator("#shift-sheet").evaluate(el => el.scrollWidth <= el.clientWidth));
});
