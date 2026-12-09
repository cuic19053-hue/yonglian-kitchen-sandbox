import { icon } from "./icons.js";
import { clock } from "./engine.js";
import { cutoff, stamp } from "./line-engine.js";
import {
  calculateBusiness,
  compareService,
  materials,
  newBudget,
  optimizeStaff,
  zones,
} from "./line-business.js";
import styles from "./line-dashboard.css?inline";

const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString("zh-CN", { maximumFractionDigits: 3 });
const cash = (n) =>
  (n < 0 ? "−¥" : "¥") +
  Math.abs(n).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const percent = (n, total) =>
  total ? ((100 * n) / total).toFixed(1) + "%" : "—";
function minute(t) {
  const value = 600 + t;
  return (
    (value >= 1440 ? "+" + Math.floor(value / 1440) + "天 " : "") +
    clock(value % 1440)
  );
}
const escape = (text) =>
  String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const boxes = (first, last) =>
  first === last
    ? "第 " + (first + 1) + " 箱"
    : "第 " + (first + 1) + "–" + (last + 1) + " 箱";
const tabs = [
  ["全局总览", "panels-top-left"],
  ["成本利润", "clipboard-list"],
  ["智能排班", "clock-3"],
  ["食材采购", "utensils"],
  ["车辆调度", "truck"],
  ["食安追溯", "file-check-2"],
];
const palette = [
  "#51e6c4",
  "#ae99ff",
  "#74b9ff",
  "#f8bd70",
  "#ed8d83",
  "#8295ad",
  "#dda358",
];
const go = (tab, label) =>
  `<button data-page="${tab}" class="biz-link">${label} ${icon("chevron-right")}</button>`;
const title = (name, action = "") =>
  `<div class="biz-title"><h3>${name}</h3>${action}</div>`;
const metrics = (items) =>
  `<div class="biz-metrics">${items
    .map(
      ([name, value, caption, color]) =>
        `<div><span>${name}</span><strong class="${color || ""}">${value}</strong><small>${caption}</small></div>`,
    )
    .join("")}</div>`;
const table = (
  headers,
  rows,
) => `<div class="biz-scroll"><table><thead><tr>${headers.map((h) => "<th>" + h + "</th>").join("")}</tr></thead>
 <tbody>${rows.map((cells) => "<tr>" + cells.map((c) => "<td>" + c + "</td>").join("") + "</tr>").join("")}</tbody></table></div>`;
function field(key, label, value, min, max, step = 1) {
  return `<label>${label}<input type="number" min="${min}" max="${max}" step="${step}" value="${value}" data-field="${key}"></label>`;
}
function costsChart(result) {
  let offset = 0;
  const stops = result.costs.map(({ amount }, i) => {
    const start = offset;
    offset += (100 * amount) / result.cost;
    return palette[i] + " " + start + "% " + offset + "%";
  });
  return `<div class="biz-cost">
    <div class="biz-donut" style="background:conic-gradient(${stops.join(",")})"><div><span>每份成本</span><b>${cash(result.cost / result.demand)}</b></div></div>
    <div class="biz-legend">${result.costs.map(({ name, amount }, i) => `<div><i style="background:${palette[i]}"></i>${name}<b>${cash(amount)}</b><span>${percent(amount, result.cost)}</span></div>`).join("")}</div>
  </div>`;
}
const shiftName = (plan) =>
  plan.opening === null
    ? "单台运行"
    : stamp(plan.opening).slice(0, 5) + " 加开";
