import '../../交期预演/yl-third.js'
import './handoff.js'
import {handoverRows} from "./rice-handover.js"
import { laterVersion, orderKey, planHandover, versionOf, versionsText, validateRiceUpdate } from "./rice-ledger.js";
import { guardRice, previewRice, watchRice } from "./rice-records.js";
import { localStore } from "./rice-local.js";
import { openWorkspace } from "./workspace-store.js";
import { createRiceRecovery } from "./rice-recovery.js";
import { openRoster } from "./rice-roster-view.js";
import { createWorkspacePanel } from "./kitchen-workspace-ui.js";
import { createRiceScene } from "./rice-scene.js";
import { createFileView } from "./rice-file-view.js";
import { createPressGuard } from "./rice-press.js";
import { connectRestart } from "./rice-restart.js";
import { createRiceImport } from "./rice-import.js";
import {
  events,
  startCase,
  confirmStep,
  warehouseAt,
  scenario,
} from "./rice-engine.js";
import { icon, paintIcons } from "./icons.js";

const $ = (id) => document.getElementById(id);
let order = startCase();
let draftQuantity = String(order.replacement);
let viewed = order.live;
let selected = "dock";
let camera = "overview";
let fileView, importer, workspace;
let orders = new Map();
// Keep only file references (or synthetic sample parameters) per order.
// The import panel itself is shared, so its current selection is not a lock.
let heldDrafts = new Map();
let restoreWarning = "";
const guard = guardRice();
const keyOf = h => orderKey(h.result, h.inputs);
const heldFor = h => h && heldDrafts.get(keyOf(h));
function rememberDraft() {
  const report = importer?.draftReport;
  if (!report?.orderId || report.readOnly || report.versions.after.length !== 1) return;
  const order = report.orderId;
  const h = orderFor(order);
  if (!h) return;
  const version = versionOf(report);
  const last = heldFor(h);
  if (!laterVersion(version,versionOf(h.result)) || laterVersion(last?.version,version)) return;
  const draft = importer.snapshot();
  if (!draft?.slots.after || (last?.version === version && report.blocked)) return;
  heldDrafts.set(order,{order,version,draft:{...draft,open:false}});
}
function showDraftStatus() {
  const h = fileView.snapshot();
  const draft = importer?.draftReport;
  const current = h?.active && h.result;
  const newer = heldFor(h)?.version || (current && !draft?.readOnly && draft?.orderId === current.orderId && versionOf(draft));
  const prior = current && versionOf(current);
  const pending = Boolean(current && (restoreWarning || laterVersion(newer,prior)));
  const banner = $("newer-draft");
  banner.hidden = !pending;
  banner.textContent = pending ? "同单 " + newer + " 草稿待核，" + prior + " 作业已暂停。下方为原进度，请核对并载入新版。" : "";
  if (pending && restoreWarning) banner.textContent = "旧单暂停 · " + restoreWarning;
  document.body.classList.toggle("has-newer-draft",pending);
  fileView.setPaused(pending);
  for (const id of ["file-export","open-shift","school-staged"]) $(id).disabled = pending;
  $("check-draft").hidden = !pending;
  $("open-roster").hidden = !orders.size && !pending;
  $("open-roster").textContent = "全部订单 · " + (orders.size + 1) + " ↗";
  if (pending) $("check-draft").textContent = restoreWarning ? "核对原件" : "核对 " + newer + " 草稿";
}
$("check-draft").onclick = async () => {
  const held = heldFor(fileView.snapshot());
  if (!held || restoreWarning) return $("open-import").click();
  await importer.restore({...held.draft,open:true});
  changed("核对待审草稿 · " + held.order + " · " + held.version);
};
function orderFor(key) {
  const current = fileView?.snapshot();
  return current && keyOf(current) === key ? current : orders.get(key);
}
function planFor(result, inputs) {
  const h = orderFor(orderKey(result, inputs));
  const plan = planHandover(result, h);
  const held = heldFor(h);
  if (!plan.error && laterVersion(held?.version,versionOf(result)))
    plan.error = held.version + " 草稿待核，不能按旧版作业。请先找回并核对草稿。";
  return plan;
}
async function resumeOrder(h) {
  const first = h.inputs?.before?.sample || null;
  const held = heldFor(h);
  await importer.restore(held?.draft || {slots:h.inputs || {}, activeSample:first, selectedSample:first, open:false});
  const warning = await importer.checkApplied(h);
  applyOrder(h.result, h.label, h.inputs, {...h,active:true}, warning);
  if (warning) $("open-import").click();
}
function renderOrders(host) {
  const list = host.querySelector("div");
  list.replaceChildren();
  for (const h of orders.values()) {
    const button = document.createElement("button");
    button.className = "ri-secondary";
    const held = heldFor(h);
    button.textContent = [h.result.orderId, versionsText(h.result), h.label, held && held.version+" 草稿待核"].filter(Boolean).join(" · ");
    button.onclick = () => resumeOrder(h);
    list.append(button);
  }
  host.hidden = !list.childElementCount;
}
function applyOrder(result, label, inputs, resumed, warning = "") {
  if (result.blocked || !result.lines.length || (!resumed && planFor(result, inputs).error)) return;
  const h = fileView.snapshot();
  if (h) orders.set(keyOf(h), h);
  switchMode(true);
  setView("overview");
  fileView.apply(result, label, inputs, resumed);
  if (!resumed) heldDrafts.delete(orderKey(result,inputs));
  restoreWarning = warning;
  orders.delete(orderKey(result, inputs));
  showDraftStatus();
  // On phones the sample and import controls sit below the ticket.
  if ($("file-context").getBoundingClientRect().top < 0 && !document.querySelector("dialog[open]")) {
    window.scrollTo(0, 0);
    $("file-order").focus({preventScroll:true});
  }
  changed("载入交接单 · " + result.orderId + " · " + versionsText(result));
}
const changed = label => workspace?.save(label);
$("open-roster").onclick = () => {
  const current = fileView.snapshot();
  if (!current?.active) return;
  let revision = workspace.store.savedRevision;
  openRoster({
    orders: [current, ...orders.values()],
    async verify() {
      if (workspace.store.savedRevision == null) throw Error("尚未收到保存回执");
      revision ??= workspace.store.savedRevision;
      const [head] = await workspace.store.history({limit:1});
      if (revision !== (head?.revision || 0) || workspace.store.savedRevision !== revision) {
        const error = Object.assign(Error("工作区已更新，请读取最新作业单"),{status:409});
        guard.failure(error);
        throw error;
      }
    },
    async inspect(h) {
      const warning = await importer.checkApplied(h,true);
      if (h === current && warning !== restoreWarning) {
        restoreWarning = warning;
        showDraftStatus();
      }
      return {held:heldFor(h),warning};
    },
    async select(row,dialog) {
      const h = orderFor(row.订单号);
      const lineIndex = h.result.lines.findIndex(r=>r.id === row.行号);
      if (lineIndex < 0) throw Error("行号不存在");
      if (row.订单号 !== current.result.orderId) await resumeOrder({...h,lineIndex});
      else if (restoreWarning) $("check-draft").click();
      else fileView.selectLine(lineIndex);
      dialog.close();
      if (!document.querySelector("dialog[open]")) {
        const target = $("check-draft").hidden ? $("file-order") : $("check-draft");
        target.focus({preventScroll:true});
        target.scrollIntoView({block:"nearest"});
      }
    },
  });
};
paintIcons();

