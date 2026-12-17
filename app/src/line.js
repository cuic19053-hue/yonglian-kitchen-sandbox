import { createWorkspacePanel } from "./kitchen-workspace-ui.js";
import { localStore } from "./rice-local.js";
import { paintIcons, icon } from "./icons.js";
import {
  compareOpenings,
  defaults,
  limits,
  maxDemand,
  queuePeak,
  lotSize,
  at,
  stamp,
  cutoff,
  changeAt,
  stations,
  instruction,
} from "./line-engine.js";
import { isIncident } from "./line-incident.js";
import { createResponse } from "./line-response.js";
import { createDashboard } from "./line-dashboard.js";
import { createOrderSource } from "./line-import.js";
import { createTrace } from "./line-trace.js";
import { createOperations } from "./line-ops.js";
import { createFleet } from "./line-fleet.js";
import { createLine } from "./line-scene.js";

const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString("en-US");
let workspace;
const changed = label => workspace?.save(label);
let end = 0;
let settings = { ...defaults };
const speedOptions = [60, 120, 300, 15];
const graph = $("graph");
const dialog = document.querySelector("dialog");
const output = document.querySelector("output");
let comparing = false;
let opening = changeAt;
let search,
  duel = null,
  trialView = null;
const hour = (seconds) => stamp(seconds).slice(0, 5);
for (let t = 0; t < cutoff; t += 60)
  $("opening").add(new Option(hour(t), String(t)));
let plans,
  samples,
  peaks,
  selected = 0,
  time = 2280,
  focus = -1,
  speed = 0,
  playing = false;
let demoStart = null,
  shot = -1,
  lastFrame = 0;
paintIcons();
const source = createOrderSource(
  (demand, values) => {
    settings = { ...settings, ...values };
    planOrders(demand);
    draw();
  },
  () =>
    !workspace?.reading &&
    !duel &&
    !trialView &&
    !dashboard.reviewing &&
    !response.active &&
    !fleet.active &&
    !ops.active &&
    demoStart === null &&
    $("tracking").hidden,
  () => workspace,
);
const dashboard = createDashboard({
  changed,
  read: () => ({
    plan: plans[selected],
    plans,
    settings,
    orders: source.orders,
    label: source.label,
    feedControl: source.feedControl,
  }),
  toggleFeed: () => $("auto-import").click(),
  adopt: (choice) => {
    settings = { ...settings, workers: choice.workers };
    selected = Number(choice.opening !== null);
    opening = choice.opening ?? opening;
    planOrders(search.base.demand);
    jump(cutoff);
  },
  edit: () => panel("settings"),
  replay: (lot) => inspect(lot),
});
$("business-open").onclick = () => {
  stop();
  clearPanels();
  dashboard.open();
};
const pins = $("pins");
let scene;
try {
  scene = createLine(
    $("world"),
    pins,
    selectView,
    () => {
      if (!selected) $("apply").click();
      else jump(opening);
    },
    (lot, side) => inspect(lot, time, side),
  );
} catch (e) {
  console.error(e);
  $("world").textContent = "请启用 WebGL 2 后重新打开三维视图";
  $("world").style.cssText = "display:grid;place-items:center";
}
const trace = createTrace(scene, () => {
  draw();
  scene?.view(focus);
});
const ops = createOperations({
  changed,
  dashboard,
  read: () => ({ plan: plans[selected], opening, inspect }),
  prepare() {
    stop();
    if (comparing) split(false);
    clearPanels();
  },
  accept(q) {
    dashboard.setResources(q.config);
    selected = Number(q.proposed.extra);
    opening = q.proposed.opening ?? opening;
    source.accept([...q.base, q.addition], q.shift);
    selectView(-1);
  },
  emergency,
  refresh() {
    fleet.invalidate();
    draw();
  },
});
const fleet = createFleet(
  scene,
  dashboard,
  () => {
    if (!$("tracking").hidden) return trace.resumeView();
    draw();
    scene?.view(focus);
    $("fleet-open").focus();
  },
  ops.vehicleFailure,
);
$("business").addEventListener("close", () => {
  fleet.invalidate();
  ops.invalidate();
  if (!fleet.active && $("tracking").hidden && !response.active) draw();
});
$("fleet-open").onclick = () => {
  stop();
  if (comparing) split(false);
  clearPanels();
  fleet.open();
};
$("lot-delivery").onclick = () => fleet.open(trace.delivery());
function comparedPlans() {
  return trialView?.plans ?? duel?.plans ?? plans;
}
function inspect(lot, atTime, which = duel ? 1 : selected) {
  stop();
  clearPanels();
  const candidates = comparedPlans();
  const last = candidates[which].events[3].length - 1;
  trace.open(candidates, which, lot ?? last, atTime);
}
$("follow").onclick = () => inspect();
$("why").onclick = () => inspect(undefined, cutoff);
function selectView(index) {
  clearPanels();
  if (demoStart !== null) stop();
  focus = index;
  scene?.view(index);
  draw();
}
const stationButtons = stations.map(({ name }, index) => {
  const button = document.createElement("button");
  button.innerHTML = `<span>${name}</span><small></small><strong></strong><i></i>`;
  button.onclick = () => selectView(focus === index ? -1 : index);
  $("station-list").append(button);
  return {
    button,
    status: button.querySelector("small"),
    count: button.querySelector("strong"),
  };
});

function updateFlow(rows, demand) {
  rows.forEach(({ done, queue, active }, index) => {
    const item = stationButtons[index];
    const selected = focus === index;
    const state = [done, demand, queue, active.length, selected].join("/");
    if (item.state === state) return;
    item.state = state;
    const { button, status, count } = item;
    const printed = fmt(done);
    count.textContent = printed;
    button.style.setProperty("--progress", done / demand);
    const label = queue
      ? `积压 ${fmt(queue)} 份`
      : done === demand
        ? "已完成"
        : active.length
          ? "作业中"
          : "待机";
    status.textContent = label;
    button.classList.toggle("backlog", queue > 0);
    button.setAttribute("aria-pressed", selected);
    button.setAttribute(
      "aria-label",
      `${stations[index].name}，完成 ${printed} 份，${label}，${selected ? "返回全景" : "查看工位"}`,
    );
  });
}
$("home").onclick = () => selectView(-1);
$("top").onclick = () => selectView(-2);
$("locate").onclick = () => selectView(2);
$("detail").querySelector("button").onclick = () => selectView(-1);
$("rules").onclick = () => {
  stop();
  dialog.showModal();
};
dialog.querySelector("button").onclick = () => dialog.close();