const servicePage = tabs.length;
function serviceReview(comparison, choice, demand, cfg) {
  const { cases, best } = comparison;
  const current = cases[choice];
  const { last, held } = current;
  const diff = Math.round((current.cost - cases[0].cost) * 100) / 100;
  const deadline = minute(cfg.deadline);
  const extraServed = current.served - cases[0].served;
  const gap = last ? cfg.deadline - last.serve : 0;
  let status = "全部拦截";
  if (last)
    status =
      gap === 0
        ? "准点供餐"
        : (gap > 0 ? "提前 " : "晚 ") + Math.abs(gap) + " 分钟";
  const cards = cases
    .map((item, i) => {
      const onTime = item.served === demand;
      const flag = !item.allowed ? "人手不足" : item === best ? "推荐" : "";
      return `<button data-scenario="${i}" aria-pressed="${i === choice}">
      <span>${item.name} <em>${flag}</em></span>
      <small>${item.people} 人打包 · ${item.vehicles} 辆车</small>
      <strong class="${onTime ? "positive" : "warm"}">${fmt(item.served)} <small>份按时供餐</small></strong>
      <i><i style="width:${(100 * item.served) / demand}%;background:${onTime ? "var(--mint)" : "var(--warn)"}"></i></i>
      <small>11:00 前出库 ${fmt(item.dispatched)} 份</small>
    </button>`;
    })
    .join("");
  const timing = last
    ? [
        ["央厨发车", last.depart],
        ["到达" + zones[last.zone], last.arrival],
        ["完成分餐", last.serve],
      ]
        .map(
          ([label, t]) =>
            `<div><small>${label}</small><b>${minute(t)}</b></div>`,
        )
        .join(icon("arrow-right"))
    : "";
  return `<div class="pitch-heading">
    <h3>${fmt(demand)} 份午餐，${deadline} 能全部开餐吗？</h3>
    <span>${current.opening === null ? "单台运行" : shiftName(current)} · ${cfg.automatic ? "优化调度" : "顺序装车"}${held ? " · 已拦截 " + held + " 份" : ""}</span>
  </div>
  <div class="pitch-options" style="--cols:${cases.length}">${cards}</div>
  <div class="biz-split">
    <section>${title(last ? "最晚供餐点 · " + zones[last.zone] : "暂无发运任务", `<b class="${last && gap >= 0 ? "positive" : "warm"}">${status}</b>`)}
      <div class="pitch-route">${timing}</div>
      <p>${last ? last.vehicle + " 送达该点 " + fmt(last.quantity) + " 份，交接和分餐用时 " + (last.serve - last.arrival) + " 分钟。" : "先在食安追溯中核对拦截批次。"}</p>
    </section>
    <section>${title("与原方案相比")}
      <div class="pitch-change"><div><small>按时供餐变化</small><b>${extraServed > 0 ? "+" : ""}${fmt(extraServed)} 份</b></div>
      <div><small>预计总成本变化</small><b>${diff > 0 ? "+" : ""}${cash(diff)}</b></div></div>
      <p>本方案打包人工 ${cash(current.labor)}，配送 ${cash(current.freight)}。${current.allowed ? "" : "已超出可用的 " + cfg.staff + " 人。"}</p>
    </section>
  </div>
  <div class="pitch-bottom">
    <small>按时份数优先，同等履约下优先低成本。备用车按已到位估算，运费按趟次及行车时间计，临时调车费另计。</small>
    <button class="biz-primary" data-use-scenario ${current.allowed ? "" : "disabled"}>采用此方案，查看车次 ${icon("arrow-right")}</button>
  </div>`;
}

function overview(r, plan, cfg) {
  const held = r.demand - r.released;
  const progress = [
    ["按时出库", plan.onTime, "11:00 前完成复核", 2],
    ["可发运", r.released, held ? held + " 份暂缓配送" : "批次无模拟拦截", 5],
    ["按时供餐", r.delivery.onTime, minute(cfg.deadline) + " 前完成分餐", 4],
  ];
  return (
    metrics([
      [
        "午餐订单",
        fmt(r.demand) + " 份",
        r.lines.length + " 笔订单 · " + shiftName(plan),
      ],
      ["预计营收", cash(r.revenue), fmt(r.released) + " 份可发运"],
      ["预计总成本", cash(r.cost), "含配送 " + cash(r.delivery.fee)],
      [
        "预计经营利润",
        cash(r.profit),
        "税前利润率 " + percent(r.profit, r.revenue),
        r.profit < 0 ? "warm" : "positive",
      ],
    ]) +
    `<div class="biz-split">
  <section>${title("成本构成", go(1, "调整单价"))}${costsChart(r)}</section>
  <section>${title("履约预测", go(servicePage, "供餐推演"))}
   ${progress
     .map(
       ([
         name,
         count,
         note,
         tab,
       ]) => `<button class="biz-meter" data-page="${tab}"><span>${name}<small>${note}</small></span>
   <strong>${fmt(count)} 份</strong><b class="${count < r.demand ? "warm" : "positive"}">${percent(count, r.demand)}</b>
   <i><i style="width:${(100 * count) / r.demand}%;background:${count < r.demand ? "var(--warn)" : "var(--mint)"}"></i></i></button>`,
     )
     .join("")}
  </section>
 </div>
 <div class="biz-actions">
 ${[
   [
     2,
     "打包排班",
     r.team.people + " 人在岗 · " + stamp(plan.finish) + " 完工",
     plan.onTime < r.demand ? "查看增员方案" : "核对人工成本",
   ],
   [
     3,
     "食材缺口",
     r.shortages + " 项待补采 · " + cash(r.purchase),
     "核对采购单",
   ],
   [
     4,
     "配送调度",
     r.delivery.trips.length +
       " 趟车 · " +
       fmt(r.released - r.delivery.onTime) +
       " 份延迟供餐",
     "查看行车顺序",
   ],
   [
     5,
     "批次追溯",
     r.batches.length + " 个原料批次 · " + held + " 份拦截",
     "追踪影响范围",
   ],
 ]
   .map(
     ([tab, label, value, button]) =>
       `<button data-page="${tab}"><span>${icon(tabs[tab][1])}${label}</span><b>${value}</b><small>${button} ${icon("arrow-right")}</small></button>`,
   )
   .join("")}
 </div>`
  );
}