function evidenceFor(zone, state) {
  if (zone === "old") {
    return [
      "原米货位 · 原单 V1",
      `A 大米在架 ${state.oldStock} 袋，待发区 ${state.stagedOld} 袋。${state.returned ? "退库记录 +" + state.returned + " 袋。" : ""}`,
    ];
  }
  if (zone === "new") {
    return [
      "新米货位 · 普通大米",
      `在架 ${state.newStock} 袋。${state.amended ? "改单 V2 要求 " + order.replacement + " 袋，已拣 " + state.stagedNew + " 袋。" : "当前生效的原单未订普通大米。"}`,
    ];
  }
  if (state.stage === 0)
    return ["待发区 · 原单 V1", "A 大米 65 袋待拣，当前托盘为空。"];
  if (state.stage === 1)
    return [
      "待发区 · 原单拣货记录",
      `已拣 A 大米 ${state.stagedOld} 袋，原单尚有 ${65 - state.stagedOld} 袋未拣。`,
    ];
  if (state.stage === 2)
    return [
      "待发区 · 改单差异",
      `A 大米待退 ${state.stagedOld} 袋，普通大米待拣 ${state.needNew} 袋。`,
    ];
  if (state.stage === 3)
    return [
      "待发区 · 旧货复核记录",
      state.returned
        ? `A 大米 ${state.returned} 袋已退回原货位，待发托盘已清空。`
        : "复核通过，原单已拣 0 袋，无退库移动。",
    ];
  return [
    "待发区 · 新版拣货记录",
    `普通大米 ${state.stagedNew} 袋已备齐，与改单 V2 一致，等待出库复核。`,
  ];
}