function shade(input) {
  input.style.setProperty(
    "--pct",
    (100 * (input.value - input.min)) / (input.max - input.min) + "%",
  );
}
function planOrders(demand) {
  fleet.invalidate();
  ops.invalidate();
  $("demand").value = demand;
  shade($("demand"));
  $("order-count").value = demand;
  $("param-error").hidden = true;
  document
    .querySelectorAll("[data-n]")
    .forEach((b) =>
      b.setAttribute("aria-pressed", Number(b.dataset.n) === demand),
    );
  if (search?.base.demand !== demand || search.settings !== settings) {
    search = compareOpenings(demand, settings);
    search.settings = settings;
    for (const key of Object.keys(settings)) $(key).value = settings[key];
    const durations = search.base.durations;
    $("rates").textContent = stations
      .map((s, i) => s.name + " " + durations[i] + " 秒")
      .join("　");
    $("packing-speed").textContent = durations[2] + " 秒 / 批";
    const cost = settings.workers * settings.rate;
    $("block-cost").textContent = cost;
    $("labor-cost").textContent =
      "单价按元 / 人 / 10 分钟计。加开一台每 10 分钟增支 ¥" +
      cost +
      "，不足一档按一档计。";
  }
  const { base, options, best } = search;
  $("feed-best").textContent = best.extra
    ? "建议 " + hour(best.opening) + " 加开"
    : "建议单台运行";
  $("feed-impact").textContent =
    (best.onTime === demand ? "全部按时" : demand - best.onTime + " 份延迟") +
    " · 增支 ¥" +
    best.cost;
  const trial = options[opening / 60];
  plans = [base, trial];
  updateTimeline(base.finish);
  peaks = { 2: queuePeak(plans, 2), 3: queuePeak(plans, 3) };
  $("opening").value = String(opening);
  $("earlier").disabled = opening === 0;
  $("later").disabled = opening === cutoff - 60;
  $("best").textContent = !best.extra
    ? best.onTime === demand
      ? "单台即可"
      : "保留单台"
    : (best.onTime === demand ? "最晚 " : "建议 ") + hour(best.opening);
  $("duel").hidden =
    !best.extra || best.onTime < demand || best.opening >= cutoff - 60;
  $("duel").title = best.extra
    ? "同屏对比 " +
      hour(best.opening) +
      " 和 " +
      hour(best.opening + 60) +
      " 加开"
    : "";
  samples = plans.map((p) => {
    const jobs = p.events[2];
    let entered = 0,
      started = 0,
      waiting = 0;
    return Array.from({ length: end / 30 + 1 }, (_, i) => {
      while (jobs[entered]?.arrival <= i * 30)
        waiting += jobs[entered++].quantity;
      while (jobs[started]?.start <= i * 30)
        waiting -= jobs[started++].quantity;
      return waiting;
    });
  });
  plans.forEach((p, i) => {
    const id = i ? "plus" : "base";
    $(id).innerHTML = `<b>${i ? hour(opening) + " 加开" : "单台运行"}</b>
    <strong class="${p.onTime < demand ? "late" : ""}">${fmt(p.onTime)} 份</strong>
    <small>${stamp(p.finish)} 完工</small><small title="临时工位每 10 分钟 ${settings.workers * settings.rate} 元">增支 ¥${p.cost}</small>`;
  });
  const missed = demand - trial.onTime;
  const gained = trial.onTime - base.onTime;
  let verdict;
  if (!best.extra && best.onTime < demand)
    verdict = `加开打包台无法提高按时出库量，仍有 <b>${missed} 份</b>延迟。请检查其他工位节拍。`;
  else if (!best.extra)
    verdict = "单台可按时出完，省下加开费用 <b>¥" + trial.cost + "</b>。";
  else if (best.onTime < demand)
    verdict = `即使选 ${hour(best.opening)} 加开，仍有 <b>${demand - best.onTime} 份</b>延迟。当前方案延迟 ${missed} 份。`;
  else if (missed)
    verdict = `当前有 <b class="late">${missed} 份</b>延迟。最晚 ${hour(best.opening)} 加开可全部按时出库。`;
  else
    verdict = `加开后多按时出库 <b>${gained} 份</b>。最后一批${margin(trial)}，增支 ¥${trial.cost}。`;
  $("verdict").innerHTML = verdict;
  dashboard.refresh();
}

