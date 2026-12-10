import Papa from "papaparse";
import readExcel from "read-excel-file";
import { reconcileFiles } from "./rice-reconcile.js";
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

function sampleFiles(kind, staged = 20) {
  if (kind === "multi") return multiLineSample();
  const key = ["DEMO-065", "10"];
  const original = ["RICE-A", "A 大米", "25 kg/袋", "袋"];
  const changed = kind === "change" || kind === "missing";
  const revised = changed ? ["RICE-B", "普通大米", "20 kg/袋", "袋"] : original;
  const total = kind === "change" ? staged : changed ? 20 : 65;
  const quantities = [Math.min(total, 12), Math.max(0, total - 12)].filter(qty => qty > 0);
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

function lineView(line, importBlocked) {
  const blocked = importBlocked || line.blocked;
  const article = el("article", "ri-line");
  const head = el("div", "ri-line-head");
  const changeLabels = [...line.changes];
  if (blocked) changeLabels.unshift("待核对");
  head.append(
    el("h4", "", "行 " + line.id),
    el(
      "span",
      blocked ? "ri-warning" : "",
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
    for (const [label, qty, unit] of [
      ["已拣", line.staged, oldUnit],
      ["保留", line.keep, oldUnit],
      ["待退", line.toReturn, oldUnit],
      ["新版尚需", line.toPick, newUnit],
    ]) {
      const box = el("span");
      box.append(el("small", "", label), el("b", "", qty + " " + unit));
      actions.append(box);
    }
    article.append(actions);
  }
  return article;
}

export function createRiceImport({ onApply, onExit, onHandover, onChange, workspace }) {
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
      <section class="ri-samples" aria-label="合成示例"><strong>合成示例</strong><div></div></section>
      <section aria-labelledby="ri-files-title">
        <h3 id="ri-files-title">核对文件</h3>
        <p class="ri-note">支持逗号分隔的 UTF-8 CSV 和 XLSX。XLSX 仅读取第一张工作表，请将目标表移至首位。</p>
        <div class="ri-slots"></div>
        <details class="ri-rules"><summary>表头与版本规则</summary><div>
          <p><b>订单表头</b><span data-headers="order"></span></p>
          <p><b>备货表头</b><span data-headers="prep"></span></p>
          <p>首行为表头。用同一订单号和稳定行号对应两版明细及备货记录。每份订单只填一个版本号。若填写版本，两版须可区分，例如 V1 和 V2。已确认是不同版本时，明细可以完全相同。</p>
        </div></details>
      </section>
      <section class="ri-results" aria-labelledby="ri-results-title">
        <div class="ri-result-tools"><h3 id="ri-results-title">逐行核对</h3><button type="button" class="ri-export ri-secondary" disabled>原始差异 CSV</button><button type="button" class="ri-handover ri-secondary" disabled>交接清单 CSV</button></div>
        <p class="ri-status" role="status"></p>
        <div class="ri-detail"></div>
      </section>
    </div>
    <footer class="ri-footer">
      <button class="ri-secondary" type="button">返回手动演示</button>
      <button class="ri-open-review ri-secondary" type="button" hidden>打开复核队列</button>
      <button class="ri-apply" type="button" disabled>载入 5D 仓库</button>
    </footer>`;
  document.body.append(dialog);
  const find = (selector) => dialog.querySelector(selector);
  find('[data-headers="order"]').textContent = orderHeaders.join("、");
  find('[data-headers="prep"]').textContent = prepHeaders.join("、");

  const state = {};
  const views = {};
  const sampleButtons = new Map();
  let selectedSample = "change";
  let activeSample = null;
  let result = null;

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
  exportButton.onclick = () => downloadRows(exportRows, "学校改单核对清单.csv");
  handoverButton.onclick = () => {
    if (draftReport) onHandover(draftReport, sourceLabel());
  };

  function refresh() {
    exportRows = [];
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
    const templates = sampleFiles(selectedSample, state.prep.staged);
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
    for (const line of checked.lines) {
      detail.append(lineView(line, blocked));
      const uncertain = blocked || line.blocked;
      const moves = line.changes.some(change => change !== "交期变更");
      exportRows.push({
        数据来源: sourceLabel(), 订单号: checked.orderId, 行号: line.id,
        核对结果: uncertain ? "待核实" : line.changes.join("、") || "无变化",
        原品名: line.before?.name, 原规格: line.before?.spec, 原单位: line.before?.unit,
        原数量: line.before?.quantity, 原交期: line.before?.due,
        新品名: line.after?.name, 新规格: line.after?.spec, 新单位: line.after?.unit,
        新数量: line.after?.quantity, 新交期: line.after?.due,
        已拣: uncertain ? "" : line.staged, 本次改单待退: uncertain ? "" : moves ? line.toReturn : 0,
        本次改单待补拣: uncertain ? "" : moves ? line.toPick : 0,
        关联备货单及原行: line.picks.map(p => p.ticket + " (" + p.quantity + ") · " + p.source).join(" / "),
        原单来源: line.before?.source, 新单来源: line.after?.source,
        需核实事项: [...checked.issues, ...line.issues].join(" / "),
      });
    }
    exportButton.disabled = !exportRows.length;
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
    if (slot.sample) return slot.staged == null ? { sample: selectedSample } : { sample: selectedSample, staged: slot.staged };
    return slot.loading ? slot.previous : null;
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

  function selectSample(kind, saveDraft = true) {
    activeSample = selectedSample = kind;
    const fixtures = sampleFiles(kind);
    for (const { key } of slots) {
      state[key] = emptySlot();
      if (kind === "missing" && key === "after") continue;
      const file = fixtures[key];
      state[key] = { ...state[key], file, name: file.name, sample: true };
    }
    refresh();
    if (saveDraft) onChange("载入示例 · " + samples.get(kind));
  }

  for (const [kind, label] of samples) {
    const node = button(label, "ri-sample", () => selectSample(kind));
    sampleButtons.set(kind, node);
    find(".ri-samples > div").append(node);
  }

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
    .addEventListener("click", () => { dialog.showModal(); onChange("查看三表明细"); });
  document.getElementById("try-multi").onclick = () => {
    selectSample("multi");
    if (result) onApply(result, sourceLabel());
  };
  refresh();

  return {
    updateSchoolStaging(staged) {
      if (!Number.isInteger(staged) || staged < 0 || staged > 65 || activeSample !== "change") return false;
      const file = sampleFiles("change", staged).prep;
      state.prep = { ...emptySlot(), sample: true, name: file.name, file, staged };
      refresh();
      onApply(result, sourceLabel());
      return true;
    },
    startSample(kind) {
      if (!samples.has(kind)) return;
      selectSample(kind, false);
      if (result) onApply(result, sourceLabel());
    },
    snapshot() {
      if (Object.values(state).some(slot => slot.unsaved)) return null;
      return {
        selectedSample, activeSample, open: dialog.open,
        slots: Object.fromEntries(slots.map(({ key }) => [key, slotEntry(state[key])])),
      };
    },
    async restore(saved) {
      const restored = await Promise.all(slots.map(async ({ key }) => {
        const entry = saved.slots[key];
        const slot = emptySlot();
        if (samples.has(entry?.sample)) {
          slot.staged = entry.staged;
          slot.file = sampleFiles(entry.sample, entry.staged)[key];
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
      selectedSample = samples.has(saved.selectedSample) ? saved.selectedSample : "change";
      activeSample = saved.activeSample;
      Object.assign(state, Object.fromEntries(restored));
      refresh();
      if (saved.open && !dialog.open) dialog.showModal();
      if (!saved.open && dialog.open) dialog.close();
    },
  };
}