function selectZone(zone) {
  if (fileView?.active) return fileView.selectZone(zone);
  selected = zone;
  render();
  changed("查看仓库货位");
}

function selectBay(zone) {
  selectZone(zone);
  if (!fileView?.active || !matchMedia("(max-width:900px)").matches) return;
  // Show the source alongside the selected rack on a phone. Avoid changing
  // either the URL fragment or the stored work position.
  const proof = document.querySelector(".proof-shelf");
  if (proof.getBoundingClientRect().top < 0) proof.scrollIntoView({block:"nearest"});
}

function fallbackView(host) {
  const plan = document.createElement("div");
  plan.className = "plan-view";
  const zones = [
    ["old", "原米货位", "退回货位"],
    ["new", "新米货位", "待拣货位"],
    ["hold", "复核待退", "复核待退"],
    ["dock", "待发区", "待发区"],
  ];
  for (const [key] of zones) {
    const button = document.createElement("button");
    const rack = key === "old" || key === "new";
    button.dataset.zone = key;
    button.innerHTML = `<svg viewBox="0 0 60 56" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">
      ${rack
        ? '<path d="M3 52V5h54v47M1 27h58M1 48h58"/><path d="M10 11h16v16H10zm24 0h16v16H34zM10 32h16v16H10zm24 0h16v16H34z" opacity=".5" fill="currentColor"/><path d="M18 11v6m24-6v6M18 32v6m24-6v6"/>'
        : '<path d="M3 41h54v5H3zm3 5v5h6v-5m15 0v5h6v-5m15 0v5h6v-5M4 53h52M11 41V19h38v22m-21-22v8h5v-8"/><path d="M11 20h37v20H11z" opacity=".45" fill="currentColor"/>'}
    </svg><span></span><b></b>`;
    button.onclick = () => selectBay(key === "hold" ? "dock" : key);
    plan.append(button);
  }
  host.replaceChildren(plan);
  $("scene-hint").textContent = "当前为仓库平面图，点货位可查单据";
  document.querySelector(".scene-card").setAttribute("aria-label", "仓库货位平面图");
  document.querySelector(".scene-heading .tag").textContent = "平面示意";
  document.querySelector(".views").hidden = true;
  $("reset-view").hidden = true;
  return {
    setState(s) {
      const product = s.product;
      // The review pallet is separate. A dock label already accounts for kept items and unit changes.
      const quantities = {
        old: s.oldStock + " " + (product?.oldUnit || "袋"),
        new: s.newStock + " " + (product?.newUnit || "袋"),
        hold: s.heldOld + " " + (product?.oldUnit || "袋"),
        dock: product?.dockLabel ?? (s.stagedOld + s.stagedNew) + " 袋",
      };
      const hold = Boolean(product && s.heldOld > 0);
      plan.dataset.hold = String(hold);
      plan.dataset.direction = s.readOnly ? "" : s.conflict ? "return"
        : s.needNew && [2,3].includes(s.stage) ? "pick" : "";
      zones.forEach(([key, label, importedLabel], i) => {
        const button = plan.children[i];
        button.hidden = (key === "new" && Boolean(product?.hideNew)) || (key === "hold" && !hold);
        button.querySelector("span").textContent = product ? importedLabel : label;
        button.querySelector("b").textContent = quantities[key];
        button.setAttribute("aria-pressed", String(s.selected === (key === "hold" ? "dock" : key)));
      });
    },
    setView() {},
  };
}

