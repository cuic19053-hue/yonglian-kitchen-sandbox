import { cash, fmt, minute, escape } from "./line-dashboard.js";
import { at, stamp } from "./line-engine.js";
import { batchList, impactOf, compareRisk } from "./line-strategy.js";

const signed = (n) => (n > 0 ? "+" : "") + fmt(n);
function fact(title, value, detail) {
  return `<div><small>${title}</small><b>${value}</b><small>${detail}</small></div>`;
}

export function riskSummary(result, v, delay = 10) {
  const comparison = compareRisk(result, v, delay);
  if (!comparison) return "";
  const { difference, extra, advance } = comparison;
  const spent = difference > 0 ? "多花 " + cash(difference) : "成本相同";
  const time =
    advance > 0
      ? "提前 " + advance + " 分钟"
      : advance < 0
        ? "推迟 " + -advance + " 分钟"
        : "时间相同";
  const outcome =
    extra > 0
      ? `能多按时供应 ${fmt(extra)} 份，平均每份多花 ${cash(difference / extra)}`
      : extra < 0
        ? `按时供餐减少 ${fmt(-extra)} 份`
        : "准时供餐数量相同";
  return `抗延误方案比最低成本方案${spent}，正常发车时末站${time}。${delay ? "每趟晚发 " + delay + " 分钟时" : "正常发车时"}，${outcome}。`;
}

export function recap(result, v, index, delay) {
  const comparison = compareRisk(result, v, delay);
  if (!comparison) return "";
  const { low, safe } = comparison;
  function card(item, title) {
    const {
      choice,
      increase,
      scenario: { served, last },
    } = item;
    const selected = item.index === index;
    return `<button class="recap-option" data-recap-choice="${item.index}" aria-pressed="${selected}">
       <span><b>${title}</b><small>${selected ? "已选方案" : "点击选用"}</small></span>
       <span><strong>+${cash(increase)}</strong><small>${choice.people} 人 · ${choice.vehicles} 辆车</small></span>
       <span>${delay ? "晚发后" : "正常发车时"} ${minute(last)} 供完<small>${last > v.deadline ? "超时 " + (last - v.deadline) : "预留 " + (v.deadline - last)} 分钟</small></span>
       <span class="recap-bar"><i style="width:${(100 * served) / v.demand}%"></i></span>
       <span>按时 ${fmt(served)} 份<b class="${served < v.demand ? "risk" : ""}">${served === v.demand ? "全部准时" : "迟供 " + fmt(v.demand - served) + " 份"}</b></span>
     </button>`;
  }
  const choice = result.choices[index];
  const diff = impactOf(result.reference, choice, v.days, v.loss);
  return `<section class="recap-summary">
    <div><small>正常发车 · ${minute(v.deadline)} 供餐截止 · 模拟 ${fmt(v.demand)} 份午餐</small>
    <h3>按时多供 ${fmt(diff.extra)} 份，末站提前 ${diff.minutes} 分钟</h3>
    <p>原排班按时供应 ${fmt(result.reference.served)} 份。所选方案增支 ${cash(-diff.saving)}，每多一份准时餐，平均增支 ${cash(-diff.saving / diff.extra)}。</p></div>
    <div class="recap-limit"><small>增支预算余量</small><strong>${cash(v.budget + diff.saving)}</strong><small>上限 ${cash(v.budget)}</small></div>
   </section>
   <div class="recap-test"><b>如果每趟车都晚发呢？</b><div>${[0, 5, 10, 15, 20, 30].map((n) => `<button data-slip="${n}" aria-pressed="${delay === n}">${n ? n + " 分钟" : "正常"}</button>`).join("")}</div></div>
   <section class="recap-options">${card(low, "最低成本")}${card(safe, "抗延误")}</section>
   <p class="recap-explain">${riskSummary(result, v, delay)}</p>
   <div class="recap-links"><button data-replay-story>重播路演</button><button data-continue>继续追问与调参 →</button></div>`;
}

export function benefits(result, choice, v) {
  const before = result.reference;
  if (!before?.valid || !choice)
    return "<p>当前人车不足，原排班无法运行，暂不折算年度效益。</p>";
  const diff = impactOf(before, choice, v.days, v.loss);
  const annualLabel = v.loss
    ? "年度净效益估算"
    : diff.annual < 0
      ? "年度增支估算"
      : "年度节支估算";
  const annualAmount = v.loss ? diff.annual : Math.abs(diff.annual);
  const basis = v.loss
    ? `每份迟供损失按 ${cash(v.loss)} 估算。`
    : "迟供损失按 0 元计算，仅计直接成本。";
  const threshold =
    diff.extra > 0 && diff.saving < 0
      ? `每多一份准时餐，平均增支 ${cash(-diff.saving / diff.extra)}。`
      : "";
  const change = (n) => (n < 0 ? "增支 " + cash(-n) : "节省 " + cash(n));
  return `<section class="plan-benefit">
 <div class="benefit-grid">
 ${fact("按时供餐", signed(diff.extra) + " 份", fmt(before.served) + " → " + fmt(choice.served) + " 份")}
 ${fact("末站供完", diff.minutes === 0 ? "持平" : (diff.minutes > 0 ? "提前 " : "推迟 ") + Math.abs(diff.minutes) + " 分钟", minute(before.last) + " → " + minute(choice.last))}
 ${fact("每餐次成本", change(diff.saving), cash(before.cost) + " → " + cash(choice.cost))}
 ${fact(annualLabel, cash(annualAmount), v.days + " 天 · 每天 1 餐")}
 </div>
 <p>以相同餐量、单台打包、顺序装车为基准。打包人工${change(diff.labor)}，配送含租车${change(diff.freight)}。${threshold}按同类场景每年 ${v.days} 天估算。${basis}</p>
 </section>`;
}