function margin(plan) {
  const delta = plan.finish - cutoff;
  if (!delta) return "准点出库";
  const seconds = Math.abs(delta);
  const minutes = Math.floor(seconds / 60);
  return (
    (delta < 0 ? "提前 " : "晚 ") +
    (minutes ? minutes + " 分 " : "") +
    (seconds % 60 ? (seconds % 60) + " 秒" : "")
  );
}
function changeOpening(t) {
  stop();
  opening = t;
  selected = 1;
  planOrders(search.base.demand);
  draw();
  changed("调整开台时间");
}
$("opening").onchange = (e) => changeOpening(Number(e.target.value));
$("earlier").onclick = () => changeOpening(opening - 60);
$("later").onclick = () => changeOpening(opening + 60);
$("best").onclick = () => {
  if (search.best.extra) changeOpening(search.best.opening);
  else choose(0);
  jump(cutoff);
};
function graphDraw() {
  const w = graph.clientWidth,
    h = graph.clientHeight;
  if (!w || !h) return;
  const scale = Math.min(devicePixelRatio, 2);
  if (
    graph.width !== Math.round(w * scale) ||
    graph.height !== Math.round(h * scale)
  ) {
    graph.width = Math.round(w * scale);
    graph.height = Math.round(h * scale);
  }
  const ctx = graph.getContext("2d");
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const top = Math.max(400, Math.ceil(peaks[2].count / 200) * 200);
  const x = (t) => 32 + ((w - 51) * t) / end,
    y = (q) => h - 21 - ((h - 30) * q) / top;
  ctx.font = "11px Inter, sans-serif";
  ctx.fillStyle = "#91a5bc";
  ctx.textAlign = "right";
  for (const v of [0, top / 2, top]) {
    ctx.fillText(v, 29, y(v) + 3);
    ctx.fillStyle = "#2c3d4e";
    ctx.fillRect(32, y(v), w - 51, 1);
    ctx.fillStyle = "#91a5bc";
  }
  ctx.textAlign = "center";
  for (let i = 0; i <= end; i += end / 3)
    ctx.fillText(stamp(i).slice(0, 5), x(i), h - 3);
  ctx.fillStyle = "#91a5bc80";
  ctx.fillRect(x(opening), 7, 1, h - 27);
  for (const i of [0, 1]) {
    const color = i ? "#55f4cf" : "#ff9963";
    const curve = new Path2D();
    samples[i].forEach((q, j) => curve.lineTo(x(j * 30), y(q)));
    ctx.lineWidth = 1.9;
    ctx.strokeStyle = color;
    ctx.stroke(curve);
    curve.lineTo(x(end), y(0));
    curve.closePath();
    const gradient = ctx.createLinearGradient(0, 0, 0, h - 18);
    gradient.addColorStop(0, color + "45");
    gradient.addColorStop(1, color + "04");
    ctx.fillStyle = gradient;
    ctx.fill(curve);
  }
  ctx.fillStyle = "#cbd7e4";
  ctx.fillRect(x(time), 4, 1, h - 23);
  ctx.fillStyle = selected ? "#55f4cf" : "#ff9963";
  ctx.beginPath();
  ctx.arc(x(time), y(at(plans[selected], time)[2].queue), 4, 0, Math.PI * 2);
  ctx.fill();
}
function draw() {
  const p = plans[selected];
  const rows = at(p, time);
  if (!comparing && demoStart === null) {
    updateFlow(rows, p.demand);
    ops.sync();
  }
  $("time").textContent = stamp(time);
  $("timing").hidden = demoStart !== null || comparing;
  $("speed").hidden = Boolean(duel);
  const short = p.demand - p.onTime;
  $("forecast").classList.toggle("late", short > 0);
  const prefix = time < cutoff ? "预计 " : "";
  $("forecast").lastElementChild.textContent = short
    ? prefix + "11:00 待出库 " + short + " 份"
    : (time < p.finish ? "预计 " : "") + stamp(p.finish) + " 全部出库";
  const percent = (rows[3].done / p.demand) * 100;
  $("progress-fill").style.width = percent + "%";
  $("percent").textContent = Math.floor(percent) + "%";
  $("outcome").hidden = !p.extra || time < cutoff;
  if (!$("outcome").hidden) $("outcome").textContent = impact(p, plans[0]);
  $("done").textContent = fmt(rows[3].done);
  $("total").textContent = "/ " + fmt(p.demand) + " 份";
  $("scrub").value = Math.floor(time);
  shade($("scrub"));
  $("scrub").setAttribute("aria-valuetext", stamp(time));
  $("detail").hidden = focus < 0 || demoStart !== null;
  if (focus >= 0) {
    const row = rows[focus];
    const lanes = focus === 2 && p.extra && time >= p.opening ? 2 : 1;
    $("detail").firstElementChild.textContent =
      stations[focus].name +
      " · " +
      lanes +
      " 工位　每批 " +
      p.durations[focus] +
      " 秒　已完成 " +
      row.done +
      " 份" +
      (focus ? "　排队 " + row.queue + " 份" : "") +
      (lanes === 2 ? "　可沿轨道拖动第二台" : "");
  }
  for (const [id, index] of [
    ["home", -1],
    ["top", -2],
    ["locate", 2],
  ])
    $(id).setAttribute("aria-pressed", index === focus);
  $("base").setAttribute("aria-pressed", !selected);
  $("plus").setAttribute("aria-pressed", Boolean(selected));
  const action = selected ? "切回单台" : "加开打包台";
  if ($("apply").textContent.trim() !== action)
    $("apply").innerHTML = icon(selected ? "rotate-ccw" : "plus") + action;
  let pair = null;
  $("compare-bar").hidden =
    !comparing || Boolean(duel || trialView) || demoStart !== null;
  if (comparing) {
    const both = comparedPlans();
    pair = both.map((plan) => ({ rows: at(plan, time), t: time, plan }));
    pair.forEach(({ rows, plan }, i) => {
      const node = $(i ? "right" : "left");
      if (trialView) {
        drawTrialSide(node, plan, i);
        return;
      }
      const waiting = plan.demand - rows[3].done;
      const status =
        time >= plan.finish
          ? "已完工"
          : rows[2].done === plan.demand
            ? "出库复核中"
            : plan.extra && time >= plan.opening
              ? "双台并行"
              : "单台运行";
      const label = plan.extra ? hour(plan.opening) + " 加开" : "原方案";
      const metric = duel
        ? waiting
          ? "还差 " + waiting + " 份"
          : "全部出库"
        : (focus === 3 ? "待复核 " : "待打包 ") + rows[focus].queue + " 份";
      node.classList.toggle(
        "backlog",
        duel ? waiting > 0 : rows[focus].queue > 0,
      );
      node.innerHTML = `<div><b>${label}</b><span>${status} · 增支 ¥${plan.cost}</span></div>
        <strong>${fmt(rows[3].done)} <small>/ ${fmt(plan.demand)} 份已出库</small></strong>
        <span class="queue">${metric}</span>`;
    });
    if (duel) showChallenge();
    else if (!trialView && demoStart === null) showComparison(pair);
  }
  scene?.update(
    rows,
    time,
    p,
    playing || demoStart !== null,
    pair,
    null,
    pair ? null : fleet.dockAt(p, time),
  );
  if (!$("report").hidden) graphDraw();
}
function impact(extra, base) {
  const gain = extra.onTime - base.onTime;
  const label = gain ? "多按时出库 " + gain + " 份" : "按时出库量相同";
  return label + " · 增支 ¥" + extra.cost;
}
function showComparison(pair) {
  const [base, extra] = pair;
  const peak = peaks[focus];
  $("compare-pack").setAttribute("aria-pressed", String(focus === 2));
  $("compare-review").setAttribute("aria-pressed", String(focus === 3));
  $("peak").disabled = peak.time === null;
  $("peak").lastElementChild.textContent =
    peak.time === null ? "无排队" : "峰值 " + stamp(peak.time);
  $("peak").setAttribute("aria-pressed", String(time === peak.time));
  $("deadline").setAttribute("aria-pressed", String(time === cutoff));
  const gain = extra.rows[3].done - base.rows[3].done;
  const delta = extra.rows[focus].queue - base.rows[focus].queue;
  const stage = focus === 3 ? "待复核" : "待打包";
  const backlog =
    delta === 0
      ? "排队量相同"
      : stage + (delta > 0 ? "增加 " : "减少 ") + Math.abs(delta) + " 份";
  const delivered = gain ? "多出库 " + gain + " 份" : "出库量相同";
  $("difference").textContent =
    time >= cutoff
      ? "截至 11:00，" + impact(extra.plan, base.plan)
      : "加开后，" + delivered + "，" + backlog;
}
$("compare-pack").onclick = () => selectView(2);
$("compare-review").onclick = () => selectView(3);
$("peak").onclick = () => jump(peaks[focus].time);
$("deadline").onclick = () => jump(cutoff);
// Keep the production clock fixed at the deadline. Previewing a minute
// does not change the operator's chosen plan until it is accepted.
function drawTrialSide(node, plan, index) {
  const name = index === 0 ? "推荐" : "试算";
  const shift = plan.extra ? hour(plan.opening) + " 加开" : "单台运行";
  const missing = plan.demand - plan.onTime;
  const delay = missing ? `<span> · ${missing} 份延迟</span>` : "";
  node.classList.toggle("backlog", missing > 0);
  node.innerHTML = `<div><b>${name} · ${shift}</b><span>增支 ¥${plan.cost}</span></div>
    <strong>${fmt(plan.onTime)} <small>/ ${fmt(plan.demand)} 份 · 截至 11:00</small></strong>
    <span class="queue">${margin(plan)}</span>
    <div class="finish-time">${stamp(plan.finish)} 全部出库${delay}</div>`;
}

