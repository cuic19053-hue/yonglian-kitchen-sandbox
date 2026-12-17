// From app/: node --test tests/rice-browser.mjs
// TEST_URL can be a site root, a Pages repository path, or the full rice.html URL.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { buffer } from "node:stream/consumers";
import { after, before, test } from "node:test";
import { strToU8, zipSync } from "fflate";
import Papa from "papaparse";
import { chromium } from "playwright-core";

const base = new URL(process.env.TEST_URL || "http://127.0.0.1:4186/");
if (!base.pathname.endsWith("/") && !/\.html?$/i.test(base.pathname)) base.pathname += "/";
const rice = new URL("rice.html", base);
const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
let browser;

before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || (existsSync(macChrome) ? macChrome : undefined),
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
});
after(async () => browser?.close());

async function openRice(t, { sample = false, mobile = false, viewport = { width: 1365, height: 900 } } = {}) {
  const context = await browser.newContext(mobile
    ? { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true }
    : { viewport });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, [], "uncaught browser exceptions");
  });
  page.setDefaultTimeout(15_000);
  const url = new URL(rice);
  if (sample) url.searchParams.set("case", "school-change");
  const response = await page.goto(url.href);
  assert.ok(response?.ok(), `${response?.status()} at ${url.href}`);
  await page.locator(sample ? "#file-order" : "#edit-quantity").waitFor();
  await page.locator('dialog[aria-label="读取工作记录"]').waitFor({ state: "hidden", timeout: 60_000 });
  return page;
}

const orderId = "T02-0065";
const orderHeader = ["订单号", "行号", "商品编码", "品名", "规格", "单位", "数量", "交期", "版本"];
const prepHeader = ["订单号", "行号", "备货单号", "商品编码", "品名", "规格", "单位", "已拣数量"];
const oldRice = ["TEST-A", "测试长粒米", "25kg", "袋"];
const newRice = ["TEST-B", "测试圆粒米", "20kg", "袋"];
const orderRow = (goods, version, due = "2026-12-15") => [orderId, "010", ...goods, 65, due, version];
const beforeRows = [orderHeader, [], orderRow(oldRice, "V2")];
const afterRows = [orderHeader, orderRow(newRice, "V3")];
const prepRows = [prepHeader, [orderId, "010", "P-12", ...oldRice, 12], [], [orderId, "010", "P-08", ...oldRice, 8]];

// A single-sheet Open XML workbook. Use actual numeric cells for quantities
// and explicit cell addresses so that a blank physical row survives decoding.
function workbook(rows) {
  const sheetNS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const packageNS = "http://schemas.openxmlformats.org/package/2006";
  const relNS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const sheet = rows.map((values, index) => {
    const row = index + 1;
    const cells = values.map((value, col) => {
      const ref = String.fromCharCode(65 + col) + row;
      if (typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`;
      const text = value.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
      return `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
    });
    return `<row r="${row}">${cells.join("")}</row>`;
  });
  const relationship = (kind, target) => `<Relationships xmlns="${packageNS}/relationships"><Relationship Id="rId1" Type="${relNS}/${kind}" Target="${target}"/></Relationships>`;
  const parts = {
    "[Content_Types].xml": `<Types xmlns="${packageNS}/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    "_rels/.rels": relationship("officeDocument", "xl/workbook.xml"),
    "xl/workbook.xml": `<workbook xmlns="${sheetNS}" xmlns:r="${relNS}"><sheets><sheet name="明细" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": relationship("worksheet", "worksheets/sheet1.xml"),
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${sheetNS}"><sheetData>${sheet.join("")}</sheetData></worksheet>`,
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)]))));
}

async function upload(page, slot, name, rows) {
  const xlsx = name.endsWith(".xlsx");
  const input = page.getByLabel(slot, { exact: true });
  const bytes = xlsx ? workbook(rows) : Buffer.from("\uFEFF" + Papa.unparse(rows));
  await input.setInputFiles({
    name,
    mimeType: xlsx ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv",
    buffer: bytes,
  });
  const card = page.locator(".ri-slot").filter({ has: input });
  await card.locator(".ri-file-status").filter({ hasText: "本地文件" }).waitFor();
  assert.equal(await card.locator(".ri-filename").innerText(), name);
  return bytes;
}

