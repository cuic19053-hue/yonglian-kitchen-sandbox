import { insights, recap, riskSummary } from "./line-insights.js";
import { interpretTurn } from "./line-turns.js";
import { planningDefaults, batchList } from "./line-strategy.js";
import { icon } from "./icons.js";
import { defaults, schedule, stamp } from "./line-engine.js";
import { zones, newBudget, calculateBusiness } from "./line-business.js";
import { createPlayback } from "./line-playback.js";
import { cash, fmt, escape, minute } from "./line-dashboard.js";
import {
  example,
  goals,
  normalizeQuestion,
  parseIncident,
  optimizeIncident,
} from "./line-incident.js";
import styles from "./line-response.css?inline";

const $ = (id) => document.getElementById(id);
const examples = [
  example,
  "一台打包机故障，两名员工请假，能按时供餐吗？",
  "配送延误20分钟，要求12:00前供餐，怎么安排最快？",
  "按当前订单和现有资源，能准时供餐吗？",
];
const priorities = [
  "先保准点份数，再提早供完、降低成本",
  "先提早供完，再保准点份数、降低成本",
  "先保准点份数，再降成本、提早供完",
];
const time = (t) => stamp(t).slice(0, 5);
const shift = (c) =>
  c.opening === null
    ? `单台 ${c.workers} 人`
    : `${time(c.opening)} 加开 · 每台 ${c.workers} 人`;
function inputs(ctx) {
  const field = (key, title, type, attrs) =>
    `<label>${title}<input data-k="${key}" type="${type}" ${attrs} required></label>`;
  const options = (key, title, list) =>
    `<label>${title}<select data-k="${key}">${list.map((name, index) => `<option value="${index}">${name}</option>`).join("")}</select></label>`;
  return [
    field("demand", "总量 / 份", "number", 'min="1" max="5000"'),
    options("zone", "加单片区", zones),
    field("absent", "请假 / 人", "number", `min="0" max="${ctx.cfg.staff}"`),
    field("machines", "停用 / 台", "number", 'min="0" max="2"'),
    field("cars", "停运 / 辆", "number", `min="0" max="${ctx.cfg.vehicles}"`),
    field("delay", "每趟延误 / 分", "number", 'min="0" max="180"'),
    field("deadline", "供餐截止", "time", 'min="10:00" max="15:00"'),
    options("goal", "排序偏好", ["准点优先", "速度优先", "同量省钱"]),
  ].join("");
}

function evidence(choice, other) {
  if (!other) return "现有资源仅够安排这一组人车。";
  const diff = choice.served - other.served;
  const minutes = choice.last - other.last;
  const fee = choice.cost - other.cost;
  const facts = [
    diff
      ? `按时${diff > 0 ? "多" : "少"}供 ${fmt(Math.abs(diff))} 份`
      : "按时份数相同",
    minutes
      ? `末站${minutes > 0 ? "晚" : "早"} ${Math.abs(minutes)} 分钟供完`
      : "供完时间相同",
    Math.abs(fee) > 0.001
      ? `总成本${fee > 0 ? "多" : "少"} ${cash(Math.abs(fee))}`
      : "总成本相同",
  ];
  return `与${other.title}相比，${facts.join("，")}。`;
}

function deliveryReason(c, deadline) {
  const trips = c.detail.delivery.trips;
  const missed = trips.find((trip) =>
    trip.stops.some((stop) => stop.serve > deadline),
  );
  if (!missed) {
    const buffer = deadline - c.last;
    return buffer
      ? `已放行订单可提前 ${buffer} 分钟供完。`
      : "末站刚好压线，需留意路况。";
  }
  const stop = missed.stops.find((site) => site.serve > deadline);
  return `第 ${missed.number} 趟 ${minute(missed.depart)} 发车，${zones[stop.zone]} ${minute(stop.serve)} 才能供餐，比截止晚 ${stop.serve - deadline} 分钟。`;
}