let world;
try {
  world = createRiceScene($("rice-world"), { onSelect: selectBay });
} catch (error) {
  console.warn("切换至仓库平面图", error);
  world = fallbackView($("rice-world"));
}

const stepButtons = events.map((event, i) => {
  const button = document.createElement("button");
  button.innerHTML = `<small>${event.time}</small><span>${event.title}</span>`;
  button.addEventListener("click", () => goTo(i));
  $("steps").append(button);
  return button;
});

const manualPress = createPressGuard($("primary"));
function goTo(stage, transfer) {
  if (fileView?.active) return fileView.goTo(stage);
  manualPress.release();
  const draft = $("edit-quantity");
  if (draft) draftQuantity = draft.value;
  viewed = Math.min(order.live, stage);
  selected = "dock";
  render(transfer);
  changed("仓库节点 · " + events[viewed].title);
}

function operationDetails(state) {
  switch (state.stage) {
    case 0:
      return [
        "学校食堂 · 原始需求",
        "原订 65 袋大米",
        "仓库按 V1 接单，原米与普通大米分货位存放。",
        "原单已接收",
      ];
    case 1:
      return [
        "学校食堂 · 修改订单",
        "改订普通大米",
        "核对新版品名和袋数后提交。仓库将暂停按原单继续拣货。",
        "原单生效",
      ];
    case 2:
      return [
        "仓库 · 复核旧货",
        state.stagedOld ? `先退回 ${state.stagedOld} 袋原米` : "确认原米未拣出",
        state.stagedOld
          ? "待发托盘里仍是原单的米。核对货物，确认后把这批米退回原货位。"
          : "当前托盘为空。核清原单后，可直接按新版订单拣货。",
        "等仓库复核",
      ];
    case 3:
      return [
        "仓库 · 执行新版",
        `补拣 ${state.needNew} 袋普通大米`,
        "从普通大米货位拣至待发区，按新版订单核对品名和袋数。",
        "待补拣",
      ];
    default:
      return [
        "仓库 · 等待出库复核",
        "新版订单已备齐",
        `待发区有普通大米 ${state.stagedNew} 袋，原米 ${state.stagedOld} 袋。可回看各节点的货位和单据。`,
        "备货完成",
      ];
  }
}