function finance(r, cfg) {
  return (
    metrics([
      ["订单餐价", cash(cfg.price), "按可发运份数计收入"],
      ["每份成本", cash(r.cost / r.demand), "全部投产份数分摊"],
      ["每份利润", cash(r.profit / r.demand), "含拦截损失"],
      [
        "预计经营利润",
        cash(r.profit),
        "税前 · " + percent(r.profit, r.revenue),
        r.profit < 0 ? "warm" : "positive",
      ],
    ]) +
    `<div class="biz-split"><section>${title("全班成本", go(3, "食材明细"))}${costsChart(r)}</section>
 <section>${title("午餐损益")}
 ${table(
   ["项目", "计量依据", "金额"],
   [
     ["预计收入", fmt(r.released) + " 份", cash(r.revenue)],
     ["减去总成本", fmt(r.demand) + " 份", cash(r.cost)],
     ["预计利润", "税前", cash(r.profit)],
     [
       "保本餐价",
       "每份可发运餐",
       r.released
         ? "¥" + (Math.ceil((r.cost * 100) / r.released) / 100).toFixed(2)
         : "—",
     ],
   ],
 )}
 <p>按全部可发运餐份结算，迟到扣款与税费另计。食材按实际耗用估价，采购款单列。</p></section></div>`
  );
}
function shifts(r, plan, choices, cfg, settings) {
  const best = choices[0];
  const names = ["备料", "烹饪", "打包", "出库复核"];
  const scale = Math.max(cutoff, plan.finish) * 1.06;
  const bars = plan.events
    .map((jobs, i) => {
      const first = jobs[0].start,
        last = jobs.at(-1).end;
      return `<div class="biz-gantt"><span>${names[i]}</span><div><i style="left:${(100 * first) / scale}%;width:${(100 * (last - first)) / scale}%"></i><em style="left:${(100 * cutoff) / scale}%"></em></div><b>${stamp(last)}</b></div>`;
    })
    .join("");
  return `<div class="biz-split"><section>${title("当前工序 · 10:00 开始", "<small>橙线为 11:00 截止</small>")}${bars}
 <p>${settings.workers} 人 / 台 · ${shiftName(plan)} · 打包至 ${stamp(r.team.packed)} · 人工 ${cash(r.team.total)}${r.team.people > cfg.staff ? " · 当前排班超出可用人数" : ""}</p></section>
 <section class="biz-recommend">${title("推荐排班", best.workers === settings.workers && best.opening === plan.opening ? "<small>已应用</small>" : '<button data-apply="0" class="biz-primary">采用推荐</button>')}
 <h4>${best.workers} 人 / 台　${shiftName(best)}</h4>
 <p>${best.people} 人值班，${stamp(best.finish)} 完工。预计按时 ${fmt(best.onTime)} 份，人工 ${cash(best.total)}。</p>
 <p>与当前相比，按时出库 ${best.onTime - plan.onTime >= 0 ? "+" : ""}${best.onTime - plan.onTime} 份，人工${best.total >= r.team.total ? "增加" : "减少"} ${cash(Math.abs(best.total - r.team.total))}。</p></section></div>
 <section>${title("各人数下的优选排班", "<small>先比按时份数，再比人工和完工时间</small>")}
 ${table(
   [
     "每台人数",
     "开台安排",
     "峰值人数",
     "打包节拍",
     "按时出库",
     "完工",
     "人工",
     "应用到产线",
   ],
   choices.map((c, i) => {
     const active =
       c.workers === settings.workers && c.opening === plan.opening;
     return [
       c.workers + " 人",
       shiftName(c),
       c.people + " 人",
       c.seconds + " 秒",
       fmt(c.onTime) + " 份",
       stamp(c.finish),
       cash(c.total),
       i === 0
         ? '<b class="positive">' + (active ? "已应用" : "推荐") + "</b>"
         : `<button data-apply="${i}" class="biz-primary" ${active ? "disabled" : ""}>${active ? "已应用" : "采用"}</button>`,
     ];
   }),
 )}
 <p>每台最多 4 人，双台采用相同配置。首台从 10:00 计至打包结束，第二台从加开计起。每人每 10 分钟 ¥${settings.rate}，不足一档按一档计。</p></section>`;
}
function purchases(r) {
  return (
    metrics([
      ["计划餐量", fmt(r.demand) + " 份", "标准鸡肉时蔬餐"],
      ["耗用成本", cash(r.costs[0].amount), "含库存领用"],
      ["待采购", r.shortages + " 项", "缺口按克向上取整"],
      ["预计采购款", cash(r.purchase), "按当前采购单价", "positive"],
    ]) +
    `<section>${title("采购清单", go(5, "查看原料批次"))}${table(
      ["食材", "毛需求 kg", "可用库存 kg", "建议补采 kg", "采购款", "耗用成本"],
      r.food.map((item) => [
        item.name,
        fmt(item.need),
        fmt(item.stock),
        `<b class="${item.buy ? "warm" : "positive"}">${fmt(item.buy)}</b>`,
        cash(item.spend),
        cash(item.cost),
      ]),
    )}
 <p>毛需求按每份净用量 × 订单份数 ÷（1 − 损耗率）计算。先领库存，差额补采。推演假设开工前补齐。</p></section>`
  );
}