async function exportTable(page, selector, filename) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator(selector).click(),
  ]);
  assert.equal(download.suggestedFilename(), filename);
  const stream = await download.createReadStream();
  assert.ok(stream, "CSV download could not be opened");
  const parsed = Papa.parse((await buffer(stream)).toString("utf8"), { header: true, skipEmptyLines: true });
  assert.deepEqual(parsed.errors, []);
  return parsed.data;
}

async function exportRow(page) {
  const rows = await exportTable(page, ".ri-export", "学校改单核对清单.csv");
  assert.equal(rows.length, 1);
  return rows[0];
}

function assertPicks(row, filename, first, second, lastRow) {
  assert.deepEqual(row.关联备货单及原行.split(" / "), [
    `${first} (12) · ${filename} 第2行`,
    `${second} (8) · ${filename} 第${lastRow}行`,
  ]);
}

async function expectMetrics(page, old, pick) {
  assert.equal(await page.locator("#metric-old").innerText(), old + " 袋");
  assert.equal(await page.locator("#metric-pick").innerText(), pick + " 袋");
}

async function completeChange(page) {
  const confirm = page.locator("#file-confirm");
  await expectMetrics(page, 20, 65);
  assert.equal(await confirm.innerText(), "确认退库 20 袋");
  await confirm.click();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  await expectMetrics(page, 0, 65);
  assert.equal(await confirm.innerText(), "确认补拣 65 袋");
  await confirm.click();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  await expectMetrics(page, 65, 0);
  assert.ok(await confirm.isHidden());
  assert.equal(await page.locator("#file-tag").innerText(), "已复核");
}

test("plain rice.html opens the editable original workflow and replays the old order", async t => {
  const page = await openRice(t);
  assert.ok(await page.locator("#file-order").isHidden());
  await page.locator("#edit-quantity").fill("37");
  await page.locator("#primary").click();
  await expectMetrics(page, 20, 37);
  await page.locator("#primary").click();
  await page.locator("#primary").click();
  assert.match(await page.locator("#evidence").innerText(), /普通大米\s*37\s*袋/);
  await page.locator("#steps button").first().click();
  assert.ok(await page.locator("#new-line").isHidden());
  assert.match(await page.locator("#evidence").innerText(), /原单 V1/);
  await page.locator("#primary").click();
  assert.equal(await page.locator("#stage-tag").innerText(), "备货完成");
});

test("school-change deep link on mobile exports the sample evidence and completes both moves", async t => {
  const page = await openRice(t, { sample: true, mobile: true });
  assert.match(await page.locator("#file-origin").innerText(), /合成示例.*换品改单/);
  await page.locator("#file-order .mobile-order-link").tap();
  await page.locator("#open-import").tap();
  const sample = await exportRow(page);
  assert.equal(sample.本次改单待退, "20");
  assert.equal(sample.本次改单待补拣, "65");
  assertPicks(sample, "演示-备货记录.csv", "DEMO-P01", "DEMO-P02", 3);
  assert.ok(await page.locator("dialog.rice-import").isVisible(), "export should keep the current report open");
  const widths = await page.evaluate(() => [
    document.documentElement.clientWidth, document.documentElement.scrollWidth,
    document.querySelector(".ri-body").clientWidth, document.querySelector(".ri-body").scrollWidth,
  ]);
  assert.ok(widths[0] <= 375 && widths[1] <= widths[0] + 1 && widths[3] <= widths[2] + 1,
    `mobile viewport/content and dialog widths: ${widths}`);
  await page.getByRole("button", { name: "关闭核对面板" }).tap();
  await completeChange(page);
});