function render(transfer) {
  const s = warehouseAt(order, viewed);
  const history = viewed < order.live;
  const [role, title, detail, tag] = operationDetails(s);
  $("stage-tag").textContent = history ? "回看 · " + tag : tag;
  $("stage-tag").dataset.tone = s.stage === 2 ? "amber" : "green";
  $("scene-clock").textContent = events[viewed].time;
  $("mode-indicator").textContent =
    (history ? "回看 · " : "") + events[viewed].title;
  $("metric-old").innerHTML = `${s.stagedOld} <small>袋</small>`;
  $("pick-label").textContent = s.amended ? "普通大米待拣" : "A 大米待拣";
  const pickQuantity = s.amended
    ? s.needNew
    : scenario.originalQuantity - s.stagedOld;
  $("metric-pick").innerHTML = `${pickQuantity} <small>袋</small>`;
  document.querySelector(".layout").dataset.hold = String(s.conflict);
  $("metric-value").textContent = s.amended
    ? "¥" + s.returnValue.toLocaleString("zh-CN")
    : "改单后核算";
  $("metric-value").classList.toggle("pending-estimate", !s.amended);
  $("metric-value").title = s.amended
    ? `${s.stagedOld} 袋 × ${order.unitValue} 元/袋（演示单价）`
    : "改单后按待退袋数估算";
  $("role").textContent = role;
  $("role-icon").innerHTML = icon(s.amended ? "warehouse" : "school");
  $("operation-title").textContent = title;
  $("operation-detail").textContent = detail;
  $("new-line").hidden = viewed === 0;
  $("new-label").innerHTML = s.amended
    ? "改单 <small>V2</small>"
    : "拟改 <small>V2</small>";
  if (s.stage === 1 && !history) {
    if (!$("edit-quantity")) {
      $("new-quantity").innerHTML =
        '<input id="edit-quantity" type="number" aria-label="拟改普通大米袋数" min="1" max="90" step="1" required /> <small>袋</small>';
      $("edit-quantity").value = draftQuantity;
      $("edit-quantity").oninput = event => {
        draftQuantity = event.target.value;
        changed("编辑改单数量");
      };
    }
  } else {
    $("new-quantity").innerHTML = `${order.replacement} <small>袋</small>`;
  }
  const [record, note] = evidenceFor(selected, s);
  $("evidence").innerHTML =
    `<i aria-hidden="true">${icon(s.conflict && selected === "dock" ? "triangle-alert" : "file-check-2")}</i><div><strong>${record}</strong><p>${note}</p></div>`;
  $("evidence").dataset.tone =
    s.conflict && selected === "dock" ? "amber" : "green";
  const action = history
    ? "返回当前节点"
    : {
        1: "学校确认改单",
        2: s.stagedOld ? `确认退库 ${s.stagedOld} 袋` : "确认无须退库",
        3: `确认补拣 ${order.replacement} 袋`,
      }[s.stage];
  $("primary").hidden = !action;
  $("restart").hidden = !!action;
  if (action) {
    $("primary").innerHTML =
      `${action}<i>${icon(history ? "history" : "arrow-right")}</i>`;
    $("primary").dataset.stage = String(viewed);
  }
  stepButtons.forEach((button, i) => {
    button.disabled = i > order.live;
    button.dataset.past = String(i < viewed);
    if (i === viewed) button.setAttribute("aria-current", "step");
    else button.removeAttribute("aria-current");
    button.title = i > order.live ? "完成上一节点后解锁" : events[i].title;
  });
  $("scrub").value = viewed;
  $("scrub").setAttribute("aria-valuetext", events[viewed].title);
  $("scrub").style.setProperty("--progress", viewed * 25 + "%");
  world.setState({ ...s, selected, transfer, readOnly: history });
}

function restart(next) {
  manualPress.release();
  order = next;
  draftQuantity = String(order.replacement);
  selected = "dock";
  viewed = order.live;
  $("new-quantity").replaceChildren();
  setView("overview");
  render();
  changed("重新开始仓库演示");
}

$("scrub").addEventListener("input", (event) =>
  goTo(Number(event.target.value)),
);
$("primary").addEventListener("click", (event) => {
  if (!manualPress.accepts(event)) {
    $("announce").textContent = "已拦截连续点击。请核对当前动作。";
    return;
  }
  if (viewed !== order.live) {
    goTo(order.live);
    if (event.detail) manualPress.protect();
    return;
  }
  if (viewed === 1) {
    const input = $("edit-quantity");
    if (!input.reportValidity()) return;
    order = startCase(order.staged, input.valueAsNumber, order.unitValue);
  }
  order = confirmStep(order, Number($("primary").dataset.stage));
  goTo(order.live, viewed === 2 && order.staged ? "return" : viewed === 3 ? "pick" : null);
  if (event.detail) manualPress.protect();
  $("announce").textContent =
    events[order.live].title + "，" + $("operation-title").textContent;
});
$("restart").onclick = () =>
  restart(startCase(order.staged, order.replacement, order.unitValue));

function setView(mode) {
  camera = mode;
  world.setView(camera);
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.view === camera));
  });
}
document.querySelectorAll("[data-view]").forEach((button) => {
  button.onclick = () => { setView(button.dataset.view); changed("切换仓库视角"); };
});
$("reset-view").onclick = () => { setView("overview"); changed("复位仓库视角"); };