function dispatch(r, cfg) {
  const d = r.delivery;
  const queue = d.trips
    .map(
      (trip) => `<div class="biz-trip">
 <div><b>${trip.vehicle} · 第 ${trip.number} 趟</b><small>${trip.quantity} / ${cfg.capacity} 份 · ${cash(trip.fee)}</small></div>
 <div class="biz-stops"><div><strong>央厨发车</strong><span>${minute(trip.depart)}</span></div>
 ${trip.stops.map((stop) => `${icon("arrow-right")}<div><strong>${zones[stop.zone]} · ${stop.quantity} 份</strong><span>${minute(stop.arrival)} 到达 · <b class="${stop.serve > cfg.deadline ? "warm" : "positive"}">${minute(stop.serve)} 供餐</b></span></div>`).join("")}
 ${icon("arrow-right")}<div><strong>返厨</strong><span>${minute(trip.returnAt)}</span></div></div>
 <details><summary>查看装车单</summary>${trip.stops.flatMap((s) => s.parts.map((p) => `<button class="biz-link" data-order="${p.order.start}">${escape(p.order.id)} · ${escape(p.order.customer)} · ${p.quantity} 份 · ${boxes(p.first, p.last)} ${icon("chevron-right")}</button>`)).join("")}</details></div>`,
    )
    .join("");
  return (
    metrics([
      [
        "装载餐量",
        fmt(r.released) + " 份",
        fmt(r.demand - r.released) + " 份拦截",
      ],
      [
        "预计按时供餐",
        fmt(d.onTime) + " 份",
        minute(cfg.deadline) + " 前完成分餐",
      ],
      ["运输成本", cash(d.fee), d.drive + " 分钟往返行车"],
      [
        "优化后新增按时供餐",
        fmt(d.best.onTime - d.baseline.onTime) + " 份",
        "运费" +
          (d.best.fee === d.baseline.fee
            ? "相同"
            : (d.best.fee > d.baseline.fee ? "增加 " : "节省 ") +
              cash(Math.abs(d.best.fee - d.baseline.fee))),
        "positive",
      ],
    ]) +
    `<section>${title("车次与交接计划", `<div class="biz-toggle"><button data-mode="fifo" aria-pressed="${!cfg.automatic}">顺序装车</button><button data-mode="best" aria-pressed="${cfg.automatic}">优化调度</button></div>`)}
 <button class="biz-primary" data-delivery>${icon("truck")} 配送追踪</button>
 <p>${cfg.vehicles} 台车 · ${d.trips.length} 趟 · 返厨后可再发车。比较顺序装车、片区合单和分区直送，先保按时份数，再比费用与行车时长。</p>
 ${queue || "<p>当前所有订单已拦截，暂无可发运餐份。</p>"}
 <p>采用模拟片区行程，每区集中交接后分餐。无片区的订单依次分到东、中、西区。每趟费用含固定费与往返行车费。</p></section>`
  );
}
function tracking(r, plan, selection, holds, receipts) {
  const lot = r.batches.find((l) => l.code === selection.lot);
  const matches = lot
    ? r.lines.filter((line) => line.lots.includes(lot))
    : r.lines;
  const order = matches.find((line) => line.id === selection.id) ?? matches[0];
  selection.id = order.id;
  selection.lot = lot?.code || "";
  const affected = matches.reduce((n, line) => n + line.quantity, 0);
  const first = plan.events[0][order.first].start;
  const packed = plan.events[2][order.last].end;
  const finished = plan.events[3][order.last].end;
  const shipmentRows = order.shipments.map((s, i) => {
    const key = order.id + "|" + i;
    const received = receipts.has(key);
    const receipt = receipts.get(key);
    return [
      s.vehicle + " · 趟 " + s.trip,
      s.quantity + " 份",
      minute(s.depart),
      minute(s.arrival),
      minute(s.serve),
      `<button data-receive="${i}" class="biz-link" aria-pressed="${received}">${receipt ? escape(receipt) + " · 撤销" : received ? "已模拟签收 · 撤销" : "登记模拟签收"}</button>`,
    ];
  });
  return `<div class="biz-search">
 <label>原料批次<select id="biz-lot"><option value="">全部原料</option>
 ${r.batches.map((l) => `<option value="${l.code}" ${lot === l ? "selected" : ""}>${holds.has(l.code) ? "拦截 · " : ""}${l.code}　${l.name} · ${l.type}</option>`).join("")}</select></label>
 <label>关联订单 · ${matches.length} 笔<select id="biz-order">${matches.map((line) => `<option value="${line.start}" ${line === order ? "selected" : ""}>${escape(line.id)}　${escape(line.customer)} · ${line.quantity} 份</option>`).join("")}</select></label>
 <button class="biz-primary" data-hold ${lot ? "" : "disabled"}>${lot && holds.has(lot.code) ? "解除模拟拦截" : "模拟批次拦截"}</button>
 </div>
 ${lot ? `<div class="biz-alert">${lot.name} · ${lot.supplier} · ${fmt(lot.kg)} kg · ${boxes(lot.first, lot.last)}　关联 ${matches.length} 笔订单，共 ${fmt(affected)} 份。${holds.has(lot.code) ? "已整单暂停发运。" : "拦截会同步重排车辆、重算营收。"}</div>` : ""}
 <div class="biz-split">
 <section>${title("来源 · 本单涉及的原料批次")}
 ${order.lots.map((l) => `<button class="biz-batch" data-lot="${l.code}" aria-pressed="${lot === l}"><b>${l.name}</b><span>${l.code} · ${l.supplier}</span><small class="${holds.has(l.code) ? "warm" : ""}">${holds.has(l.code) ? "已拦截" : l.type}</small></button>`).join("")}</section>
 <section>${title("去向 · " + escape(order.customer), `<b class="${order.held ? "warm" : "positive"}">${order.held ? "拦截中" : "计划发运"}</b>`)}
 <p>${escape(order.id)} · ${zones[order.zone]} · ${order.quantity} 份 · ${boxes(order.first, order.last)}</p>
 <div class="biz-track">${[
   ["首箱备料", first],
   ["末箱打包", packed],
   ["末箱出库", finished],
 ]
   .map(([label, t]) => `<div><span>${label}</span><b>${stamp(t)}</b></div>`)
   .join("")}</div>
 <button class="biz-primary" data-replay="${order.last}">${icon("play")} 三维追踪本单末箱</button>
 <p>库存优先分配，共用一箱的订单一并追溯。原料批号、交接记录仅用于本轮模拟。</p></section></div>
 <section>${title("配送与签收", go(4, "查看车辆"))}${order.held ? "<p>本单已拦截，暂停发运和签收。已投入的生产成本照计。</p>" : table(["计划车辆", "数量", "计划发车", "预计到达", "预计供餐", "模拟回单"], shipmentRows)}
 <p>每次变更发运计划或导入新一批订单时，重新开始签收演练。</p></section>`;
}