test("three uploaded files retain physical order and pick rows through return, pick and history", async t => {
  const page = await openRice(t);
  await page.locator("#open-import").click();
  await upload(page, "变更前订单", "原单.csv", beforeRows);
  await upload(page, "变更后订单", "改单.xlsx", afterRows);
  await upload(page, "备货记录", "备货.xlsx", prepRows);
  const row = await exportRow(page);
  assert.equal(row.订单号, orderId);
  assert.equal(row.行号, "010");
  assert.equal(row.数据来源, "本地文件");
  assert.deepEqual([row.原单来源, row.新单来源], ["原单.csv 第3行", "改单.xlsx 第2行"]);
  assert.deepEqual([row.已拣, row.本次改单待退, row.本次改单待补拣], ["20", "20", "65"]);
  assertPicks(row, "备货.xlsx", "P-12", "P-08", 4);
  await page.locator(".ri-apply").click();
  for (const [zone, ref] of [["old", row.原单来源], ["new", row.新单来源], ["dock", "备货.xlsx 第4行"]]) {
    await page.locator(`[data-zone="${zone}"]`).click();
    assert.ok((await page.locator("#file-evidence").innerText()).includes(ref), ref);
  }
  await completeChange(page);
  const steps = page.locator("#steps button");
  await steps.nth(0).click();
  assert.ok(await page.locator("#file-versions .replacement").isHidden());
  assert.match(await page.locator("#file-evidence").innerText(), /原单\.csv 第3行/);
  await steps.nth(1).click();
  assert.match(await page.locator("#file-detail").innerText(), /已拣 20 袋/);
  await page.locator("#file-confirm").click();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  await expectMetrics(page, 65, 0);
  assert.match(await page.locator("#file-detail").innerText(), /测试圆粒米.*65 袋/);
});

test("an unchanged revision and a deadline-only revision leave staged rice in place", async t => {
  const page = await openRice(t);
  await page.locator("#open-import").click();
  await upload(page, "变更前订单", "原单.xlsx", beforeRows);
  await upload(page, "备货记录", "备货.csv", prepRows);
  for (const [due, expected] of [["2026-12-15", "无变化"], ["2026-12-17", "交期变更"]]) {
    // Independent exercises: a changed deadline cannot overwrite the same version.
    if (expected === "交期变更") {
      await upload(page, "变更前订单", "原单V3.csv", [orderHeader, orderRow(oldRice, "V3")]);
    }
    await upload(page, "变更后订单", "新版.csv", [orderHeader, orderRow(oldRice, expected === "无变化" ? "V3" : "V4", due)]);
    const row = await exportRow(page);
    assert.equal(row.核对结果, expected);
    assert.deepEqual([row.已拣, row.本次改单待退, row.本次改单待补拣], ["20", "0", "0"]);
    await page.locator(".ri-apply").click();
    await expectMetrics(page, 20, 0);
    assert.ok(await page.locator("#steps button").nth(3).isDisabled());
    if (expected === "无变化") {
      assert.ok(await page.locator("#file-confirm").isHidden());
      await page.locator("#file-review").click();
    } else {
      assert.match(await page.locator("#file-detail").innerText(), /2026-12-15.*2026-12-17/);
      assert.equal(await page.locator("#file-confirm").innerText(), "确认新交期");
      await page.locator("#file-confirm").click();
      await page.locator("#save-guard").waitFor({ state: "hidden" });
      assert.equal(await page.locator("#file-tag").innerText(), "交期已复核");
      await expectMetrics(page, 20, 0);
    }
  }
});

test("missing, stale and ambiguous revisions export unresolved rows without any stock quantities", async t => {
  const page = await openRice(t);
  await page.locator("#open-import").click();
  await upload(page, "变更前订单", "原单.csv", beforeRows);
  await upload(page, "备货记录", "备货.csv", prepRows);
  async function unresolved(issue) {
    assert.ok(await page.locator(".ri-apply").isDisabled());
    assert.equal(await page.locator(".ri-quantities").count(), 0);
    const row = await exportRow(page);
    assert.equal(row.核对结果, "待核实");
    assert.match(row.需核实事项, issue);
    assert.deepEqual([row.已拣, row.本次改单待退, row.本次改单待补拣], ["", "", ""]);
    return row;
  }
  assert.match(await page.locator(".ri-status").innerText(), /还缺变更后订单/);
  const missing = await unresolved(/新订单/);
  const [handover] = await exportTable(page, ".ri-handover", "仓库交接清单.csv");
  assert.equal(handover.交接状态, "需复核");
  assert.match(handover.需复核原因, /新订单/);
  assert.equal(handover.新订单文件, "");
  assert.deepEqual([handover.已确认退回, handover.已确认补拣, handover.待退回, handover.待补拣], ["", "", "", ""]);
  assert.equal(missing.新单来源, "");
  assert.equal(missing.原单来源, "原单.csv 第3行");
  await upload(page, "变更后订单", "旧版.csv", [orderHeader, orderRow(newRice, "V1")]);
  await unresolved(/版本.*早于/);
  await upload(page, "变更后订单", "重行.csv", [...afterRows, orderRow(oldRice, "V3")]);
  await unresolved(/订单行号重复.*重行\.csv 第2行.*重行\.csv 第3行/);
});

