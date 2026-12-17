import { minute, fmt, cash, escape } from "./line-dashboard.js";
import { stamp } from "./line-engine.js";

const sign = n => n > 0 ? "+" + fmt(n) : fmt(n);
const kg = n => (n>0 ? "+" : "") + n;
const change = n => '<b class="' + (n>0 ? "rv-late" : n<0 ? "rv-early" : "") + '">' + sign(n) + '</b>';
const difference = n => n > 0 ? "增加 " + cash(n) : n < 0 ? "减少 " + cash(-n) : "不变";

function customers(report) {
  return report.customers.map(row => {
    const steps = row.steps.map((s,i) => `<div>
      <small>${report.scenarios[i].title}</small>
      <strong>${minute(s.last)}</strong>
      <b class="${s.late?"rv-late":"rv-early"}">${s.late?fmt(s.late)+" 份迟供":"准时"}</b>
      <small>${s.minutes ? "最迟 "+s.minutes+" 分钟" : "余 "+(report.deadline-s.last)+" 分钟"}</small>
    </div>`).join("");
    const evidence = row.steps.map((s,i) => `<p><b>${report.scenarios[i].title}</b> · ${s.trips.map(t=>
      escape(t.vehicle)+" 第"+t.trip+"趟 "+fmt(t.quantity)+" 份 "+minute(t.serve)+" 供餐").join("　/　")}</p>`).join("");
    return `<article class="rv-customer" data-changed="${row.id===report.id}">
      <div class="rv-name"><b>${escape(row.customer)}</b><small>${escape(row.id)} · ${row.zone}</small><strong>${row.steps[0].quantity}${row.id===report.id?" → "+report.quantity:""} 份</strong></div>
      <div class="rv-times">${steps}</div>
      <details><summary>迟供变化　改单 ${change(row.quantityImpact)} 份 · 资源 ${change(row.resourceImpact)} 份</summary>${evidence}</details>
    </article>`;
  }).join("");
}

export function revisionView(report) {
  const [old, revised, adjusted] = report.scenarios;
  const token = s => s.opening === null ? "单台" : stamp(s.opening).slice(0,5)+" 加开";
  const late = report.customers.filter(c=>c.steps[2].late);
  const extraStaff = Math.max(0,adjusted.staff-report.available);
  const newRisk = report.customers.filter(c=>c.resourceImpact>0);
  const notice = newRisk.length ? "调资源后，" + newRisk.slice(0,4).map(c=>escape(c.customer)+" 迟供增加 "+fmt(c.resourceImpact)+" 份").join("、") +
    (newRisk.length>4 ? "等 "+newRisk.length+" 单" : "")+"。" : "";
  return `<div class="ops-result rv-summary"><div>
    <h3>迟供份数　${fmt(old.late)} → ${fmt(revised.late)} → <b>${fmt(adjusted.late)}</b></h3>
    <span>原方案 → 只改餐量 → 再调资源　·　供餐截止 ${minute(report.deadline)}</span></div>
    <button type="button" data-action="exportRevision">导出测算 CSV</button></div>
    <p class="rv-verdict" data-alert="${!!(late.length||adjusted.pending||extraStaff)}">
    ${notice}调后${late.length ? "还有 "+late.length+" 单迟供" : "可全部按时供餐"}，11:00 ${adjusted.pending ? "还有 "+fmt(adjusted.pending)+" 份未出库":"前可全部出库"}。${extraStaff ? "需另补 "+extraStaff+" 名打包员。":""}
    调资源使预计总成本${difference(report.resourceCost)}。</p>
    <div class="rv-cards">${customers(report)}</div>
    <h3>备货差额 <small>整餐 ${old.demand} → ${revised.demand} 份 · 预计补采金额${difference(report.purchaseDelta)}</small></h3>
    <div class="ops-table"><table><thead><tr><th>食材</th><th>原需求 → 新需求 / kg</th><th>库存 / kg</th><th>原补采 → 新补采 / kg</th><th>增减 / kg</th></tr></thead>
    <tbody>${report.food.map(f=>`<tr><td>${escape(f.name)}</td><td>${f.need} → ${f.nextNeed}</td><td>${f.stock}</td><td>${f.buy} → ${f.nextBuy}</td><td>${kg(f.more)}</td></tr>`).join("")}</tbody></table></div>
    <h3>排班依据 <small>按同一组客户、片区、餐标和车辆容量重排</small></h3>
    <div class="ops-table"><table><thead><tr><th>方案</th><th>打包安排</th><th>车辆</th><th>出完时间</th><th>超时出库</th><th>预计总成本</th></tr></thead>
    <tbody>${report.scenarios.map(s=>`<tr><td>${s.title}</td><td>${token(s)} · ${s.tables} 台 × ${s.workers} 人</td><td>${s.vehicles} 辆</td><td>${stamp(s.finish)}</td><td>${s.pending} 份</td><td>${cash(s.cost)}</td></tr>`).join("")}</tbody></table></div>
    <p class="ops-note">各单按车次汇总超过供餐截止的份数。改单差额相对原方案，资源差额相对只改餐量。需求克数按份数 × 每份净重 ÷（1 − 损耗率）向上取整，超出库存部分计补采。补采金额单列，食材耗用成本已计入预计总成本。假定补采、人员与车辆可按时到位。全部为模拟，不会改动原订单或派车。</p>`;
}

