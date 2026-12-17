import { icon } from "./icons.js";
import { boxes, cash, escape, fmt, minute, percent } from "./line-dashboard.js";
import { zones } from "./line-business.js";
import { maxDemand, stamp, cutoff } from "./line-engine.js";
import { compareRevision, revisionRows } from "./line-revision.js";
import { revisionView } from "./line-revision-view.js";
import { downloadRows } from "./rice-csv.js";
import {
  operationsSummary,
  evaluateOrder,
  checkFulfillment,
  forecast,
  makeTasks,
  recallScope,
} from "./line-ops-engine.js";
import css from "./line-ops.css?inline";

const openings = Array.from({ length: cutoff / 60 }, (_, i) =>
  stamp(i * 60).slice(0, 5),
);
const tabs = [
  ["order", "接单决策", "sparkles"],
  ["prep", "备餐领料", "warehouse"],
  ["alerts", "异常处置", "triangle-alert"],
  ["trace", "食安召回", "scan-line"],
  ["tasks", "任务下发", "clipboard-list"],
  ["value", "经营效益", "panels-top-left"],
];
const action = (label, key, primary = false, disabled = false) =>
  `<button data-action="${key}" class="${primary ? "ops-primary" : ""}" ${disabled ? "disabled" : ""}>${label}</button>`;
const metrics = (items) =>
  '<div class="ops-metrics">' +
  items
    .map(
      ([label, value]) =>
        `<div><small>${label}</small><strong>${value}</strong></div>`,
    )
    .join("") +
  "</div>";
const table = (heads, rows) =>
  `<div class="ops-table"><table><thead><tr>${heads.map((h) => "<th>" + h + "</th>").join("")}</tr></thead><tbody>${rows.map((row) => "<tr>" + row.map((v) => "<td>" + v + "</td>").join("") + "</tr>").join("")}</tbody></table></div>`;
const number = (name, label, value, min, max, step = 1) =>
  `<label>${label}<input name="${name}" type="number" value="${value}" min="${min}" max="${max}" step="${step}" required></label>`;
const select = (name, label, values, index) =>
  `<label>${label}<select name="${name}">${values.map((v, i) => `<option value="${i}" ${i === index ? "selected" : ""}>${escape(v)}</option>`).join("")}</select></label>`;
const title = (name, buttons = "") =>
  `<div class="ops-title"><h3>${name}</h3>${buttons}</div>`;
const note = (s) => '<p class="ops-note">' + s + "</p>";
const flag = (s) => '<b class="ops-flag">' + s + "</b>";
const reportTypes = [
  [
    "设备停机",
    "设备主管",
    "核对停用工位，试算转到备用打包台",
    "一台打包机故障，能按时供餐吗？",
  ],
  [
    "人员缺勤",
    "生产班长",
    "调整打包人数并确认替班人员",
    "两名员工请假，能按时供餐吗？",
  ],
  [
    "车辆故障",
    "配送调度",
    "调派空闲车辆，重排未发车订单",
    "一辆配送车故障，能按时供餐吗？",
  ],
  ["食材不足", "仓库主管", "核对余量并发出补采单"],
  [
    "配送延误",
    "配送调度",
    "核对迟供客户，重估到站时间",
    "配送延误10分钟，能按时供餐吗？",
  ],
];
const $ = (id) => document.getElementById("ops-" + id);
const defaultParams = {
  leftovers: 0, disposal: 0.5, penalty: 3, month: 22, year: 250,
  actualCost: "", actualSales: "",
};