function previewMinute(minute) {
  const { options, best } = search;
  const candidate = options[minute];
  trialView.plans = [best, candidate];
  $("minute").value = String(minute);
  $("minute").setAttribute(
    "aria-valuetext",
    hour(candidate.opening) +
      " 开台，增支 " +
      candidate.cost +
      " 元，" +
      candidate.onTime +
      " 份按时出库",
  );
  $("minus-minute").disabled = minute === 0;
  $("plus-minute").disabled = minute === options.length - 1;
  $("trial-hour").textContent = hour(candidate.opening);
  const bars = $("cost-bars");
  bars.querySelector(".chosen")?.classList.remove("chosen");
  bars.children[minute].classList.add("chosen");
  const cost = candidate.cost - best.cost;
  const loss = best.onTime - candidate.onTime;
  const spend =
    cost === 0
      ? "增支相同"
      : (cost > 0 ? "多花 " : "节省 ") + "¥" + Math.abs(cost);
  const count = loss ? "按时出库少 " + loss + " 份" : "按时份数相同";
  $("trial-delta").textContent =
    candidate === best ? "与推荐方案一致" : spend + " · " + count;
  if (!$("trial").hidden) draw();
}

function openTrial() {
  stop();
  const { best, options } = search;
  trialView = {
    previousTime: time,
    previousView: focus,
    previousSplit: comparing,
  };
  const maxCost = Math.max(...options.map((p) => p.cost));
  const bars = $("cost-bars");
  bars.dataset.maximum = String(maxCost);
  bars.dataset.middle = String(maxCost / 2);
  bars.replaceChildren(
    ...options.map((p, index) => {
      const bar = document.createElement("i");
      bar.style.animationDelay = index * 5 + "ms";
      bar.style.height = (100 * p.cost) / maxCost + "%";
      bar.classList.toggle("late", p.finish > cutoff);
      bar.classList.toggle("recommended", p === best);
      return bar;
    }),
  );
  const reference = $("trial-reference");
  reference.disabled = !best.extra;
  reference.title = best.extra ? "跳到推荐开台时间" : "";
  reference.textContent = best.extra
    ? (best.finish > cutoff ? "推荐 " : "最晚 ") + hour(best.opening) + " 开台"
    : best.onTime === best.demand
      ? "单台即可按时"
      : "加开无增益";
  // Open on the adjacent minute for the standard deadline demonstration.
  const minute =
    !selected && best.extra && best.finish <= cutoff && opening === changeAt
      ? Math.min(options.length - 1, best.opening / 60 + 1)
      : opening / 60;
  time = cutoff;
  previewMinute(minute);
  split(true);
  $("minute").focus({ preventScroll: true });
}
function exitTrial(accept) {
  const { previousSplit, previousView, plans: preview } = trialView;
  split(false);
  if (accept) {
    changeOpening(preview[1].opening);
    jump(cutoff);
  } else {
    if (previousSplit) split(true);
    selectView(previousView);
  }
}
document
  .querySelectorAll("[data-trial]")
  .forEach((b) => (b.onclick = openTrial));
$("trial-reference").onclick = () => previewMinute(search.best.opening / 60);
$("minute").oninput = (e) => previewMinute(e.target.valueAsNumber);
$("minus-minute").onclick = () => previewMinute($("minute").valueAsNumber - 1);
$("plus-minute").onclick = () => previewMinute($("minute").valueAsNumber + 1);
$("accept-trial").onclick = () => exitTrial(true);

