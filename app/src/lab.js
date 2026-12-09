import data from "../data/lab.json";
import { scheduleSteel, shiftPower, recoverBoxes } from "./lab-engine.js";

const el = (id) => document.getElementById(id);
const time = (m) =>
  [Math.floor(m / 60), m % 60].map((n) => String(n).padStart(2, "0")).join(":");
const yuan = (n) => Number(n.toFixed(2)).toLocaleString("zh-CN");
const topics = {
  steel: {
    tab: "钢材精整",
    icon: "▤",
    role: "制造 · 计划员",
    title: "急单插进哪一班？",
    question:
      "早班已排三张工单，客户又加了一单宽幅卷。调换顺序后，急单和原单能一起守约吗？",
    controls: [
      ["急单重量", 10, 100, 5, 30, (n) => n + " 吨"],
      ["急单交期", 535, 625, 5, 570, time],
    ],
    challenge: "试试 80 吨急单",
    shock: [80, 570],
    modes: ["原序追加", "重排工单"],
    chart: "单线精整排程",
    origin:
      "生益电子《工艺评检优化平台》以工艺规则识别工单优化空间。这里把这一思路用于钢材精整插单。",
    rules:
      "模拟一条精整线，08:00 可开工。按每分钟 1 吨加工，切换幅宽耗时 12 分钟，工单不可拆分。重排会枚举 24 种顺序，依次优先减少逾期单数、逾期总分钟和换型时间。",
    solve: scheduleSteel,
  },
  power: {
    tab: "园区用电",
    icon: "ϟ",
    role: "能源 · 值班员",
    title: "叉车几点开始充电？",
    question:
      "电动叉车需要连续充电两小时。挪动充电窗口，能否避开园区负荷高峰，并在出车前充满？",
    controls: [
      ["负荷上限", 400, 600, 5, 500, (n) => n + " kW"],
      ["最晚充完", 12, 16, 1, 16, (n) => time(n * 60)],
    ],
    challenge: "试试中午出车",
    shock: [500, 12],
    modes: ["原定充电", "错峰充电"],
    chart: "逐时负荷曲线",
    origin:
      "珠海万达商管《能耗数智员工易控 ECO》结合用电与环境数据定位异常。这里借鉴分时分析，把可调负荷改为园区叉车充电。",
    rules:
      "08:00–16:00 每小时一个时段，基础负荷取模拟电表读数。叉车连续两小时按 80 kW 充电。枚举合规的开始时间，优先减少超限电量，再比较充电电费和峰值。电费仅计叉车。",
    solve: shiftPower,
  },
  returns: {
    tab: "配送回收",
    icon: "⇄",
    role: "团餐 · 配送调度",
    title: "空箱先去哪家收？",
    question:
      "三个供餐点的空箱要赶同一批清洗。车只能跑一趟，先去最近的点，还是先去箱子最多的点？",
    controls: [
      ["车载容量", 40, 150, 5, 110, (n) => n + " 箱"],
      ["清洗收货截止", 810, 870, 5, 835, time],
    ],
    challenge: "试试提前收货截止",
    shock: [110, 820],
    modes: ["固定巡回", "择点回收"],
    chart: "收箱与返仓顺序",
    origin:
      "恒安集团的 AI 逆向物流案例衔接快递、仓库与退单进度。这里将退单跟踪改编为团餐空箱回收和清洗交接。",
    rules:
      "13:00 从清洗中心出发。到点后等空箱备好，交接 3 分钟，每分钟装 8 箱，每站尽量装满。整车返仓才计入本批清洗。择点方案枚举点位与顺序，优先按时箱数，再比较行驶和返仓时间。",
    solve: recoverBoxes,
  },
};
const params = Object.fromEntries(
  Object.entries(topics).map(([id, t]) => [id, t.controls.map((c) => c[4])]),
);
const requested = new URLSearchParams(location.search).get("topic");
let id = Object.hasOwn(topics, requested) ? requested : "steel",
  strategy = 1;
if (location.protocol === "file:")
  el("kitchen").href =
    "https://cuic19053-hue.github.io/yonglian-kitchen-sandbox/";