export function createOperations({
  dashboard,
  read,
  prepare,
  accept,
  emergency,
  refresh,
  changed = () => {},
}) {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  const dialog = document.getElementById("ops"),
    body = $("body");
  let ctx,
    summary,
    tab = "order",
    quote,
    calculationTimer,
    stress,
    lot,
    revisionForm,
    revisionReport,
    orderForm,
    planKey,
    orderKey;
  let tasks = [],
    issued = false,
    issues = [],
    recalls = [],
    temps = [];
  let params = { ...defaultParams };
  const riskSettings = { drop: 5, delay: 2, expanded: false };
  const pending = () => issues.filter((i) => i.status !== "已关闭").length;
  const remaining = () => tasks.filter((t) => t.status !== "已完成").length;
  const message = (text) => ($("feedback").textContent = text);
  function report(type, impact, owner, solution, question = "", task = null) {
    issues.unshift({
      type,
      impact,
      owner,
      solution,
      question,
      task,
      status: "待处理",
    });
  }
  function sync() {
    const next = read();
    if (ctx?.plan === next.plan) return;
    ctx = { ...dashboard.snapshot(), opening: next.opening };
    summary = operationsSummary(ctx);
    const { plan, settings, cfg, orders, holds } = ctx;
    const batch = JSON.stringify([plan.demand, orders]);
    for (const record of recalls) {
      if (!record.released && !holds.has(record.code)) record.released = true;
    }
    const key = JSON.stringify([
      batch,
      plan.opening,
      ctx.opening,
      settings,
      cfg,
      [...holds],
    ]);
    if (batch !== orderKey) {
      orderKey = batch;
      riskSettings.expanded = false;
      issues = [];
      recalls = [];
      temps = [];
      lot = null;
      params = { ...params, leftovers: 0, actualCost: "", actualSales: "" };
    }
    if (key !== planKey) {
      planKey = key;
      orderForm = {
        quantity: Math.min(100, maxDemand - plan.demand),
        zone: 1,
        workers: settings.workers,
        tables: 2,
        openMinute: (plan.opening ?? ctx.opening) / 60,
        vehicles: Math.min(8, cfg.vehicles + 1),
        hire: 120,
        buffer: 0,
      };
      const first = summary.result.lines[0];
      revisionForm = { index:0, quantity:Math.min(first.quantity+40, first.quantity+maxDemand-plan.demand),
        workers:orderForm.workers, tables:2, openMinute:orderForm.openMinute, vehicles:orderForm.vehicles, hire:120 };
      quote = null;
      tasks = makeTasks(ctx, summary);
      issued = false;
      params.leftovers = Math.min(params.leftovers, summary.result.released);
    }
    paintRail();
  }
  function paintRail() {
    const { result, atRisk, stressed, delayed } = summary;
    const { cfg, holds } = ctx;
    const due = minute(cfg.deadline);
    const blocked = result.demand - result.released;
    const urgent = delayed[0];
    const impact = blocked
      ? fmt(blocked) + " 份暂停发运"
      : urgent
        ? escape(urgent.customer) + " · 晚 " + urgent.minutes + " 分钟"
        : stressed < result.demand
          ? "发车延误 2 分钟有迟供风险"
          : "预计全部按时供餐";
    const next = blocked
      ? "核查拦截批次"
      : atRisk
        ? "比较增员与调车方案"
        : "查看履约分析";
    $("rail").innerHTML =
      `<div class="ops-banner">${icon("sparkles")} 调度建议 <small>${due} 开餐</small></div>
      <div class="ops-read"><small>预计按时供餐</small><strong>${fmt(result.delivery.onTime)} <span>/ ${fmt(result.demand)} 份</span></strong>
      <div class="ops-meter"><i style="width:${summary.onTime}%"></i></div>
      <b class="${blocked || atRisk || stressed < result.demand ? "ops-warn" : ""}">${impact}</b>
      <button data-ops="${holds.size ? "trace" : "compare"}">${next} ${icon("arrow-right")}</button></div>
      <button data-ops="alerts">${icon("triangle-alert")} 异常处置 <b>${pending() + delayed.length + result.shortages + Number(result.team.people > cfg.staff)} 项</b></button>
      <button data-ops="tasks">${icon("clipboard-list")} ${issued ? (remaining() ? "执行中" : "全部完成") : "待确认任务"} <b>${remaining()} 项</b></button>
      <button data-ops="trace">${icon("scan-line")} 食安召回 <b>${holds.size ? holds.size + " 批拦截" : result.batches.length + " 批次"}</b></button>
      <button data-ops="value">${icon("panels-top-left")} 预计利润 <b>${cash(result.profit)}</b></button>
      <button data-ops="order">${icon("plus")} 测算新订单</button>`;
    $("resources").innerHTML =
      `<span>打包 ${result.team.people}/${cfg.staff} 人</span><span>待补采 ${result.shortages} 项 ${icon("chevron-right")}</span>`;
  }
  function orderModes() {
    return '<div class="rv-modes">' + action("新增订单","order",tab==="order") + action("已有订单改单","revision",tab==="revision") +
      '<a class="ops-rice-link" href="./rice.html?case=school-change">学校大米改单 · 仓库处置 ↗</a></div>';
  }
  function revision() {
    const p = revisionForm;
    const lines = summary.result.lines;
    return orderModes() +
      '<p class="ops-note">班前模拟 · 请选择午餐订单，填入经办确认的总份数。仓库的袋、箱不折算为餐份。仅比较，不会下发任务。</p>' +
      '<div class="ops-fields rv-fields">' +
      select("index","本次修改的订单",lines.map(o=>o.customer+" · "+o.id+" · "+o.quantity+" 份"),p.index) +
      number("quantity","改后餐量 / 份",p.quantity,1,maxDemand-ctx.plan.demand+lines[p.index].quantity) +
      number("workers","每台打包人数",p.workers,1,4) + number("tables","打包台数",p.tables,1,2) +
      select("openMinute","第二台开台",openings,p.openMinute) +
      number("vehicles","车辆 / 辆",p.vehicles,ctx.cfg.vehicles,8) +
      number("hire","增车单价 / 元",p.hire,0,10000,0.01) +
      '</div><div id="ops-revision"></div>';
  }
  function refreshRevision(changeTarget = false) {
    const panel = $("revision");
    if (!panel) return;
    revisionReport = null;
    const selected = summary.result.lines[Number(field("index").value)];
    if (changeTarget) {
      field("quantity").max = maxDemand - ctx.plan.demand + selected.quantity;
      field("quantity").value = selected.quantity;
    }
    field("openMinute").disabled = field("tables").valueAsNumber === 1;
    const controls = [...body.querySelectorAll(".rv-fields input,.rv-fields select")];
    if (controls.some(el=>!el.validity.valid)) {
      panel.innerHTML = note("请检查标记的条件，整餐合计须在 1 至 5,000 份之间。");
      return;
    }
    const params = Object.fromEntries(controls.map(el=>[el.name,Number(el.value)]));
    try {
      revisionReport = compareRevision(ctx, {...params,id:selected.id});
      revisionForm = params;
      panel.innerHTML = revisionView(revisionReport);
    } catch (error) { panel.innerHTML = note(escape(error.message)); }
  }
  function order() {
    const warehouseCase = orderModes();
    const room = maxDemand - ctx.plan.demand;
    if (!room)
      return warehouseCase + note("本轮订单已达到 " + fmt(maxDemand) + " 份的推演上限。");
    const p = orderForm;
    return (
      warehouseCase + title("班前接单测算", action("生产中插单", "live")) +
      `<div class="ops-fields">${number("quantity", "新增餐量 / 份", p.quantity, 1, room)}
    ${select("zone", "送达片区", zones, p.zone)}
    ${number("workers", "每台打包人数", p.workers, 1, 4)}
    ${number("tables", "打包台数", p.tables, 1, 2)}
    ${select("openMinute", "第二台开台", openings, p.openMinute)}
    ${number("vehicles", "可调车辆 / 辆", p.vehicles, ctx.cfg.vehicles, 8)}
    ${number("hire", "新增车辆 / 元每辆", p.hire, 0, 10000, 0.01)}
    ${number("buffer", "预留时间 / 分钟", p.buffer, 0, 60)}
    </div><div id="ops-quote"></div>`
    );
  }
  function alternativeView(option, backup = false) {
    if (!option) return "";
    const opening =
      option.opening === null
        ? "单台运行"
        : minute(option.opening / 60) + " 加开第二台";
    const gain =
      option.profit < 0
        ? "少赚 " + cash(-option.profit)
        : "增利 " + cash(option.profit);
    return `<div class="ops-option">
    <div><strong>${backup ? "同等人车的备选排班" : "兼顾出库和供餐"}</strong>　${opening}，可接 <b>${fmt(option.quantity)} 份</b>
    <small>常态预计 ${stamp(option.finish)} 出完 · ${minute(option.latest)} 最晚供餐 · ${gain}</small></div>
    ${backup ? action("试算备选排班", "fallback", true) : action("试算此方案", "alternative", true)}</div>`;
  }
  function riskPanel(q) {
    if (!q.alternative && (!q.full || q.proposed.finish > cutoff)) return "";
    return `<details id="ops-stress" ${riskSettings.expanded ? "open" : ""}>
      <summary><strong id="ops-test-title"></strong><span id="ops-test-conditions"></span><b id="ops-test-result"></b>${icon("chevron-right")}</summary>
      <div class="risk-inputs">
        ${number("drop", "打包效率降幅 / %", riskSettings.drop, 0, 30)}
        ${number("delay", "每趟晚发 / 分钟", riskSettings.delay, 0, 30)}
        <span id="ops-test-times"></span>
      </div>
      <div id="ops-test-detail"></div>
    </details>`;
  }

  function refreshRisk() {
    if (!$("stress") || !quote) return;
    const option = quote.alternative;
    const quantity = option?.quantity ?? quote.addition.quantity;
    const opening = option?.opening ?? quote.proposed.opening;
    $("test-title").textContent = "压力测试 · 加单 " + fmt(quantity) + " 份";
    stress = null;
    if (!field("drop").validity.valid || !field("delay").validity.valid) {
      $("test-result").textContent = "请填写 0 至 30 的整数";
      $("test-conditions").textContent = "";
      $("test-times").textContent = "";
      $("test-detail").replaceChildren();
      return;
    }
    const drop = field("drop").valueAsNumber;
    const delay = field("delay").valueAsNumber;
    riskSettings.drop = drop;
    riskSettings.delay = delay;
    stress = checkFulfillment(quote, drop, delay);
    const { pending, late, latest, finish, delayed, fallback, hireCeiling } =
      stress;
    const failed = Boolean(pending || late);
    $("test-conditions").textContent =
      (opening === null ? "单台" : minute(opening / 60) + " 加开") +
      " · 打包效率降 " +
      drop +
      "% · 每趟晚发 " +
      delay +
      " 分钟";
    $("test-result").classList.toggle("ops-flag", failed);
    $("test-result").textContent = failed
      ? fmt(pending) + " 份出库超时 · " + fmt(late) + " 份迟供"
      : "出库和供餐均达标";
    $("test-times").textContent =
      "按原车次和装车清单推演，" +
      stamp(finish) +
      " 出完，最晚 " +
      minute(latest) +
      " 供餐。";
    const affected = delayed.length
      ? table(
          ["受影响客户", "订单号", "迟供份数", "最晚迟供"],
          delayed.map((row) => [
            escape(row.customer),
            escape(row.id),
            fmt(row.quantity) + " 份",
            row.minutes + " 分钟",
          ]),
        )
      : "";
    const price =
      hireCeiling === null
        ? ""
        : note(
            (fallback ? "备选排班" : "该排班") +
              "按常态成本测算，" +
              (hireCeiling < 0
                ? "即使免收调车费，增量利润仍为负。"
                : "增派车辆的保本单价为 " +
                  cash(hireCeiling) +
                  " / 辆，当前报价 " +
                  cash(orderForm.hire) +
                  " / 辆。"),
          );
    $("test-detail").innerHTML =
      affected +
      (failed && !fallback
        ? note("同等人车下未找到兼顾两项时限的追加方案。")
        : alternativeView(fallback, true) + price);
  }

  function calculate() {
    clearTimeout(calculationTimer);
    const host = $("quote");
    if (!host) return;
    quote = null;
    const fields = body.querySelectorAll(
      ".ops-fields input,.ops-fields select",
    );
    if (![...fields].every((e) => e.validity.valid)) {
      host.innerHTML = note("数量或资源超出范围，请检查标记的输入项。");
      return;
    }
    for (const field of fields) orderForm[field.name] = Number(field.value);
    field("openMinute").disabled = orderForm.tables === 1;
    const q = evaluateOrder(ctx, summary, {
      ...orderForm,
      opening: orderForm.openMinute * 60,
    });
    quote = q;
    const { detail } = q;
    const pendingAtCutoff = q.proposed.demand - q.proposed.onTime;
    const dispatch = pendingAtCutoff
      ? flag(
          "11:00 仍有 " +
            fmt(pendingAtCutoff) +
            " 份待出库，预计 " +
            stamp(q.proposed.finish) +
            " 出完。",
        )
      : "预计 " + stamp(q.proposed.finish) + " 全部出库。";
    const verdict = q.blocked
      ? "有批次待核查，暂停接单"
      : !q.full
        ? q.latest <= ctx.cfg.deadline
          ? "按时供餐，预留时间不足"
          : "当前条件无法全部准时供餐"
        : q.profit < 0
          ? "产能充足，增量利润为负"
          : pendingAtCutoff
            ? "供餐达标，出库超时"
            : "出库和供餐均达标";
    const limits = q.blocked
      ? "请先复核拦截批次"
      : `当前排班 · ${minute(ctx.cfg.deadline - orderForm.buffer)} 前供餐最多加 <b>${fmt(q.max)} 份</b>　同时满足 11:00 出库最多加 <b>${fmt(q.maxBoth)} 份</b>`;
    host.innerHTML =
      `<div class="ops-result"><h3>${verdict}</h3><span>${limits}</span></div>` +
      metrics([
        ["接 " + fmt(q.addition.quantity) + " 份的预计增利", cash(q.profit)],
        ["增派打包员 / 车辆", q.addedWorkers + " 人 · " + q.extraCars + " 辆"],
        ["最晚供餐", q.latest ? minute(q.latest) : "暂无发运"],
        ["原单预计迟供", fmt(q.affected) + " 份"],
      ]) +
      note(
        (q.proposed.extra
          ? stamp(q.proposed.opening).slice(0, 5) + " 加开第二台。"
          : "单台运行。") +
          "共需 " +
          detail.team.people +
          " 名打包员，" +
          (q.extraPeople
            ? "需额外补员 " + q.extraPeople + " 人。"
            : "现有人员充足。") +
          "增派车辆费用 " +
          cash(q.rental) +
          " 已计入成本。原方案预计迟供 " +
          fmt(summary.atRisk) +
          " 份。" +
          dispatch,
      ) +
      alternativeView(q.alternative) +
      riskPanel(q) +
      `<div class="ops-footer">
        ${q.max && q.max !== orderForm.quantity ? action("按供餐上限试算 " + fmt(q.max) + " 份", "maximum") : ""}
        ${q.full ? action("采用模拟订单并生成任务", "adopt", true) : ""}
      </div>` +
      table(
        ["客户", "餐量", "预计最晚供餐", "迟供份数", "对原客户影响"],
        detail.lines.map((o, i) => {
          const prev = summary.result.lines[i];
          const last = (line) =>
            Math.max(0, ...line.shipments.map((s) => s.serve));
          const diff = prev ? last(o) - last(prev) : 0;
          return [
            escape(o.customer),
            fmt(o.quantity),
            o.held ? "拦截中" : minute(last(o)),
            o.held ? "待复核" : (last(o)>ctx.cfg.deadline ?
              flag(fmt(o.shipments.reduce((n,s)=>n+(s.serve>ctx.cfg.deadline?s.quantity:0),0))+" 份 · 最迟 "+(last(o)-ctx.cfg.deadline)+" 分钟") : "准时"),
            !prev
              ? "新增"
              : o.held
                ? "暂停"
                : diff > 0
                  ? flag("推迟 " + diff + " 分钟")
                  : diff < 0
                    ? "提前 " + -diff + " 分钟"
                    : "同原方案",
          ];
        }),
      ) +
      note(
        "采用后，当前模拟排班和订单将同步更新，自动导入暂停。任务需负责人确认后下发。",
      );
    refreshRisk();
  }

  function prep() {
    const { result, loss, lossCost } = summary;
    return (
      title("午餐备餐与领料", action("编辑配方与库存", "recipe")) +
      metrics([
        ["计划备餐", fmt(result.demand) + " 份"],
        ["补采金额", cash(result.purchase)],
        ["预计加工损耗", fmt(loss) + " kg"],
        ["损耗成本", cash(lossCost)],
      ]) +
      table(
        [
          "食材 / 供应商",
          "净料 kg",
          "预计损耗 kg",
          "应领 kg",
          "库存 kg",
          "需采购 kg",
          "采购金额",
        ],
        result.food.map((f) => {
          const net = (f.grams * result.demand) / 1000;
          return [
            escape(f.name) + " · " + escape(f.supplier),
            fmt(net),
            fmt(f.need - net),
            fmt(f.need),
            fmt(f.stock),
            f.buy ? flag(fmt(f.buy)) : "充足",
            cash(f.spend),
          ];
        }),
      ) +
      title("分工位备餐计划", action("查看领料单与生产任务", "tasks", true)) +
      table(
        ["工位", "经办人", "计划开始", "生产量"],
        tasks
          .filter((t) => t.type === "生产")
          .map((t) => [t.title, escape(t.owner), stamp(t.at), t.content]),
      ) +
      note(
        "应领量按净料和损耗率计算。损耗已含在食材耗用里，库存优先抵扣。补采批次需到货后方可领料。",
      )
    );
  }

  function alerts() {
    const { result, delayed, stressed } = summary;
    const auto = delayed.map((o) => [
      flag("配送迟供"),
      escape(o.customer) + " · " + o.quantity + " 份晚 " + o.minutes + " 分钟",
      "配送调度",
      action("查看调车方案", "compare"),
    ]);
    for (const f of result.food)
      if (f.buy)
        auto.push([
          "库存不足",
          escape(f.name) + " 缺 " + fmt(f.buy) + " kg",
          "仓库主管",
          action("查看补采", "prep"),
        ]);
    if (result.team.people > ctx.cfg.staff)
      auto.push([
        "人手不足",
        "缺 " + (result.team.people - ctx.cfg.staff) + " 人",
        "生产班长",
        action("调整排班", "shift"),
      ]);
    return (
      title("异常处置", action("进入 AI 应急调度", "emergency")) +
      `<div class="ops-fields">${select(
        "event",
        "模拟异常",
        reportTypes.map((r) => r[0]),
        0,
      )}
      <label>影响说明<input name="impact" maxlength="80" placeholder="可填写设备、人员或订单号"></label>
      <label>责任人<input name="owner" maxlength="28" placeholder="默认岗位负责人"></label>
      ${action("登记异常", "report", true)}</div>` +
      (issues.length
        ? table(
            ["异常 / 影响", "责任人", "处置建议", "进度", "操作"],
            issues.map((item, i) => [
              "<b>" + escape(item.type) + "</b><br>" + escape(item.impact),
              escape(item.owner),
              escape(item.solution),
              item.status,
              (item.question
                ? action("试算", "solve-" + i)
                : item.code && result.batches.some((b) => b.code === item.code)
                  ? action("追溯", "trace-" + i)
                  : "") +
                (item.status === "已关闭"
                  ? ""
                  : action(
                      item.status === "待处理" ? "接手" : "关闭",
                      "resolve-" + i,
                    )),
            ]),
          )
        : note("尚无人工上报，车辆故障、温控越限和任务异常会汇入这里。")) +
      title("自动预警 · " + auto.length + " 项") +
      note(
        "预计每趟晚发 2 分钟时，" +
          minute(ctx.cfg.deadline) +
          " 前可供 " +
          fmt(stressed) +
          " 份，比当前少 " +
          fmt(result.delivery.onTime - stressed) +
          " 份。",
      ) +
      (auto.length
        ? table(["风险", "影响", "责任岗位", "操作"], auto)
        : note("当前排班、配送及库存均满足计划。"))
    );
  }
  function trace() {
    const r = summary.result;
    const index = Math.max(
      0,
      r.batches.findIndex((b) => b.code === lot),
    );
    const batch = r.batches[index];
    lot = batch.code;
    const scope = recallScope(r, lot);
    const recall = recalls.find(
      (record) => record.code === lot && !record.released,
    );
    const affected = recall?.affected ?? scope.affected;
    const held = ctx.holds.has(lot);
    return (
      title("食安追溯与模拟召回", action("查回单", "receipts")) +
      `<div class="ops-fields">${select(
        "batch",
        "原料批次",
        r.batches.map((b) => b.code + " · " + b.name + " · " + b.type),
        index,
      )}
      ${number("temp", "测量温度 / ℃", 8, -60, 160, 0.1)}
      ${number("limit", "模拟上限 / ℃", 6, -60, 160, 0.1)}
      <label>责任人<input name="inspector" value="品控员 01" required maxlength="28"></label>
      ${action("登记测温", "temp", true)}</div>` +
      note(
        "温度上限用于演练，按现场工艺调整。超限生成待处理事件，经确认后拦截关联订单。",
      ) +
      metrics([
        ["原料来源", escape(batch.supplier)],
        ["涉及出库箱", boxes(batch.first, batch.last)],
        ["关联订单", affected.length + " 单"],
        ["整单影响", fmt(recall?.quantity ?? scope.quantity) + " 份"],
      ]) +
      note(
        "拦截或解除会重排配送，重置本轮任务和签收状态。召回记录保留受影响的客户与车辆。",
      ) +
      title(
        held ? "已拦截 · 发运暂停" : "核对召回范围",
        action(held ? "复核并解除拦截" : "确认模拟召回并拦截", "recall", true),
      ) +
      table(
        ["客户 / 订单", "备料至出库 / 餐箱", "数量", "原计划车辆 / 签收"],
        affected.map((o) => [
          escape(o.customer) + " · " + escape(o.id),
          stamp(ctx.plan.events[0][o.first].start) +
            " – " +
            stamp(ctx.plan.events[3][o.last].end) +
            "<br>" +
            action(boxes(o.first, o.last) + " · 追踪", "lot-" + o.last),
          fmt(o.quantity),
          o.shipments
            .map(
              (s, i) =>
                s.vehicle +
                " · " +
                minute(s.arrival) +
                " · " +
                escape(o.evidence?.[i] ?? dashboard.receipt(o, i)),
            )
            .join("<br>") || "暂停发运",
        ]),
      ) +
      title("本轮处置记录") +
      (temps.length
        ? table(
            ["时间", "批次", "责任人", "记录"],
            temps.map((row) => row.map(escape)),
          )
        : note("暂无测温和召回记录。"))
    );
  }
  function taskView() {
    const blocked =
      ctx.holds.size > 0 || summary.result.team.people > ctx.cfg.staff;
    return (
      title(
        "班组任务 · " + fmt(tasks.length) + " 项",
        issued
          ? flag("已模拟下发")
          : action("负责人确认并模拟下发", "issue", true, blocked),
      ) +
      note(
        blocked
          ? "存在拦截批次或排班人数不足，请先完成处置。"
          : "模拟岗位可改为具体经办人。任务按本轮订单生成，订单或排班变更后需重新确认。",
      ) +
      table(
        ["任务", "开工 / 发车", "工作内容", "经办人", "进度", "操作"],
        tasks.map((t, i) => [
          t.title,
          stamp(t.at),
          escape(t.content),
          issued
            ? escape(t.owner)
            : `<input aria-label="${t.title}经办人" data-owner="${i}" maxlength="36" required value="${escape(t.owner)}">`,
          t.status,
          !issued || t.status === "已完成" || t.status === "异常"
            ? "—"
            : action(
                t.status === "待接单"
                  ? "接单"
                  : t.status === "已接单"
                    ? "开始"
                    : "完成",
                "step-" + i,
                true,
              ) + action("报异常", "fault-" + i),
        ]),
      ) +
      (tasks.some((t) => t.status === "异常")
        ? action("处理任务异常", "alerts")
        : "")
    );
  }
  function value() {
    const p = params;
    return (
      title("本餐经营测算", action("查看成本明细", "cost")) +
      `<div class="ops-fields">${number("leftovers", "预计剩餐 / 份", p.leftovers, 0, summary.result.released)}
      ${number("disposal", "处理费 / 元每份", p.disposal, 0, 500, 0.01)}
      ${number("penalty", "迟供损失 / 元每份", p.penalty, 0, 1000, 0.01)}
      ${number("month", "月营业天数", p.month, 1, 31)}${number("year", "年营业天数", p.year, 1, 366)}
      ${number("actualCost", "实录总成本 / 元（选填）", p.actualCost, 0, 100000000, 0.01).replace(" required", "")}
      ${number("actualSales", "实录收入 / 元（选填）", p.actualSales, 0, 100000000, 0.01).replace(" required", "")}</div>
      <div id="ops-economics"></div>`
    );
  }
  function economics() {
    const host = $("economics");
    const fields = body.querySelectorAll("input");
    if (![...fields].every((el) => el.validity.valid)) {
      host.innerHTML = note("请检查经营参数。");
      return;
    }
    for (const el of fields)
      params[el.name] = el.value === "" ? "" : Number(el.value);
    const p = params;
    const {
      result: r,
      staffUse,
      load,
      onTime,
      emptyMinutes,
      lossCost,
    } = summary;
    const f = forecast(ctx, summary, p);
    const actual = p.actualCost !== "" && p.actualSales !== "";
    host.innerHTML =
      metrics([
        ["打包人员利用率", staffUse + "%"],
        ["车次平均装载率", load + "%"],
        ["按时供餐率", onTime + "%"],
        [
          "原料损耗率",
          percent(
            summary.loss,
            r.food.reduce((a, i) => a + i.need, 0),
          ),
        ],
      ]) +
      metrics([
        ["预计每份成本", cash(r.cost / r.demand)],
        ["预计每份利润", cash(f.margin / r.demand)],
        [
          "实录每份成本",
          p.actualCost === "" ? "待填" : cash(p.actualCost / r.demand),
        ],
        [
          "实录每份利润",
          actual ? cash((p.actualSales - p.actualCost) / r.demand) : "待填",
        ],
      ]) +
      title("可控损耗") +
      metrics([
        ["原料损耗", cash(lossCost)],
        ["剩餐生产成本", cash(f.wasteCost)],
        ["剩餐处理费", cash(f.handling)],
        [
          "空驶返厨 " + emptyMinutes + " 分",
          cash(emptyMinutes * ctx.cfg.minuteFee),
        ],
      ]) +
      title("优化效益 · 按同类餐次外推") +
      metrics([
        [
          "较单台顺序装车多准时",
          fmt(r.delivery.onTime - f.base.delivery.onTime) + " 份",
        ],
        ["单日净效益", cash(f.day)],
        ["月度估算", cash(f.month)],
        ["年度估算", cash(f.year)],
      ]) +
      note(
        "以当前订单、人员单价和车辆数下的单台顺序装车为基准。单日净效益 = 基准成本 − 当前成本 + 多准时份数 × 迟供损失。每天按一次同类午餐估算。",
      ) +
      note(
        "剩餐按未售出估算。损耗、剩餐生产和空驶已计入成本。人员利用率按打包忙时人秒占可用人秒计算，分母为可用人数 × 开班至打包结束时长。",
      );
  }

  const pages = { order, revision, prep, alerts, trace, tasks: taskView, value };
  $("tabs").innerHTML = tabs
    .map(
      ([id, label, symbol]) =>
        `<button data-tab="${id}">${icon(symbol)}${label}</button>`,
    )
    .join("");
  function render(page = tab, feedback = "") {
    clearTimeout(calculationTimer);
    const scroll = tab === page ? body.scrollTop : 0;
    tab = page;
    $("context").textContent =
      ctx.label + " · " + fmt(ctx.plan.demand) + " 份午餐 · 本轮模拟";
    for (const b of $("tabs").children)
      b.setAttribute("aria-pressed", b.dataset.tab === (tab==="revision" ? "order" : tab));
    body.innerHTML = pages[tab]();
    if (tab === "order") calculate();
    if (tab === "revision") refreshRevision();
    if (tab === "value") economics();
    body.scrollTop = scroll;
    message(feedback);
    paintRail();
  }
  function open(page) {
    prepare();
    sync();
    if (page === "compare") return dashboard.open(true);
    dialog.showModal();
    render(page);
  }
  function invalidate() {
    ctx = null;
  }
  function reset() {
    orderKey = null;
    planKey = null;
    riskSettings.drop = 5;
    riskSettings.delay = 2;
    ctx = null;
  }
  function snapshotRecord() {
    // A fault refers to a live task object. JSON only retains the task index.
    return structuredClone({
      orderKey, planKey, issued, params, temps, recalls,
      orderForm, revisionForm, riskSettings,
      tasks: tasks.map(({ owner, status, previous }) => ({ owner, status, previous })),
      issues: issues.map(({ task, ...issue }) => ({ ...issue, taskIndex: tasks.indexOf(task) })),
    });
  }
  function restore(record) {
    reset();
    params = { ...defaultParams };
    sync();
    if (record?.orderKey === orderKey) {
      const saved = structuredClone(record);
      params = { ...params, ...saved.params };
      temps = saved.temps ?? [];
      recalls = saved.recalls ?? [];
      const samePlan = saved.planKey === planKey && saved.tasks?.length === tasks.length;
      if (samePlan) {
        if (saved.orderForm) orderForm = saved.orderForm;
        if (saved.revisionForm && summary.result.lines[saved.revisionForm.index]) revisionForm = saved.revisionForm;
        if (saved.riskSettings) Object.assign(riskSettings,saved.riskSettings);
        issued = saved.issued;
        tasks.forEach((task, i) => {
          const { owner, status, previous } = saved.tasks[i];
          Object.assign(task, { owner, status, previous });
        });
      }
      issues = (saved.issues ?? []).map(({ taskIndex, ...issue }) => ({
        ...issue, task: samePlan ? tasks[taskIndex] ?? null : null,
      }));
    }
    if (dialog.open) render();
    else paintRail();
  }
  function updateHold(code, active) {
    dashboard.setHold(code, active);
    invalidate();
    refresh();
    sync();
  }
  const field = (name) => body.querySelector('[name="' + name + '"]');
  const now = () => new Date().toLocaleTimeString("zh-CN", { hour12: false });
  function quality(actionId) {
    const person = field("inspector").value.trim();
    if (!person) return message("请填写责任人。");
    const name = summary.result.batches.find((b) => b.code === lot).name;
    if (actionId === "temp") {
      if (!field("temp").reportValidity() || !field("limit").reportValidity())
        return;
      const temp = field("temp").valueAsNumber;
      const limit = field("limit").valueAsNumber;
      const text =
        temp +
        " ℃ · 上限 " +
        limit +
        " ℃ · " +
        (temp > limit ? "超限" : "正常");
      temps.unshift([now(), lot, person, text]);
      if (temp > limit) {
        report(
          "温控超限",
          lot + " " + name + " · " + text,
          person,
          "核查餐箱、隔离并复测",
        );
        issues[0].code = lot;
      }
      message(
        temp > limit
          ? "已生成温控异常，请核对下方订单并确认处置。"
          : "测温已登记。",
      );
      const values = [temp, limit, person];
      render("trace", $("feedback").textContent);
      ["temp", "limit", "inspector"].forEach(
        (key, i) => (field(key).value = values[i]),
      );
      changed("登记批次测温 · " + lot);
      return;
    }
    const held = ctx.holds.has(lot);
    if (held) {
      const record = recalls.find((r) => r.code === lot && !r.released);
      if (record) record.released = true;
      temps.unshift([now(), lot, person, "复核并解除模拟拦截"]);
    } else {
      const scope = recallScope(summary.result, lot);
      const affected = scope.affected.map((o) => ({
        ...o,
        evidence: o.shipments.map((s, i) => dashboard.receipt(o, i)),
      }));
      recalls.push({ ...scope, affected, code: lot });
      temps.unshift([
        now(),
        lot,
        person,
        "模拟召回 " +
          scope.quantity +
          " 份 · " +
          affected.map((o) => o.customer + "（" + o.id + "）").join("、") +
          " · " +
          (scope.vehicles.join("、") || "待发运"),
      ]);
      report(
        "批次召回",
        lot + " · " + scope.affected.length + " 单，" + scope.quantity + " 份",
        person,
        "复核回单与补供安排",
      );
      issues[0].code = lot;
    }
    updateHold(lot, !held);
    changed((held ? "复核解除召回 · " : "登记批次召回 · ") + lot);
    render(
      "trace",
      held
        ? "已解除本批次模拟拦截，请复核排班。"
        : "已锁定关联订单，配送和营收已重算。",
    );
  }
  function handleTask(key, index) {
    if (key === "issue") {
      if (
        issued ||
        ctx.holds.size ||
        summary.result.team.people > ctx.cfg.staff
      )
        return;
      if (tasks.some((t) => !t.owner.trim()))
        return message("所有任务都需指定经办人。");
      issued = true;
      for (const t of tasks) t.status = "待接单";
      changed("下发班组任务 · " + tasks.length + " 项");
      return render(
        "tasks",
        "负责人已确认，本轮模拟下发 " + tasks.length + " 项。",
      );
    }
    const task = tasks[index];
    if (!issued || !task || task.status === "已完成" || task.status === "异常")
      return;
    if (key === "fault") {
      report(
        "任务异常",
        task.title + " · " + task.content,
        task.owner,
        "核查现场，关闭异常后恢复原进度",
        "",
        task,
      );
      task.previous = task.status;
      task.status = "异常";
    } else {
      task.status = { 待接单: "已接单", 已接单: "执行中", 执行中: "已完成" }[
        task.status
      ];
    }
    render("tasks", task.title + " · " + task.status + " · " + now());
    changed(task.title + " · " + task.status);
  }
  function execute(key, index) {
    if (key === "exportRevision" && revisionReport && tab === "revision")
      return downloadRows(revisionRows(revisionReport), "模拟改单与供餐影响.csv");
    if (Object.hasOwn(pages, key)) return render(key);
    const bizPages = { recipe: 3, shift: 2, cost: 1, receipts: 5 };
    if (Object.hasOwn(bizPages, key)) {
      dialog.close();
      dashboard.page(bizPages[key]);
      return;
    }
    if (key === "compare") {
      dialog.close();
      dashboard.open(true);
      return;
    }
    if (key === "lot") {
      dialog.close();
      read().inspect(index);
      return;
    }
    if (key === "temp" || key === "recall") return quality(key);
    if (["issue", "step", "fault"].includes(key)) return handleTask(key, index);
    if (key === "alternative" || key === "fallback") {
      const choice = key === "fallback" ? stress?.fallback : quote?.alternative;
      if (!choice) return;
      riskSettings.expanded = true;
      field("quantity").value = choice.quantity;
      if (choice.opening !== null)
        field("openMinute").value = choice.opening / 60;
      calculate();
      changed("采用备选试算条件");
      $("stress")?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (key === "maximum" && quote) {
      field("quantity").value = quote.max;
      calculate();
      return changed("按供餐上限试算");
    }
    if (key === "adopt" && quote?.full) {
      const q = quote;
      dialog.close();
      accept(q);
      open("tasks");
      return message(
        "已追加 " +
          q.addition.quantity +
          " 份模拟订单。请核对工位、车辆和经办人。",
      );
    }
    if (key === "live" || key === "solve" || key === "emergency") {
      if (key === "live" && !field("quantity").reportValidity()) return;
      const text =
        key === "live"
          ? "此刻插单" +
            field("quantity").valueAsNumber +
            "份，按时供餐怎么排？"
          : issues[index]?.question;
      dialog.close();
      emergency(text);
      return;
    }
    if (key === "report") {
      const [type, owner, solution, question] =
        reportTypes[Number(field("event").value)];
      report(
        type,
        field("impact").value.trim() || question || "核对库存缺口",
        field("owner").value.trim() || owner,
        solution,
        question,
      );
      changed("登记异常 · " + type);
      return render("alerts", "已登记 " + type + "，等待责任人接手。");
    }
    if (key === "resolve") {
      const item = issues[index];
      item.status = item.status === "待处理" ? "处理中" : "已关闭";
      if (item.status === "已关闭" && item.task && tasks.includes(item.task))
        item.task.status = item.task.previous;
      changed(item.type + " · " + item.status);
      return render("alerts", item.type + " · " + item.status + " · " + now());
    }
  }
  body.addEventListener(
    "toggle",
    (e) => {
      if (e.target === $("stress")) riskSettings.expanded = e.target.open;
    },
    true,
  );
  body.addEventListener("input", (e) => {
    if (tab === "revision") return refreshRevision(e.target.name === "index");
    if (e.target.closest("#ops-stress")) return refreshRisk();
    if (e.target.dataset.owner !== undefined)
      tasks[e.target.dataset.owner].owner = e.target.value;
    if (tab === "order") {
      quote = null;
      $("quote").innerHTML = note("正在重新测算…");
      clearTimeout(calculationTimer);
      calculationTimer = setTimeout(calculate, 160);
    }
    if (tab === "value") economics();
  });
  body.addEventListener("change", (e) => {
    if (tab === "revision") {
      // The input event already updated the result. Replacing the export
      // button again on blur can detach it between pointerdown and click.
      if (revisionReport) changed("模拟改单测算 · " + revisionReport.id + " · " + revisionReport.quantity + " 份");
      return;
    }
    if (e.target.dataset.owner !== undefined) changed("调整任务经办人");
    if (tab === "value" && [...body.querySelectorAll("input")].every(el => el.validity.valid))
      changed("更新本餐经营测算");
    if (e.target.name === "batch") {
      lot = summary.result.batches[Number(e.target.value)].code;
      render("trace");
    }
    if (tab === "order" && !quote) calculate();
    if (tab === "order" && quote && e.target.validity.valid) changed("更新接单测算条件");
  });
  dialog.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.id === "ops-close") return dialog.close();
    if (b.dataset.tab) return render(b.dataset.tab);
    if (!b.dataset.action) return;
    const [key, id] = b.dataset.action.split("-");
    if (key === "trace" && id !== undefined) lot = issues[Number(id)].code;
    execute(key, Number(id));
  });
  $("open").onclick = () => open("order");
  document.querySelector(".stage").addEventListener("click", (e) => {
    const b = e.target.closest("[data-ops]");
    if (b) open(b.dataset.ops);
  });
  function vehicleFailure(incident) {
    const { original, replacement, delay } = incident;
    report(
      "车辆故障",
      original.vehicle +
        " 第 " +
        original.number +
        " 趟，" +
        original.quantity +
        " 份",
      "配送调度",
      "已模拟改派 " + replacement.vehicle + " · 延后 " + delay + " 分钟",
    );
    paintRail();
    changed("登记车辆故障 · " + original.vehicle);
  }
  return {
    openRevision: () => open("revision"),
    sync,
    invalidate,
    reset,
    snapshotRecord,
    restore,
    vehicleFailure,
    get active() {
      return dialog.open;
    },
  };
}