function split(enabled) {
  clearPanels();
  comparing = enabled;
  document.body.classList.toggle("compare", enabled);
  $("twins").hidden = !enabled;
  if (!enabled && duel) {
    time = duel.previousTime;
    duel = null;
  }
  if (!enabled && trialView) {
    time = trialView.previousTime;
    trialView = null;
  }
  $("trial").hidden = !trialView;
  document.body.classList.toggle("trying", Boolean(trialView));
  $("challenge").hidden = !duel;
  document.body.classList.toggle("duel", Boolean(duel));
  $("split").lastElementChild.textContent = trialView
    ? "退出试算"
    : duel
      ? "退出对决"
      : enabled
        ? "退出同屏"
        : "双线同屏";
  $("split").setAttribute("aria-pressed", enabled);
  focus = duel || trialView ? 3 : enabled ? 2 : -1;
  draw();
  scene?.view(focus);
}
$("split").onclick = () => {
  if (trialView) return exitTrial(false);
  stop();
  split(!comparing);
};

// A synchronized close-up follows the final batches up to the cutoff.
// The comparison always uses the order currently selected by the presenter.
function showChallenge() {
  const [early, late] = duel.plans;
  const delayed = late.demand - late.onTime;
  const before = time < cutoff;
  $("why").hidden = before;
  $("duel-title").textContent = before
    ? "距离出库截止还有 " + Math.ceil(cutoff - time) + " 秒"
    : "11:00 截止 · 最后 " +
      delayed +
      " 份晚了 " +
      (late.finish - cutoff) +
      " 秒";
  $("duel-sub").textContent = before
    ? hour(early.opening) +
      " 和 " +
      hour(late.opening) +
      " 加开，最后一批能赶上吗？"
    : hour(early.opening) +
      " 加开，" +
      stamp(early.finish) +
      " 完工。" +
      hour(late.opening) +
      " 加开，" +
      stamp(late.finish) +
      " 完工。";
  $("finish").textContent = before
    ? "跳到截止"
    : time < late.finish
      ? "看最后 " + Math.ceil(late.finish - time) + " 秒"
      : "重新对决";
}
function duelRun(to, rate) {
  duel.to = to;
  duel.rate = rate;
  lastFrame = performance.now();
  playing = true;
  $("play").innerHTML = icon("pause");
  $("play").setAttribute("aria-label", "暂停时间轴");
  draw();
}
$("duel").onclick = () => {
  stop();
  const best = search.best;
  duel = {
    previousTime: duel?.previousTime ?? time,
    plans: [best, search.options[best.opening / 60 + 1]],
  };
  time = cutoff - 60;
  split(true);
  duelRun(cutoff, 6);
};
$("finish").onclick = () => {
  if (time < cutoff) jump(cutoff);
  else if (time < duel.plans[1].finish) duelRun(duel.plans[1].finish, 1);
  else $("duel").click();
};
function stop() {
  playing = false;
  demoStart = null;
  shot = -1;
  document.body.classList.remove("guiding");
  $("narration").hidden = true;
  $("demo").lastElementChild.textContent = "产线导览";
  $("play").innerHTML = icon("play");
  $("play").setAttribute("aria-label", "播放时间轴");
  output.textContent = "";
  draw();
}
function jump(t) {
  stop();
  time = Math.max(0, Math.min(t, end));
  draw();
  changed("调整推演时间");
}
function updateTimeline(finish) {
  const next = Math.max(5400, Math.ceil(finish / 1800) * 1800);
  if (next === end) return;
  end = next;
  time = Math.min(time, end);
  $("scrub").max = end;
  document.querySelector(".cut").style.left = (100 * cutoff) / end + "%";
  $("marks").replaceChildren();
  for (let t = 0; t <= end; t += end / 6) {
    const b = document.createElement("button");
    b.textContent = stamp(t).slice(0, 5);
    b.style.left = (100 * t) / end + "%";
    b.onclick = () => jump(t);
    $("marks").append(b);
  }
}
$("scrub").oninput = (e) => jump(Number(e.target.value));
function seek(e) {
  jump(
    Math.round(
      ((e.clientX - graph.getBoundingClientRect().left - 32) /
        (graph.clientWidth - 51)) *
        end,
    ),
  );
}
graph.onpointerdown = (e) => {
  graph.setPointerCapture(e.pointerId);
  seek(e);
};
graph.onpointermove = (e) => {
  if (graph.hasPointerCapture(e.pointerId)) seek(e);
};
function adjust(n) {
  source.manual();
  stop();
  planOrders(n);
  draw();
  changed("调整手动订单量");
}
for (const [key, [min, max]] of Object.entries({
  ...limits,
  "order-count": [1, maxDemand],
})) {
  const input = $(key);
  input.min = min;
  input.max = max;
  input.oninput = () => {
    const n = input.valueAsNumber;
    const valid = Number.isInteger(n) && n >= min && n <= max;
    $("param-error").hidden = valid;
    if (!valid) {
      $("param-error").textContent = "请输入 " + min + "–" + max + " 的整数";
      return;
    }
    if (key === "order-count") return adjust(n);
    settings = { ...settings, [key]: n };
    planOrders(search.base.demand);
    draw();
    changed("调整生产参数");
  };
  input.onblur = () => {
    input.value = key === "order-count" ? search.base.demand : settings[key];
    $("param-error").hidden = true;
  };
}
$("demand").oninput = (e) => adjust(Number(e.target.value));
document
  .querySelectorAll("[data-n]")
  .forEach((b) => (b.onclick = () => adjust(Number(b.dataset.n))));