const budgetRanges = {
  price: [0, 1000, 0.01], box: [0, 100, 0.01], utilities: [0, 100, 0.01],
  overhead: [0, 1000000, 0.01], staff: [1, 8], vehicles: [1, 8],
  capacity: [50, 2000], traffic: [50, 250], deadline: [0, 300],
  tripFee: [0, 5000, 0.01], minuteFee: [0, 100, 0.01],
};
const ingredientRanges = {
  grams: [1, 1000], loss: [0, 90], stock: [0, 50000, 0.001], price: [0, 1000, 0.01],
};

function restoreBudget(saved) {
  const budget = newBudget();
  function copyNumbers(target, source, ranges) {
    for (const [key, [min, max, step = 1]] of Object.entries(ranges)) {
      const value = source?.[key];
      if (value === undefined) continue;
      if (!Number.isFinite(value) || value < min || value > max || (step === 1 && !Number.isInteger(value)))
        throw Error("驾驶舱记录的数值无效");
      target[key] = value;
    }
  }
  copyNumbers(budget, saved, budgetRanges);
  budget.ingredients.forEach((item, i) => copyNumbers(item, saved?.ingredients?.[i], ingredientRanges));
  if (typeof saved?.automatic === "boolean") budget.automatic = saved.automatic;
  if (saved?.reservations) budget.reservations = saved.reservations.map(({ vehicle, fee }) => {
    if (!Number.isInteger(vehicle) || vehicle < 1 || vehicle > 8 || !Number.isFinite(fee) || fee < 0)
      throw Error("驾驶舱记录的调车费用无效");
    return { vehicle, fee };
  });
  return budget;
}