test("mobile warehouse handover follows live confirmations across rows and retains unresolved evidence", async t => {
  const page = await openRice(t, { mobile: true });
  await page.locator("#try-multi").tap();
  const counts = page.locator(".handover-counts dd");
  const exportLive = () => exportTable(page, "#file-export", "仓库交接清单.csv");
  assert.deepEqual(await counts.allTextContents(), ["3", "1", "1"]);
  await page.locator("#handover-review summary").tap();
  assert.match(await page.locator("#handover-review li").innerText(), /第6行.*第7行.*重复/);
  await page.locator("#handover-review summary").tap();

  const [initial, date, surplus, kept, review] = await exportLive();
  assert.deepEqual([initial.原单位, initial.待退回, initial.新单位, initial.待补拣], ["袋", "6", "箱", "12"]);
  assert.deepEqual([date.待办事项, date.待补拣, date.原交期, date.新交期], ["确认新交期", "0", "2026-12-15", "2026-12-17"]);
  assert.deepEqual([surplus.保留原货, surplus.待退回, kept.交接状态], ["5", "3", "已完成"]);
  assert.deepEqual([review.交接状态, review.已确认补拣, review.待退回], ["需复核", "", ""]);
  assert.match(review.备货来源, /第6行.*第7行/);
  await page.locator("#file-confirm").tap();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  await page.locator("#steps button").first().tap();
  assert.equal(await page.locator("#file-role").innerText(), "行 10 · 历史节点");
  const [partial] = await exportLive();
  assert.deepEqual([partial.已确认退回, partial.待退回, partial.已确认补拣, partial.待补拣], ["6", "0", "0", "12"]);
  await page.locator("#file-next").tap();
  assert.equal(await page.locator("#file-confirm").innerText(), "确认新交期");
  await page.locator("#file-confirm").tap();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  await page.locator("#file-next").tap();
  assert.equal(await page.locator("#file-confirm").innerText(), "确认退库 3 袋");
  await page.locator("#file-confirm").tap();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  assert.deepEqual(await counts.allTextContents(), ["1", "3", "1"]);
  await page.locator("#file-next").tap();
  assert.equal(await page.locator("#file-confirm").innerText(), "确认补拣 12 箱");
  await page.locator("#file-confirm").tap();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  assert.deepEqual(await counts.allTextContents(), ["0", "4", "1"]);
  assert.ok(await page.locator("#file-next").isHidden());
  await page.locator("#open-import").tap();
  const final = await exportTable(page, ".ri-handover", "仓库交接清单.csv");
  assert.deepEqual(final.map(row => row.已确认退回), ["6", "0", "3", "0", ""]);
  assert.deepEqual(final.map(row => row.已确认补拣), ["12", "0", "0", "0", ""]);
  const raw = await exportTable(page, ".ri-export", "学校改单核对清单.csv");
  assert.equal(raw[0].本次改单待退, "6");
  await page.locator(".ri-apply").tap();
  assert.deepEqual(await counts.allTextContents(), ["0", "4", "1"]);
});

for (const [width, height] of [[1280, 720], [1024, 768]]) {
  test(`first-screen return confirmation is fully visible and clickable at ${width}×${height}`, async t => {
    const page = await openRice(t, { sample: true, viewport: { width, height } });
    const confirm = page.locator("#file-confirm");
    assert.equal(await confirm.innerText(), "确认退库 20 袋");
    const box = await confirm.evaluate(async button => {
      await document.fonts.ready;
      const { left, top, right, bottom, width, height } = button.getBoundingClientRect();
      const x = left + width / 2, y = top + height / 2;
      return { left, top, right, bottom, x, y, scroll: window.scrollY,
        clickable: button.contains(document.elementFromPoint(x, y)) };
    });
    assert.ok(box.scroll === 0 && box.left >= 0 && box.top >= 0 &&
      box.right <= width && box.bottom <= height && box.clickable, JSON.stringify(box));
    // Locator.click() could auto-scroll an offscreen button and mask the regression.
    await page.mouse.click(box.x, box.y);
    await page.locator("#save-guard").waitFor({ state: "hidden" });
    assert.equal(await confirm.innerText(), "确认补拣 65 袋");
    assert.equal(await page.evaluate(() => window.scrollY), 0);
  });
}

