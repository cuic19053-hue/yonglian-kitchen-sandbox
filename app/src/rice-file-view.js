import {
  amount,
  fileSnapshot,
  nextFileStage,
  onlyDeadline,
  productName,
} from "./rice-file-flow.js";
import { downloadRows } from "./rice-csv.js";
import { openShiftSheet } from "./rice-shift.js";
import { createRiceQueue } from "./rice-queue.js";
import { handoverRows } from "./rice-handover.js";

const $ = (id) => document.getElementById(id);
const fileNodes = ["原版订单", "备货记录", "新版核对", "退库复核", "处置复核"];
function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function versionCard(item, next) {
  const box = document.createElement("div");
  box.className = "version " + (next ? "replacement" : "original");
  box.append(element("span", next ? "新版订单" : "原版订单"));
  if (!item) {
    box.append(element("strong", next ? "新版已删除" : "原版无此行"));
    return box;
  }
  box.append(
    element("strong", productName(item)),
    element("b", amount(item.quantity, item.unit)),
  );
  if (item.due) box.append(element("span", "交期 " + item.due));
  return box;
}

function task(line, stage) {
  const before = line.before,
    after = line.after;
  if (stage === 0)
    return [
      "原版订单",
      before ? productName(before) : "原版无此行",
      before
        ? "原单需求 " + amount(before.quantity, before.unit)
        : "此商品在新版订单中新增。",
    ];
  if (stage === 1)
    return [
      "备货记录",
      line.picks.length ? "核对已拣货物" : "备货表无本行记录",
      line.picks.length
        ? "按备货单汇总，已拣 " +
          amount(line.staged, before?.unit || after?.unit) +
          "。"
        : "当前导入的备货表中，本行已拣数量为 0。",
    ];
  if (!line.changes.length)
    return [
      "无变动",
      "两版一致，沿用原备货单",
      "品规、数量和交期一致，本次核对没有产生改单任务。",
    ];
  if (onlyDeadline(line))
    return [
      stage === 4 ? "交期已复核" : "交期待复核",
      "仅交期变更",
      `原交期 ${before.due || "未填"}，新交期 ${after.due || "未填"}。维持原备货安排，请与计调核对送达时间。`,
    ];
  if (stage === 2 && line.toReturn > 0)
    return [
      "待退库",
      "退回 " + amount(line.toReturn, before.unit),
      `原单已拣 ${amount(line.staged, before.unit)}，其中可保留 ${amount(line.keep, before.unit)}。请对照备货单核清余量。`,
    ];
  if (stage < 4 && line.toPick > 0)
    return [
      "待补拣",
      "补拣 " + amount(line.toPick, after.unit),
      "新版需要 " +
        amount(after.quantity, after.unit) +
        "，可沿用已拣 " +
        amount(line.keep, after.unit) +
        "。",
    ];
  if (stage === 2)
    return [
      "待复核",
      "核对改单结果",
      "已拣数量满足新版要求，本行无需移动货物。",
    ];
  return [
    "已复核",
    after ? "本行已完成备货复核" : "取消行已核清",
    after
      ? "新版需求为 " +
        productName(after) +
        " " +
        amount(after.quantity, after.unit) +
        "。"
      : line.toReturn
        ? "新版已删除本行，已拣的原货已在推演中退回。"
        : "新版已删除本行，原单尚未拣货。",
  ];
}

function linkedEvidence(line, zone, stage) {
  if (zone === "old")
    return [
      "原版订单",
      line.before
        ? [productName(line.before), line.before.source]
        : ["原版无此行。"],
    ];
  if (zone === "new") {
    if (stage < 2) return ["新版订单", ["当前回看节点早于新版核对。"]];
    return [
      "新版订单",
      line.after
        ? [productName(line.after), line.after.source]
        : ["新版中已删除此行。"],
    ];
  }
  if (stage === 0) return ["原单行", [line.before?.source || "原版无此行。"]];
  const items = line.picks.map(
    (p) =>
      p.ticket +
      " · " +
      amount(p.quantity, line.before?.unit || line.after?.unit) +
      " · " +
      p.source,
  );
  return ["关联备货单", items.length ? items : ["本行没有关联的已拣记录。"]];
}