function controls(page, cfg) {
  const input = (key, label) => field(key, label, cfg[key], ...budgetRanges[key]);
  let body = "";
  if (page === 1)
    body =
      input("price", "餐价 · 元/份") +
      input("box", "包材 · 元/份") +
      input("utilities", "水电燃气 · 元/份") +
      input("overhead", "其他人工及固定分摊 · 元");
  if (page === 2)
    body =
      input("staff", "可用打包人数") +
      "<small>每台 1–4 人，比较单台与 60 个整分钟加开方案。</small>" +
      `<button class="biz-link" data-edit>调整打包效率与人工单价 ${icon("chevron-right")}</button>`;
  if (page === 3) {
    const cells = cfg.ingredients.map((item, i) => [
      item.name,
      ...Object.entries(ingredientRanges).map(([key, range]) =>
        field(i + "." + key, "", item[key], ...range).replace(
          "<input",
          '<input aria-label="' +
            item.name +
            { grams: "净克数", loss: "损耗率", stock: "库存", price: "单价" }[
              key
            ] +
            '"',
        ),
      ),
    ]);
    return `<section class="biz-recipe">${title("每份配方与库存")}${table(["食材", "净用量 g", "损耗 %", "库存 kg", "单价 元/kg"], cells)}</section>`;
  }
  if (page === 4)
    body =
      input("vehicles", "可用车辆") +
      input("capacity", "每车限载 · 份") +
      input("traffic", "行车耗时 %") +
      `<label>供餐截止<input type="time" data-field="deadline" min="10:00" max="15:00" value="${minute(cfg.deadline)}"></label>` +
      input("tripFee", "固定费 · 元/趟") +
      input("minuteFee", "行车费 · 元/分钟");
  return body ? `<div class="biz-fields">${body}</div>` : "";
}