export function insights(
  ctx,
  v,
  result,
  index,
  showImpact,
  report = false,
  slip = 10,
) {
  const { reverse: r, supply, reference } = result;
  const c = result.choices[index];
  const blocks = [];
  if (v.now) {
    const rows = at(ctx.plan, v.now);
    const made = rows[3].done;
    const sent =
      (ctx.committed ?? reference?.detail)?.delivery.trips.filter(
        (t) => t.depart * 60 <= v.now,
      ) ?? [];
    const quantity = sent.reduce((n, t) => n + t.quantity, 0);
    blocks.push(
      `<div class="plan-note"><b>${stamp(v.now)} 插单 +${fmt(v.demand - ctx.plan.demand)} 份</b> 已锁定 ${fmt(made)} 份出库、${sent.length} 趟发车（${fmt(quantity)} 份），剩余 ${fmt(v.demand - made)} 份重排。</div>`,
    );
  }
  if (r) {
    const min = r.minimum;
    const target = min
      ? `最低增支 ${cash(r.need)} · 增派 ${Math.max(0, min.people - result.staff)} 人 / ${Math.max(0, min.vehicles - result.vehicles)} 辆车`
      : supply.quantity > supply.count
        ? "仍有订单被拦截，需先补供"
        : `搜索范围内最快 ${minute(r.earliest.last)} 供完，需放宽 ${r.earliest.last - v.deadline} 分钟`;
    const verdict = r.full
      ? `预算内 ${fmt(r.full)} 组达标`
      : min
        ? `预算还差 ${cash(r.need - v.budget)}`
        : "无法按时供齐";
    let action = "";
    if (!report && !r.full) {
      if (min) action = "<button data-increase>按最低预算测算 →</button>";
      else if (supply.quantity === supply.count && r.earliest.last <= 300)
        action = "<button data-relax>放宽到最快时刻 →</button>";
    }
    const ref = reference.valid
      ? "同量单台顺序装车成本"
      : "缺人或缺车，按基础固定与材料成本";
    blocks.push(`<section class="plan-note"><b class="${r.full ? "" : "risk"}">${verdict}</b> ${target}。${action}
   <details${report ? " open" : ""}><summary>预算 ${cash(v.budget)}　·　${ref} ${cash(reference.cost)}　·　${fmt(r.within)} 组未超预算</summary>
   <p>枚举最多 ${v.helpers ? result.staff + v.helpers : 8} 人、${v.reserve ? result.vehicles + v.reserve : 8} 辆车、${result.tables} 台设备及整分钟开台时间。人工按班次计，额外车辆每辆 ${cash(v.hire)}。增派上限 0 表示自动搜索。抗延误按后续每趟再晚发 10 分钟测算。</p>
   ${min ? `<p>全量达标的独立下限为 ${r.minPeople} 人、${r.minCars} 辆车，两项可能来自不同方案。最低增支组合共 ${min.people} 人、${min.vehicles} 辆车，${minute(min.last)} 供完。</p>` : ""}
   </details></section>`);
  }
  if (supply && (v.batch || supply.quantity)) {
    const lot = batchList(ctx, v.demand).find((l) => l.code === v.batch);
    blocks.push(`<section class="plan-note"><b class="risk">${lot ? escape(lot.name) + " " + lot.code : "已拦截批次"} · 隔离 ${fmt(supply.quantity)} 份</b>
    关联 ${supply.affected.length} 单，独立补供 ${fmt(supply.count)} 份，待补 ${fmt(supply.quantity - supply.count)} 份。
    <details${report || v.batch ? " open" : ""}><summary>查看受影响的客户与替代批次</summary>
      <p>${supply.affected.map((o) => escape(o.id) + " " + escape(o.customer) + " " + o.quantity + " 份").join("　") || "该批次未涉及本轮订单"}</p>
      <p>${supply.sources.map((o) => o.name + " " + o.lot + " · " + o.vehicle + " · " + o.quantity + " 份").join("　")}${supply.count ? "　补供合计 " + cash(supply.cost) : "原订单停止发运。可模拟使用独立库存和车辆补供。"}</p>
    </details></section>`);
  }
  if (showImpact || report) {
    blocks.push(benefits(result, c, v));
    const explanation = riskSummary(result, v, slip);
    if (explanation) {
      blocks.push('<p class="risk-summary">' + explanation + "</p>");
      if (report) {
        const { low, safe } = compareRisk(result, v, slip);
        const rows = [low, safe].map(
          ({ scenario, increase }, i) =>
            `<tr><td>${i ? "抗延误" : "最低成本"}</td><td>${cash(increase)}</td><td>${minute(scenario.last)}</td><td>${fmt(scenario.served)} 份</td><td>${fmt(v.demand - scenario.served)} 份</td></tr>`,
        );
        blocks.push(
          `<b>按未发车车次额外晚发 ${slip} 分钟复算</b><div class="inc-scroll"><table><thead><tr><th>方案</th><th>较基准增支</th><th>末站供完</th><th>按时供餐</th><th>未按时供餐</th></tr></thead><tbody>${rows.join("")}</tbody></table></div><h4>原定发车时间下的测算</h4>`,
        );
      }
    }
  }
  return blocks.join("");
}
