import Papa from "papaparse";
import readExcel from "read-excel-file";
import { reconcileFiles } from "./rice-reconcile.js";
import { reviewArchive, unpackComparison } from "./rice-archive.js";
import { verifyRestored, versionOf } from "./rice-ledger.js";
import { handoverLine } from "./rice-handover.js";
import { downloadRows } from "./rice-csv.js";
import styles from "./rice-import.css?inline";

const orderHeaders = [
  "订单号",
  "行号",
  "商品编码",
  "品名",
  "规格",
  "单位",
  "数量",
  "交期",
  "版本",
];
const prepHeaders = [
  "订单号",
  "行号",
  "备货单号",
  "商品编码",
  "品名",
  "规格",
  "单位",
  "已拣数量",
];
const slots = [
  { key: "before", title: "变更前订单" },
  { key: "after", title: "变更后订单" },
  { key: "prep", title: "备货记录" },
];
const samples = new Map([
  ["change", "换品改单"],
  ["multi", "多行仓库交接"],
  ["missing", "缺少新版"],
  ["unchanged", "两版无变化"],
  ["date", "仅改交期"],
]);

function buildSample(kind, staged = 20, run = "", revision, legacy) {
  if (kind === "multi") return multiLineSample();
  if (revision) {
    const {order, ticket, picked, quantity, due} = revision;
    const rice = ["RICE-B","普通大米","20 kg/袋","袋"];
    const file = (title, rows) => ({name:"模拟-" + title + ".csv", rows});
    return {
      before:file("原单-V2",[orderHeaders,[order,"10",...rice,65,"2026-12-15","V2"]]),
      after:file("新版-V3",[orderHeaders,[order,"10",...rice,quantity,due,"V3"]]),
      prep:file("V2实拣",[[...prepHeaders,"版本"],[order,"10",ticket,...rice,picked,"V2"]]),
    };
  }
  const key = [kind === legacy ? "DEMO-065" : kind === "date" ? "DEMO-日期" :
    kind === "unchanged" ? "DEMO-无变化" : legacy ? "DEMO-065-换品" : "DEMO-065", "10"];
  if (run) key[0] += "-" + run;
  const original = ["RICE-A", "A 大米", "25 kg/袋", "袋"];
  const changed = kind === "change" || kind === "missing";
  const revised = changed ? ["RICE-B", "普通大米", "20 kg/袋", "袋"] : original;
  const total = kind === "change" ? staged : changed ? 20 : 65;
  const quantities = [Math.min(total, 12), Math.max(0, total - 12)].filter(qty => qty > 0);
  if (!quantities.length) quantities.push(0);
  const due = "2026-12-15";
  const file = (title, rows) => ({ name: "演示-" + title + ".csv", rows });
  return {
    before: file("原单-V1", [
      orderHeaders,
      [...key, ...original, 65, due, "V1"],
    ]),
    after: file("新版-V2", [
      orderHeaders,
      [...key, ...revised, 65, kind === "date" ? "2026-12-17" : due, "V2"],
    ]),
    prep: file("备货记录", [
      prepHeaders,
      ...quantities.map((qty, i) => [...key, "DEMO-P0" + (i + 1), ...original, qty]),
    ]),
  };
}

function multiLineSample() {
  const orderId = "DEMO-交接-018";
  const due = "2026-12-15";
  const rice = ["R-A", "籼米", "25 kg/袋", "袋"];
  const replacement = ["R-B", "小包装粳米", "5 kg × 4", "箱"];
  const oil = ["O-1", "菜籽油", "5 L", "桶"];
  const flour = ["F-1", "小麦粉", "10 kg", "袋"];
  const salt = ["S-1", "食用盐", "500 g", "包"];
  const oats = ["G-1", "燕麦片", "1 kg", "包"];
  const file = (title, rows) => ({ name: "合成-多行交接-" + title + ".csv", rows });
  const order = (id, goods, qty, version, day = due) => [orderId, id, ...goods, qty, day, version];
  const pick = (id, ticket, goods, qty) => [orderId, id, ticket, ...goods, qty];
  return {
    before: file("原单", [orderHeaders, order("10", rice, 18, "V1"), order("20", oil, 8, "V1"),
      order("30", flour, 12, "V1"), order("40", salt, 24, "V1"), order("50", oats, 9, "V1")]),
    after: file("新版", [orderHeaders, order("10", replacement, 12, "V2"), order("20", oil, 8, "V2", "2026-12-17"),
      order("30", flour, 5, "V2"), order("40", salt, 24, "V2"), order("50", oats, 10, "V2")]),
    prep: file("备货", [prepHeaders, pick("10", "P-10", rice, 6), pick("20", "P-20", oil, 3),
      pick("30", "P-30", flour, 8), pick("40", "P-40", salt, 10),
      pick("50", "P-50", oats, 2), pick("50", "P-50", oats, 3)]),
  };
}