export function createFileView({ world, onExit, onReview, stepButtons, onChange, canEditStaging, updateStaging }) {
  let report = null,
    lineIndex = 0,
    viewed = 2,
    zone = "dock";
  let progress = [],
    fingerprint = "",
    origin = "";
  let applied = null;
  let reviewNotes = new Map();
  const renderQueue = createRiceQueue(selectLine);
  const line = () => report.lines[lineIndex];
  // Older snapshots predate the display-only evidence rows. Source file references still identify the inputs.
  function handoverKey(data, label, inputs) {
    return JSON.stringify([data, label, inputs], (key, value) => key === "evidence" ? undefined : value);
  }
  function exportHandover(data, label, inputs) {
    const matches = data === report || handoverKey(data, label, inputs) === fingerprint;
    downloadRows(handoverRows(data, matches ? progress : [], label, matches ? reviewNotes : undefined), "仓库交接清单.csv");
  }

  function nextPending() {
    for (let offset = 1; offset < report.lines.length; offset++) {
      const i = (lineIndex + offset) % report.lines.length;
      if (nextFileStage(report.lines[i], progress[i]) !== null) return i;
    }
    return -1;
  }

  function updateQueue() {
    renderQueue(report.lines, progress, lineIndex, reviewNotes);
  }

  function showReviewRows() {
    const details = $("handover-review");
    const rows = report.lines.filter(row => row.blocked);
    details.hidden = !rows.length;
    details.open = false;
    details.querySelector("summary").textContent = "查看 " + rows.length + " 行需复核的凭证";
    details.querySelector("ul").replaceChildren(...rows.map(row =>
      element("li", "行 " + row.id + " · " + row.issues.join(" / ")),
    ));
  }

  function selectLine(i) {
    lineIndex = i;
    viewed = progress[i];
    updateQueue();
    zone = "dock";
    draw();
    onChange("切换交接行 · " + line().id);
  }

  function drawReview(row) {
    $("review-line").textContent = "行 " + row.id;
    const entries = [];
    // Older saved handovers contain source references but may lack individual product details.
    for (const [side, title] of [["before", "原版订单"], ["after", "新版订单"], ["prep", "备货记录"]]) {
      const known = side === "prep" ? row.picks : [row[side]].filter(Boolean);
      const records = row.evidence?.[side] ?? (row.sources?.[side] ?? known.map(item => item.source)).map(source =>
        known.find(item => item.source === source) || { source });
      for (const item of records.length ? records : [{ source: "无对应行" }]) {
        const tr = document.createElement("tr");
        const originCell = document.createElement("td");
        originCell.append(element("strong", [title, item.ticket].filter(Boolean).join(" · ")), element("small", item.source));
        const productCell = document.createElement("td");
        productCell.append(element("strong", item.name || "—"), element("small", [item.sku, item.spec].filter(Boolean).join(" · ")));
        const quantity = item.quantity == null ? "—" : [item.quantity, item.unit].filter(v => v != null && v !== "").join(" ");
        tr.append(originCell, productCell, element("td", quantity));
        entries.push(tr);
      }
    }
    $("review-sources").replaceChildren(...entries);
    $("file-role").textContent = "行 " + row.id + " · 凭证复核";
    $("file-tag").textContent = "需复核";
    $("file-tag").dataset.tone = "amber";
    $("file-title").textContent = "核对原始单据";
    $("file-detail").textContent = row.issues.join(" / ");
    $("review-record").querySelector("p").textContent = reviewNotes.get(row.id) || "尚未登记";
    $("edit-review-note").textContent = reviewNotes.has(row.id) ? "编辑复核备注" : "登记复核备注";
    $("file-confirm").hidden = true;
    $("file-review").hidden = true;
  }

  function draw() {
    const row = line(),
      live = progress[lineIndex];
    const layout = document.querySelector(".layout");
    layout.dataset.review = String(row.blocked);
    $("review-dossier").hidden = !row.blocked;
    $("review-record").hidden = !row.blocked;
    $("edit-review-note").hidden = !row.blocked;
    $("file-next").hidden = nextPending() < 0;
    const schoolCase = ["before", "after", "prep"].every(key => applied.inputs?.[key]?.sample === "change");
    $("try-school").hidden = schoolCase && live === 2 && canEditStaging();
    $("try-school").textContent = schoolCase ? "重演 65 袋改单" : "65 袋换品示例";
    $("school-staging").hidden = !(schoolCase && viewed === 2 && live === 2 && canEditStaging());
    if (!$("school-staging").hidden) $("school-staged").value = row.staged;
    if (row.blocked) return drawReview(row);
    const snap = fileSnapshot(row, viewed);
    const history = viewed < live;
    const next = nextFileStage(row, live);
    const [tag, title, detail] = task(row, viewed);
    $("file-role").textContent = "行 " + row.id + " · " + (history ? "历史节点" : "仓库作业");
    $("file-tag").textContent = history ? "回看 · " + tag : tag;
    $("file-tag").dataset.tone = snap.conflict ? "amber" : "green";
    const returning = !history && next === 3;
    const picking = !history && next === 4 && !onlyDeadline(row) && row.toPick > 0;
    const route = $("file-route");
    route.dataset.movement = returning ? "return" : picking ? "pick" : "dock";
    route.querySelector("strong").textContent = returning ? "复核待退 → 退回货位" : picking ? "待拣货位 → 待发区" : "待发区";
    route.querySelector("b").textContent = history ? "回看 · " + fileNodes[viewed] : (returning || picking) ? title : tag;
    $("rice-world").dataset.actionZone = returning ? "old" : picking ? "new" : "dock";
    $("file-title").textContent = title;
    $("file-detail").textContent = schoolCase && viewed === 2
      ? `学校仍要 ${amount(row.after.quantity, row.after.unit)}米，已从${row.before.name}改订${row.after.name}。旧米已拣 ${row.staged} 袋，新米需补拣 ${row.toPick} 袋。`
      : detail;
    if (
      viewed >= 2 &&
      row.changes.length > 0 &&
      !onlyDeadline(row) &&
      row.before &&
      row.after &&
      row.before.due !== row.after.due
    )
      $("file-detail").append(" 交期已调整，请计调同步核对。");
    $("file-versions").replaceChildren(versionCard(row.before, false));
    if (viewed >= 2) $("file-versions").append(versionCard(row.after, true));
    const [heading, records] = linkedEvidence(row, zone, viewed);
    const evidence = $("file-evidence");
    const block = document.createElement("div");
    block.append(element("strong", heading));
    for (const record of records) block.append(element("p", record));
    evidence.replaceChildren(block);
    evidence.dataset.tone =
      snap.conflict && zone === "dock" ? "amber" : "green";
    $("file-line").value = String(lineIndex);
    $("old-label").textContent =
      viewed === 0 ? "原单需求" : snap.conflict ? "需退回旧货" : "待发区货物";
    $("metric-old").textContent =
      viewed === 0
        ? amount(row.before?.quantity || 0, snap.product.oldUnit)
        : snap.conflict
          ? amount(snap.heldOld, snap.product.oldUnit)
          : snap.product.dockLabel;
    $("pick-label").textContent = "改单待补拣";
    $("metric-pick").textContent =
      viewed < 2 ? "待核对" : row.after ? amount(snap.needNew, snap.product.newUnit) : "—";
    $("metric-value").textContent =
      viewed === 0
        ? "待核对"
        : new Set(row.picks.map((p) => p.ticket)).size + " 张";
    $("metric-value").classList.toggle("pending-estimate", viewed === 0);
    $("metric-value").title = "";
    $("mode-indicator").textContent =
      (history ? "回看 · " : "") + snap.product.status;
    $("scene-clock").textContent = viewed < 3 ? "单据" : "推演";
    document.querySelector(".layout").dataset.hold = String(snap.conflict);
    const confirm = $("file-confirm");
    confirm.hidden = !history && next === null;
    $("file-review").hidden = !confirm.hidden || !$("file-next").hidden;
    if (!confirm.hidden) {
      const label = history
        ? "返回当前节点"
        : next === 3
          ? "确认退库 " + amount(row.toReturn, snap.product.oldUnit)
          : onlyDeadline(row)
            ? "确认新交期"
            : row.toPick > 0
              ? "确认补拣 " + amount(row.toPick, snap.product.newUnit)
              : "确认核对结果";
      confirm.textContent = label;
    }
    stepButtons.forEach((button, i) => {
      button.querySelector("small").textContent = i < 3 ? "单据" : "推演";
      button.querySelector("span").textContent =
        i === 3 && !row.toReturn ? "无需退库" : fileNodes[i];
      button.disabled = i > live || (i === 3 && !row.toReturn);
      button.dataset.past = String(i < viewed && !button.disabled);
      if (i === viewed) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
      button.title = button.disabled
        ? "此节点尚未执行或无需执行"
        : fileNodes[i];
    });
    $("scrub").value = viewed;
    $("scrub").setAttribute("aria-valuetext", fileNodes[viewed]);
    $("scrub").style.setProperty("--progress", viewed * 25 + "%");
    world.setState({ ...snap, selected: zone });
  }
  $("school-staging").onsubmit = event => {
    event.preventDefault();
    if ($("school-staging").hidden || !canEditStaging()) return;
    const count = $("school-staged").valueAsNumber;
    if (count === line().staged) return;
    if (updateStaging(count)) {
      $("announce").textContent = `已重算，待退 ${line().toReturn} 袋，待补拣 ${line().toPick} 袋。`;
    }
  };
  $("edit-review-note").onclick = () => {
    const row = line();
    if (!row.blocked) return;
    $("review-editor-title").textContent = $("edit-review-note").textContent;
    $("note-context").textContent = "订单 " + report.orderId + " · 行 " + row.id + " · " + row.issues.join(" / ");
    $("note-text").value = reviewNotes.get(row.id) || "";
    $("note-text").setCustomValidity("");
    $("review-editor").showModal();
    $("note-text").focus();
  };
  $("cancel-note").onclick = () => $("review-editor").close();
  $("note-text").oninput = () => $("note-text").setCustomValidity("");
  $("review-form").onsubmit = event => {
    event.preventDefault();
    if (!report || !line().blocked || !$("review-editor").open) return;
    const note = $("note-text").value.trim();
    if (!note) {
      $("note-text").setCustomValidity("请填写复核备注");
      $("note-text").reportValidity();
      return;
    }
    reviewNotes.set(line().id, note);
    $("review-editor").close();
    drawReview(line());
    updateQueue();
    $("announce").textContent = "行 " + line().id + " 已登记备注，仍需复核";
    onChange("登记复核备注 · " + report.orderId + " · 行 " + line().id);
  };
  $("file-next").onclick = () => {
    const i = nextPending();
    if (i >= 0) selectLine(i);
  };
  $("open-shift").onclick = () => openShiftSheet(report, progress, origin, reviewNotes, selectLine);
  $("file-export").onclick = () => exportHandover(report, origin);
  $("file-confirm").onclick = (event) => {
    if (!report || line().blocked || event.detail > 1) return;
    const live = progress[lineIndex];
    if (viewed === live) {
      progress[lineIndex] = nextFileStage(line(), live) ?? live;
      updateQueue();
    }
    viewed = progress[lineIndex];
    zone = "dock";
    draw();
    $("announce").textContent = $("file-title").textContent;
    onChange("仓库交接 · 行 " + line().id + " · " + fileNodes[viewed]);
  };
  $("file-review").onclick = onReview;
  $("exit-file").onclick = onExit;

  return {
    get active() {
      return Boolean(report);
    },
    exportHandover,
    snapshot() {
      return applied && { ...applied, active: Boolean(report), progress: [...progress], reviewNotes: Object.fromEntries(reviewNotes), lineIndex, viewed, zone };
    },
    apply(result, label, inputs, saved) {
      if (result.blocked || !result.lines.length) return;
      const key = handoverKey(result, label, inputs);
      if (saved) {
        reviewNotes = new Map(Object.entries(saved.reviewNotes || {}));
        progress = [...saved.progress];
        lineIndex = saved.lineIndex;
      } else if (key !== fingerprint) {
        reviewNotes = new Map();
        progress = result.lines.map(() => 2);
        lineIndex = result.lines.findIndex(row => nextFileStage(row, 2) !== null);
        if (lineIndex < 0) lineIndex = Math.max(0, result.lines.findIndex(row => !row.blocked));
      }
      report = result;
      origin = label;
      applied = { result, label, inputs };
      fingerprint = key;
      $("file-order-id").textContent = "订单 " + report.orderId;
      $("file-origin").textContent = label + " · 共 " + report.lines.length + " 行";
      showReviewRows();
      updateQueue();
      viewed = saved?.viewed ?? progress[lineIndex];
      zone = saved?.zone ?? "dock";
      draw();
      if (saved?.active === false) report = null;
    },
    clear(forget = false) {
      if ($("review-editor").open) $("review-editor").close();
      report = null;
      $("review-dossier").hidden = true;
      if (forget || !applied?.inputs) {
        applied = null;
        fingerprint = "";
      }
    },
    selectZone(value) {
      if (line().blocked) return;
      zone = value;
      draw();
      onChange("查看交接货位");
    },
    goTo(stage) {
      if (line().blocked) return;
      let target = Math.min(progress[lineIndex], stage);
      if (target === 3 && !line().toReturn)
        target = viewed < target && progress[lineIndex] === 4 ? 4 : 2;
      viewed = target;
      zone = "dock";
      draw();
      onChange("查看交接节点 · " + fileNodes[viewed]);
    },
  };
}
