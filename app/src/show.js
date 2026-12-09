import db from "../data/business.json";
import layout from "../data/layout.json";
import config from "../data/simulation.json";
import {
  clock,
  minutes,
  simulate,
  trace,
  snapshot,
  vehicleAt,
  manifest,
  evidence,
} from "./engine.js";
import { createExhibit } from "./show-scene.js";

const $ = (id) => document.getElementById(id);
const batch = config.defaults.batch,
  school = config.defaults.priority,
  base = config.defaults;
const limit = minutes(base.deadline),
  historyEnd = minutes(db.now);
const reference = simulate(db, config, base)
  .find((p) => p.key === "reserve")
  .stops.find((s) => s.site === school);
const originalOrder = evidence(db, batch, school).find(
  (r) => r.type === "出库",
);
const truck = originalOrder.vehicle;
const cargoRows = manifest(db, truck, db.now);
const cargoOrders = new Set(cargoRows.flatMap((r) => r.orders));
const loadedAt = Math.max(
  ...db.records
    .filter((r) => cargoOrders.has(r.id))
    .map((r) => minutes(r.time)),
);
const loads = manifest(db, truck, loadedAt);
const historyStart = minutes(originalOrder.time);
const missing = Object.keys(db.batches).find((id) =>
  trace(db, id).sites.some((s) => s.id === school && !s.verified),
);
const modes = ["bell", "cargo", "replay"];
const initial = () => ({
  mode: modes.includes(location.hash.slice(1))
    ? location.hash.slice(1)
    : "bell",
  plan: "reserve",
  compare: false,
  split: 50,
  delay: base.delay,
  backup: true,
  bellTime: limit,
  cargo: batch,
  historyBatch: batch,
  historyTime: minutes(
    evidence(db, batch, school).find((r) => r.type === "签收").time,
  ),
});
let state = initial(),
  timer = 0,
  model,
  exhibit,
  matrixFrame = 0,
  matrixProgress = 0,
  matrixLast = performance.now(),
  matrixState = { total: 1, on: 0 },
  previousMode = "";
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
if (location.protocol === "file:")
  $("home").href = "./永联央厨异常处置沙盘.html";