test("database restores the three originals, a replacement draft and the earlier handover independently", async t => {
  const page = await openRice(t);
  const saved = () => page.locator("[data-workspace-status]").first().filter({ hasText: "已保存到数据库" }).waitFor({ state: "attached" });
  const writes = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/rice/snapshot")) writes.push(request.postDataJSON());
  });
  await page.locator("#open-import").click();
  const disclosure = page.getByText(/上传的三表原件.*本项目数据库/);
  assert.ok(await disclosure.isVisible());
  await upload(page, "变更前订单", "前.csv", beforeRows);
  const original = await upload(page, "变更后订单", "后.xlsx", afterRows);
  await upload(page, "备货记录", "拣.csv", prepRows);
  await page.locator(".ri-apply").click();
  await page.locator("#file-confirm").click();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  await saved();
  await page.locator("#open-import").click();
  await upload(page, "备货记录", "下一单.csv", [prepHeader, [orderId, "010", "P-99", ...oldRice, 1]]);
  await saved();
  const beforeReload = writes.length;
  await page.reload();
  await page.locator(".ri-status").filter({ hasText: "同一版本" }).waitFor();
  assert.ok(await page.locator(".ri-apply").isDisabled());
  assert.ok(await page.locator(".ri-handover").isDisabled());
  assert.equal(writes.length, beforeReload);
  assert.equal((await exportRow(page)).已拣, "1");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator(".ri-slot").nth(1).getByRole("button", { name: "下载原件" }).click(),
  ]);
  assert.equal(download.suggestedFilename(), "后.xlsx");
  assert.deepEqual(await buffer(await download.createReadStream()), original);
  await page.locator(".ri-close").click();
  assert.equal(await page.locator("#file-confirm").innerText(), "确认补拣 65 袋");
  assert.match(await page.locator("#file-evidence").innerText(), /拣.csv/);
  await page.locator("#open-import").click();
  await page.getByRole("button", { name: "查看历史" }).click();
  const select = page.getByLabel("历史版本");
  await select.selectOption(await select.locator("option").filter({ hasText: "载入交接单" }).first().getAttribute("value"));
  const beforeHistory = writes.length;
  await page.getByRole("button", { name: "打开版本" }).click();
  await page.locator("#rice-history").waitFor();
  assert.match(await page.locator("#past-rows").innerText(), /待退 20 袋/);
  const [pastFile] = await Promise.all([page.waitForEvent("download"),
    page.locator("#past-rows button").filter({hasText:"后.xlsx"}).click()]);
  assert.deepEqual(await buffer(await pastFile.createReadStream()), original);
  assert.equal(writes.length, beforeHistory);
  await page.locator("#back-live").click();
  await saved();
  assert.equal(await page.locator("#file-confirm").innerText(), "确认补拣 65 袋");
  assert.equal(writes.at(-1).label,"关闭三表明细");
  assert.equal(writes.at(-1).state.handover.progress[0],3);
  await page.locator("#file-confirm").click();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  await saved();
  assert.match(writes.at(-1).label, /仓库交接/);
});

test("late upload cannot replace a newly selected sample and an unsaved original remains usable", async t => {
  const page = await openRice(t);
  await page.locator("#open-import").click();
  let release, started;
  const waiting = new Promise(resolve => { release = resolve; });
  const intercepted = new Promise(resolve => { started = resolve; });
  const route = "**/api/workspaces/rice/files";
  await page.route(route, async request => {
    started();
    await waiting;
    await request.fulfill({ status: 503, json: { error: "测试离线" } });
  });
  await page.getByLabel("变更前订单", { exact: true }).setInputFiles({ name: "过期.csv", mimeType: "text/csv", buffer: Buffer.from("a") });
  await intercepted;
  await page.getByRole("button", { name: "多行仓库交接", exact: true }).click();
  const failed = page.waitForResponse(r => r.url().endsWith("/rice/files") && r.status() === 503);
  release();
  await failed;
  assert.match(await page.locator(".ri-filename").first().innerText(), /合成-多行交接/);
  await upload(page, "变更前订单", "离线.csv", beforeRows);
  assert.match(await page.locator(".ri-file-status").first().innerText(), /原件未保存/);
  assert.ok(await page.locator(".ri-slot").first().getByRole("button", { name: "下载原件" }).isVisible());
});