function table(headers, rows) {
  return (
    "<table><thead><tr>" +
    headers.map((h) => '<th scope="col">' + h + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .map(
        (r) =>
          "<tr>" +
          r
            .map((v, i) =>
              i === 0 ? '<th scope="row">' + v + "</th>" : "<td>" + v + "</td>",
            )
            .join("") +
          "</tr>",
      )
      .join("") +
    "</tbody></table>"
  );
}
function metric(label, value, unit) {
  return (
    "<div><small>" +
    label +
    "</small><strong>" +
    value +
    " <em>" +
    unit +
    "</em></strong></div>"
  );
}
function steel(plan, base) {
  const finish = plan.rows.at(-1).end;
  const segments = plan.rows
    .map(
      (r) =>
        (r.change
          ? '<i class="setup" title="换型 ' +
            r.change +
            ' 分钟" style="flex:' +
            r.change +
            '"></i>'
          : "") +
        '<div class="segment ' +
        (r.id === data.steel.rush.id ? "hot" : "") +
        '" style="flex:' +
        (r.end - r.start) +
        '"><b>' +
        r.id +
        "</b><small>" +
        r.tons +
        " t</small></div>",
    )
    .join("");
  const due = params.steel[1];
  el("chart").innerHTML =
    '<div class="plot-caption"><span>早班 · 精整线</span><span>斜纹为换型</span></div><div class="gantt">' +
    segments +
    '</div><div class="axis"><span>08:00</span><span>' +
    time(finish) +
    '</span></div><div class="due-line">急单交期 ' +
    time(due) +
    " <span> / </span> 急单完工 " +
    time(plan.rushEnd) +
    "</div>";
  el("metrics").innerHTML =
    metric("逾期工单", plan.lateCount, "单") +
    metric("合计逾期", plan.totalLate, "分钟") +
    metric("换型占用", plan.setup, "分钟");
  el("explain").textContent =
    (plan.rushEnd <= due
      ? "急单按时完工。"
      : "急单晚于交期 " + (plan.rushEnd - due) + " 分钟。") +
    (strategy
      ? "原序合计逾期 " +
        base.totalLate +
        " 分钟，重排后为 " +
        plan.totalLate +
        " 分钟。"
      : "急单在三张已排订单之后加工。");
  el("sheet").innerHTML = table(
    ["工单", "幅宽 / 重量", "加工时段", "承诺交期", "按期核对"],
    plan.rows.map((r) => [
      r.id + " · " + r.name,
      r.grade + " / " + r.tons + " 吨",
      time(r.start) + "–" + time(r.end),
      time(r.due),
      r.late ? "晚 " + r.late + " 分钟" : "按时",
    ]),
  );
}
function power(plan, base) {
  const [limit] = params.power,
    max = Math.max(limit, ...plan.rows.map((r) => r.total)) * 1.16;
  const bars = plan.rows
    .map(
      (r) =>
        '<div class="column"><div class="stack" style="height:' +
        (100 * r.total) / max +
        '%"><b>' +
        r.total +
        '</b><i style="flex:' +
        r.charge +
        '"></i><span style="flex:' +
        r.base +
        '"></span></div><small>' +
        r.hour +
        "时</small></div>",
    )
    .join("");
  el("chart").innerHTML =
    '<div class="plot-caption"><span>负荷 / kW</span><span>橙色为充电负荷</span></div><div class="power-plot">' +
    bars +
    '<div class="limit" style="bottom:' +
    (100 * limit) / max +
    '%" title="负荷上限 ' +
    limit +
    ' kW"></div></div><div class="due-line">充电 ' +
    time(plan.startHour * 60) +
    "–" +
    time(plan.endHour * 60) +
    " <span> / </span> 虚线为上限 " +
    limit +
    " kW</div>";
  el("metrics").innerHTML =
    metric("最高负荷", plan.peak, "kW") +
    metric("超限电量", plan.excess, "kWh") +
    metric("充电电费", yuan(plan.cost), "元");
  el("explain").textContent =
    (plan.excess
      ? "仍有 " + plan.excess + " kWh 超限电量。"
      : "各时段均在上限内。") +
    (strategy
      ? "与原定窗口相比，超限电量减少 " +
        (base.excess - plan.excess) +
        " kWh，充电电费" +
        (plan.cost > base.cost ? "增加 " : "减少 ") +
        yuan(Math.abs(base.cost - plan.cost)) +
        " 元。"
      : "原定从 10:00 开始充电。");
  el("sheet").innerHTML = table(
    ["时段", "基础负荷", "充电负荷", "电价 / kWh", "与上限比较"],
    plan.rows.map((r) => [
      time(r.hour * 60),
      r.base + " kW",
      r.charge + " kW",
      r.price.toFixed(2) + " 元",
      r.total > limit
        ? "超 " + (r.total - limit) + " kW"
        : "余 " + (limit - r.total) + " kW",
    ]),
  );
}
function returnsView(plan, base) {
  const cutoff = params.returns[1],
    total = data.returns.sites.reduce((a, s) => a + s.boxes, 0);
  const points = [
    ["中心出发", time(data.returns.start)],
    ...plan.rows.map((r) => [r.name, r.count + " 箱 · " + time(r.depart)]),
    ["返仓交接", time(plan.end)],
  ];
  el("chart").innerHTML =
    '<div class="plot-caption"><span>单车单趟 · 清洗中心</span><span>截止 ' +
    time(cutoff) +
    '</span></div><div class="route">' +
    (plan.rows.length
      ? points
          .map(
            ([a, b]) =>
              "<div><i></i><strong>" +
              a +
              "</strong><small>" +
              b +
              "</small></div>",
          )
          .join("")
      : "<strong>无按时可行班次 · 车辆待命</strong>") +
    "</div>";
  el("metrics").innerHTML =
    metric("按时进洗", plan.onTime, "箱") +
    metric("本批缺口", total - plan.onTime, "箱") +
    metric("在途时间", plan.transit, "分钟");
  el("explain").textContent =
    (plan.rows.length
      ? (plan.end <= cutoff ? "按时返仓，" : "超过清洗截止，") +
        "车上共 " +
        plan.load +
        " 箱。"
      : "可选线路均赶不上本批清洗。") +
    (strategy
      ? "与固定巡回相比，本批多收回 " + (plan.onTime - base.onTime) + " 箱。"
      : "车辆按学校、食堂、餐站的顺序取箱，装满即返仓。");
  el("sheet").innerHTML = table(
    ["交接点", "空箱备好", "可取", "抵达 / 离开", "实收"],
    data.returns.sites.map((s) => {
      const r = plan.rows.find((v) => v.id === s.id);
      return [
        s.name,
        time(s.ready),
        s.boxes + " 箱",
        r ? time(r.arrive) + " / " + time(r.depart) : "未到访",
        (r?.count || 0) + " 箱",
      ];
    }),
  );
}
function renderResult() {
  const topic = topics[id],
    plans = topic.solve(data[id], ...params[id]);
  topic.controls.forEach((c, i) => {
    el("v" + i).textContent = c[5](params[id][i]);
    el("p" + i).value = params[id][i];
  });
  el("strategies")
    .querySelectorAll("button")
    .forEach((b, i) => b.setAttribute("aria-pressed", i === strategy));
  ({ steel, power, returns: returnsView })[id](plans[strategy], plans[0]);
}
function renderTopic() {
  const t = topics[id];
  el("topics")
    .querySelectorAll("button")
    .forEach((b) => b.setAttribute("aria-pressed", b.dataset.id === id));
  for (const [target, key] of [
    ["role", "role"],
    ["title", "title"],
    ["question", "question"],
    ["chart-title", "chart"],
    ["origin", "origin"],
    ["rules", "rules"],
    ["challenge", "challenge"],
  ])
    el(target).textContent = t[key];
  el("controls").innerHTML = t.controls
    .map(
      ([label, min, max, step, initial, format], i) =>
        '<div class="control"><label for="p' +
        i +
        '">' +
        label +
        ' <output id="v' +
        i +
        '" for="p' +
        i +
        '"></output></label><input id="p' +
        i +
        '" type="range" min="' +
        min +
        '" max="' +
        max +
        '" step="' +
        step +
        '" data-i="' +
        i +
        '"><div class="axis"><span>' +
        format(min) +
        "</span><span>" +
        format(max) +
        "</span></div></div>",
    )
    .join("");
  el("strategies").innerHTML = t.modes
    .map((m, i) => '<button data-i="' + i + '">' + m + "</button>")
    .join("");
  renderResult();
}
el("topics").innerHTML = Object.entries(topics)
  .map(
    ([key, t]) =>
      '<button data-id="' +
      key +
      '"><span aria-hidden="true">' +
      t.icon +
      "</span>" +
      t.tab +
      "</button>",
  )
  .join("");
el("topics").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  id = b.dataset.id;
  strategy = 1;
  const url = new URL(location.href);
  url.searchParams.set("topic", id);
  if (location.protocol !== "file:") history.replaceState(null, "", url);
  renderTopic();
};
el("controls").oninput = (e) => {
  params[id][Number(e.target.dataset.i)] = Number(e.target.value);
  renderResult();
};
el("strategies").onclick = (e) => {
  const b = e.target.closest("button");
  if (b) {
    strategy = Number(b.dataset.i);
    renderResult();
  }
};
el("reset").onclick = () => {
  params[id] = topics[id].controls.map((c) => c[4]);
  strategy = 1;
  renderResult();
};
el("challenge").onclick = () => {
  params[id] = [...topics[id].shock];
  strategy = 1;
  renderResult();
};
renderTopic();