function download(page, r, choices, plan, receipts, holds, comparison) {
  let rows;
  if (page === servicePage) {
    rows = [
      [
        "方案",
        "加台时刻",
        "打包人数",
        "车辆数",
        "按时出库",
        "按时供餐",
        "最晚供餐",
        "拦截份数",
        "打包人工",
        "运费",
        "预计总成本",
        "人手充足",
      ],
      ...comparison.cases.map((c) => [
        c.name,
        shiftName(c),
        c.people,
        c.vehicles,
        c.dispatched,
        c.served,
        c.last ? minute(c.last.serve) : "无发运",
        c.held,
        c.labor,
        c.freight,
        c.cost,
        c.allowed ? "是" : "否",
      ]),
    ];
  } else if (page === 2)
    rows = [
      ["每台人数", "开台安排", "峰值人数", "按时出库", "完工", "人工元"],
      ...choices.map((c) => [
        c.workers,
        shiftName(c),
        c.people,
        c.onTime,
        stamp(c.finish),
        c.total,
      ]),
    ];
  else if (page === 3)
    rows = [
      [
        "食材",
        "净用量g",
        "损耗%",
        "毛需求kg",
        "库存kg",
        "补采kg",
        "单价元/kg",
        "采购款元",
      ],
      ...r.food.map((f) => [
        f.name,
        f.grams,
        f.loss,
        f.need,
        f.stock,
        f.buy,
        f.price,
        f.spend,
      ]),
    ];
  else if (page === 4 || page === 5) {
    rows = [
      [
        "订单号",
        "客户",
        "片区",
        "原料批次",
        "拦截批次",
        "餐箱",
        "份数",
        "出库完成",
        "车次",
        "车辆",
        "发车",
        "预计到达",
        "预计供餐",
        "模拟签收",
      ],
    ];
    for (const line of r.lines) {
      const batches = line.lots.map((l) => l.code + " " + l.name);
      const blocked = line.lots
        .filter((l) => holds.has(l.code))
        .map((l) => l.code);
      const prefix = [
        line.id,
        line.customer,
        zones[line.zone],
        batches.join(" / "),
        blocked.join(" / "),
      ];
      if (line.held)
        rows.push([
          ...prefix,
          boxes(line.first, line.last),
          line.quantity,
          stamp(plan.events[3][line.last].end),
          "已拦截",
        ]);
      line.shipments.forEach((s, i) =>
        rows.push([
          ...prefix,
          boxes(s.first, s.last),
          s.quantity,
          stamp(plan.events[3][s.last].end),
          s.trip,
          s.vehicle,
          minute(s.depart),
          minute(s.arrival),
          minute(s.serve),
          receipts.get(line.id + "|" + i) ??
            (receipts.has(line.id + "|" + i) ? "已模拟签收" : "待签收"),
        ]),
      );
    }
  } else
    rows = [
      ["指标", "当班预测"],
      ["订单份数", r.demand],
      ["按时出库", plan.onTime],
      ["按时供餐", r.delivery.onTime],
      ["预计营收", r.revenue],
      ...r.costs.map((c) => [c.name, c.amount]),
      ["总成本", r.cost],
      ["单餐成本", (r.cost / r.demand).toFixed(2)],
      ["预计经营利润", r.profit],
    ];
  const cell = (value) => {
    let text = String(value);
    if (typeof value === "string" && /^[\s]*[=+@-]/.test(text))
      text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  const blob = new Blob(
    ["\uFEFF", rows.map((row) => row.map(cell).join(",")).join("\r\n")],
    { type: "text/csv;charset=utf-8" },
  );
  const link = document.createElement("a");
  link.download =
    "永联午餐-" +
    (page === servicePage ? "供餐决策" : tabs[page][0]) +
    "-推演.csv";
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export { fmt, cash, minute, escape, boxes, percent };

export function createDashboard({ read, adopt, replay, edit, toggleFeed, changed = () => {} }) {
  const sheet = document.createElement("style");
  sheet.textContent = styles;
  document.head.append(sheet);
  const dialog = $("business"),
    view = $("biz-view");
  let cfg = newBudget(),
    page = 0,
    result,
    choices,
    comparison,
    scenario = 0;
  const selection = { id: "", lot: "" };
  let receipts = new Map(),
    holds = new Set();
  // A fleet handoff can sign several shipments in one click. Capture the
  // completed handoff (or resource adoption) alongside its final line plan.
  let pendingChange;
  function notify(label) {
    if (!pendingChange) queueMicrotask(() => {
      const reason = pendingChange;
      pendingChange = undefined;
      if (reason) changed(reason);
    });
    pendingChange = label;
  }
  function setHold(code, active) {
    if (holds.has(code) === active) return;
    if (active) holds.add(code);
    else holds.delete(code);
    receipts.clear();
    notify(active ? "拦截原料批次 · " + code : "解除批次拦截 · " + code);
  }
  $("biz-nav").innerHTML = tabs
    .map(
      ([label, symbol], i) =>
        `<button data-page="${i}">${icon(symbol)} ${label}</button>`,
    )
    .join("");
  function render() {
    const { plan, plans, settings, orders, label, feedControl } = read();
    $("biz-feed").hidden = !feedControl || page === servicePage;
    $("biz-feed").textContent = feedControl;
    result = calculateBusiness(plan, settings, orders, cfg, holds);
    $("biz-source").textContent =
      page === servicePage
        ? "永联实业专场 · " +
          (label === "文件订单" ? "文件订单" : "模拟订单") +
          " · 本轮数据已定格"
        : label + " · " + fmt(result.demand) + " 份午餐 · 经营与交接为模拟推演";
    const output = $("biz-output");
    switch (page) {
      case servicePage:
        comparison = compareService(plans, settings, orders, cfg, holds);
        scenario = plan.extra ? 1 : 0;
        output.innerHTML = serviceReview(
          comparison,
          scenario,
          plan.demand,
          cfg,
        );
        break;
      case 0:
        output.innerHTML = overview(result, plan, cfg);
        break;
      case 1:
        output.innerHTML = finance(result, cfg);
        break;
      case 2:
        choices = optimizeStaff(plan.demand, settings, cfg.staff);
        output.innerHTML = shifts(result, plan, choices, cfg, settings);
        break;
      case 3:
        output.innerHTML = purchases(result);
        break;
      case 4:
        output.innerHTML = dispatch(result, cfg);
        break;
      case 5:
        output.innerHTML = tracking(result, plan, selection, holds, receipts);
        break;
    }
  }
  function navigate(index) {
    page = index;
    Array.from($("biz-nav").children).forEach((button, i) =>
      button.setAttribute("aria-pressed", i === page),
    );
    view.innerHTML = controls(page, cfg) + '<div id="biz-output"></div>';
    view.scrollTop = 0;
    render();
  }
  view.addEventListener("input", (event) => {
    const input = event.target;
    if (!input.dataset.field || !input.value || !input.validity.valid) return;
    const [key, attr] = input.dataset.field.split(".");
    const value =
      input.type === "time"
        ? input.valueAsNumber / 60000 - 600
        : input.valueAsNumber;
    if (attr) cfg.ingredients[key][attr] = value;
    else cfg[key] = value;
    if (key === "vehicles" && cfg.reservations) {
      cfg.reservations = cfg.reservations.filter((r) => r.vehicle <= value);
    }
    if (page === 4 || page === 3) receipts.clear();
    notify("调整" + tabs[page][0] + "参数");
    render();
  });
  view.addEventListener("focusout", (event) => {
    const input = event.target;
    if (!input.dataset.field || (input.value && input.validity.valid)) return;
    const [key, attr] = input.dataset.field.split(".");
    const value = attr ? cfg.ingredients[key][attr] : cfg[key];
    input.value = input.type === "time" ? minute(value) : value;
  });
  view.addEventListener("change", (event) => {
    if (event.target.id === "biz-lot") selection.lot = event.target.value;
    else if (event.target.id === "biz-order")
      selection.id = result.lines.find(
        (l) => l.start === Number(event.target.value),
      ).id;
    else return;
    render();
  });
  dialog.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    const data = button.dataset;
    if (data.page !== undefined) return navigate(Number(data.page));
    if (data.scenario !== undefined) {
      scenario = Number(data.scenario);
      $("biz-output").innerHTML = serviceReview(
        comparison,
        scenario,
        result.demand,
        cfg,
      );
      view
        .querySelector('[data-scenario="' + scenario + '"]')
        .focus({ preventScroll: true });
      return;
    }
    if (data.useScenario !== undefined) {
      const choice = comparison.cases[scenario];
      if (!choice.allowed) return;
      cfg.vehicles = choice.vehicles;
      adopt({ workers: read().settings.workers, opening: choice.opening });
      notify("采用供餐与车辆方案");
      return navigate(4);
    }
    if (data.edit !== undefined) {
      dialog.close();
      edit();
      return;
    }
    if (data.delivery !== undefined) {
      dialog.close();
      $("fleet-open").click();
      return;
    }
    if (data.replay !== undefined) {
      dialog.close();
      replay(Number(data.replay));
      return;
    }
    if (data.order !== undefined) {
      selection.lot = "";
      selection.id = result.lines.find(
        (line) => line.start === Number(data.order),
      ).id;
      return navigate(5);
    }
    if (data.apply !== undefined) {
      adopt(choices[data.apply]);
      notify("采用打包排班");
      return;
    } else if (data.mode) {
      if (cfg.automatic === (data.mode === "best")) return;
      cfg.automatic = data.mode === "best";
      receipts.clear();
      notify("切换车辆调度方式");
    } else if (data.lot) selection.lot = data.lot;
    else if (data.hold !== undefined && selection.lot) {
      setHold(selection.lot, !holds.has(selection.lot));
    } else if (data.receive !== undefined) {
      const id = selection.id + "|" + data.receive;
      if (receipts.has(id)) receipts.delete(id);
      else receipts.set(id, null);
      notify((receipts.has(id) ? "登记订单签收 · " : "撤销订单签收 · ") + selection.id);
    } else return;
    render();
  });
  $("biz-feed").onclick = () => {
    toggleFeed();
    render();
  };
  $("biz-export").onclick = () =>
    download(page, result, choices, read().plan, receipts, holds, comparison);
  $("biz-close").onclick = () => dialog.close();
  return {
    saveReceipt(order, number, vehicle, signed) {
      const index = order.shipments.findIndex(
        (shipment) => shipment.trip === number,
      );
      if (index < 0) return;
      const key = order.id + "|" + index;
      const receipt = vehicle + " " + minute(signed) + " 已模拟签收";
      if (receipts.get(key) === receipt) return;
      receipts.set(key, receipt);
      notify("登记配送签收 · " + vehicle);
    },
    setResources({ staff, vehicles, reservations }) {
      Object.assign(cfg, { staff, vehicles, reservations: structuredClone(reservations) });
      notify("调整排班与车辆资源");
    },
    setHold,
    receipt(order, index) {
      const key = order.id + "|" + index;
      return receipts.has(key) ? (receipts.get(key) ?? "已模拟签收") : "待签收";
    },
    snapshotRecord() {
      return { cfg: structuredClone(cfg), holds: [...holds], receipts: [...receipts] };
    },
    restore(record) {
      cfg = restoreBudget(record?.cfg);
      holds = new Set(record?.holds ?? []);
      receipts = new Map(record?.receipts ?? []);
      pendingChange = undefined;
      selection.id = selection.lot = "";
      if (dialog.open) navigate(page);
    },
    snapshot() {
      const { plan, settings, label, orders } = read();
      const activeHolds = new Set();
      if (holds.size) {
        for (const item of materials(plan.demand, cfg.ingredients)) {
          for (const batch of item.batches)
            if (holds.has(batch.code)) activeHolds.add(batch.code);
        }
      }
      return {
        plan,
        settings,
        label,
        orders,
        cfg: structuredClone(cfg),
        holds: activeHolds,
      };
    },
    get reviewing() {
      return dialog.open && page === servicePage;
    },
    page(index) {
      dialog.showModal();
      navigate(index);
    },
    open(review = false) {
      dialog.showModal();
      navigate(review ? servicePage : 0);
    },
    refresh() {
      receipts.clear();
      if (dialog.open) render();
    },
    reset() {
      cfg = newBudget();
      holds.clear();
      receipts.clear();
      selection.lot = "";
      selection.id = "";
    },
  };
}