async function readUpload(file) {
  let rows;
  if (/\.csv$/i.test(file.name)) {
    let csv;
    try {
      csv = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      );
    } catch {
      throw new Error("无法读取 UTF-8 文本，请另存为 CSV UTF-8 后重新选择。");
    }
    const parsed = Papa.parse(csv, { delimiter: ",", skipEmptyLines: false });
    if (parsed.errors.length)
      throw new Error("CSV 格式有误，请检查逗号和引号后重新选择。");
    rows = parsed.data;
  } else if (/\.xlsx$/i.test(file.name)) {
    try {
      rows = await readExcel(file, { sheet: 1 });
    } catch {
      throw new Error(
        "无法读取第一张工作表，请选择可打开且未加密的 XLSX 文件。",
      );
    }
    const unsupportedRow = rows.findIndex((row) =>
      row.some((value) => typeof value === "boolean"),
    );
    if (unsupportedRow >= 0) {
      throw new Error(
        "第 " + (unsupportedRow + 1) + " 行含布尔值，请使用文本、日期或数值。",
      );
    }
  } else {
    throw new Error("请选择 .xlsx 或 .csv 文件。");
  }
  return { name: file.name, rows };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(label, className, onClick) {
  const node = el("button", className, label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function itemView(title, item, unverified) {
  const cell = el("section", "ri-item");
  cell.append(el("h5", "", title));
  if (!item) {
    cell.append(
      el("span", "ri-meta", unverified ? "缺少可核对的明细" : "此版本无该行"),
    );
    return cell;
  }
  cell.append(
    el("strong", "", item.name),
    el("span", "", [item.sku, item.spec].filter(Boolean).join(" · ")),
    el("b", "", item.quantity + " " + item.unit),
    el("span", "", "交期 " + (item.due || "未填写")),
    el("small", "ri-source", item.source),
  );
  return cell;
}

function issueList(issues) {
  const list = el("ul", "ri-issues");
  for (const issue of issues) list.append(el("li", "", issue));
  return list;
}

function lineView(line, importBlocked, progress, auditStatus) {
  const blocked = importBlocked || line.blocked;
  const article = el("article", "ri-line");
  const head = el("div", "ri-line-head");
  const changeLabels = [...line.changes];
  if (blocked) changeLabels.unshift(auditStatus || "待核对");
  head.append(
    el("h4", "", "行 " + line.id),
    el(
      "span",
      blocked && auditStatus !== "只读差额" ? "ri-warning" : "",
      changeLabels.join(" · ") || "无变化",
    ),
  );
  const items = el("div", "ri-items");
  items.append(
    itemView("变更前", line.before, blocked),
    itemView("变更后", line.after, blocked),
  );
  article.append(head, items);
  const tickets = el("div", "ri-tickets");
  tickets.append(el("h5", "", "关联备货单"));
  if (!line.picks.length) tickets.append(el("span", "", "无关联记录"));
  for (const pick of line.picks) {
    const row = el("div", "ri-ticket");
    row.append(
      el("b", "", pick.ticket),
      el("span", "", "已拣 " + pick.quantity),
      el("small", "ri-source", pick.source),
    );
    tickets.append(row);
  }
  article.append(tickets);
  if (line.issues.length) article.append(issueList(line.issues));
  if (!blocked) {
    const actions = el("div", "ri-quantities");
    const oldUnit = line.before?.unit || line.after?.unit || "";
    const newUnit = line.after?.unit || oldUnit;
    const live = handoverLine(line, progress);
    for (const [label, qty, unit] of [
      ["原单已拣", line.staged, oldUnit],
      ["原货保留", line.keep, oldUnit],
      ["当前待退", live.remainingReturn, oldUnit],
      ["当前待补", live.remainingPick, newUnit],
    ]) {
      const box = el("span");
      box.append(el("small", "", label), el("b", "", qty == null ? "—" : qty + " " + unit));
      actions.append(box);
    }
    article.append(actions);
    const notes = [live.status, live.action,
      line.carryPick && "接续 " + line.carryPick,
      live.returned > 0 && "本版已退 " + live.returned + " " + oldUnit,
      live.picked > 0 && "本版已补 " + live.picked + " " + newUnit,
      live.ordinary > 0 && "原计划未拣 " + live.ordinary + " " + newUnit];
    article.append(el("p","ri-live",notes.filter(Boolean).join(" · ")));
  }
  return article;
}

export function createRiceImport({ onApply, onExit, onHandover, onChange, workspace, planFor, renderOrders, activeOrder, orderFor, heldFor }) {
  // Pre-ledger examples shared DEMO-065. Preserve an already-applied order,
  // including its original ID, when reconstructing its three source files.
  function sampleFiles(kind, staged, run, revision) {
    const saved = orderFor("DEMO-065")?.inputs?.before?.sample;
    const legacy = ["date","unchanged"].includes(saved) ? saved : null;
    return buildSample(kind,staged,run,revision,legacy);
  }
  const style = el("style", "", styles);
  document.head.append(style);
  const dialog = el("dialog", "rice-import");
  dialog.setAttribute("aria-labelledby", "rice-import-title");
  dialog.innerHTML = `
    <header class="ri-header">
      <div><h2 id="rice-import-title">订单变更核对</h2><p>对照两版订单与已拣记录。上传的三表原件、核对和交接进度会存入本项目数据库，刷新后可接续。</p></div>
      <button class="ri-close" type="button" aria-label="关闭核对面板">关闭</button>
    </header>
    <div class="ri-body">
      <div id="rice-workspace"></div>
      <div id="ri-recover" hidden>
        <span></span>
        <button type="button" class="ri-secondary">恢复作业单三表</button>
      </div>
      <form id="third-order" hidden>
        <div><h3>学校再次改单 · 模拟 V3</h3><p class="ri-note" id="third-stock"></p></div>
        <label>新需求（袋）<input name="quantity" type="number" min="1" max="999" value="50" required></label>
        <label>送达日期<input name="due" type="date" value="2026-12-17" required></label>
        <button class="ri-secondary" type="submit">生成 V3 草稿</button>
      </form>
      <section id="rice-orders" hidden><h3>接续其他订单</h3><div></div></section>
      <section class="ri-samples" aria-label="合成示例"><strong>合成示例</strong><div></div></section>
      <section aria-labelledby="ri-files-title">
        <h3 id="ri-files-title">核对文件</h3>
        <p class="ri-note">支持逗号分隔的 UTF-8 CSV 和 XLSX。XLSX 仅读取第一张工作表，请将目标表移至首位。</p>
        <div class="ri-archive">
          <button type="button" class="ri-secondary" id="open-archive">复算 01 对照包</button>
          <input id="archive-input" type="file" accept=".zip" aria-label="选择 01 模拟改单凭证包" hidden>
          <span>仅历史核对 · 读取 ZIP 中的三份 CSV 替换草稿，保留当前作业单。</span>
          <span id="archive-status" role="status"></span>
        </div>
        <div class="ri-slots"></div>
        <details class="ri-rules"><summary>表头与版本规则</summary><div>
          <p><b>订单表头</b><span data-headers="order"></span></p>
          <p><b>备货表头</b><span data-headers="prep"></span></p>
          <p>首行为表头。用同一订单号和稳定行号对应两版明细及备货记录。交接时两份订单均需标明可比较的数字版本，例如 V1 和 V2。变更前已有的每行均须提供备货凭证，未拣填 0。续接新版请用上次生效的订单及其最新实拣记录。仅供模拟，勿使用真实订单。</p>
        </div></details>
      </section>
      <section class="ri-results" aria-labelledby="ri-results-title">
        <div class="ri-result-tools"><h3 id="ri-results-title">逐行核对</h3><button type="button" class="ri-export ri-secondary" disabled>原始差异 CSV</button><button type="button" class="ri-handover ri-secondary" disabled>交接清单 CSV</button></div>
        <p class="ri-note" id="ri-basis">原始差异按导入时的三表计算。交接清单和下方余量已扣除本版确认，草稿载入后才生效。</p>
        <p class="ri-status" role="status"></p>
        <div class="ri-detail"></div>
      </section>
    </div>
    <footer class="ri-footer">
      <button class="ri-secondary" type="button">返回手动演示</button>
      <button class="ri-open-review ri-secondary" type="button" hidden>打开复核队列</button>
      <button type="button" id="leave-archive" class="ri-secondary" hidden>结束复算，返回作业单</button>
      <button class="ri-apply" type="button" disabled>载入 5D 仓库</button>
    </footer>`;
  document.body.append(dialog);
  const find = (selector) => dialog.querySelector(selector);
  if (location.protocol === "file:") find(".ri-header p").textContent = "离线演示。原件和进度仅存当前浏览器与文件路径，清理浏览器数据可能丢失。";
  find('[data-headers="order"]').textContent = orderHeaders.join("、");
  find('[data-headers="prep"]').textContent = prepHeaders.join("、");

  const state = {};
  const views = {};
  const sampleButtons = new Map();
  let selectedSample = "change";
  let activeSample = null;
  let result = null;
  const third = find("#third-order");
  third.onsubmit = e => {
    e.preventDefault();
    if (third.hidden) return;
    const h = activeOrder();
    const receipt = h.receipts.at(-1);
    const quantity = third.elements.quantity.valueAsNumber;
    const due = third.elements.due.value;
    if (!receipt || !Number.isInteger(quantity) || !due) return;
    const revision = {order:h.result.orderId, quantity, due, picked:handoverLine(h.result.lines[0],h.progress[0]).picked,
      ticket:"模拟盘点-" + receipt.id};
    selectSample("third",true,h.inputs.before.run,revision);
  };

  function sourceLabel() {
    const active = Object.values(state).filter((slot) => slot.file);
    if (active.every((slot) => slot.sample))
      return "合成示例 · " + samples.get(selectedSample);
    if (active.some((slot) => slot.sample)) return "本地文件与合成示例";
    return "本地文件";
  }

  function fileStatus(slot) {
    if (slot.loading) return "正在读取…";
    if (slot.error) return slot.error;
    if (!slot.file) return "";
    const origin = slot.sample ? "合成示例" : "本地文件";
    return (slot.unsaved ? "原件未保存 · " : "") + origin + (/\.xlsx$/i.test(slot.name) ? " · 第一张工作表" : " · CSV");
  }

  let exportRows = [];
  const exportButton = find(".ri-export");
  const handoverButton = find(".ri-handover");
  let draftReport = null;
  exportButton.onclick = () => downloadRows(exportRows, draftReport?.readOnly ? "历史差额复算-只读.csv" : "学校改单核对清单.csv");
  handoverButton.onclick = () => {
    if (draftReport) onHandover(draftReport, sourceLabel());
  };

  function renderRecovery() {
    const h = activeOrder();
    const recover = find("#ri-recover");
    const held = heldFor(h);
    const matches = inputs => JSON.stringify(inputs) === JSON.stringify(currentSlots());
    recover.hidden = !h?.inputs || Object.values(state).some(slot => slot.loading) ||
      (!held && matches(h.inputs));
    if (recover.hidden) return;
    const message = recover.querySelector("span");
    const action = recover.querySelector("button");
    if (held && matches(held.draft.slots)) {
      message.textContent = held.order + " · " + held.version + " 草稿待核。确认新版后请在下方载入。仅在核实改单已撤回时沿用原版。";
      action.textContent = "撤下 " + held.version + " 草稿，沿用 " + versionOf(h.result);
    } else if (held) {
      message.textContent = held.order + " 有 " + held.version + " 草稿待核，原版仍暂停。找回后将替换下方三表。";
      action.textContent = "找回 " + held.version + " 待核草稿";
    } else {
      action.textContent = "恢复作业单三表";
      message.textContent = "下方为未载入的草稿。恢复将替换草稿，沿用订单 " +
        h.result.orderId + " " + (h.result.versions?.after?.[0] || "") + " 的原件与进度。";
    }
  }

  function refresh() {
    renderOrders(find("#rice-orders"));
    renderRecovery();
    const h = activeOrder();
    third.hidden = !(h?.active && ["before","after","prep"].every(k=>h.inputs?.[k]?.sample==="change") && h.receipts?.length &&
      !handoverLine(h.result.lines[0],h.progress[0]).remainingReturn);
    if (!third.hidden) {
      find("#third-stock").textContent = "按本轮模拟凭证，普通大米已拣 " +
        handoverLine(h.result.lines[0],h.progress[0]).picked + " 袋。载入后按 V3 接续，原凭证留存。";
    }
    exportRows = [];
    exportButton.textContent = "原始差异 CSV";
    find("#ri-basis").hidden = false;
    find("#leave-archive").hidden = true;
    find(".ri-apply").hidden = false;
    handoverButton.hidden = false;
    find("#archive-status").textContent = "";
    draftReport = null;
    handoverButton.disabled = true;
    exportButton.disabled = true;
    result = null;
    const apply = find(".ri-apply");
    apply.disabled = true;
    find(".ri-open-review").hidden = true;
    const status = find(".ri-status");
    const detail = find(".ri-detail");
    detail.replaceChildren();
    const templates = sampleFiles(selectedSample, state.prep.staged, state.prep.run, state.prep.revision);
    for (const { key } of slots) {
      const slot = state[key];
      const view = views[key];
      view.name.textContent = slot.name || "尚未选择文件";
      view.note.textContent = fileStatus(slot);
      view.note.classList.toggle("ri-warning", Boolean(slot.error));
      view.remove.hidden = !slot.name;
      view.original.hidden = !slot.blob;
      view.choose.textContent = slot.name ? "更换文件" : "选择文件";
      const template = templates[key];
      view.download.download = template.name;
      view.download.href =
        "data:text/csv;charset=utf-8," +
        encodeURIComponent("\uFEFF" + Papa.unparse(template.rows));
    }
    for (const [kind, node] of sampleButtons) {
      node.setAttribute("aria-pressed", String(kind === activeSample));
    }

    const entries = Object.values(state);
    if (entries.some((slot) => slot.error)) {
      status.textContent = "文件读取失败。请更换上方标出的文件，再核对明细。";
      return;
    }
    if (entries.some((slot) => slot.loading)) {
      status.textContent = "正在读取所选文件…";
      return;
    }
    if (!entries.some((slot) => slot.file)) {
      status.textContent = "选择文件或载入一组合成示例，即可查看版本差异。";
      return;
    }
    const files = Object.fromEntries(
      slots.map(({ key }) => [key, state[key].file]),
    );
    let checked;
    try {
      checked = reconcileFiles(files);
    } catch {
      status.textContent = "核对失败，请检查表头与文件内容。";
      return;
    }
    draftReport = checked;
    const audit = reviewArchive(files,checked);
    if (audit) {
      checked.readOnly = audit.note;
      find("#ri-basis").hidden = true;
      find("#leave-archive").hidden = false;
      apply.hidden = handoverButton.hidden = true;
      status.textContent = audit.note;
      detail.append(el("h3","ri-audit-title","只读核对 · " + (checked.orderId || "订单待确认") +
        " · " + (audit.from || "—") + " → " + (audit.to || "—")));
      if (audit.issues.length) detail.append(issueList(audit.issues));
      for (const [i,line] of checked.lines.entries()) {
        const row = audit.rows[i];
        const card = lineView(line,true,null,row.核对结果);
        const amounts = [];
        if (row.核对结果 === "只读差额") {
          if (line.before) amounts.push("原累计已拣 " + line.staged + " " + row.原单位,
            "保留 " + line.keep + " " + row.原单位, "复算退拣差额 " + line.toReturn + " " + row.原单位);
          if (line.after) amounts.push("原已拣未覆盖 " + line.toPick + " " + row.新单位,
            row.新交期 ? "交期 " + row.新交期 : "源表未列交期");
        }
        card.append(el("p","ri-audit-amount",amounts.join(" · ") || "需复核 · 暂不提供退补差额"));
        detail.append(card);
      }
      exportRows = audit.rows;
      exportButton.textContent = "只读复算 CSV";
      exportButton.disabled = !exportRows.length;
      return;
    }
    handoverButton.disabled = !checked.lines.length && !checked.issues.length;
    const missing = slots
      .filter(({ key }) => !files[key])
      .map(({ title }) => title);
    const blocked = checked.blocked || missing.length > 0;
    const verifiedLines = blocked
      ? []
      : checked.lines.filter((line) => !line.blocked);
    if (missing.length) {
      status.textContent =
        "还缺" +
        missing.join("、") +
        "。请补选对应文件，也可下载该栏的示例 CSV 后载入。";
    } else if (!verifiedLines.length) {
      status.textContent = "核对受阻。请按下方问题修订文件后重新选择。";
    } else if (verifiedLines.length < checked.lines.length) {
      status.textContent =
        "部分明细待核对。仅已核实的 " +
        verifiedLines.length +
        " 行可用于仓库推演。";
    } else {
      status.textContent = "核对通过 · " + sourceLabel();
    }
    if (checked.issues.length) detail.append(issueList(checked.issues));
    const plan = planFor(checked, currentSlots());
    if (plan.error) {
      status.textContent = "暂停载入 · " + plan.error;
      detail.append(issueList([plan.error]));
      handoverButton.disabled = true;
    } else if (plan.resumed) {
      status.textContent += " · 已匹配本版已存进度，载入时接续。";
    }
    if (checked.orderId || checked.lines.length) {
      const changed = verifiedLines.filter(
        (line) => line.changes.length,
      ).length;
      const tickets = new Set(
        checked.lines.flatMap((line) => line.picks.map((pick) => pick.ticket)),
      );
      const summary = el("div", "ri-summary");
      summary.append(
        el("b", "", "订单 " + (checked.orderId || "待确认")),
        el(
          "span",
          "",
          checked.lines.length +
            " 行明细 · " +
            changed +
            " 行已确认变更 · " +
            tickets.size +
            " 张备货单",
        ),
      );
      detail.append(summary);
    }
    for (const [i, line] of checked.lines.entries()) {
      detail.append(lineView(line, blocked || !!plan.error, plan.progress[i]));
      const uncertain = blocked || line.blocked || Boolean(plan.error);
      const moves = line.changes.some(change => change !== "交期变更");
      exportRows.push({
        数据来源: sourceLabel(), 订单号: checked.orderId, 行号: line.id,
        数量口径: "原始差异，未扣除仓库确认，请按交接清单作业",
        原版本: checked.versions.before.join(" / "), 新版本: checked.versions.after.join(" / "),
        原编码: line.before?.sku, 新编码: line.after?.sku,
        核对结果: uncertain ? "待核实" : line.changes.join("、") || "无变化",
        原品名: line.before?.name, 原规格: line.before?.spec, 原单位: line.before?.unit,
        原数量: line.before?.quantity, 原交期: line.before?.due,
        新品名: line.after?.name, 新规格: line.after?.spec, 新单位: line.after?.unit,
        新数量: line.after?.quantity, 新交期: line.after?.due,
        已拣: blocked || line.blocked ? "" : line.staged, 本次改单待退: uncertain ? "" : moves ? line.toReturn : 0,
        本次改单待补拣: uncertain ? "" : moves ? line.toPick : 0,
        关联备货单及原行: line.picks.map(p => p.ticket + " (" + p.quantity + ") · " + p.source).join(" / "),
        原单来源: line.before?.source, 新单来源: line.after?.source,
        需核实事项: [...checked.issues, ...line.issues, plan.error].filter(Boolean).join(" / "),
      });
    }
    exportButton.disabled = !exportRows.length;
    if (plan.error) return;
    if (!blocked && checked.lines.length && !verifiedLines.length) {
      find(".ri-open-review").hidden = false;
    }
    if (verifiedLines.length) {
      result = checked;
      apply.disabled = false;
    }
  }

  function slotEntry(slot) {
    if (slot.ref) return { ref: slot.ref };
    if (slot.sample) return { sample: selectedSample, staged:slot.staged, run:slot.run, revision:slot.revision };
    return slot.loading ? slot.previous : null;
  }
  function currentSlots() {
    return Object.fromEntries(slots.map(({ key }) => [key, slotEntry(state[key])]));
  }
  const emptySlot = () => ({
    name: "",
    file: null,
    sample: false,
    loading: false,
    error: "",
  });
  for (const { key, title } of slots) {
    state[key] = emptySlot();
    const card = el("div", "ri-slot");
    const name = el("p", "ri-filename");
    const note = el("small", "ri-file-status");
    const input = el("input");
    input.type = "file";
    input.accept = ".xlsx,.csv";
    input.hidden = true;
    input.setAttribute("aria-label", title);
    const controls = el("div", "ri-controls");
    const choose = button("选择文件", "ri-choose", () => input.click());
    choose.setAttribute("aria-label", "选择或更换" + title);
    const remove = button("移除", "ri-remove", () => {
      activeSample = null;
      state[key] = emptySlot();
      refresh();
      onChange("移除" + title);
      choose.focus();
    });
    remove.setAttribute("aria-label", "移除" + title);
    const download = el("a", "ri-template", "下载示例 CSV");
    download.setAttribute("aria-label", "下载" + title + "示例 CSV");
    const original = button("下载原件", "ri-template", () => {
      const blob = state[key].blob;
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = blob.name;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    controls.append(choose, remove, original);
    card.append(el("h4", "", title), name, note, input, controls, download);
    find(".ri-slots").append(card);
    views[key] = { name, note, choose, remove, download, original };
    input.addEventListener("change", async () => {
      const [file] = input.files;
      input.value = "";
      if (!file) return;
      const pending = {
        ...emptySlot(), name: file.name, loading: true, previous: slotEntry(state[key]),
      };
      activeSample = null;
      state[key] = pending;
      refresh();
      try {
        pending.ref = await workspace().store.putFile(file);
      } catch {
        pending.unsaved = true;
      }
      if (state[key] !== pending) return;
      await parseSlot(pending, file);
      if (state[key] !== pending) return;
      refresh();
      onChange("导入" + title + " · " + file.name);
    });
  }

  async function parseSlot(slot, file) {
    slot.blob = file;
    try {
      slot.file = await readUpload(file);
    } catch (error) {
      slot.error = error.message || "文件读取失败，请重新选择。";
    } finally {
      slot.loading = false;
    }
  }

  const archiveInput = find("#archive-input");
  find("#leave-archive").onclick = () => find(".ri-close").click();
  find("#open-archive").onclick = () => archiveInput.click();
  archiveInput.onchange = async () => {
    const [zip] = archiveInput.files;
    archiveInput.value = "";
    if (!zip) return;
    const status = find("#archive-status");
    const controls = [find(".ri-body"),find(".ri-footer"),find(".ri-header")];
    controls.forEach(el=>el.inert=true);
    status.textContent = "正在核对三表…";
    try {
      const files = await unpackComparison(zip);
      const next = {};
      for (const {key} of slots) {
        const blob = files[key];
        const slot = {...emptySlot(),name:blob.name};
        await parseSlot(slot,blob);
        if (slot.error) throw Error(slot.error);
        next[key] = slot;
      }
      // Publish all three slots together, never a mix of two revisions.
      for (const entry of Object.values(next)) entry.ref = await workspace().store.putFile(entry.blob);
      activeSample = null;
      Object.assign(state,next);
      refresh();
      onChange("历史复算 · 01 模拟对照包");
      find(".ri-results").scrollIntoView({block:"start"});
    } catch (error) {
      status.textContent = "未替换草稿 · " + error.message;
      find(".ri-apply").disabled = true;
      exportButton.disabled = handoverButton.disabled = true;
      find(".ri-open-review").hidden = true;
    } finally {
      controls.forEach(el=>el.inert=false);
    }
  };

  function selectSample(kind, saveDraft = true, run, revision) {
    activeSample = selectedSample = kind;
    const fixtures = sampleFiles(kind, 20, run, revision);
    for (const { key } of slots) {
      state[key] = emptySlot();
      if (kind === "missing" && key === "after") continue;
      const file = fixtures[key];
      state[key] = { ...state[key], file, name: file.name, sample: true, run, revision };
    }
    refresh();
    if (saveDraft) onChange("载入示例 · " + samples.get(kind));
  }

  for (const [kind, label] of samples) {
    const node = button(label, "ri-sample", () => selectSample(kind));
    sampleButtons.set(kind, node);
    find(".ri-samples > div").append(node);
  }
  samples.set("third","学校第三版");

  dialog.oncancel = event => {
    event.preventDefault();
    dialog.close();
    onChange("关闭三表明细");
  };
  find(".ri-close").addEventListener("click", () => { dialog.close(); onChange("关闭三表明细"); });
  find(".ri-footer .ri-secondary").addEventListener("click", () => {
    dialog.close();
    onExit();
  });
  find(".ri-open-review").onclick = () => {
    if (!draftReport || draftReport.blocked || !dialog.open) return;
    dialog.close();
    onApply(draftReport, sourceLabel());
  };
  find(".ri-apply").addEventListener("click", () => {
    if (!result || !dialog.open) return;
    dialog.close();
    onApply(result, sourceLabel());
  });
  document
    .getElementById("open-import")
    .addEventListener("click", () => { refresh(); dialog.showModal(); });
  document.getElementById("try-multi").onclick = () => {
    selectSample("multi",false);
    if (result) onApply(result, sourceLabel());
    else dialog.showModal();
  };
  refresh();

  async function restoreSlots(inputs) {
    const restored = await Promise.all(slots.map(async ({ key }) => {
      const entry = inputs[key];
      const slot = emptySlot();
      if (samples.has(entry?.sample)) {
        slot.staged = entry.staged;
        slot.run = entry.run;
        slot.revision = entry.revision;
        slot.file = sampleFiles(entry.sample, entry.staged, entry.run, entry.revision)[key];
        slot.name = slot.file.name;
        slot.sample = true;
      } else if (entry?.ref) {
        slot.ref = entry.ref;
        slot.name = entry.ref.name;
        try {
          await parseSlot(slot, await workspace().store.getFile(entry.ref));
        } catch {
          slot.error = "原件读取失败，请重新打开记录或更换文件。";
        }
      }
      return [key, slot];
    }));
    return Object.fromEntries(restored);
  }
  const api = {
    renderRecovery,
    get draftReport() { return draftReport; },
    async checkApplied(h, reload = false) {
      if (!h?.inputs) return "缺少本单三表，请核对原件。";
      if (!reload && JSON.stringify(h.inputs) === JSON.stringify(currentSlots()))
        return verifyRestored(h,draftReport);
      const original = await restoreSlots(h.inputs);
      if (Object.values(original).some(slot=>!slot.file)) return verifyRestored(h,null);
      const files = Object.fromEntries(slots.map(({key})=>[key,original[key].file]));
      const report = reconcileFiles(files);
      return reviewArchive(files,report)?.note || verifyRestored(h,report);
    },
    updateSchoolStaging(staged) {
      if (!Number.isInteger(staged) || staged < 0 || staged > 65 || activeSample !== "change") return false;
      const run = state.prep.run;
      const file = sampleFiles("change", staged, run).prep;
      state.prep = { ...emptySlot(), sample: true, name: file.name, file, staged, run };
      refresh();
      onApply(result, sourceLabel());
      return true;
    },
    startSample(kind, run) {
      if (!samples.has(kind)) return;
      selectSample(kind, false, run);
      if (result) onApply(result, sourceLabel());
      else dialog.showModal();
    },
    snapshot() {
      if (Object.values(state).some(slot => slot.unsaved)) return null;
      return {
        selectedSample, activeSample, open: dialog.open,
        slots: currentSlots(),
      };
    },
    async restore(saved) {
      const restored = await restoreSlots(saved.slots);
      selectedSample = samples.has(saved.selectedSample) ? saved.selectedSample : "change";
      activeSample = saved.activeSample;
      Object.assign(state, restored);
      const revision = state.after.revision;
      if (revision) {
        third.elements.quantity.value = revision.quantity;
        third.elements.due.value = revision.due;
      }
      refresh();
      if (saved.open && !dialog.open) dialog.showModal();
      if (!saved.open && dialog.open) dialog.close();
    },
  };
  find("#ri-recover button").onclick = async () => {
    const h = activeOrder();
    if (!h?.inputs) return;
    const held = heldFor(h);
    const kinds = slots.map(({key})=>h.inputs[key]?.sample);
    const selectedSample = kinds.find(Boolean) || "change";
    const activeSample = kinds.every(k=>k===selectedSample) ? selectedSample : null;
    const body = find(".ri-body");
    body.inert = true;
    try {
      if (held && JSON.stringify(held.draft.slots) !== JSON.stringify(currentSlots())) {
        await api.restore({...held.draft,open:true});
        onChange("找回待核草稿 · " + held.order + " · " + held.version);
        return;
      }
      if (held && !window.confirm("订单 " + held.order + " 的 " + held.version + " 改单已核实撤回，确认沿用 " +
        versionOf(h.result) + " 的待办与已登记凭证？仅改变本次模拟。")) return;
      await api.restore({slots:h.inputs,selectedSample,activeSample,open:dialog.open});
      if (held) {
        onChange("撤下待核草稿 · " + held.order + " · " + held.version, {order:held.order,version:held.version});
        refresh();
      } else onChange("恢复作业单三表 · " + h.result.orderId);
    } finally {
      body.inert = false;
    }
  };
  return api;
}