function resultMarkup(result, v, index, ctx) {
  const { staff, vehicles, tables, blocked, choices, count, recovery } = result;
  const base = ctx.plan.demand;
  const change = v.demand - base;
  const changeText =
    change > 0
      ? `${zones[v.zone]}加单 ${fmt(change)} 份`
      : change < 0
        ? `从末单起减 ${fmt(-change)} 份`
        : "原订单";
  const resources = `${changeText}　·　可用 ${staff} 人 / ${tables} 台打包机 / ${vehicles} 辆车`;
  if (blocked.length)
    return `<section class="inc-block"><small>${resources}</small><h3>当前无法完成供餐</h3><p>${blocked.join("。")}。</p></section>`;
  const c = choices[index],
    d = c.detail;
  const gap = v.demand - c.served;
  const held = v.demand - d.released;
  const late = d.released - c.served;
  const ratio = c.served / v.demand;
  const peer = choices[index ? 0 : 1];
  const bottleneck = c.peak.count
    ? `${time(c.peak.time)} ${c.peak.station}排队峰值 ${fmt(c.peak.count)} 份`
    : "生产各环节无排队";
  const next = recovery
    ? `若${recovery.label}，重新排班后可按时供 ${fmt(recovery.proposal.served)} 份${recovery.proposal.served < v.demand ? "，仍差 " + fmt(v.demand - recovery.proposal.served) + " 份" : ""}。`
    : late
      ? "建议与晚到片区确认分批开餐时间。"
      : "";
  return `<div class="inc-verdict">
   <section><small>${resources}</small>
   <h3 class="${gap ? "risk" : ""}">${gap ? `${minute(v.deadline)} 前还差 ${fmt(gap)} 份` : `预计 ${minute(c.last)} 全部供完`}</h3>
   <div class="inc-bar"><i style="width:${ratio * 100}%"></i></div>
   <div class="inc-rate"><span>按时 ${fmt(c.served)} / ${fmt(v.demand)} 份</span><b>${(100 * ratio).toFixed(1)}%</b></div>
   <p>${bottleneck}。${held ? `拦截 ${fmt(held)} 份。` : ""}${late ? `延迟 ${fmt(late)} 份。` : ""}${d.shortages ? `需及时补采 ${d.shortages} 种食材。` : ""}</p></section>
   <section><small>${index ? "所选方案" : "推荐安排"}　·　${v.reverse ? "预算内 · " + c.title : priorities[goals.indexOf(v.goal)]}</small>
    <h4>${shift(c)}　/　${c.vehicles} 辆常规车${result.supply.count ? " + 独立补供" : ""} · 共 ${d.delivery.trips.length} 趟</h4>
    <p>${v.reverse ? `增派 ${Math.max(0, c.people - staff)} 人、${Math.max(0, c.vehicles - vehicles)} 辆车，增支 ${cash(Math.max(0, c.cost - result.reference.cost))}。` : evidence(c, peer)}<br>${deliveryReason(c, v.deadline)}</p>
    <p class="inc-remedy">${next}${recovery ? "<button data-recover>试算补救 →</button>" : ""}</p>
   </section></div>
   <div class="inc-caption"><b>方案对比</b><small>已测算 ${fmt(count)} 组人车与开台组合 · 点击切换</small></div>
   <div class="inc-scroll"><table><thead><tr><th>方案</th><th>打包安排</th><th>派车</th><th>${v.reverse ? "再晚 10 分仍准时" : "11:00 出库"}</th><th>按时供餐</th><th>末站供完</th><th>总成本</th></tr></thead>
   <tbody>${choices.map((o, i) => `<tr data-choice="${i}" class="${index === i ? "chosen" : ""}"><td><button aria-pressed="${index === i}">${o.title}</button></td><td>${shift(o)}</td><td>${o.vehicles} 辆</td><td>${fmt(v.reverse ? o.stress : o.dispatched)} 份</td><td>${fmt(o.served)} 份</td><td>${minute(o.last)}</td><td>${cash(o.cost)}</td></tr>`).join("")}</tbody></table></div>
   <details><summary>查看发车明细与费用　·　打包人工 ${cash(d.team.total)}　配送 ${cash(d.delivery.fee)}</summary>
   ${d.delivery.trips.map((t) => `<p>${t.vehicle}${t.replacement ? " · " + t.replacement : ""}　${minute(t.depart)} 发车　${t.stops.map((s) => `<span class="${s.serve > v.deadline ? "risk" : ""}">${zones[s.zone]} ${s.quantity} 份 · ${minute(s.serve)} 供餐</span>`).join("　→　")}</p>`).join("")}
   <p>${d.costs.map((item) => item.name + " " + cash(item.amount)).join("　")}</p>
   <p>${d.food
     .filter((f) => f.buy)
     .map((f) => `补采${escape(f.name)} ${fmt(f.buy)} kg`)
     .join("　")}</p>
   <p>模拟从 10:00 开工，按食材及时到位计算。每趟发车前增加指定延误，比较顺序装车、片区合单和分区直送。供完时间仅统计已放行订单。</p>
   </details>`;
}