function choose(i) {
  stop();
  selected = i;
  dashboard.refresh();
  draw();
  changed("选择生产方案");
}
$("base").onclick = () => choose(0);
$("plus").onclick = () => choose(1);
$("apply").onclick = () => {
  choose(1 - selected);
  if (time < opening || time >= plans[1].finish) time = opening;
  selectView(2);
  play();
};
function panel(name) {
  $("drawer").hidden = !name;
  scene?.reserve(name ? $("drawer").offsetWidth + 92 : 0);
  $("settings").hidden = name !== "settings";
  $("sources").hidden = name !== "sources";
  $("data-tabs").hidden = !name || name === "report";
  $("settings-tab").setAttribute("aria-pressed", name === "settings");
  $("orders-tab").setAttribute("aria-pressed", name === "sources");
  $("switchPanel").hidden = name === "sources";
  $("report").hidden = name !== "report";
  $("tune").setAttribute("aria-expanded", name === "settings");
  $("results").setAttribute("aria-expanded", name === "report");
  $("switchPanel").textContent =
    name === "settings" ? "查看方案对比 →" : "调整生产参数 →";
  if (name) {
    closeChat();
    stop();
    $("drawer").scrollTop = 0;
  }
}
for (const id of ["source-tag", "pulse", "mobile-source", "orders-tab"]) {
  $(id).onclick = () => panel("sources");
}
$("settings-tab").onclick = () => panel("settings");
$("close-data").onclick = () => panel(null);
$("results").onclick = () => panel($("report").hidden ? "report" : null);
$("tune").onclick = () => panel($("settings").hidden ? "settings" : null);
$("switchPanel").onclick = () =>
  panel($("settings").hidden ? "settings" : "report");
document
  .querySelectorAll("aside h2 button")
  .forEach((b) => (b.onclick = () => panel(null)));
panel(null);
let localModel = false;
const modelReady =
  location.protocol === "file:" || location.hostname.endsWith(".github.io")
    ? Promise.resolve()
    : fetch("/api/status", { signal: AbortSignal.timeout(15000) })
        .then((res) => res.json())
        .then((info) => {
          localModel = Boolean(info.lineModel);
          if (localModel) $("mode").textContent = "本机 AI";
        })
        .catch(() => {});
const response = createResponse({
  changed,
  snapshot: () => ({ ...dashboard.snapshot(), time: Math.floor(time) }),
  model: async () => {
    await modelReady;
    return localModel;
  },
  scene,
  restore: () => {
    scene?.view(focus);
    draw();
  },
});
function emergency(text) {
  stop();
  if (comparing) split(false);
  clearPanels();
  response.open(text);
}
$("emergency").onclick = () => emergency();
$("insert-live").onclick = () => emergency("此刻插单200份，按时供餐怎么排？");
const moreViews = $("more-views");
function showViews(open) {
  moreViews.setAttribute("aria-expanded", String(open));
}
moreViews.onclick = () =>
  showViews(moreViews.getAttribute("aria-expanded") !== "true");