const projectorButton = $("projector-mode");
document.querySelector(".tools-jump").onclick = () => {
  $("case-tools").scrollIntoView({block:"nearest"});
  const first = $("case-tools").querySelector("button:not([hidden]):enabled");
  first?.focus({preventScroll:true});
};
function showProjector(enabled) {
  document.body.classList.toggle("projecting", enabled);
  projectorButton.setAttribute("aria-pressed", String(enabled));
  projectorButton.textContent = enabled ? "退出投屏视图" : "投屏视图";
}
projectorButton.onclick = () => showProjector(!document.body.classList.contains("projecting"));
document.addEventListener("keydown", event => {
  // The same focused button can change from replay to return to pick.
  // Require a new key press for the next action, even after a fast save.
  if (event.key === "Enter" && event.repeat &&
      event.target.matches?.("#file-confirm, #primary, #open-count, #count-form *, #save-retry")) {
    event.preventDefault();
    return;
  }
  if (event.key === "Escape" && document.body.classList.contains("projecting") && !document.querySelector("dialog[open]")) {
    showProjector(false);
    projectorButton.focus();
  }
});

const settingsFields = ["old-count", "new-count", "unit-value"];
$("configure").onclick = () => {
  $("old-count").value = order.staged;
  $("new-count").value = order.replacement;
  $("unit-value").value = order.unitValue;
  $("settings").showModal();
  changed("打开仓库演示设置");
};
$("settings-form").oninput = () => changed("编辑仓库演示设置");
$("settings-form").onsubmit = (event) => {
  event.preventDefault();
  $("settings").close();
  restart(
    startCase(
      $("old-count").valueAsNumber,
      $("new-count").valueAsNumber,
      $("unit-value").valueAsNumber,
    ),
  );
};
$("source").onclick = () => $("source-note").showModal();
document.querySelectorAll("dialog .dismiss").forEach((button) => {
  button.onclick = () => {
    const dialog = button.closest("dialog");
    dialog.close();
    if (dialog.id === "settings") changed("关闭仓库演示设置");
  };
});
$("settings").oncancel = event => {
  event.preventDefault();
  $("settings").close();
  changed("关闭仓库演示设置");
};
$("old-count").max = scenario.originalQuantity;
$("new-count").max = scenario.replacementStock;

const valueCaption = $("value-label").cloneNode(true);
function switchMode(fileMode) {
  document.body.classList.toggle("is-dispatch", fileMode);
  if ("scrollRestoration" in history) history.scrollRestoration = fileMode ? "manual" : "auto";
  for (const id of ["work-order", "configure", "source"])
    $(id).hidden = fileMode;
  $("file-context").hidden = !fileMode;
  $("file-route").hidden = !fileMode;
  if (!fileMode) {
    $("try-school").hidden = false;
    $("try-school").textContent = "65 袋换品示例";
    $("review-dossier").hidden = true;
    delete $("rice-world").dataset.actionZone;
  }
  $("file-order").hidden = !fileMode;
  document.querySelector("h1").textContent = fileMode
    ? "学校改单仓库交接"
    : "学校大米改单";
  $("warehouse-title").textContent = fileMode ? "订单备货区" : "粮油仓";
  $("open-import").lastChild.textContent = fileMode
    ? "查看三表明细"
    : "导入三份表";
  document.querySelector(".time-head > small").textContent = fileMode
    ? "回看不改变确认进度"
    : "模拟时间";
  if (fileMode) {
    $("value-label").textContent = "关联备货单";
    $("value-label").title = "当前订单行关联的备货单数量";
  } else {
    $("old-label").textContent = "待发区原米";
    $("value-label").replaceWith(valueCaption.cloneNode(true));
    stepButtons.forEach((button, i) => {
      button.querySelector("small").textContent = events[i].time;
      button.querySelector("span").textContent = events[i].title;
    });
  }
}
function exitFiles() {
  if (!fileView.active) {
    changed("返回手动演示");
    return;
  }
  fileView.clear();
  showDraftStatus();
  switchMode(false);
  setView("overview");
  render();
  changed("返回手动演示");
}
fileView = createFileView({
  world,
  planFor,
  onConfirm: (label, update) => guard.commit(() =>
    workspace.save(label, {handover:{...fileView.snapshot(), ...update}}, {durable:true})),
  stepButtons,
  onExit: exitFiles,
  onChange: changed,
  onReview: () => $("open-import").click(),
  canEditStaging: () => importer?.snapshot()?.activeSample === "change",
  updateStaging: count => importer.updateSchoolStaging(count),
});
for (const button of document.querySelectorAll("[data-proof]")) {
  button.onclick = () => selectZone(button.dataset.proof);
}
for (const link of document.querySelectorAll("#file-order .mobile-order-link, .timeline .mobile-order-link")) {
  link.onclick = event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const bay = link.hash === "#warehouse-title";
    const target = bay ? document.querySelector(".scene-card") : $("file-order");
    $(link.hash.slice(1)).focus({preventScroll:true});
    target.scrollIntoView({block:bay ? "nearest" : "start"});
  };
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) document.querySelector(".movement-slip")?.remove();
});
render();
importer = createRiceImport({
  workspace: () => workspace,
  planFor, renderOrders, orderFor, heldFor, activeOrder: () => fileView.snapshot(),
  onChange(label, release) {
    if (release) heldDrafts.delete(release.order);
    rememberDraft();
    importer?.renderRecovery();
    showDraftStatus();
    if (release) workspace.save(label,{draftRelease:release});
    else changed(label);
  },
  onHandover: (report, label) => fileView.exportHandover(report, label, importer.snapshot()?.slots ?? null),
  onApply(result, label) {
    applyOrder(result, label, importer.snapshot()?.slots ?? null);
  },
  onExit: exitFiles,
});

