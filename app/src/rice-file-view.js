import {
  amount,
  fileBalance,
  stageOf,
  fileSnapshot,
  nextFileStage,
  onlyDeadline,
  productName,
} from "./rice-file-flow.js";
import { downloadRows } from "./rice-csv.js";
import { openShiftSheet } from "./rice-shift.js";
import { createRiceQueue } from "./rice-queue.js";
import { handoverRows } from "./rice-handover.js";
import { confirmation, countedMove, receiptText, versionOf, versionsText } from "./rice-ledger.js";
import { paintTicket, movementOf } from "./rice-ticket.js";
import { createPressGuard } from "./rice-press.js";

const $ = (id) => document.getElementById(id);
const fileNodes = ["原版订单", "备货记录", "新版核对", "退库复核", "处置复核"];
function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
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
  if (!line.changes.length && !line.carryPick)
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
      line.keep
        ? `已拣 ${amount(line.staged, before.unit)}，保留 ${amount(line.keep, before.unit)}，只退超出部分。`
        : line.toPick ? "先退回已拣旧品，核对凭证后再补拣。" : "按备货凭证退回本行已拣货物。",
    ];
  if (stage < 4 && line.toPick > 0)
    return [
      "待补拣",
      "补拣 " + amount(line.toPick, after.unit),
      line.keep
        ? "沿用 " + amount(line.keep, after.unit) + "，按新版补足差额。"
        : "核对新版品规和单位，拣至待发区。",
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

function linkedEvidence(line, zone) {
  if (zone === "old")
    return [
      "原版订单",
      line.before
        ? [productName(line.before), line.before.source]
        : ["原版无此行。"],
    ];
  if (zone === "new") {
    return [
      "新版订单",
      line.after
        ? [productName(line.after), line.after.source]
        : ["新版中已删除此行。"],
    ];
  }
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

export function createFileView({ world, onExit, onReview, stepButtons, onChange, onConfirm, planFor, canEditStaging, updateStaging }) {
  let report = null,
    lineIndex = 0,
    viewed = 2,
    zone = "dock";
  let progress = [], receipts = [], origin = "";
  let applied = null, paused = false;
  let reviewNotes = new Map();
  const renderQueue = createRiceQueue(selectLine);
  const nextPress = createPressGuard($("file-confirm"));
  const line = () => report.lines[lineIndex];
  const staged = $("school-staged");
  const schoolCase = () => ["before", "after", "prep"].every(key => applied.inputs?.[key]?.sample === "change");
  const showStaging = () => !paused && viewed === 2 && progress[lineIndex] === 2 && schoolCase() && canEditStaging();
  const needsRecount = () => !$("school-staging").hidden && staged.valueAsNumber !== line().staged;
  function exportHandover(data, label, inputs) {
    const plan = data === report ? {progress, notes:reviewNotes, receipts} : planFor(data, inputs);
    if (plan.error) return;
    downloadRows(handoverRows(data, plan.progress, label, plan.notes, plan.receipts), "仓库交接清单.csv");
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
    nextPress.release();
    lineIndex = i;
    viewed = stageOf(progress[i]);
    updateQueue();
    zone = "dock";
    draw();
    onChange("切换交接行 · " + line().id);
  }

  function lineReceipts() {
    return receipts.filter(r => r.order === report.orderId && r.line === line().id);
  }

  function showEvidence(source, ledger = lineReceipts()) {
    const row = line();
    for (const button of document.querySelectorAll("[data-proof]")) {
      button.setAttribute("aria-pressed", String(button.dataset.proof === source));
      button.disabled = (button.dataset.proof === "new" && viewed < 2) ||
        (button.dataset.proof === "dock" && viewed === 0);
      if (button.dataset.proof === "receipts") button.textContent = "凭证 " + ledger.length;
    }
    const evidence = $("file-evidence");
    evidence.dataset.source = source;
    const block = document.createElement("div");
    if (source === "receipts") {
      block.append(element("strong", "本行历次确认 · 按实际进度显示"));
      if (!ledger.length) block.append(element("p", stageOf(progress[lineIndex]) > 2
        ? "旧存档没有凭证号，请核对原交班记录。" : "本行暂无确认凭证。"));
      for (const receipt of ledger.slice().reverse()) {
        const entry = document.createElement("article");
        const moved = movementOf(receipt);
        const quantity = moved ? amount(receipt.quantity, receipt.unit) : receipt.due;
        const label = receipt.version === versionOf(report) ? "本版" : "前版";
        entry.append(
          element("b", [label, receipt.version, receipt.action, quantity, receipt.name, receipt.spec].filter(Boolean).join(" · ")),
          element("p", [receipt.sku, receipt.tickets?.join(" / "), new Date(receipt.at).toLocaleString("zh-CN",{hour12:false})].filter(Boolean).join(" · ")),
          element("small", "凭证 " + receipt.id),
        );
        block.append(entry);
      }
    } else {
      const [heading, records] = linkedEvidence(row, source);
      block.append(element("strong", heading));
      for (const record of records) block.append(element("p", record));
    }
    evidence.replaceChildren(block);
    evidence.scrollTop = 0;
  }

  function drawReview(row) {
    world.finishMotion?.();
    $("file-versions").replaceChildren();
    $("ticket-due").hidden = true;
    $("file-order").dataset.mode = "review";
    $("file-route").hidden = true;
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

  function draw(receipt) {
    const row = line(),
      position = progress[lineIndex], live = stageOf(position);
    const layout = document.querySelector(".layout");
    layout.dataset.review = String(row.blocked);
    $("repeat-note").hidden = true;
    $("review-dossier").hidden = !row.blocked;
    $("review-record").hidden = !row.blocked;
    $("edit-review-note").hidden = !row.blocked;
    $("file-next").hidden = nextPending() < 0;
    $("try-school").hidden = schoolCase() && live < 4 && canEditStaging();
    $("try-school").textContent = schoolCase() ? "重演 65 袋改单" : "65 袋换品示例";
    $("school-staging").hidden = !showStaging();
    const editing = needsRecount();
    const readOnly = paused || editing;
    $("reset-staging").hidden = $("apply-staging").hidden = !editing;
    $("file-confirm").disabled = $("open-count").disabled = readOnly;
    $("open-count").hidden = true;
    if (row.blocked) return drawReview(row);
    const history = viewed < live;
    const snap = fileSnapshot(row, history ? viewed : position);
    const balance = fileBalance(row,position);
    const partial = !history && position?.counted;
    const ledger = lineReceipts();
    const latest = ledger.at(-1);
    $("receipt-note").dataset.live = String(!!latest || history);
    $("receipt-note").textContent = [
      history ? "回看中 · 实际进度未改变" : "模拟作业",
      row.carryPick && ("接续 " + row.carryPick + " 未补数量"),
      latest ? (latest.version === versionOf(report) ? "最新确认 " : "前版确认 ") + receiptText(latest)
        : live > 2 ? "沿用旧存档进度，原记录无凭证号" : "本行暂无确认凭证",
    ].filter(Boolean).join(" · ");
    const next = nextFileStage(row, live);
    const [tag, title, detail] = task(partial ?
      {...row,toReturn:balance.remainingReturn,toPick:balance.remainingPick} : row, viewed);
    $("file-role").textContent = "行 " + row.id + " · " + (history ? "历史节点" : "仓库作业");
    $("file-tag").textContent = history ? "回看 · " + tag : tag;
    $("file-tag").dataset.tone = snap.conflict ? "amber" : "green";
    const returning = !history && next === 3;
    const picking = !history && next === 4 && !onlyDeadline(row) && row.toPick > 0;
    $("open-count").hidden = readOnly || (!returning && !picking);
    const route = $("file-route");
    route.hidden = readOnly;
    route.dataset.movement = returning ? "return" : picking ? "pick" : "dock";
    const mode = paused ? "paused" : editing ? "editing" : history ? "history" : next == null ? "done" : route.dataset.movement;
    $("file-order").dataset.mode = mode;
    const actual = balance.remainingReturn ? "待退 " + amount(balance.remainingReturn, row.before.unit)
      : balance.remainingPick ? "待补 " + amount(balance.remainingPick, row.after.unit)
      : next == null ? "本行已完成" : onlyDeadline(row) ? "交期待复核" : "待核对";
    const path = route.querySelector("strong");
    if (returning || picking) {
      path.replaceChildren(element("span",returning ? "复核待退" : "待拣货位"),
        element("i"," → "),element("span",returning ? "退回货位" : "待发区"));
    } else path.textContent = history ? "回看 · " + fileNodes[viewed] : tag;
    route.querySelector("b").textContent = history ? "实际进度 · " + actual : (returning || picking) ? title
      : onlyDeadline(row) ? "原备货不变" : balance.ordinary ? "按原计划备货" : "本行无需再移动";
    $("rice-world").dataset.actionZone = readOnly || history ? "" : returning ? "old" : picking ? "new" : "dock";
    $("replay-status").hidden = !history || paused;
    $("replay-status").querySelector("span").textContent = history
      ? "回看" + fileNodes[viewed] + " · 实际" + actual : "";
    if (paused) $("file-tag").textContent = "作业暂停";
    $("file-title").textContent = history ? "历史记录 · " + fileNodes[viewed] : title;
    $("file-detail").textContent = partial
      ? "本版已" + (returning ? "退库 " : "补拣 ") + amount(partial,returning ? row.before.unit : row.after.unit) + "。请按剩余数量继续，整笔按钮确认全部余量。"
      : detail;
    if (balance.ordinary && viewed >= 2)
      $("file-detail").append(" 常规备货仍余 " + amount(balance.ordinary,row.after.unit) + "，按原计划跟进。");
    if (
      viewed >= 2 &&
      row.changes.length > 0 &&
      !onlyDeadline(row) &&
      row.before &&
      row.after &&
      row.before.due !== row.after.due
    )
      $("file-detail").append(" 交期已调整，请计调同步核对。");
    if (history && viewed >= 2) {
      $("file-detail").textContent = "画面仅还原当时的单据及货位。请返回当前节点核对余量。";
    }
    if (editing) {
      $("file-tag").textContent = "待重算";
      $("file-title").textContent = "已拣量已修改，尚未重算";
      $("file-detail").textContent = "当前画面与导出仍按 " + row.staged + " 袋。重算后才能登记，未重算的输入不会保存。";
      $("reset-staging").textContent = "恢复 " + row.staged + " 袋";
      $("apply-staging").textContent = staged.validity.valid ? "按 " + staged.valueAsNumber + " 袋重算" : "修正已拣量";
    }
    paintTicket({ report, row, balance: history ? fileBalance(row, viewed) : balance, viewed,
      history, paused, action: editing ? null : route.dataset.movement, receipt });
    showEvidence(zone, ledger);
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
    if (history) {
      $("old-label").textContent = viewed === 0 ? "原单需求" : snap.conflict ? "当时待退" : "当时待发";
      $("pick-label").textContent = "当时待补拣";
    } else if (readOnly) {
      const prefix = paused ? "暂停前" : "重算前";
      $("old-label").textContent = prefix + (snap.conflict ? "待退" : "待发");
      $("pick-label").textContent = prefix + "待补";
    }
    $("metric-pick").textContent =
      viewed < 2 ? "待核对" : row.after ? amount(snap.needNew, snap.product.newUnit) : "—";
    $("metric-value").textContent =
      viewed === 0
        ? "待核对"
        : new Set(row.picks.map((p) => p.ticket)).size + " 张";
    $("metric-value").classList.toggle("pending-estimate", viewed === 0);
    $("metric-value").title = "";
    $("mode-indicator").textContent =
      (paused ? "已暂停 · " : editing ? "待重算 · " : history ? "回看 · " : "") + snap.product.status;
    $("scene-clock").textContent = viewed < 3 ? "单据" : "推演";
    document.querySelector(".layout").dataset.hold = String(snap.conflict);
    const confirm = $("file-confirm");
    confirm.hidden = readOnly || (!history && next === null);
    $("file-review").hidden = readOnly || !confirm.hidden || !$("file-next").hidden;
    if (!confirm.hidden) {
      const label = history
        ? "返回当前节点"
        : next === 3
          ? "确认退库 " + amount(balance.remainingReturn, snap.product.oldUnit)
          : onlyDeadline(row)
            ? "确认新交期"
            : row.toPick > 0
              ? "确认补拣 " + amount(balance.remainingPick, snap.product.newUnit)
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
    world.setState({ ...snap, selected: zone, readOnly: history || readOnly, transfer: movementOf(receipt) });
  }
  // Keep edits through proof and timeline navigation, but never write them as inventory.
  staged.oninput = () => {
    if (!$("school-staging").hidden) draw();
  };
  $("reset-staging").onclick = event => {
    staged.value = line().staged;
    draw();
    if (event.detail) nextPress.protect();
    $("file-order").focus({preventScroll:true});
  };
  $("school-staging").onsubmit = event => {
    event.preventDefault();
    if ($("school-staging").hidden || !canEditStaging()) return;
    const count = staged.valueAsNumber;
    if (count === line().staged) return;
    if (updateStaging(count)) {
      if (event.submitter === $("apply-staging")) nextPress.protect();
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
  $("open-shift").onclick = () => openShiftSheet(report, progress, origin, reviewNotes, selectLine, receipts);
  $("file-export").onclick = () => exportHandover(report, origin);
  let confirming = false;
  async function confirmCurrent(cumulative, guardNext) {
    if (!report || line().blocked || confirming || paused || needsRecount() || $("file-confirm").disabled) return;
    const live = stageOf(progress[lineIndex]);
    let committed;
    if (viewed === live) {
      if (nextFileStage(line(), live) === null) return;
      confirming = true;
      try {
        const updated = confirmation(report, lineIndex, progress, receipts, crypto.randomUUID(), new Date().toISOString(), cumulative);
        const action = updated.receipts.at(-1);
        const label = ["仓库交接", action.order, action.version, "行 " + action.line, action.action, action.id].join(" · ");
        if (!await onConfirm(label, updated)) return;
        ({progress, receipts} = updated);
        committed = action;
      } finally { confirming = false; }
      updateQueue();
    }
    viewed = stageOf(progress[lineIndex]);
    zone = "dock";
    draw(committed);
    if (guardNext) nextPress.protect();
    const recorded = movementOf(committed) ? committed.action + "已登记 " + amount(committed.quantity,committed.unit) + "。" : "";
    $("announce").textContent = recorded + $("file-title").textContent;
  }
  $("file-confirm").onclick = event => {
    if (nextPress.accepts(event)) return confirmCurrent(undefined, event.detail > 0);
    $("repeat-note").hidden = false;
  };
  $("return-live").onclick = event => {
    if (!report || line().blocked || paused || viewed >= stageOf(progress[lineIndex])) return;
    viewed = stageOf(progress[lineIndex]);
    zone = "dock";
    draw();
    if (event.detail) nextPress.protect();
    $("file-order").focus({preventScroll:true});
    $("file-order").scrollIntoView({block:"nearest"});
  };
  const count = $("count-qty");
  const countDialog = $("count-dialog");
  $("count-close").onclick = () => countDialog.close();
  $("open-count").onclick = () => {
    const row = line(), live = progress[lineIndex];
    if (confirming || paused || needsRecount() || viewed !== stageOf(live) || $("open-count").hidden) return;
    const returning = nextFileStage(row, live) === 3;
    const item = returning ? row.before : row.after;
    const name = returning ? "退库" : "补拣";
    const total = returning ? row.toReturn : row.toPick;
    countDialog.dataset.movement = returning ? "return" : "pick";
    $("count-title").textContent = "分批登记 · " + name;
    $("count-source").textContent = [report.orderId, versionsText(report), "行 " + row.id,
      item.sku, productName(item), "任务 " + amount(total,item.unit), "已登记 " + amount(live?.counted ?? 0,item.unit)].filter(Boolean).join(" · ");
    $("count-label").textContent = "累计已" + name + "（" + item.unit + "）";
    count.max = total;
    count.value = "";
    count.removeAttribute("aria-invalid");
    $("count-preview").textContent = "请输入累计实点数量";
    $("count-commit").disabled = true;
    count.oninput = () => {
      try {
        const move = countedMove(row,live,count.value);
        $("count-preview").textContent = "这次新增 " + amount(move.quantity,item.unit) + " · 还剩 " + amount(move.remaining,item.unit);
        count.setAttribute("aria-invalid","false");
        $("count-commit").disabled = false;
      } catch (error) {
        $("count-preview").textContent = error.message;
        count.setAttribute("aria-invalid","true");
        $("count-commit").disabled = true;
      }
    };
    countDialog.showModal();
  };
  $("count-form").onsubmit = event => {
    event.preventDefault();
    if (!countDialog.open || $("count-commit").disabled) return;
    countDialog.close();
    return confirmCurrent(count.value, true);
  };
  $("file-review").onclick = onReview;
  $("exit-file").onclick = onExit;

  return {
    get active() {
      return Boolean(report);
    },
    exportHandover,
    selectLine,
    setPaused(value) {
      if (paused === value && (!report || $("school-staging").hidden === !showStaging())) return;
      paused = value;
      if (report) draw();
    },
    snapshot() {
      return applied && { ...applied, active: Boolean(report), progress: [...progress], receipts, reviewNotes: Object.fromEntries(reviewNotes), lineIndex, viewed, zone };
    },
    apply(result, label, inputs, saved) {
      if (result.blocked || !result.lines.length) return;
      nextPress.release();
      if (saved) {
        reviewNotes = new Map(Object.entries(saved.reviewNotes || {}));
        progress = [...saved.progress];
        receipts = saved.receipts || [];
        lineIndex = saved.lineIndex;
      } else {
        const plan = planFor(result, inputs);
        if (plan.error) return;
        reviewNotes = plan.notes;
        progress = plan.progress;
        receipts = plan.receipts;
        lineIndex = plan.selected ?? result.lines.findIndex((row, i) => nextFileStage(row, progress[i]) !== null);
        if (lineIndex < 0) lineIndex = Math.max(0, result.lines.findIndex(row => row.blocked));
      }
      report = result;
      origin = label;
      applied = { result, label, inputs };
      staged.value = line().staged ?? "";
      $("file-order-id").textContent = "订单 " + report.orderId + " · " + versionsText(report);
      $("file-origin").textContent = label + " · 共 " + report.lines.length + " 行";
      $("file-origin").title = $("file-origin").textContent;
      showReviewRows();
      updateQueue();
      viewed = stageOf(progress[lineIndex]);
      zone = saved?.zone ?? "dock";
      draw();
      if (saved?.active === false) report = null;
    },
    clear(forget = false) {
      nextPress.release();
      world.finishMotion?.();
      $("file-versions").replaceChildren();
      if ($("review-editor").open) $("review-editor").close();
      report = null;
      $("review-dossier").hidden = true;
      if (forget || !applied?.inputs) {
        applied = null;
      }
    },
    selectZone(value) {
      if (line().blocked) return;
      if (value === "receipts") return showEvidence(value);
      // The order predates the staging and replacement documents. Clicking
      // a pallet while replaying must not select a future source.
      zone = viewed === 0 ? "old" : viewed === 1 && value === "new" ? "dock" : value;
      draw();
    },
    goTo(stage) {
      if (line().blocked) return;
      nextPress.release();
      let target = Math.min(stageOf(progress[lineIndex]), stage);
      if (target === 3 && !line().toReturn)
        target = viewed < target && progress[lineIndex] === 4 ? 4 : 2;
      viewed = target;
      zone = target === 0 ? "old" : "dock";
      draw();
    },
  };
}