document.addEventListener("click", (event) => {
  if (!moreViews.contains(event.target)) showViews(false);
});
document.addEventListener("focusin", (event) => {
  if (!moreViews.parentElement.contains(event.target)) showViews(false);
});
$("showcase").onclick = () => {
  stop();
  if (comparing) split(false);
  clearPanels();
  response.showcase();
};
function openChat() {
  panel(null);
  $("chat").hidden = false;
}
function closeChat() {
  $("chat").hidden = true;
  $("request").blur();
}
function clearPanels() {
  panel(null);
  closeChat();
}
$("request").onfocus = openChat;
$("dismiss").onclick = closeChat;
$("world").addEventListener("pointerdown", () => {
  if ($("tracking").hidden) clearPanels();
});
function bubble(text, kind) {
  const message = document.createElement("p");
  message.textContent = text;
  message.className = kind;
  const log = $("messages");
  log.append(message);
  if (log.children.length > 16) log.firstElementChild.remove();
  log.scrollTop = log.scrollHeight;
  return message;
}
function fallbackTopic(text) {
  if (/费用|增支|成本|多少钱|花钱|价格|预算/.test(text)) return "cost";
  if (/堵|排队|积压|瓶颈|卡在|拖慢/.test(text)) return "queue";
  if (/最晚|何时|几点|什么时候|建议/.test(text)) return "opening";
  if (/出库|来得及|按时|延迟|做完|赶上|完成|交付/.test(text)) return "deadline";
  return "other";
}
async function classify(text) {
  if (localModel) {
    try {
      const response = await fetch("/api/line-review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: text }),
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw Error();
      const { topic } = await response.json();
      $("mode").textContent = "本机 AI";
      return topic;
    } catch {
      $("mode").textContent = "离线指令";
    }
  }
  return "other";
}
function answer(topic, context) {
  const { best, trial, current, t } = context;
  const rows = at(current, t);
  const waiting = rows[2].queue;
  const left = current.demand - current.onTime;
  if (topic === "queue") {
    const backlog = rows
      .map((row, i) =>
        row.queue ? stations[i].name + "待处理 " + row.queue + " 份" : "",
      )
      .filter(Boolean);
    const packers = current.extra && t >= current.opening ? 2 : 1;
    return (
      stamp(t) +
      "，" +
      (backlog.join("，") || "各工位暂无积压") +
      "。烹饪每批 " +
      current.durations[1] +
      " 秒，单台打包要 " +
      current.durations[2] +
      " 秒。" +
      (packers === 2
        ? "两台已并行，出库仍需逐批复核。"
        : waiting
          ? "可试加开第二台分担排队。"
          : "当前按单台运行。")
    );
  }
  if (topic === "cost")
    return (
      hour(trial.opening) +
      " 加开，按 " +
      trial.blocks +
      " 个十分钟时段计费，增支 " +
      trial.cost +
      " 元，比单台多按时出库 " +
      (trial.onTime - context.base.onTime) +
      " 份。"
    );
  if (topic === "opening") {
    if (!best.extra && best.onTime < best.demand)
      return `单台可按时出库 ${best.onTime} 份，增加打包工位也无法提高按时份数。`;
    if (!best.extra)
      return (
        "单台在 " +
        stamp(best.finish) +
        " 就能完成 " +
        best.demand +
        " 份，无需加开。"
      );
    if (best.onTime < best.demand)
      return (
        "按整分钟比较，" +
        hour(best.opening) +
        " 加开可按时出库 " +
        best.onTime +
        " 份，仍有 " +
        (best.demand - best.onTime) +
        " 份延迟。"
      );
    return (
      "按整分钟计算，最晚 " +
      hour(best.opening) +
      " 加开，" +
      stamp(best.finish) +
      " 能完成全部 " +
      best.demand +
      " 份，增支 " +
      best.cost +
      " 元。"
    );
  }
  if (topic === "deadline")
    return (
      (current.extra ? hour(current.opening) + " 加开" : "单台运行") +
      "，预计 " +
      stamp(current.finish) +
      " 全部完成。11:00 前出库 " +
      current.onTime +
      " 份，" +
      (left ? "还差 " + left + " 份。" : "可以按时出完。")
    );
  return "可以问我哪里积压、加开时间或费用。输入「1300份，10:32 加开打包台」可直接试算。";
}
async function ask(text) {
  if (!text) return;
  if (isIncident(text)) {
    $("request").value = "";
    return emergency(text);
  }
  stop();
  openChat();
  $("request").value = "";
  bubble(text, "question");
  const question =
    /[?？]|为什么|能否|多少|何时|怎么|几点|吗|哪|最晚|如果|成本|费用|来得及|能做完|能赶上/.test(
      text,
    );
  const parameters = instruction(text.replaceAll(",", ""));
  const cmd = question ? null : parameters;
  if (cmd) {
    if (cmd.opening !== undefined) opening = cmd.opening;
    if (cmd.demand !== undefined) source.manual();
    planOrders(cmd.demand ?? search.base.demand);
    if (cmd.extra !== undefined) selected = Number(cmd.extra);
    time = cmd.opening !== undefined ? cutoff : 2280;
    focus = cmd.extra !== undefined ? 2 : -1;
    scene?.view(focus);
    draw();
    changed("应用订单推演指令");
  }
  // Questions with a hypothetical order use a snapshot without mutating the scene.
  const scenario =
    parameters?.demand && parameters.demand !== search.base.demand
      ? compareOpenings(parameters.demand, settings)
      : search;
  const trial = scenario.options[(parameters?.opening ?? opening) / 60];
  const context = {
    best: scenario.best,
    trial,
    base: scenario.base,
    current: (parameters?.extra ?? selected) ? trial : scenario.base,
    t: time,
  };
  if (cmd) {
    bubble(
      "已应用 " +
        context.current.demand +
        " 份。" +
        answer("deadline", context),
      "reply",
    );
    return;
  }
  if (
    !parameters &&
    (question ? /\d+\s*(份|[%％])|\d+[:：]\d+\s*加开/ : /[0-9]/).test(text)
  ) {
    bubble(
      "请输入 1000–1500 份的整十数，加开时间可选 10:00 至 10:59。",
      "reply",
    );
    return;
  }
  const message = bubble("正在核对当前方案…", "reply");
  const topic = await classify(text);
  const matched = fallbackTopic(text);
  message.textContent = answer(matched === "other" ? topic : matched, context);
  $("messages").scrollTop = $("messages").scrollHeight;
}
$("prompts").onclick = (e) => {
  if (e.target.matches("button")) ask(e.target.textContent);
};
document.querySelector("form").onsubmit = (e) => {
  e.preventDefault();
  ask($("request").value.trim());
};
function play() {
  if (trialView) return;
  if (playing || demoStart !== null) {
    stop();
    return;
  }
  if (duel) {
    if (time >= duel.plans[1].finish) time = cutoff - 60;
    if (time < cutoff) duelRun(cutoff, 6);
    else duelRun(duel.plans[1].finish, 1);
    return;
  }
  if (time >= end) time = 0;
  playing = true;
  lastFrame = performance.now();
  $("play").innerHTML = icon("pause");
  $("play").setAttribute("aria-label", "暂停时间轴");
  draw();
}
$("play").onclick = () => {
  play();
  changed(playing ? "播放生产时间轴" : "暂停生产时间轴");
};
function savePlaybackPosition() {
  if (playing && !duel && !trialView) changed("记录生产时间轴进度");
}
window.addEventListener("pagehide", savePlaybackPosition);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) savePlaybackPosition();
});
$("speed").onclick = () => {
  speed = (speed + 1) % speedOptions.length;
  $("speed").textContent = speedOptions[speed] + "×";
};
$("reset").onclick = () => {
  dashboard.reset();
  ops.reset();
  response.restore(null);
  source.manual();
  settings = { ...defaults };
  stop();
  if (comparing) split(false);
  opening = changeAt;
  speed = 0;
  scene?.resetLayout();
  $("messages").replaceChildren();
  $("speed").textContent = "60×";
  $("request").value = "";
  selected = 0;
  time = 2280;
  planOrders(1300);
  selectView(-1);
  changed("重置产线推演");
};
$("full").onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    output.textContent = "当前浏览器不支持全屏";
  }
};
document.addEventListener(
  "fullscreenchange",
  () =>
    ($("full").innerHTML = icon(
      document.fullscreenElement ? "scan" : "maximize-2",
    )),
);
document.addEventListener("keydown", (e) => {
  if (
    e.key === "Escape" &&
    moreViews.getAttribute("aria-expanded") === "true"
  ) {
    showViews(false);
    moreViews.focus();
    return;
  }
  if (dialog.open || $("business").open || $("incident").open || ops.active)
    return;
  if (fleet.active) {
    if (e.key === "Escape") fleet.close();
    if (e.code === "Space" && !e.target.matches("button,input,select")) {
      e.preventDefault();
      fleet.toggle();
    }
    return;
  }
  if (response.active) {
    if (e.key === "Escape") {
      e.preventDefault();
      $("inc-return").click();
    }
    if (e.code === "Space" && !e.target.matches("button,input")) {
      e.preventDefault();
      $("inc-toggle").click();
    }
    return;
  }
  if (!$("tracking").hidden) {
    if (e.key === "Escape") trace.close();
    if (e.code === "Space" && !e.target.matches("button,input")) {
      e.preventDefault();
      trace.play();
    }
    return;
  }
  if (trialView) {
    if (e.key === "Escape") exitTrial(false);
    return;
  }
  if (e.key === "Escape" && (!$("drawer").hidden || !$("chat").hidden)) {
    clearPanels();
    return;
  }
  if (e.target.matches("input,button,select") && e.key !== "Escape") return;
  if (e.code === "Space") {
    e.preventDefault();
    play();
  }
  if (e.key === "Escape") {
    if (comparing) {
      stop();
      split(false);
    } else selectView(-1);
  }
});
document.addEventListener("visibilitychange", () => {
  if (
    document.hidden &&
    $("tracking").hidden &&
    !response.active &&
    !fleet.active
  )
    stop();
});