function download(ctx, v, question, markup, status) {
  const content = document.createElement("template");
  content.innerHTML = markup;
  for (const detail of content.content.querySelectorAll("details"))
    detail.open = true;
  for (const button of content.content.querySelectorAll("button")) {
    if (button.closest("td")) button.replaceWith(button.textContent);
    else button.remove();
  }
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>永联央厨 · 应急调度决策报告</title>
 <style>
 *{box-sizing:border-box}
 body{max-width:1020px;margin:32px auto;padding:0 26px;color:#153448;font:15px/1.65 system-ui;overflow-wrap:anywhere}
 h1{font-size:26px;border-bottom:3px solid #128777;padding-bottom:10px;margin-bottom:6px}
 h3{font-size:22px;color:#08796e}h3,h4,p{margin:7px 0}
 h4{font-size:18px}small{color:#486572}
 .risk{color:#ad410d}.chosen{background:#defff2;font-weight:bold}
 .benefit-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
 .benefit-grid>div{display:grid;background:#eff8f7;padding:10px;border-top:2px solid #128777}
 .benefit-grid b{font-size:18px}.plan-note,.plan-benefit,.inc-verdict{margin:14px 0;break-inside:avoid}
 .risk-summary{color:#085d56;background:#eef9f7;border-left:3px solid #138278;padding:8px}
 .inc-verdict{display:grid;grid-template-columns:1fr 1.2fr;gap:18px}
 table{width:100%;white-space:nowrap;border-collapse:collapse}
 th,td{padding:7px 5px;border-bottom:1px solid #bbcad2;text-align:left}
 .inc-caption small{display:none}details,.inc-caption{margin:10px 0}summary{font-weight:600;cursor:pointer}
 .inc-scroll{overflow:auto}.inc-rate b{margin-left:12px}
 @media screen and (max-width:680px){.benefit-grid{grid-template-columns:1fr 1fr}.inc-verdict{display:block}body{padding:0 14px}}
 @media print{@page{size:A4;margin:12mm}body{font-size:10.5px;line-height:1.42;margin:0;padding:0;print-color-adjust:exact}
 .benefit-grid b,h4{font-size:13px}h1{font-size:19px}h3{font-size:16px}.inc-scroll{overflow:visible}tr,p,summary{break-inside:avoid}th,td{white-space:normal;padding:4px}}
 </style>
 <h1>永联央厨 · 应急调度决策报告</h1>
 <small>${escape(new Date().toLocaleString("zh-CN"))}　${escape(ctx.label)} · 原始 ${ctx.plan.demand} 份　${escape(status)}</small>
 <p>推演记录　${escape(question)}</p>
 <p>本轮模拟　共 ${v.demand} 份 · 请假 ${v.absent} 人 · 打包机停用 ${v.machines} 台 · 停运 ${v.cars} 辆 · 基础发车延误 ${v.delay} 分钟 / 趟 · ${minute(v.deadline)} 供餐截止</p>
 ${content.innerHTML}
 <p>按模拟参数测算 · 车辆载量 ${ctx.cfg.capacity} 份 · 路程耗时系数 ${ctx.cfg.traffic}% · 打包效率 ${ctx.settings.efficiency}% · 人工 ${cash(ctx.settings.rate)} / 人 / 10 分钟</p></html>`;
  const url = URL.createObjectURL(
    new Blob([html], { type: "text/html;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "永联央厨-应急决策-" + v.demand + "份.html";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// Rebuild production events from the shift inputs, including shifts locked by live inserts.
function recordShift(plan, workers) {
  const { demand, opening, resume } = plan;
  return { demand, opening, workers,
    prior: resume && { time: resume.time, shift: recordShift(resume.plan, resume.workers) },
  };
}
function restoreShift(shift, settings) {
  const { demand, opening, workers, prior } = shift;
  return schedule(demand, opening !== null, opening, { ...settings, workers },
    prior && { time: prior.time, workers: prior.shift.workers, plan: restoreShift(prior.shift, settings) });
}
function showcaseContext() {
  const plan = schedule(1300, false), cfg = newBudget(), settings = { ...defaults };
  cfg.deadline = 120;
  return { plan, cfg, settings, time: 960, orders: [], label: "比赛案例 · 模拟分单",
    holds: new Set(), normal: { plan, detail: calculateBusiness(plan, settings, [], cfg) },
  };
}

export function createResponse({ snapshot, model, scene, restore, changed = () => {} }) {
  const css = document.createElement("style");
  css.textContent = styles;
  document.head.append(css);
  const dialog = $("incident"),
    question = $("inc-question"),
    fields = $("inc-fields"),
    output = $("inc-result"),
    mode = $("inc-mode");
  let ctx,
    values,
    result,
    index,
    request,
    adopted = false,
    recognition;
  const controls = () => [...fields.querySelectorAll("[data-k]")];
  function setValues(v) {
    for (const el of controls()) {
      const key = el.dataset.k;
      el.value =
        key === "deadline"
          ? minute(v.deadline)
          : key === "goal"
            ? goals.indexOf(v.goal)
            : v[key];
    }
  }
  function cancel() {
    request?.abort();
    request = null;
    recognition?.abort();
    recognition = null;
  }
  let history = [],
    showImpact = false,
    reply = "",
    slip = 10;
  const summary = $("inc-recap");
  let savedRound = null;
  function remember(label) {
    const { plan, settings, cfg, holds, orders, time, label: source, committed, paidRental, normal } = ctx;
    savedRound = structuredClone({
      context: { shift: recordShift(plan, settings.workers), settings, cfg, holds: [...holds], orders,
        time, label: source, committedTrips: committed?.delivery.trips, paidRental, showcase: Boolean(normal) },
      history, values, index, adopted, reply, showImpact, slip,
    });
    changed(label);
  }
  function resumeRound() {
    const saved = structuredClone(savedRound);
    const { shift, holds, committedTrips, showcase, ...base } = saved.context;
    ctx = { ...base, plan: restoreShift(shift, base.settings), holds: new Set(holds),
      committed: committedTrips && { delivery: { trips: committedTrips } },
      normal: showcase ? showcaseContext().normal : undefined };
    prepareContext();
    ({ history, values, index, adopted, reply, showImpact, slip } = saved);
    result = optimizeIncident(ctx, values);
    index = result.choices[index] ? index : 0;
    setValues(values);
    question.value = "";
    mode.textContent = "已恢复应急推演";
    render();
  }
  function recapMode(visible) {
    dialog.classList.toggle("recap-mode", visible);
    summary.hidden = !visible;
    $("incident-title").textContent = visible
      ? "比赛复盘 · 午餐应急调度"
      : "午餐应急调度";
    if (visible) {
      summary.innerHTML = recap(result, values, index, slip);
      $("inc-apply").lastChild.textContent = slip ? "晚发回放" : "正常回放";
      $("inc-state").textContent = slip
        ? "双屏与回放均按每趟晚发 " + slip + " 分钟测算"
        : "正常发车 · 模拟推演";
    } else summary.replaceChildren();
  }
  summary.onclick = (e) => {
    const button = e.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-continue")) {
      recapMode(false);
      render();
      dialog.querySelector(".inc-body").scrollTop = 0;
      question.focus();
      return;
    }
    if (button.hasAttribute("data-replay-story")) {
      index = result.choices.findIndex((c) => c.title.includes("抗延误"));
      slip = 10;
      play(false, true);
      return;
    }
    if (button.dataset.slip !== undefined) {
      if (slip === Number(button.dataset.slip)) return;
      slip = Number(button.dataset.slip);
    } else if (button.dataset.recapChoice !== undefined) {
      if (index === Number(button.dataset.recapChoice)) return;
      index = Number(button.dataset.recapChoice);
      adopted = false;
      render();
    }
    const scroll = summary.scrollTop;
    recapMode(true);
    remember(button.dataset.slip !== undefined ? "调整复盘晚发时间" : "切换复盘方案");
    summary.scrollTop = scroll;
    summary
      .querySelector(
        button.dataset.slip !== undefined
          ? '[data-slip][aria-pressed="true"]'
          : '[data-recap-choice][aria-pressed="true"]',
      )
      ?.focus({ preventScroll: true });
  };
  const options = $("inc-options");
  const tools = $("inc-tabs");
  function syncControls(v) {
    const live = Boolean(v.now),
      safe = Boolean(v.batch);
    for (const b of tools.querySelectorAll("[data-tool]")) {
      b.setAttribute(
        "aria-pressed",
        String(
          { live, reverse: v.reverse, safety: safe, impact: showImpact }[
            b.dataset.tool
          ],
        ),
      );
    }
    options.hidden = !(
      live ||
      safe ||
      v.reverse ||
      showImpact ||
      v.reserve ||
      v.helpers
    );
    $("inc-new-order").hidden = !live;
    if (document.activeElement !== $("inc-add"))
      $("inc-add").value = v.demand - ctx.plan.demand;
    for (const input of options.querySelectorAll("[data-setting]")) {
      const key = input.dataset.setting;
      input.parentElement.hidden = ["days", "loss"].includes(key)
        ? !showImpact
        : !v.reverse &&
          !(key === "reserve" && v.reserve) &&
          !(key === "helpers" && v.helpers);
      if (input !== document.activeElement) input.value = v[key];
    }
    $("inc-lot-label").hidden = $("inc-supply").hidden = !safe;
    if (safe) {
      const lots = batchList(ctx, v.demand);
      $("inc-lot").replaceChildren(
        ...lots.map((l) => new Option(l.name + " · " + l.code, l.code)),
      );
      $("inc-lot").value = v.batch;
      $("inc-supply").textContent = v.replace
        ? "撤销模拟补供"
        : "模拟替代餐补供";
    }
    const log = $("inc-history");
    log.hidden = !history.length;
    log.innerHTML = history
      .map(
        (entry, i) =>
          `<button data-history="${i}" title="回到该轮推演">${i + 1} · ${escape(entry.text)}</button>`,
      )
      .join("");
    log.scrollLeft = log.scrollWidth;
    fields.querySelector('[data-k="goal"]').disabled = v.reverse;
  }
  function render() {
    syncControls(values);
    output.innerHTML =
      (reply
        ? `<div class="plan-note"><b>当前方案</b>${escape(reply)}</div>`
        : "") +
      insights(ctx, values, result, index, showImpact) +
      resultMarkup(result, values, index, ctx);
    $("inc-apply").disabled = !scene || !result.choices.length;
    $("inc-compare").disabled =
      $("inc-apply").disabled || !result.reference?.valid;
    $("inc-report").disabled = false;
    $("inc-state").textContent = adopted
      ? "已采用 · 本轮模拟"
      : values.batch
        ? "发车前食安模拟 · 原批次隔离"
        : "模拟推演 · 仅本轮生效";
    $("inc-apply").lastChild.textContent = adopted ? "再次回放" : "采用并回放";
  }
  function invalid(message) {
    output.textContent = message;
    $("inc-apply").disabled =
      $("inc-compare").disabled =
      $("inc-report").disabled =
        true;
    $("inc-state").textContent = "等待推演";
  }
  function solve(v, turn, preserve = false) {
    reply = "";
    if (!preserve) {
      index = 0;
      adopted = false;
    }
    try {
      if (
        v.batch &&
        !batchList(ctx, v.demand).some((l) => l.code === v.batch)
      ) {
        throw Error("该批次未投入本轮生产，请选择当前使用的食材批次");
      }
      result = optimizeIncident(ctx, v);
      if (!preserve && v.reverse && result.choices.length) {
        const preferred = v.goal === "速度" ? "最快交付" : "最低成本";
        index = Math.max(
          0,
          result.choices.findIndex((c) => c.title.includes(preferred)),
        );
      }
      values = v;
      if (turn) {
        history.push({ text: turn, values: v });
        question.value = "";
        question.placeholder = "继续追问，例如「预算只有500元呢？」";
      }
      render();
    } catch (e) {
      invalid(e.message);
      return false;
    }
    return true;
  }
  function adjust(v, label = "调整应急调度参数") {
    cancel();
    fields.inert = options.inert = false;
    mode.textContent = "手动调整";
    setValues(v);
    if (solve(v)) remember(label);
  }
  function edit(e) {
    const v = { ...values };
    for (const el of controls()) {
      const k = el.dataset.k;
      v[k] =
        k === "deadline"
          ? el.valueAsNumber / 60000 - 600
          : k === "goal"
            ? goals[el.value]
            : el.value === ""
              ? NaN
              : Number(el.value);
    }
    for (const el of options.querySelectorAll("[data-setting]")) {
      if (!el.parentElement.hidden) v[el.dataset.setting] = el.valueAsNumber;
    }
    if (!options.hidden && !$("inc-lot-label").hidden)
      v.batch = $("inc-lot").value;
    const onlyImpact =
      ["loss", "days"].includes(e.target.dataset.setting) &&
      Object.keys(v).every(
        (key) => key === "loss" || key === "days" || v[key] === values[key],
      );
    cancel();
    mode.textContent = "手动调整";
    solve(v, null, onlyImpact);
  }
  fields.oninput = edit;
  options.oninput = (e) => {
    if (e.target === $("inc-add")) {
      const n = e.target.valueAsNumber;
      if (!Number.isInteger(n) || n < 0) return invalid("请填写有效的追加份数");
      fields.querySelector('[data-k="demand"]').value = ctx.plan.demand + n;
    }
    edit(e);
  };
  fields.onchange = options.onchange = () => {
    if (!$("inc-report").disabled) remember("调整应急调度参数");
  };
  $("inc-supply").onclick = () =>
    adjust({ ...values, replace: !values.replace });
  tools.onclick = (e) => {
    const tool = e.target.closest("button")?.dataset.tool;
    if (!tool) return;
    const v = { ...values };
    if (tool === "impact") showImpact = !showImpact;
    if (tool === "reverse") v.reverse = !v.reverse;
    if (tool === "live") {
      v.now = v.now ? 0 : ctx.time;
      v.batch = "";
      v.replace = false;
      if (v.now && v.demand <= ctx.plan.demand)
        v.demand = Math.min(5000, ctx.plan.demand + 200);
      if (!ctx.time) return invalid("请先在产线时间轴选择开工后的时刻。");
    }
    if (tool === "safety") {
      const lots = batchList(ctx, v.demand);
      v.batch = v.batch
        ? ""
        : (lots.find((l) => l.code === "PO-02") ?? lots[0]).code;
      v.now = 0;
      v.replace = false;
    }
    if (tool === "impact" && !$("inc-report").disabled) render();
    else adjust(v);
    if (showImpact && tool === "impact")
      output
        .querySelector(".plan-benefit")
        ?.scrollIntoView({ block: "nearest" });
  };
  $("inc-reset").onclick = () => {
    ctx = snapshot();
    prepareContext();
    resetCase("按当前订单和现有资源，能准时供餐吗？");
  };
  $("inc-history").onclick = (e) => {
    const b = e.target.closest("[data-history]");
    if (!b) return;
    const i = Number(b.dataset.history);
    history = history.slice(0, i + 1);
    question.value = "";
    adjust(history[i].values, "回到应急推演第 " + (i + 1) + " 轮");
  };
  function resetCase(text) {
    history = [];
    showImpact = false;
    values = { ...planningDefaults, ...parseIncident("当前", ctx) };
    setValues(values);
    syncControls(values);
    ask(text, true);
  }
  function answerFollowup(text) {
    const selected = result.choices[index];
    if (!selected) return result.blocked.join("。");
    const gap = values.demand - selected.served;
    if (/风险|抗延误|多花|怎么选|值得|划算/.test(text)) {
      const summary = riskSummary(result, values);
      if (summary) return summary;
    }
    if (/预算|费用|钱|成本|增支|效益/.test(text)) {
      showImpact = true;
      const increase = selected.cost - result.reference.cost;
      const available = values.budget - increase;
      return `总成本 ${cash(selected.cost)}，比同量基准${increase > 0 ? "增加" : "减少"} ${cash(Math.abs(increase))}。${values.reverse ? "增支预算余量 " + cash(available) + "。" : ""}${gap ? "仍有 " + fmt(gap) + " 份无法按时供餐。" : "本轮可按时供齐。"}`;
    }
    const peer = result.choices[index ? 0 : 1];
    return `${shift(selected)}，派 ${selected.vehicles} 辆车。${evidence(selected, peer)}${deliveryReason(selected, values.deadline)}${result.supply.quantity ? "原批次拦截 " + result.supply.quantity + " 份，已安排独立补供 " + result.supply.count + " 份。" : ""}`;
  }
  async function ask(text, fresh = false) {
    cancel();
    if (!text) return;
    if (
      !fresh &&
      result &&
      !$("inc-report").disabled &&
      (!/\d/.test(normalizeQuestion(text)) ||
        /为什么多花|为什么要多花/.test(text)) &&
      /为什么|为啥|依据|解释|省了|多少钱|多少成本|预算够|还有多少|风险|划算|值得|来得及吗|算得过来|怎么选/.test(
        text,
      )
    ) {
      reply = answerFollowup(text);
      history.push({ values, text });
      mode.textContent = "按本轮结果解释";
      question.value = "";
      render();
      remember("记录应急追问 · " + text);
      output.querySelector(".plan-note")?.scrollIntoView({ block: "nearest" });
      return;
    }
    slip = 10;
    question.value = text;
    const controller = (request = new AbortController());
    let parsed = null;
    fields.inert = options.inert = true;
    invalid("正在核对订单、人手与可用车辆…");
    mode.textContent = "正在读取调度参数…";
    const useModel = await model();
    if (controller.signal.aborted) return;
    mode.textContent = useModel ? "本机 AI 解析中…" : "离线规则";
    if (useModel) {
      try {
        const res = await fetch("/api/line-incident", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            question: normalizeQuestion(text),
            previous: fresh ? undefined : values,
          }),
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(10000),
          ]),
        });
        if (res.ok) parsed = await res.json();
      } catch {
        /* Use the same deterministic parser when the local model is unavailable. */
      }
    }
    if (controller.signal.aborted) return;
    fields.inert = options.inert = false;
    mode.textContent = parsed ? "本机 AI · 规则复核" : "离线规则";
    try {
      const v = interpretTurn(text, ctx, fresh ? null : values, parsed);
      if (
        parsed &&
        (parsed.add !==
          Math.max(0, v.demand - (fresh ? ctx.plan.demand : values.demand)) ||
          ["absent", "cars", "machines", "delay"].some(
            (key) =>
              parsed[key] !== (fresh || v[key] !== values[key] ? v[key] : 0),
          ))
      )
        mode.textContent = "本机 AI · 已复核修正";
      setValues(v);
      if (solve(v, text)) remember("应急推演 · " + text);
    } catch (e) {
      invalid(e.message);
    }
  }
  question.oninput = () => {
    cancel();
    fields.inert = options.inert = false;
    mode.textContent = "按回车追问";
  };
  $("inc-ask").onsubmit = (e) => {
    e.preventDefault();
    ask(question.value.trim());
  };
  [...$("inc-examples").children].forEach(
    (b, i) => (b.onclick = () => resetCase(examples[i])),
  );
  output.onclick = (e) => {
    if (e.target.closest("[data-increase]"))
      return adjust({ ...values, budget: result.reverse.need });
    if (e.target.closest("[data-relax]"))
      return adjust({ ...values, deadline: result.reverse.earliest.last });
    if (e.target.closest("[data-recover]"))
      return adjust(result.recovery.change);
    const row = e.target.closest("[data-choice]");
    if (!row) return;
    if (index === Number(row.dataset.choice)) return;
    reply = "";
    index = Number(row.dataset.choice);
    adopted = false;
    render();
    remember("选择应急方案 · " + result.choices[index].title);
    output.querySelector(".chosen button").focus({ preventScroll: true });
  };
  $("inc-report").onclick = () =>
    download(
      ctx,
      values,
      history.map((h) => h.text).join(" → "),
      insights(
        ctx,
        values,
        result,
        index,
        true,
        true,
        summary.hidden ? 10 : slip,
      ) + resultMarkup(result, values, index, ctx),
      summary.hidden
        ? $("inc-state").textContent
        : `比赛复盘 · 每趟额外晚发 ${slip} 分钟压力测试`,
    );
  $("inc-close").onclick = () => dialog.close();
  dialog.onclose = () => {
    if (!dialog.open) cancel();
  };
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (Speech) {
    $("inc-mic").hidden = false;
    $("inc-mic").onclick = () => {
      cancel();
      fields.inert = false;
      const mic = (recognition = new Speech());
      mic.lang = "zh-CN";
      mode.textContent = "正在听…";
      mic.onresult = (e) => {
        if (mic === recognition) ask(e.results[0][0].transcript);
      };
      mic.onend = mic.onerror = () => {
        if (mic === recognition) {
          recognition = null;
          mode.textContent = "请重试或键入问题";
        }
      };
      try {
        mic.start();
      } catch {
        mic.onerror();
      }
    };
  }
  function prepareContext() {
    recapMode(false);
    slip = 10;
    fields.inert = options.inert = false;
    fields.innerHTML = inputs(ctx);
    $("inc-source").textContent =
      `${ctx.label} · ${fmt(ctx.plan.demand)} 份 · 本轮已定格`;
    dialog.querySelector(".inc-body").scrollTop = 0;
  }
  const startPlayback = createPlayback(
    scene,
    ({ insert, time, competition }) => {
      restore();
      if (insert) {
        recapMode(false);
        const chosen = result.choices[index];
        const orders = chosen.detail.lines.map(
          ({ id, customer, zone, quantity }) => ({
            id,
            customer,
            zone,
            quantity,
          }),
        );
        ctx = {
          ...ctx,
          orders,
          time,
          plan: chosen.plan,
          settings: { ...ctx.settings, workers: chosen.workers },
          committed: chosen.detail,
          paidRental: chosen.rental,
          label: "上一轮已采用方案",
        };
        history = [];
        showImpact = false;
        prepareContext();
        const add = Math.min(100, 5000 - ctx.plan.demand);
        const next = { ...values, demand: ctx.plan.demand + add, now: time };
        setValues(next);
        if (solve(next, stamp(time) + " 追加 " + add + " 份")) remember("应急回放追加订单");
      }
      if (competition) {
        showImpact = true;
        render();
        recapMode(true);
        summary.scrollTop = 0;
      }
      if (!competition && !summary.hidden) recapMode(true);
      dialog.showModal();
    },
  );
  function play(compare, competition = false) {
    cancel();
    const firstAdoption = !adopted;
    adopted = true;
    render();
    if (firstAdoption) remember("采用应急方案 · " + result.choices[index].title);
    if (dialog.open) dialog.close();
    startPlayback(
      ctx,
      values,
      result,
      index,
      compare,
      competition,
      competition || summary.hidden ? 0 : slip,
    );
  }
  $("inc-apply").onclick = () => play(false);
  $("inc-compare").onclick = () => play(true);
  return {
    snapshotRecord() { return structuredClone(savedRound); },
    restore(record) {
      cancel();
      if (!$("inc-replay").hidden) $("inc-return").click();
      savedRound = record?.context && record.values ? structuredClone(record) : null;
      if (dialog.open) {
        if (savedRound) resumeRound();
        else dialog.close();
      }
    },
    get active() {
      return dialog.open || !$("inc-replay").hidden;
    },
    showcase() {
      cancel();
      ctx = showcaseContext();
      prepareContext();
      const text =
        "10:16 插单 200 份，2 人请假，1 台打包机故障，1 辆车停运，增支上限 500 元，12:00 前供齐。";
      const v = interpretTurn(text, ctx);
      history = [];
      showImpact = false;
      mode.textContent = "比赛案例 · 现场测算";
      setValues(v);
      if (!solve(v, text)) {
        dialog.showModal();
        return;
      }
      index = Math.max(
        0,
        result.choices.findIndex((c) => c.title.includes("抗延误")),
      );
      if (scene && result.choices[index]) play(false, true);
      else {
        render();
        remember("比赛案例应急推演");
        dialog.showModal();
      }
    },
    open(text) {
      cancel();
      if (text === undefined && savedRound) {
        resumeRound();
        dialog.showModal();
        return;
      }
      ctx = snapshot();
      prepareContext();
      dialog.showModal();
      resetCase(text ?? example);
    },
  };
}