$("try-school").onclick = () => {
  const h = fileView.snapshot();
  if (["change","third"].includes(h?.inputs?.before?.sample)) {
    if (h.active && (h.progress[0] === 4 || h.inputs.before.sample === "third")) return importer.startSample("change", crypto.randomUUID().slice(0,8));
    return resumeOrder(h);
  }
  const last = [...orders.values()].findLast(entry => ["change","third"].includes(entry.inputs?.before?.sample));
  if (last) return resumeOrder(last);
  importer.startSample("change");
};

const initialCase = new URLSearchParams(location.search).get("case");
importer.startSample(({ "school-change": "change", "multi-line": "multi" })[initialCase]);
workspace = createWorkspacePanel("rice", $("rice-workspace"), () => {
  const draft = importer.snapshot();
  const handover = fileView.snapshot();
  if (!draft || (handover && !handover.inputs)) {
    workspace.status("原件尚未保存，当前操作可在本页继续");
    return null;
  }
  const settingsDraft = $("settings").open
    ? Object.fromEntries(settingsFields.map(id => [id, $(id).value]))
    : null;
  return { order, draftQuantity, viewed, selected, camera, draft, handover, otherOrders:[...orders.values()],
    heldDrafts:[...heldDrafts.values()], settingsDraft };
}, async saved => {
  if ($("settings").open) $("settings").close();
  orders = new Map((saved.otherOrders || []).map(h => [keyOf(h), h]));
  heldDrafts = new Map((saved.heldDrafts || []).map(held => [held.order,held]));
  order = saved.order;
  draftQuantity = saved.draftQuantity;
  viewed = saved.viewed;
  selected = saved.selected;
  fileView.clear(true);
  const handover = saved.handover;
  if (handover) orders.set(keyOf(handover), handover);
  await importer.restore(saved.draft);
  rememberDraft();
  importer.renderRecovery();
  restoreWarning = handover ? await importer.checkApplied(handover) : "";
  if (handover) orders.delete(keyOf(handover));
  if (handover) fileView.apply(handover.result, handover.label, handover.inputs, handover);
  showDraftStatus();
  renderOrders($("rice-orders"));
  switchMode(fileView.active);
  setView(saved.camera);
  if (!fileView.active) {
    $("new-quantity").replaceChildren();
    render();
    if (saved.settingsDraft) {
      for (const id of settingsFields) $(id).value = saved.settingsDraft[id];
      $("settings").showModal();
    }
  }
}, {
  preview: (saved, revision) => previewRice(saved, revision, workspace.store),
  failure: guard.failure,
  written: watchRice(() => workspace, guard.failure),
  store: (area,status) => location.protocol === "file:" ? localStore(area,status,validateRiceUpdate) :
    openWorkspace(area,status,["localhost","127.0.0.1"].includes(location.hostname) ? createRiceRecovery() : undefined),
});
connectRestart({
  panel:workspace, snapshot:()=>fileView.snapshot(),
  held:h=>restoreWarning || heldFor(h),
  inspect:h=>importer.checkApplied(h,true),
});
workspace.load().then(() => {
  // A reload after inspecting the lower bay must resume at the live ticket.
  if (fileView.active && !document.querySelector("dialog[open]") && !location.hash) window.scrollTo(0,0);
});