// A guided run drives the same schedule, clock and scene as manual operation.
let shots;
function makeShots() {
  const demand = search.base.demand;
  const initial =
    !source.custom &&
    demand === 1300 &&
    opening === changeAt &&
    Object.keys(defaults).every((key) => settings[key] === defaults[key]);
  const durations = search.base.durations;
  return [
    {
      duration: 4,
      from: 0,
      to: 960,
      view: -1,
      demand: initial ? 1000 : demand,
      caption: initial
        ? "原计划 1,000 份午餐，单台能在 11 点前全部出库。"
        : `本轮午餐 ${fmt(demand)} 份，先看单台生产能否赶上 11 点。`,
    },
    {
      duration: 4,
      from: 960,
      to: 1636,
      view: -2,
      demand,
      caption: initial
        ? "学校临时加订 300 份。哪道工序最先排起长队？"
        : "沿着产线查看备料、烹饪、打包和出库的进度。",
    },
    {
      duration: 4,
      from: 1636,
      to: 1740,
      view: 1,
      caption: `每批 ${lotSize} 份，烹饪用 ${durations[1]} 秒，打包用 ${durations[2]} 秒。`,
    },
    {
      duration: 5,
      from: 1740,
      to: 3600,
      view: 2,
      caption: () =>
        `单台每批打包用 ${durations[2]} 秒。到 11 点，${plans[0].onTime === demand ? "已全部出库" : "还有 " + (demand - plans[0].onTime) + " 份未出库"}。`,
    },
    {
      duration: 4,
      from: 3600,
      to: opening,
      view: -1,
      caption: `把时间倒回 ${hour(opening)}，换一个决定。`,
    },
    {
      duration: 7,
      from: opening,
      to: Math.max(opening, 2900),
      view: 2,
      extra: true,
      compare: true,
      caption: `加开一个打包台，每台 ${settings.workers} 人。对比两条线的排队量。`,
    },
    {
      duration: 5,
      from: Math.max(opening, 2900),
      to: 3600,
      view: 3,
      extra: true,
      compare: true,
      caption: "看出库复核口。餐盒准时出库，学校就能按时开餐吗？",
    },
    {
      duration: 2,
      from: cutoff,
      to: cutoff,
      view: 3,
      extra: true,
      compare: true,
      caption: () =>
        stamp(plans[1].finish) + " 全部出库 · " + impact(plans[1], plans[0]),
    },
  ];
}
function direct(elapsed) {
  let i = 0;
  while (i < shots.length && elapsed >= shots[i].duration) {
    elapsed -= shots[i].duration;
    i++;
  }
  if (i === shots.length) {
    time = cutoff;
    stop();
    split(false);
    dashboard.open(true);
    return;
  }
  const step = shots[i];
  if (i !== shot) {
    shot = i;
    if (step.demand) planOrders(step.demand);
    selected = Number(Boolean(step.extra));
    if (Boolean(step.compare) !== comparing) split(Boolean(step.compare));
    focus = step.view;
    scene?.view(focus);
    $("narration").textContent =
      typeof step.caption === "function" ? step.caption() : step.caption;
  }
  time = step.from + ((step.to - step.from) * elapsed) / step.duration;
  draw();
}
$("demo").onclick = () => {
  if (demoStart !== null) {
    stop();
    return;
  }
  stop();
  if (comparing) split(false);
  shots = makeShots();
  clearPanels();
  document.body.classList.add("guiding");
  demoStart = performance.now();
  lastFrame = demoStart;
  $("narration").hidden = false;
  $("demo").lastElementChild.textContent = "退出路演";
  $("play").innerHTML = icon("pause");
  $("play").setAttribute("aria-label", "停止路演");
  direct(0);
};
function step(now) {
  if (now - lastFrame >= 33) {
    if (demoStart !== null) {
      // Keep the opening shots readable even when the first WebGL frame stalls.
      demoStart += Math.max(0, now - lastFrame - 500);
      direct((now - demoStart) / 1000);
    } else if (playing) {
      const until = duel?.to ?? end;
      time = Math.min(
        until,
        time + ((now - lastFrame) * (duel?.rate ?? speedOptions[speed])) / 1000,
      );
      if (time >= until) {
        stop();
        if (!duel && !trialView) changed("生产时间轴播放结束");
      } else draw();
    }
    lastFrame = now;
  }
  requestAnimationFrame(step);
}
planOrders(1300);
draw();
new ResizeObserver(graphDraw).observe(graph);
workspace = createWorkspacePanel("line", $("line-workspace"), () => {
  const feed = source.snapshot();
  if (!feed) {
    workspace.status("订单原件未保存，当前操作可在本页继续");
    return null;
  }
  return {
    feed, dashboard: dashboard.snapshotRecord(), operations: ops.snapshotRecord(),
    incident: response.snapshotRecord(), demand: search.base.demand,
    settings, opening, selected, time: Math.floor(time),
    panel: !$("sources").hidden ? "sources" : !$("settings").hidden ? "settings" : null,
  };
}, async saved => {
  stop();
  if (comparing) split(false);
  await source.restore(saved.feed);
  settings = { ...defaults, ...saved.settings };
  opening = saved.opening;
  selected = saved.selected;
  planOrders(saved.demand);
  dashboard.restore(saved.dashboard);
  time = Math.min(saved.time, end);
  ops.restore(saved.operations);
  response.restore(saved.incident);
  panel(saved.panel);
  draw();
}, {store:location.protocol === "file:" ? localStore : undefined});
workspace.load().then(() => {
  if (new URLSearchParams(location.search).get("competition") === "1")
    $("showcase").click();
  else if (new URLSearchParams(location.search).get("incident") === "1")
    emergency();
  else if (new URLSearchParams(location.search).get("pitch") === "1")
    $("demo").click();
  else if (new URLSearchParams(location.search).get("case") === "meal-change")
    ops.openRevision();
});
requestAnimationFrame(step);
