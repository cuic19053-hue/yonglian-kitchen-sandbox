import "./style.css";
import db from "../data/business.json";
import layout from "../data/layout.json";
import config from "../data/simulation.json";
import {
  trace,
  evidence,
  simulate,
  snapshot,
  clock,
  minutes,
  projectionAt,
  manifest,
} from "./engine.js";
import { normalize, offlineParse } from "./scenario.js";
import { icon, paintIcons } from "./icons.js";
import { createScene } from "./scene.js";
import { createMission } from "./mission.js";

const $ = (id) => document.getElementById(id),
  set = (id, value) => ($(id).textContent = value);
const html = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
let p = { ...config.defaults },
  time = minutes(db.now),
  tr,
  results,
  snap,
  detail = null,
  scene,
  online = false,
  modelName = "",
  version = 0;
let forecastPanelKey = "",
  previewKey = null,
  previewClock = 0,
  selectedRecord = null;
let playing = null,
  speed = 1,
  demoIndex = -1,
  demoTimer = null,
  demoRunning = false,
  animation = null,
  recognition = null;
const seedQuestion = $("q").value,
  begin = minutes(db.start),
  end = minutes(db.end);
const names = {
  trace_batch: "追溯批次",
  query_evidence: "查询证据",
  simulate_plans: "模拟方案",
};
paintIcons();
function notice(message) {
  $("notice").hidden = !message;
  $("notice").textContent = message;
}
function updateCameraButtons(top = false) {
  $("iso").classList.toggle("active", !top);
  $("topview").classList.toggle("active", top);
}
function stopReplay() {
  clearInterval(playing);
  playing = null;
  $("play").innerHTML = icon("play");
  $("play").ariaLabel = "播放时间轴";
}
function pause() {
  clearTimeout(demoTimer);
  demoTimer = null;
  demoRunning = false;
  clearInterval(animation);
  animation = null;
  stopReplay();
  scene?.stop();
  demoButton();
}
function manual() {
  version++;
  pause();
}
function demoButton() {
  $("demo").innerHTML =
    icon(demoRunning || animation ? "pause" : "play") +
    (demoRunning || animation
      ? "暂停演示"
      : demoIndex >= 0
        ? "继续演示"
        : "开始演示");
}
function setTime(t) {
  if (previewKey) {
    setPreviewTime(t);
    return;
  }
  time = Math.max(begin, Math.min(end, t));
  snap = snapshot(db, layout, p.batch, time);
  $("time").value = Math.floor(time);
  $("time").style.setProperty(
    "--pct",
    ((time - begin) / (end - begin)) * 100 + "%",
  );
  set("readout", clock(time));
  const events = [
    ...tr.records.map((r) => ({ at: minutes(r.time), title: r.title })),
    { at: minutes(tr.time), title: tr.batch + " " + tr.status },
  ]
    .filter((e) => e.at <= time)
    .sort((a, b) => b.at - a.at);
  const vehicle = snap.vehicles.find(
    (v) => v.id === tr.records.find((r) => r.vehicle)?.vehicle,
  );
  $("eventline").innerHTML =
    "<b>" +
    clock(events[0]?.at ?? begin) +
    "</b>" +
    html(events[0]?.title || "等待首笔入库") +
    "<span>·</span>" +
    html(vehicle.id) +
    " " +
    vehicle.state;
  scene?.setData(tr, snap, detail || p.priority);
  document
    .querySelectorAll("#pins button")
    .forEach((b) => b.classList.toggle("seen", Number(b.dataset.at) <= time));
}
function constraints() {
  $("dispatch").min = minutes(config.minDispatch);
  $("dispatch").max = minutes(config.maxDispatch);
  $("dispatch").value = minutes(p.dispatch);
  $("capacity").min = 1;
  $("capacity").step = 1;
  $("capacity").max = config.maxCapacity;
  $("capacity").value = p.capacity;
  set("dispatch-val", p.dispatch);
  set("capacity-val", p.capacity + " 份");
  $("delay").value = p.delay;
  $("backup").checked = p.backup;
  for (const id of ["dispatch", "capacity"]) {
    const el = $(id);
    el.style.setProperty(
      "--pct",
      ((el.value - el.min) / (el.max - el.min)) * 100 + "%",
    );
  }
}
function planResults() {
  results = simulate(db, config, p);
  $("plan-results").innerHTML = results
    .map((plan) => {
      const first = plan.stops[0],
        ok = first.ontime >= first.need;
      const stats = [
        ["优先点预计到达", plan.arrival || "—"],
        ["按时补供 / 份", plan.ontime],
        ["剩余缺口 / 份", plan.gap],
        ["新增费用 / 元", "¥" + plan.cost.toLocaleString("zh-CN")],
      ];
      return (
        '<article class="panel plan ' +
        plan.key +
        '"><div class="plan-head"><h3><i>' +
        icon(plan.key === "central" ? "warehouse" : "truck") +
        "</i>" +
        plan.name +
        '</h3><span class="status ' +
        (ok ? "good" : "") +
        '">' +
        (!tr.alert
          ? "无需补供"
          : ok
            ? first.name + " 可按时"
            : first.name + " 有缺口") +
        '</span></div><div class="plan-metrics">' +
        stats
          .map(
            ([key, v]) =>
              "<div><small>" + key + "</small><strong>" + v + "</strong></div>",
          )
          .join("") +
        '</div><div class="itinerary">' +
        [
          ["替代批次", plan.lot],
          ["出车", plan.departure || "—"],
          ["到点", first.arrival || "—"],
          ["可供餐", first.serve || "—"],
        ]
          .map(
            ([title, v]) =>
              "<div><small>" + title + "</small><b>" + v + "</b></div>",
          )
          .join("") +
        "</div><p>" +
        plan.stops
          .map((s) => s.name + " " + s.ontime + "/" + s.need + " 份按时")
          .join("　·　") +
        '</p><p class="reason"><b>约束依据</b>　' +
        plan.reasons.join("，") +
        '</p><button class="preview-action" data-preview="' +
        plan.key +
        '">' +
        icon("play") +
        "在沙盘试跑" +
        icon("arrow-right") +
        "</button></article>"
      );
    })
    .join("");
}
function currentJudgment() {
  const best = [...results].sort(
      (a, b) =>
        b.stops[0].ontime - a.stops[0].ontime ||
        b.ontime - a.ontime ||
        a.cost - b.cost,
    )[0],
    s = best.stops[0];
  const ok = s.ontime >= s.need;
  const margin = s.serve ? minutes(s.deadline) - minutes(s.serve) : 0;
  const text = !tr.alert
    ? "本批次复检通过，无需补供。"
    : ok
      ? best.name +
        " " +
        s.arrival +
        " 到点，交接及复热分餐后 " +
        s.serve +
        " 可供餐，" +
        (margin ? "余量 " + margin + " 分钟。" : "恰好到截止时间。")
      : s.name +
        " 需 " +
        s.need +
        " 份，两种方案最多按时供餐 " +
        s.ontime +
        " 份。";
  return {
    ok,
    title: !tr.alert
      ? "无需补供"
      : s.name + (ok ? " 可按时供餐" : " 无法足额按时供餐"),
    text,
  };
}
function renderAside() {
  if (previewKey) {
    renderForecastPanel();
    return;
  }
  set("aside-title", detail ? "节点证据" : "异常研判");
  if (detail) {
    const site = db.sites[detail],
      node = layout.nodes[detail];
    const list = site
      ? evidence(db, p.batch, detail)
      : tr.records.filter((r) => r.node === detail);
    const found = tr.sites.find((s) => s.id === detail);
    $("aside-body").innerHTML =
      '<div class="record-detail"><button class="back" data-back>' +
      icon("arrow-left") +
      "返回研判</button><h3>" +
      node.name +
      "</h3><p>" +
      p.batch +
      " · " +
      (found
        ? found.qty + " 份关联出库"
        : site
          ? "本批次无关联出库记录"
          : detail === tr.storage?.node
            ? "原始库位 " + tr.storage.slot
            : node.name + "业务记录") +
      '</p><div class="chain">' +
      list
        .map(
          (r) =>
            '<button class="' +
            (selectedRecord === r.id ? "record-active" : "") +
            '" data-record="' +
            r.id +
            '"><time>' +
            r.time +
            "</time><div><strong>" +
            r.title +
            "</strong><small>" +
            r.id +
            "</small></div><i>" +
            icon("crosshair") +
            "</i></button>",
        )
        .join("") +
      "</div>" +
      recordTicket(list.find((r) => r.id === selectedRecord)) +
      (found && !found.verified
        ? '<div class="check">签收记录缺失 · 待核查</div>'
        : "") +
      '</div><button class="side-foot" data-jump="ledger">打开批次台账' +
      icon("arrow-right") +
      "</button>";
    return;
  }
  const j = currentJudgment();
  $("aside-body").innerHTML =
    '<div class="case-core"><div class="kicker">当前批次</div><div class="case-title"><h3>' +
    p.batch +
    "</h3><strong>" +
    tr.goods +
    '</strong><span class="status ' +
    (!tr.alert ? "good" : "") +
    '">' +
    icon(tr.alert ? "triangle-alert" : "circle-check") +
    tr.status +
    '</span></div><div class="metrics"><div class="metric"><small>关联供餐点</small><strong>' +
    tr.sites.length +
    '</strong><span>处</span></div><div class="metric"><small>' +
    (tr.alert ? "涉及餐份" : "关联餐份") +
    "</small><strong>" +
    tr.total +
    '</strong><span>份</span></div></div></div><div class="sites"><div class="side-title">' +
    icon("route") +
    "波及范围</div>" +
    tr.sites
      .map(
        (s) =>
          '<button class="site ' +
          (s.id === p.priority ? "active" : "") +
          '" data-site="' +
          s.id +
          '"><span class="site-name"><i>' +
          icon(
            s.id === "school"
              ? "school"
              : s.id === "hall"
                ? "utensils"
                : "building-2",
          ) +
          "</i>" +
          s.name +
          (s.id === p.priority ? "<small>优先</small>" : "") +
          '</span><span class="site-meta">' +
          (!s.verified ? "待核查 · " : "") +
          s.qty +
          " 份 " +
          icon("chevron-right") +
          "</span></button>",
      )
      .join("") +
    '</div><div class="conditions">' +
    icon("truck") +
    "<span>备用车 <b>" +
    (p.backup ? "晚到 " + p.delay + " 分钟" : "已停用") +
    "</b>　·　限载 " +
    p.capacity +
    ' 份</span></div><div class="judgment"><div class="fault-head"><div class="side-title">' +
    icon("clock-3") +
    '供餐判断</div><button class="text-button" data-edit>截止 ' +
    p.deadline +
    " " +
    icon("sliders-horizontal") +
    '</button></div><div class="outcome ' +
    (j.ok ? "" : "bad") +
    '"><strong>' +
    j.title +
    '</strong></div><p class="decision-line">' +
    j.text +
    '</p></div><button class="side-foot" data-site="' +
    p.priority +
    '">查看优先点证据链' +
    icon("arrow-right") +
    "</button>";
}
function recordTicket(r) {
  if (!r) return "";
  return (
    '<div class="ticket"><small>模拟业务凭证</small><strong>' +
    r.id +
    " · " +
    r.type +
    "</strong><div>经办岗位　" +
    r.operator +
    "</div><div>交接餐份　" +
    r.qty +
    " 份</div>" +
    (r.parent ? "<div>上游单据　" + r.parent + "</div>" : "") +
    (r.temp != null
      ? "<div>记录温度　" + r.temp.toFixed(1) + " °C</div>"
      : "") +
    (r.seal ? "<div>验收备注　" + r.seal + "</div>" : "") +
    "</div>"
  );
}
function renderLedger() {
  $("rows").innerHTML = tr.records
    .map(
      (r) =>
        '<tr tabindex="0" data-record="' +
        r.id +
        '" aria-label="跳至 ' +
        r.time +
        " " +
        r.title +
        '"><td class="mono">' +
        r.time +
        '</td><td class="mono">' +
        r.id +
        "</td><td>" +
        r.type +
        "</td><td>" +
        r.title +
        "</td><td>" +
        r.qty +
        "</td><td>" +
        (r.vehicle || "—") +
        "</td><td>" +
        icon("crosshair") +
        "</td></tr>",
    )
    .join("");
}
function refresh() {
  tr = trace(db, p.batch);
  axis(begin, end);
  makePins();
  constraints();
  planResults();
  renderLedger();
  setTime(time);
  renderAside();
}
function chooseNode(id) {
  manual();
  leavePreview();
  selectedRecord = null;
  detail = id;
  scene?.focus(id);
  updateCameraButtons();
  renderAside();
  setTime(time);
}
function goRecord(id) {
  const r = tr.records.find((r) => r.id === id);
  if (!r) return;
  manual();
  leavePreview();
  selectedRecord = r.id;
  detail = r.site || r.node;
  setTime(minutes(r.time));
  renderAside();
  scene?.focus(r.node);
  updateCameraButtons();
  scrollToView("work");
  story(r.time + " · " + r.title);
}
function story(s = "") {
  set("story", s);
  $("story").hidden = !s;
}
function scrollToView(id) {
  $(id).scrollIntoView({ block: "start", behavior: "instant" });
  document
    .querySelectorAll(".nav")
    .forEach((el) => el.classList.toggle("active", el.dataset.jump === id));
}
function paramsDialog() {
  manual();
  set("dialog-title", "设置推演情景");
  const options = () =>
    Object.entries(db.batches)
      .map(
        ([k, b]) =>
          '<option value="' +
          k +
          '" ' +
          (k === p.batch ? "selected" : "") +
          ">" +
          k +
          " · " +
          b.goods +
          " · " +
          b.status +
          "</option>",
      )
      .join("");
  $("dialog-body").innerHTML =
    '<form id="params"><label class="formrow">演示批次<select id="choose-batch">' +
    options() +
    '</select></label><label class="formrow">优先供餐点<select id="choose-site"></select></label><label class="formrow">优先点截止时间<input type="time" id="choose-deadline" required value="' +
    p.deadline +
    '"></label><p class="help">A17 与 B08 同车配送。C24 缺少学校签收记录，可用于演示待核查状态。</p><div class="form-actions"><button class="btn lime">应用情景</button></div></form>';
  function fillSites() {
    const tr2 = trace(db, $("choose-batch").value);
    $("choose-site").innerHTML = tr2.sites
      .map(
        (s) =>
          '<option value="' +
          s.id +
          '" ' +
          (s.id === p.priority ? "selected" : "") +
          ">" +
          s.name +
          "</option>",
      )
      .join("");
    $("choose-deadline").value =
      $("choose-site").value === p.priority
        ? p.deadline
        : db.sites[$("choose-site").value].deadline;
  }
  fillSites();
  $("choose-batch").onchange = fillSites;
  $("choose-site").onchange = () =>
    ($("choose-deadline").value = db.sites[$("choose-site").value].deadline);
  $("params").onsubmit = (e) => {
    e.preventDefault();
    leavePreview();
    selectedRecord = null;
    p = normalize(db, config, p, {
      batch: $("choose-batch").value,
      priority: $("choose-site").value,
      deadline: $("choose-deadline").value,
    });
    detail = null;
    demoIndex = -1;
    demoButton();
    time = minutes(db.now);
    story();
    notice("");
    $("dialog").close();
    refresh();
    scene?.home();
    updateCameraButtons();
  };
  $("dialog").showModal();
}
function makePins() {
  const key = evidence(db, p.batch, p.priority);
  $("pins").innerHTML = key
    .map(
      (r) =>
        '<button type="button" data-record="' +
        r.id +
        '" data-at="' +
        minutes(r.time) +
        '" title="' +
        r.time +
        " " +
        r.title +
        '" aria-label="定位 ' +
        r.title +
        '" style="left:' +
        ((minutes(r.time) - begin) / (end - begin)) * 100 +
        '%"></button>',
    )
    .join("");
}
function axis(start, finish) {
  $("time").min = start;
  $("time").max = finish;
  const spacing = finish - start > 100 ? 30 : 15;
  const ticks = [start];
  for (
    let t = Math.ceil((start + 8) / spacing) * spacing;
    t < finish - 8;
    t += spacing
  )
    ticks.push(t);
  ticks.push(finish);
  $("time-ticks").innerHTML = ticks
    .map(
      (t) =>
        '<span style="left:' +
        ((t - start) / (finish - start)) * 100 +
        '%">' +
        clock(t) +
        "</span>",
    )
    .join("");
}
function forecastPlan() {
  return results.find((r) => r.key === previewKey);
}
function forecastEnd(plan) {
  return (
    Math.max(
      minutes(p.deadline),
      ...plan.stops.map((s) => minutes(s.serve || s.deadline)),
    ) + 3
  );
}
function leavePreview() {
  if (!previewKey) return;
  previewKey = null;
  forecastPanelKey = "";
  scene?.clearPreview();
  $("exit-preview").hidden = true;
  $("pins").hidden = false;
  document.querySelector(".legend").hidden = false;
  set("map-mode", "中央厨房");
  set("map-mode-sub", "剖面示意");
  set("replay-title", "事件回放");
  axis(begin, end);
  setTime(time);
  renderAside();
}
function renderForecastPanel() {
  const plan = forecastPlan(),
    s = plan.stops[0],
    m = projectionAt(plan, layout, previewClock);
  set("aside-title", "补供试跑");
  const milestones = [
    ["开始装车", plan.departure ? plan.loadStart : null],
    ["实际发车", plan.departure],
    ["到达" + s.name, s.arrival],
    ["可供餐", s.serve],
    ["午餐截止", s.deadline],
  ];
  const key = JSON.stringify([p, plan, previewKey]);
  if (key === forecastPanelKey && document.querySelector(".forecast-state")) {
    document.querySelector(".forecast-state b").textContent = m.state;
    document.querySelector(".forecast-state span").textContent =
      "车载 " + m.remaining + " 份";
    document
      .querySelectorAll(".forecast-steps [data-clock]")
      .forEach((el) =>
        el.classList.toggle("passed", previewClock >= Number(el.dataset.clock)),
      );
    return;
  }
  forecastPanelKey = key;
  $("aside-body").innerHTML =
    '<div class="forecast-pane"><div class="kicker">方案预演 · 合成调度参数</div><h3>' +
    plan.name +
    "</h3><p>替代批次 " +
    plan.lot +
    "　·　车辆 " +
    plan.vehicle +
    '</p><div class="forecast-state">' +
    icon("truck") +
    "<b>" +
    m.state +
    "</b><span>车载 " +
    m.remaining +
    ' 份</span></div><div class="forecast-steps">' +
    milestones
      .map(
        ([label, t]) =>
          "<button " +
          (t ? 'data-clock="' + minutes(t) + '"' : "disabled") +
          ' class="' +
          (t && previewClock >= minutes(t) ? "passed" : "") +
          '"><i></i><span>' +
          label +
          "</span><time>" +
          (t || "—") +
          "</time></button>",
      )
      .join("") +
    "</div><p>收餐交接 " +
    s.handover +
    " 分钟，复热分餐 " +
    s.service +
    " 分钟。按 " +
    s.deadline +
    " 前可供餐份数判断。" +
    (plan.departure
      ? "本趟共 " + plan.boxes + " 箱，装车复核 " + plan.loadMinutes + " 分钟。"
      : "") +
    '</p></div><button class="side-foot" data-jump="plans">调整调度参数' +
    icon("arrow-right") +
    "</button>";
}
function setPreviewTime(t) {
  const plan = forecastPlan(),
    start = minutes(config.decision),
    finish = forecastEnd(plan);
  previewClock = Math.max(start, Math.min(finish, t));
  $("time").value = Math.floor(previewClock);
  $("time").style.setProperty(
    "--pct",
    ((previewClock - start) / (finish - start)) * 100 + "%",
  );
  set("readout", clock(previewClock));
  const m = projectionAt(plan, layout, previewClock);
  scene?.preview(plan, m);
  renderForecastPanel();
  $("eventline").innerHTML =
    "<b>预演</b>" +
    plan.name +
    " · " +
    plan.vehicle +
    " " +
    m.state +
    " · 车载 " +
    m.remaining +
    " 份";
}
function startPreview(key) {
  manual();
  detail = null;
  selectedRecord = null;
  demoIndex = -1;
  demoButton();
  story();
  notice("");
  previewKey = key;
  const plan = forecastPlan();
  axis(minutes(config.decision), forecastEnd(plan));
  $("exit-preview").hidden = false;
  $("pins").hidden = true;
  document.querySelector(".legend").hidden = true;
  set("map-mode", "方案预演");
  set("map-mode-sub", plan.name);
  set("replay-title", "模拟时钟");
  setPreviewTime(minutes(config.decision));
  scene?.home();
  updateCameraButtons();
  scrollToView("work");
  if (plan.departure) startClock();
}
$("exit-preview").onclick = () => {
  manual();
  leavePreview();
  setTime(time);
  story();
  renderAside();
  scene?.home();
};
function vehicleManifest(id) {
  manual();
  const rows = manifest(db, id, time);
  set("dialog-title", id + " · 车辆载单");
  const state = snap.vehicles.find((v) => v.id === id).state;
  $("dialog-body").innerHTML =
    '<div class="manifest-head"><b>' +
    clock(time) +
    "</b><span>" +
    state +
    '</span></div><p class="help">截至回放时刻，按出库单和签收单逐批核销。</p>' +
    rows
      .map(
        (r) =>
          '<div class="manifest-row"><div><b>' +
          r.batch +
          '</b><span class="status ' +
          (r.batch === p.batch ? "" : "good") +
          '">' +
          (r.batch === p.batch ? "当前追溯批次" : "同车独立批次") +
          "</span></div><p>装车 " +
          r.dispatched +
          " 份　已签 " +
          r.received +
          " 份　待核销 " +
          r.pending +
          " 份</p><small>" +
          r.orders.join("　") +
          "</small></div>",
      )
      .join("") +
    (rows.length ? "" : '<p class="help">该时刻尚无出库单。</p>');
  $("dialog").showModal();
}
function settings() {
  manual();
  set("dialog-title", "模型与演示数据");
  $("dialog-body").innerHTML =
    '<span class="status good">' +
    icon("circle-check") +
    (online ? "已配置模型 · " + html(modelName) : "离线演示可用") +
    '</span><p class="help">业务记录、历史车位与补供结果均在本机计算。离线时可使用预置提问、批次表单和参数控件。</p><h3>在线自由提问</h3><p class="help">在项目根目录的 <code>.env.local</code> 中填写 <code>MODEL_BASE_URL</code>、<code>MODEL_NAME</code> 和 <code>MODEL_API_KEY</code> 后重新启动本地服务。模型可自主调用追溯、证据和模拟工具。</p><h3>数据来源</h3><p class="help">永联村中央厨房服务学校与企事业单位，永联天天鲜承接食材集中配送。本沙盘取材于这些业务。全部记录、行程、复热分餐时长与成本为合成样例。园区模型为示意布局，正式赛题待确认。方案按 ' +
    config.decision +
    ' 决策时刻、单车单趟测算，历史回放可独立拖动。</p><p class="help"><a href="https://www.jiangsu.gov.cn/art/2024/12/24/art_89092_11456429.html" target="_blank" rel="noreferrer">江苏省政府 · 张家港中央厨房报道</a>　<a href="https://www.zjgedu.cn/xxgk/cgzb/content_238155" target="_blank" rel="noreferrer">张家港市 · 食材配送公告</a></p>';
  $("dialog").showModal();
}
$("close").onclick = () => $("dialog").close();
$("dialog").onclick = (e) => {
  if (e.target === $("dialog")) $("dialog").close();
};
$("batch-switch").onclick = paramsDialog;
$("settings").onclick = settings;
document.addEventListener("click", (e) => {
  const el = e.target.closest(
    "[data-preview],[data-clock],[data-site],[data-back],[data-record],[data-jump],[data-edit]",
  );
  if (!el) return;
  if (el.hasAttribute("data-preview")) startPreview(el.dataset.preview);
  else if (el.hasAttribute("data-clock")) {
    manual();
    setPreviewTime(+el.dataset.clock);
  } else if (el.hasAttribute("data-site")) chooseNode(el.dataset.site);
  else if (el.hasAttribute("data-back")) {
    manual();
    selectedRecord = null;
    detail = null;
    renderAside();
    setTime(time);
    scene?.home();
  } else if (el.hasAttribute("data-record")) goRecord(el.dataset.record);
  else if (el.hasAttribute("data-edit")) paramsDialog();
  else {
    manual();
    scrollToView(el.dataset.jump);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches("tr[data-record]"))
    goRecord(e.target.dataset.record);
});
$("time").min = begin;
$("time").max = end;
$("time").step = 1;
$("time").oninput = () => {
  manual();
  story();
  setTime(+$("time").value);
};
$("speed").onclick = () => {
  speed = speed === 4 ? 1 : speed * 2;
  set("speed", speed + "×");
};
function startClock() {
  const last = previewKey ? forecastEnd(forecastPlan()) : end,
    first = previewKey ? minutes(config.decision) : begin;
  if ((previewKey ? previewClock : time) >= last) setTime(first);
  $("play").innerHTML = icon("pause");
  $("play").ariaLabel = "暂停时间轴";
  let prev = performance.now();
  playing = setInterval(() => {
    const now = performance.now(),
      advance =
        Math.min(0.7, (now - prev) / 1000) * (previewKey ? 3 : 2.5) * speed;
    prev = now;
    setTime((previewKey ? previewClock : time) + advance);
    if ((previewKey ? previewClock : time) >= last) stopReplay();
  }, 100);
}
$("play").onclick = () => {
  if (playing) {
    manual();
    return;
  }
  manual();
  story();
  startClock();
};
for (const id of ["dispatch", "capacity", "delay", "backup"]) {
  const change = () => {
    if (id === "delay" && $("delay").value === "") return;
    manual();
    notice("");
    const old = { ...p };
    try {
      p = normalize(db, config, p, {
        [id]:
          id === "dispatch"
            ? clock(+$("dispatch").value)
            : id === "backup"
              ? $("backup").checked
              : +$(id).value,
      });
      constraints();
      planResults();
      if (previewKey) {
        axis(minutes(config.decision), forecastEnd(forecastPlan()));
        setPreviewTime(previewClock);
      } else renderAside();
    } catch (e) {
      p = old;
      constraints();
      notice(e.message);
    }
  };
  $(id).addEventListener(id === "delay" ? "change" : "input", change);
}
$("iso").onclick = () => {
  manual();
  scene?.home(false);
  updateCameraButtons();
};
$("topview").onclick = () => {
  manual();
  scene?.home(true);
  updateCameraButtons(true);
};
$("center").onclick = $("iso").onclick;
$("plus").onclick = () => {
  manual();
  scene?.zoom(1.18);
};
$("minus").onclick = () => {
  manual();
  scene?.zoom(1 / 1.18);
};
$("expand").onclick = async () => {
  manual();
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await $("space").requestFullscreen();
  } catch {
    notice("当前浏览器无法进入全屏，可用浏览器缩放调整投影面积。");
  }
};
function steps() {
  const out = tr.records.find(
      (r) => r.type === "出库" && r.site === p.priority,
    ),
    process = tr.records.find((r) => r.type === "加工"),
    received = tr.records.find(
      (r) => r.type === "签收" && r.site === p.priority,
    );
  return [
    [begin, null, "园区俯视 · 定位批次 " + p.batch],
    [minutes(tr.records[0].time), "cold", p.batch + " · 冷藏库入库"],
    [minutes(process.time), "prep", process.id + " · 加工分装"],
    [minutes(out.time), "dock", out.id + " · 配送出库"],
    [
      Math.floor((minutes(out.time) + minutes(received?.time || db.now)) / 2),
      null,
      "配送途中 · 查看车辆位置",
    ],
    [
      minutes(received?.time || db.now),
      p.priority,
      received ? received.id + " · " + received.title : "签收记录缺失 · 待核查",
    ],
    [minutes(db.now), null, p.batch + " · " + tr.status + "，查看关联范围"],
  ];
}
function runStep() {
  if (!demoRunning) return;
  const list = steps();
  demoIndex++;
  if (demoIndex >= list.length) {
    demoIndex = -1;
    demoRunning = false;
    demoButton();
    story();
    detail = null;
    renderAside();
    scrollToView("plans");
    return;
  }
  const [t, id, label] = list[demoIndex];
  setTime(t);
  story(label);
  if (id) scene?.focus(id);
  else scene?.home(demoIndex === 0);
  updateCameraButtons(demoIndex === 0);
  if (demoIndex === 5) {
    detail = p.priority;
    renderAside();
  } else if (detail) {
    detail = null;
    renderAside();
  }
  demoTimer = setTimeout(runStep, demoIndex === 5 ? 3400 : 2400);
}
$("demo").onclick = () => {
  if (demoRunning || animation) {
    manual();
    return;
  }
  pause();
  leavePreview();
  version++;
  notice("");
  demoRunning = true;
  demoButton();
  scrollToView("work");
  runStep();
  demoButton();
};
function reset() {
  manual();
  leavePreview();
  selectedRecord = null;
  recognition?.abort();
  demoIndex = -1;
  detail = null;
  p = { ...config.defaults };
  time = minutes(db.now);
  speed = 1;
  set("speed", "1×");
  $("q").value = seedQuestion;
  notice("");
  story();
  demoButton();
  refresh();
  scene?.home();
  updateCameraButtons();
  scrollToView("work");
}
$("reset").onclick = reset;
async function runQuestion() {
  manual();
  leavePreview();
  selectedRecord = null;
  const id = version;
  demoIndex = -1;
  demoButton();
  const q = $("q").value.trim();
  if (!q) {
    notice("请输入调度问题。");
    return;
  }
  $("run").disabled = true;
  try {
    let message = "",
      focus = null;
    if (online) {
      notice("正在调用业务工具，核对关联记录与补供约束…");
      const res = await fetch("/api/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: q, state: p }),
      });
      const result = await res.json();
      if (!res.ok)
        throw Error(
          (result.error || "模型连接失败") +
            "。可通过“切换批次”和方案参数继续演示。",
        );
      if (version !== id) return;
      p = normalize(db, config, p, result.params);
      focus = result.focus;
      message =
        result.answer +
        "　工具：" +
        [...new Set(result.calls)].map((k) => names[k]).join(" → ");
    } else p = normalize(db, config, p, offlineParse(db, q, p));
    detail = null;
    time = minutes(db.now);
    refresh();
    if (mission.acceptQuestion(p, message)) return;
    const j = currentJudgment();
    notice(
      message ||
        "离线研判 · " +
          j.title +
          "。" +
          j.text +
          " " +
          results
            .map((r) => r.name + "按时补供 " + r.ontime + " 份")
            .join("，") +
          "。",
    );
    // Trace the actual priority-site ancestry, then reveal the full affected set.
    const chain = evidence(db, p.batch, focus || p.priority);
    let i = 0;
    setTime(begin);
    scene?.home(true);
    updateCameraButtons(true);
    story("园区俯视 · 定位批次 " + p.batch);
    const next = () => {
      if (i >= chain.length) {
        clearInterval(animation);
        animation = null;
        demoButton();
        setTime(minutes(db.now));
        detail = focus || p.priority;
        renderAside();
        scene?.home();
        story();
        return;
      }
      const r = chain[i++];
      updateCameraButtons();
      setTime(minutes(r.time));
      scene?.focus(r.node);
      story(r.time + " · " + r.title);
    };
    animation = setInterval(next, 1400);
    demoButton();
  } catch (err) {
    if (version === id) notice(err.message);
  } finally {
    $("run").disabled = false;
  }
}
$("command").onsubmit = (e) => {
  e.preventDefault();
  runQuestion();
};
$("mic").onclick = () => {
  if (recognition) {
    recognition.stop();
    return;
  }
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Rec) {
    notice(
      "当前浏览器未提供语音识别。可使用系统听写输入，或直接执行预置提问。",
    );
    return;
  }
  const rec = new Rec();
  recognition = rec;
  rec.lang = "zh-CN";
  rec.interimResults = false;
  rec.onstart = () => {
    $("mic").classList.add("mic-on");
    notice("正在听取调度问题…");
  };
  rec.onresult = (e) => {
    $("q").value = e.results[0][0].transcript;
    runQuestion();
  };
  rec.onerror = (e) =>
    notice("语音输入未完成（" + e.error + "）。可使用系统听写或执行文本指令。");
  rec.onend = () => {
    $("mic").classList.remove("mic-on");
    recognition = null;
  };
  try {
    rec.start();
  } catch {
    recognition = null;
    notice("无法启动麦克风，可直接执行文本指令。");
  }
};
function ensureScene() {
  if (scene) return scene;
  try {
    scene = createScene(
      $("stage"),
      layout,
      chooseNode,
      manual,
      vehicleManifest,
    );
    setTime(time);
  } catch (e) {
    console.error(e);
    notice("浏览器未能启用 WebGL，请在 Chrome 中启用图形加速后刷新。");
  }
  return scene;
}
const mission = createMission({
  db,
  layout,
  config,
  getParams: () => p,
  getScene: ensureScene,
  stopDesk() {
    manual();
    recognition?.abort();
    leavePreview();
    story();
  },
  cancelInput() {
    manual();
    recognition?.abort();
    notice("");
  },
  commit(parameters) {
    p = normalize(db, config, p, parameters);
    detail = null;
    selectedRecord = null;
    time = minutes(db.now);
    refresh();
  },
  onOpenDesk() {
    ensureScene();
    scene?.home();
    updateCameraButtons();
    scrollToView("work");
    $("field-launch").focus({ preventScroll: true });
  },
});
refresh();
stopReplay();
demoButton();
if (new URLSearchParams(location.search).has("desk")) ensureScene();
else mission.open();
if (
  location.protocol !== "file:" &&
  !document.querySelector('meta[name="yonglian-runtime"][content="standalone"]')
)
  fetch("/api/status")
    .then((r) => r.json())
    .then((s) => {
      online = s.online;
      modelName = s.model;
    })
    .catch(() => {});

const sections = ["work", "plans", "ledger"];
window.addEventListener(
  "scroll",
  () => {
    const section =
      sections
        .filter((id) => $(id).getBoundingClientRect().top < innerHeight * 0.35)
        .at(-1) || "work";
    document
      .querySelectorAll(".nav")
      .forEach((el) =>
        el.classList.toggle("active", el.dataset.jump === section),
      );
  },
  { passive: true },
);