try {
  exhibit = createExhibit($("visual"), layout, loads, config.boxCapacity);
} catch (error) {
  console.warn("3D rendering unavailable", error);
  $("fallback").hidden = false;
  $("view-tip").hidden = true;
}
function stop() {
  clearInterval(timer);
  timer = 0;
  $("play").textContent = "播放";
}
function buttons(id, items) {
  const bank = $(id);
  if (bank.children.length !== items.length) {
    bank.replaceChildren(...items.map(() => document.createElement("button")));
  }
  items.forEach(([key, label, pressed, primary], i) => {
    const b = bank.children[i];
    b.dataset.key = key;
    b.disabled = false;
    b.textContent = label;
    b.className = primary ? "primary" : "";
    if (typeof pressed === "boolean")
      b.setAttribute("aria-pressed", String(pressed));
    else b.removeAttribute("aria-pressed");
  });
}
function proof(lines) {
  $("proof-body").replaceChildren(
    ...lines.map((s) => {
      const p = document.createElement("p");
      p.textContent = s;
      return p;
    }),
  );
}
function scrub(label, t, min, max) {
  $("scrub").hidden = false;
  $("time-label").textContent = label;
  $("timeline").min = min;
  $("timeline").max = max;
  $("timeline").value = t;
  $("time-value").textContent = clock(t);
}
function matrix(total, on, color, label) {
  matrixState = { total, on, color };
  if (!matrixFrame) {
    matrixLast = performance.now();
    matrixFrame = requestAnimationFrame(drawMatrix);
  }
  $("matrix-label").textContent = label;
}
function drawMatrix(ts) {
  matrixFrame = 0;
  const cv = $("matrix"),
    ctx = cv.getContext("2d"),
    w = cv.clientWidth,
    h = cv.clientHeight;
  if (!w || !h) return;
  const scale = Math.min(devicePixelRatio, 2);
  if (
    cv.width !== Math.round(w * scale) ||
    cv.height !== Math.round(h * scale)
  ) {
    cv.width = Math.round(w * scale);
    cv.height = Math.round(h * scale);
  }
  const { total, on, color } = matrixState;
  const step = (total * Math.max(0, ts - matrixLast)) / 370;
  matrixLast = ts;
  matrixProgress = reduced.matches
    ? on
    : matrixProgress +
      Math.sign(on - matrixProgress) *
        Math.min(Math.abs(on - matrixProgress), step);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const rows = Math.max(1, Math.ceil(Math.sqrt((total * h) / w))),
    cols = Math.ceil(total / rows),
    dx = w / cols,
    dy = h / rows;
  for (let j = 0; j < total; j++) {
    ctx.fillStyle = j < Math.round(matrixProgress) ? color : "#384944";
    ctx.fillRect(
      Math.floor((j % cols) * dx),
      Math.floor(Math.floor(j / cols) * dy),
      Math.max(1, dx - 1.4),
      Math.max(1, dy - 1.3),
    );
  }
  if (matrixProgress !== on) matrixFrame = requestAnimationFrame(drawMatrix);
}
new ResizeObserver(() =>
  matrix(
    matrixState.total,
    matrixState.on,
    matrixState.color,
    $("matrix-label").textContent,
  ),
).observe($("matrix"));
function info(label, question, readout, verdict, view, warn) {
  $("scene-label").textContent = label;
  $("question").textContent = question;
  $("readout").textContent = readout;
  if ($("verdict").textContent !== verdict) $("verdict").textContent = verdict;
  $("view-name").textContent = view;
  $("stage").dataset.tone = warn ? "warn" : "good";
}
function bell() {
  const plans = simulate(db, config, {
    ...base,
    delay: state.delay,
    backup: state.backup,
  });
  const plan = plans.find((p) => p.key === state.plan),
    s = plan.stops.find((v) => v.site === school),
    served = s.serve && state.bellTime >= minutes(s.serve) ? s.qty : 0;
  const slack = s.serve ? limit - minutes(s.serve) : null;
  info(
    s.name + "　/　午餐截止 " + base.deadline,
    "餐铃响时，饭能上桌吗？",
    s.serve || "停驶",
    slack === null
      ? "备用车已停用，本案没有可用班次。"
      : "预计可供餐，" +
          (slack < 0
            ? "比餐铃晚 " + -slack + " 分钟。"
            : slack === 0
              ? "与餐铃同时。"
              : "比餐铃早 " + slack + " 分钟。"),
    s.name + " · 餐盘样貌示意",
    slack === null || slack < 0,
  );
  buttons(
    "switches",
    plans.map((p) => [p.key, p.name, state.plan === p.key]),
  );
  scrub(
    "观察时刻",
    state.bellTime,
    minutes(config.decision),
    Math.max(
      limit + 20,
      ...plans.flatMap((p) =>
        p.stops.filter((r) => r.serve).map((r) => minutes(r.serve)),
      ),
    ),
  );
  const delayed = state.delay !== base.delay;
  buttons("action-row", [
    ["delay", delayed ? "抢回 3 分钟" : "备用车再晚 3 分钟", undefined, true],
    ["backup", state.backup ? "停用备用车" : "启用备用车"],
    ["ring", "敲响餐铃"],
    ...(delayed && state.plan === "reserve" && state.backup && exhibit
      ? [["compare", state.compare ? "收起对照" : "拉开原班次对照"]]
      : []),
  ]);
  $("action-row").querySelector("[data-key=delay]").disabled =
    state.plan !== "reserve" || !state.backup;
  $("unit-name").textContent = clock(state.bellTime) + " 可上桌";
  $("quantity").textContent = served + " / " + s.need + " 份";
  matrix(
    s.need,
    served,
    "#c5ee9b",
    "每一格代表一份午餐 · " +
      (served === 0 ? "当前还未供到学校" : served + " 份已可分餐"),
  );
  proof([
    batch +
      " 复检异常。" +
      s.name +
      " 的需求来自 " +
      originalOrder.id +
      "，共 " +
      s.need +
      " 份。",
    ...plans.map((p) => {
      const q = p.stops.find((r) => r.site === school);
      return (
        p.name +
        " · " +
        p.lot +
        "：" +
        (q.serve
          ? p.departure +
            " 发车，" +
            q.arrival +
            " 到校，交接 " +
            q.handover +
            " 分钟、分餐准备 " +
            q.service +
            " 分钟，" +
            q.serve +
            " 可供餐。"
          : "车辆停用。") +
        "全线按时 " +
        p.ontime +
        " 份，缺口 " +
        p.gap +
        " 份，新增费用 " +
        p.cost +
        " 元。"
      );
    }),
    "当前约束　" + plan.reasons.join(" · "),
  ]);
  const comparing = Boolean(
    exhibit &&
    delayed &&
    state.compare &&
    state.backup &&
    state.plan === "reserve",
  );
  $("comparison").hidden = !comparing;
  $("view-tip").textContent = comparing
    ? "拖动分界，对照两个班次"
    : "拖动查看其他角度";
  if (comparing) {
    $("original-label").textContent = "原班次 · " + reference.serve;
    $("changed-label").textContent = "晚到后 · " + s.serve;
    $("cut").style.left = state.split + "%";
    $("wipe").setAttribute("aria-valuenow", state.split);
  }
  return {
    mode: "bell",
    filled: served > 0,
    comparison: comparing
      ? {
          split: state.split,
          original:
            reference.qty > 0 && state.bellTime >= minutes(reference.serve),
          current: served > 0,
        }
      : null,
  };
}
function cargo() {
  const tr = trace(db, state.cargo),
    m = loads.find((r) => r.batch === state.cargo);
  const orders = tr.records.filter((r) => m.orders.includes(r.id));
  const sites = [...new Set(orders.map((r) => db.sites[r.site].name))];
  info(
    truck + "　/　月台装车回看",
    "同一辆车，哪些餐要追？",
    state.cargo,
    tr.goods + " · " + tr.status + "。这批装往" + sites.join("、") + "。",
    truck + " · 车厢剖面",
    tr.alert,
  );
  buttons(
    "switches",
    loads.map((r) => [r.batch, "扫描 " + r.batch, state.cargo === r.batch]),
  );
  $("scrub").hidden = true;
  buttons("action-row", [
    ["next-cargo", "透视另一批", undefined, true],
    ["proof", "查看出库单"],
  ]);
  $("unit-name").textContent = "选中批次的装车量";
  $("quantity").textContent = m.dispatched + " 份";
  matrix(
    loads.reduce((sum, x) => sum + x.dispatched, 0),
    m.dispatched,
    tr.alert ? "#ffc089" : "#c5ee9b",
    "整车装载按份计 · 箱体每箱最多 " + config.boxCapacity + " 份",
  );
  proof([
    "装车快照 " +
      clock(loadedAt) +
      "，批次复检状态取自 " +
      db.now +
      " 的研判时刻。",
    ...orders.map(
      (r) =>
        r.parent +
        " → " +
        r.id +
        "　" +
        r.time +
        " 出库 · " +
        truck +
        " · " +
        db.sites[r.site].name +
        " " +
        r.qty +
        " 份。",
    ),
  ]);
  return { mode: "cargo", batch: state.cargo, alert: tr.alert };
}
function replay() {
  const key = state.historyBatch,
    records = evidence(db, key, school),
    out = records.find((r) => r.type === "出库"),
    rc = records.find((r) => r.type === "签收");
  const snap = snapshot(db, layout, key, state.historyTime),
    site = snap.sites.find((s) => s.id === school),
    car = snap.vehicles.find((v) => v.id === out.vehicle);
  info(
    out.vehicle + "　/　" + db.sites[school].name,
    "车到了，就能算签收吗？",
    clock(state.historyTime),
    out.vehicle +
      " " +
      car.state +
      " · " +
      site.name +
      " " +
      site.status +
      "。",
    "园区示意 · 车辆历史位置",
    site.status === "待核查",
  );
  buttons("switches", [
    [batch, batch + " 有签收记录", key === batch],
    ...(missing ? [[missing, missing + " 缺签收记录", key === missing]] : []),
  ]);
  scrub(
    "历史时刻",
    state.historyTime,
    Math.min(historyStart, minutes(out.time)),
    historyEnd,
  );
  buttons("action-row", [
    ["back", "倒带到在途", undefined, true],
    ["event", rc ? "定位签收单" : "定位核查时刻"],
    ["proof", "查看证据"],
  ]);
  const seen = snap.seen
    .filter((r) => r.site === school && r.type === "签收")
    .reduce((s, r) => s + r.qty, 0);
  $("unit-name").textContent = "已有签收凭证";
  $("quantity").textContent = seen + " / " + site.qty + " 份";
  matrix(
    site.qty,
    seen,
    "#c5ee9b",
    rc
      ? "签收凭证 " + rc.id + " · " + rc.time + " 核销"
      : site.status === "待核查"
        ? "缺少与 " + out.id + " 关联的签收凭证 · 待核查"
        : "截至观察时刻尚无签收凭证",
  );
  proof([
    ...records
      .filter((r) => minutes(r.time) <= state.historyTime)
      .map(
        (r) => r.time + "　" + r.id + "　" + r.title + " · " + r.qty + " 份",
      ),
    site.status === "已签收"
      ? "签收单指向 " + out.id + "。"
      : site.status === "待核查"
        ? "截至研判时刻，已到站但缺少签收凭证。"
        : "该时刻尚无学校签收凭证。",
  ]);
  const vehicle = db.vehicles.find((v) => v.id === car.id);
  const trail = [];
  for (
    let at = minutes(vehicle.stops[0][0]);
    at <= state.historyTime;
    at += 1
  ) {
    const point = vehicleAt(vehicle, at, layout).position,
      last = trail.at(-1);
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 0.25)
      trail.push(point);
  }
  return { mode: "replay", vehicle: car, trail };
}
function draw() {
  for (const b of document.querySelectorAll("[data-mode]"))
    b.setAttribute("aria-pressed", String(b.dataset.mode === state.mode));
  if (previousMode !== state.mode) {
    $("proof").open = false;
    previousMode = state.mode;
  }
  if (state.mode !== "bell") {
    $("comparison").hidden = true;
    $("view-tip").textContent = "拖动查看其他角度";
  }
  model = { bell, cargo, replay }[state.mode]();
  exhibit?.update(model);
}
function pulse() {
  if (reduced.matches) return;
  $("visual").animate(
    [{ filter: "brightness(1.24)" }, { filter: "brightness(1)" }],
    { duration: 380 },
  );
}
function chime() {
  if (!window.AudioContext) return;
  const audio = new AudioContext();
  for (const [i, hz] of [659, 831, 988].entries()) {
    const osc = audio.createOscillator(),
      gain = audio.createGain(),
      start = audio.currentTime + i * 0.12;
    osc.type = "sine";
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.09, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.78);
    osc.connect(gain).connect(audio.destination);
    osc.start(start);
    osc.stop(start + 0.8);
  }
  setTimeout(() => audio.close().catch(() => {}), 1500);
}
function select(mode) {
  stop();
  state.mode = mode;
  draw();
}
document.querySelector("nav").onclick = (e) => {
  const b = e.target.closest("[data-mode]");
  if (b) select(b.dataset.mode);
};
$("switches").onclick = (e) => {
  const key = e.target.closest("button")?.dataset.key;
  if (!key) return;
  stop();
  if (state.mode === "bell") state.plan = key;
  else if (state.mode === "cargo") state.cargo = key;
  else state.historyBatch = key;
  draw();
  pulse();
};
$("action-row").onclick = (e) => {
  const key = e.target.closest("button")?.dataset.key;
  if (!key) return;
  stop();
  if (key === "delay") {
    state.delay = state.delay === base.delay ? base.delay + 3 : base.delay;
    state.compare = state.delay !== base.delay;
    state.split = 50;
    state.bellTime = limit;
  }
  if (key === "compare") state.compare = !state.compare;
  if (key === "backup") {
    state.compare = false;
    state.backup = !state.backup;
    state.plan = "reserve";
    state.bellTime = limit;
  }
  if (key === "ring") {
    state.bellTime = limit;
    chime();
  }
  if (key === "next-cargo")
    state.cargo =
      loads[
        (loads.findIndex((v) => v.batch === state.cargo) + 1) % loads.length
      ].batch;
  if (key === "proof") {
    $("proof").open = true;
    $("proof").scrollIntoView({
      block: "nearest",
      behavior: reduced.matches ? "auto" : "smooth",
    });
  }
  if (["back", "event"].includes(key)) {
    const rows = evidence(db, state.historyBatch, school),
      order = rows.find((r) => r.type === "出库"),
      receipt = rows.find((r) => r.type === "签收");
    const stops = db.vehicles.find((v) => v.id === order.vehicle).stops,
      arr = stops.findIndex((v) => v[1] === school);
    state.historyTime =
      key === "back"
        ? Math.floor((minutes(stops[arr - 1][0]) + minutes(stops[arr][0])) / 2)
        : receipt
          ? minutes(receipt.time)
          : historyEnd;
  }
  draw();
  pulse();
};
function moveCut(percent) {
  state.split = Math.round(Math.max(5, Math.min(95, percent)));
  $("cut").style.left = state.split + "%";
  $("wipe").setAttribute("aria-valuenow", state.split);
  if (model.comparison) {
    model.comparison.split = state.split;
    exhibit.update(model);
  }
}
$("wipe").onpointerdown = (e) => {
  e.preventDefault();
  e.currentTarget.setPointerCapture(e.pointerId);
};
$("wipe").onpointermove = (e) => {
  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
  const r = $("visual").getBoundingClientRect();
  moveCut((100 * (e.clientX - r.left)) / r.width);
};
$("wipe").onkeydown = (e) => {
  const values = {
    ArrowLeft: state.split - 5,
    ArrowRight: state.split + 5,
    Home: 5,
    End: 95,
  };
  if (e.key in values) {
    e.preventDefault();
    moveCut(values[e.key]);
  }
};
const activeTime = () => (state.mode === "replay" ? "historyTime" : "bellTime");
$("timeline").oninput = () => {
  stop();
  state[activeTime()] = Number($("timeline").value);
  draw();
};
$("play").onclick = () => {
  if (timer) {
    stop();
    return;
  }
  const end = Number($("timeline").max),
    key = activeTime();
  if (state[key] >= end) state[key] = Number($("timeline").min);
  draw();
  $("play").textContent = "暂停";
  timer = setInterval(() => {
    state[key]++;
    if (state[key] >= end) stop();
    draw();
  }, 280);
};
$("reset").onclick = () => {
  stop();
  state = initial();
  $("proof").open = false;
  draw();
  exhibit?.home();
};
$("full").onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    $("full").textContent = "全屏不可用";
  }
};
document.addEventListener("fullscreenchange", () => {
  $("full").textContent = document.fullscreenElement ? "退出全屏" : "全屏";
});
window.addEventListener("hashchange", () => {
  const mode = location.hash.slice(1);
  if (modes.includes(mode)) select(mode);
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stop();
});
draw();