;window.ylHandoff("17 · 央厨异常处置沙盘", (add) => {
  const h=fileView?.snapshot()
  for (const entry of orders.values()) {
    if (heldFor(entry)) continue;
    const list = handoverRows(entry.result,entry.progress,entry.label);
    const pending = list.filter(row=>row.交接状态==="待处置").length;
    const review = list.filter(row=>row.交接状态==="需复核").length;
    const ordinary = list.filter(row=>row.常规备货未拣).length;
    if (pending || review || ordinary) add("扩展 · 其他订单",entry.result.orderId+" · "+versionOf(entry.result),
      "上次记录 · 待处置 "+pending+" 行，需复核 "+review+" 行，有原计划未拣 "+ordinary+" 行",
      "请从「全部订单」核对原件和最新余量。",review?1:2);
  }
  for (const held of heldDrafts.values()) {
    if (h?.active && held.order === h.result.orderId) continue;
    add("扩展 · 需复核",held.order+" · "+held.version+" 草稿待核","旧版作业暂停。","在三表明细中接续该订单，先核对新版。",1);
  }
  if(!h?.active) {
    const s=warehouseAt(order,order.live)
    add('扩展 · 仓库推演',events[order.live].title,`待发区原米 ${s.stagedOld} 袋，新米 ${s.stagedNew} 袋`,'以最新已确认节点交接，回放位置不改变进度。',3)
    return
  }
  if (!$("newer-draft").hidden) {
    add("扩展 · 需复核",h.result.orderId+" · 作业暂停",$("newer-draft").textContent,
      "先核对原件和生效版本，不按旧版退库或补拣。",1)
    return
  }
  let done=0
  const rows=handoverRows(h.result,h.progress,h.label,new Map(Object.entries(h.reviewNotes || {})),h.receipts)
  for(const r of rows) {
    if (r.旧存档说明) add("扩展 · 旧存档", r.订单号+" · 行 "+r.行号, r.旧存档说明, "请核对原始交班记录。",2)
    if (r.历次确认凭证) add("扩展 · 模拟凭证", r.订单号+" · 行 "+r.行号, r.历次确认凭证, "已登记，先核对单据与实物，勿重复操作。",3)
    if (r.常规备货未拣) add("扩展 · 常规备货", r.订单号+" · "+r.新版本+" · 行 "+r.行号,
      [r.新品名,r.新规格,"原计划未拣",r.常规备货未拣,r.新单位,r.新交期].filter(Boolean).join(" "),
      "按原备货单跟进，不能重复创建改单补拣。",2)
    if(r.交接状态==='已完成') {done++;continue}
    const held=r.交接状态==='需复核'
    const delta=held?r.需复核原因:`${r.变更类型} · 待退 ${r.待退回??0}${r.原单位||''}，待补 ${r.待补拣??0}${r.新单位||''}`
    add('扩展 · '+r.交接状态,`${r.订单号} · ${r.新版本||'未标版本'} · 行 ${r.行号} · ${r.新品名||r.原品名||'待核商品'}`,
      [delta, r.待退回 && [r.原编码,r.原品名,r.原规格].join(" "), r.待补拣 && [r.新编码,r.新品名,r.新规格].join(" "),r.复核备注,r.新交期 && "新交期 "+r.新交期].filter(Boolean).join(" · "),r.待办事项,held||r.待退回>0?1:2)
  }
  add('扩展 · 仓库进度',h.result.orderId+" · "+versionsText(h.result),`已完成 ${done}/${rows.length} 行，待处理或复核 ${rows.length-done} 行`,'以最新确认进度为准，异种单位分开交接。',3)
})
