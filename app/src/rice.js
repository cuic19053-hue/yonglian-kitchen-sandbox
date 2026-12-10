import { createWorkspacePanel } from "./kitchen-workspace-ui.js";
import { createRiceScene } from "./rice-scene.js";
import { createFileView } from "./rice-file-view.js";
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
const changed = label => workspace?.save(label);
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

function fallbackView(host) {
  const plan = document.createElement("div");
  plan.className = "plan-view";
  const zones = [
    ["old", "原米货位"],
    ["dock", "待发区"],
    ["new", "新米货位"],
  ];
  for (const [key] of zones) {
    const button = document.createElement("button");
    button.dataset.zone = key;
    button.onclick = () => selectZone(key);
    plan.append(button);
  }
  host.replaceChildren(plan);
  $("scene-hint").textContent = "当前为仓库平面图，点货位可查单据";
  document.querySelector(".views").hidden = true;
  $("reset-view").hidden = true;
  return {
    setState(s) {
      const counts = [s.oldStock, s.stagedOld + s.stagedNew, s.newStock];
      zones.forEach(([key, label], i) => {
        const button = plan.children[i];
        const product = s.product;
        const importedLabel = {
          old: "退回货位",
          dock: "待发区",
          new: "待拣需求",
        }[key];
        const value =
          product && key === "dock"
            ? product.dockLabel
            : counts[i] +
              " " +
              (product
                ? key === "old"
                  ? product.oldUnit
                  : product.newUnit
                : "袋");
        button.hidden = Boolean(product?.hideNew && key === "new");
        button.textContent = (product ? importedLabel : label) + " · " + value;
        button.setAttribute("aria-pressed", String(s.selected === key));
      });
    },
    setView() {},
  };
}

let world;
try {
  world = createRiceScene($("rice-world"), { onSelect: selectZone });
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

function goTo(stage) {
  if (fileView?.active) return fileView.goTo(stage);
  const draft = $("edit-quantity");
  if (draft) draftQuantity = draft.value;
  viewed = Math.min(order.live, stage);
  selected = "dock";
  render();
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

function render() {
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
  world.setState({ ...s, selected });
}

function restart(next) {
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
  if (event.detail > 1) return;
  if (viewed !== order.live) return goTo(order.live);
  if (viewed === 1) {
    const input = $("edit-quantity");
    if (!input.reportValidity()) return;
    order = startCase(order.staged, input.valueAsNumber, order.unitValue);
  }
  order = confirmStep(order, Number($("primary").dataset.stage));
  goTo(order.live);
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
function showProjector(enabled) {
  document.body.classList.toggle("projecting", enabled);
  projectorButton.setAttribute("aria-pressed", String(enabled));
  projectorButton.textContent = enabled ? "退出投屏视图" : "投屏视图";
}
projectorButton.onclick = () => showProjector(!document.body.classList.contains("projecting"));
document.addEventListener("keydown", event => {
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
    ? "前三个节点来自导入文件，处置节点为推演"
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
  switchMode(false);
  setView("overview");
  render();
  changed("返回手动演示");
}
fileView = createFileView({
  world,
  stepButtons,
  onExit: exitFiles,
  onChange: changed,
  onReview: () => $("open-import").click(),
  canEditStaging: () => importer?.snapshot()?.activeSample === "change",
  updateStaging: count => importer.updateSchoolStaging(count),
});
render();
importer = createRiceImport({
  workspace: () => workspace,
  onChange(label) {
    if (importer?.snapshot()?.activeSample !== "change") $("school-staging").hidden = true;
    changed(label);
  },
  onHandover: (report, label) => fileView.exportHandover(report, label, importer.snapshot()?.slots ?? null),
  onApply(result, label) {
    if (result.blocked || !result.lines.length) return;
    switchMode(true);
    setView("overview");
    fileView.apply(result, label, importer.snapshot()?.slots ?? null);
    changed("载入交接单 · " + result.orderId);
  },
  onExit: exitFiles,
});

$("try-school").onclick = () => {
  fileView.clear(true);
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
  return { order, draftQuantity, viewed, selected, camera, draft, handover, settingsDraft };
}, async saved => {
  if ($("settings").open) $("settings").close();
  await importer.restore(saved.draft);
  order = saved.order;
  draftQuantity = saved.draftQuantity;
  viewed = saved.viewed;
  selected = saved.selected;
  fileView.clear(true);
  const handover = saved.handover;
  if (handover) fileView.apply(handover.result, handover.label, handover.inputs, handover);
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
});
workspace.load();