test("projector handover processes an uploaded school order and retains completed moves after reload", async t => {
  const page = await openRice(t);
  await page.locator("#open-import").click();
  const goods = ["QA-R08","籼米","10kg","袋"], replacement = ["QA-R18","粳米","5kg","袋"];
  const order = "学校现场演练-018";
  await upload(page,"变更前订单","学校原单.csv",[orderHeader,[order,"A1",...goods,16,"2026-12-15","V1"]]);
  await upload(page,"变更后订单","学校改单.csv",[orderHeader,[order,"A1",...replacement,18,"2026-12-15","V2"]]);
  await upload(page,"备货记录","仓库拣货.csv",[prepHeader,[order,"A1","P08",...goods,8]]);
  await page.click(".ri-apply");
  await page.click("#projector-mode");
  assert.equal(await page.locator("#projector-mode").getAttribute("aria-pressed"),"true");
  const confirm = page.locator("#file-confirm");
  assert.equal(await confirm.innerText(),"确认退库 8 袋");
  await confirm.click();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  assert.equal(await confirm.innerText(),"确认补拣 18 袋");
  await confirm.click();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  await page.click("#open-shift");
  assert.match(await page.locator("#shift-summary").innerText(),/已完成 1 行/);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#projector-mode").getAttribute("aria-pressed"),"true");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#projector-mode").getAttribute("aria-pressed"),"false");
  await page.locator("[data-workspace-status]").first().filter({hasText:"已保存到数据库"}).waitFor({state:"attached"});
  await page.reload();
  await page.locator("#file-order-id").filter({hasText:order}).waitFor();
  const [row] = await exportTable(page,"#file-export","仓库交接清单.csv");
  assert.deepEqual([row.交接状态,row.已确认退回,row.已确认补拣],["已完成","8","18"]);
});

test("school work ticket recalculates source rows, 5D route and saved handover at 0 and 8 bags", async t => {
  const page = await openRice(t, { sample: true, viewport: { width: 1280, height: 720 } });
  const count = page.getByLabel("改单时已拣旧米");
  const recalc = page.getByRole("button", { name: "重算任务" });
  const confirm = page.locator("#file-confirm");
  assert.equal(await count.inputValue(), "20");
  await count.fill("0");
  await recalc.click();
  assert.equal(await confirm.innerText(), "确认补拣 65 袋");
  await count.fill("8");
  await recalc.click();
  assert.equal(await confirm.innerText(), "确认退库 8 袋");
  assert.match(await page.locator("#file-route").innerText(), /退回货位/);
  await page.locator("#open-import").click();
  const raw = await exportRow(page);
  assert.equal(raw.已拣, "8");
  assert.equal(raw.本次改单待退, "8");
  assert.equal(raw.本次改单待补拣, "65");
  assert.match(raw.关联备货单及原行, /DEMO-P01 \(8\)/);
  assert.ok(!raw.关联备货单及原行.includes("DEMO-P02"));
  await page.getByRole("button", {name:"关闭核对面板"}).click();
  await confirm.click();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  assert.equal(await confirm.innerText(), "确认补拣 65 袋");
  assert.ok(await count.isHidden());
  const settled = () => page.waitForFunction(() => document.querySelector("[data-workspace-status]").textContent === "已保存到数据库", null, { timeout: 60_000 });
  await settled();
  await page.reload();
  await page.locator('dialog[aria-label="读取工作记录"]').waitFor({ state: "hidden" });
  assert.equal(await confirm.innerText(), "确认补拣 65 袋");
  await confirm.click();
  await page.locator("#save-guard").waitFor({ state: "hidden" });
  const [row] = await exportTable(page, "#file-export", "仓库交接清单.csv");
  assert.deepEqual([row.已确认退回, row.已确认补拣, row.待补拣], ["8","65","0"]);
  await page.getByRole("button", { name: "重演 65 袋改单" }).click();
  assert.equal(await count.inputValue(), "20");
  assert.equal(await confirm.innerText(), "确认退库 20 袋");
});
