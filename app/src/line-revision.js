import { schedule, stamp, maxDemand, changeAt, cutoff } from "./line-engine.js";
import { allocateOrders, calculateBusiness, zones } from "./line-business.js";

// One lunch, before work starts. Keep the customer list and order sequence fixed
// even when the demo would ordinarily redistribute total demand between schools.
const kgDiff = (a, b) => (Math.round(a * 1000) - Math.round(b * 1000)) / 1000;
const moneyDiff = (a, b) => (Math.round(a * 100) - Math.round(b * 100)) / 100;
const clock = minutes => stamp(minutes * 60).slice(0,5);
function summarize(line, deadline) {
  const {shipments} = line;
  const late = shipments.reduce((n,s) => n + (s.serve > deadline ? s.quantity : 0), 0);
  const served = shipments.reduce((n,s) => n + s.quantity,0);
  if (served !== line.quantity) throw Error("订单 " + line.id + " 的车次未覆盖全部餐量，暂停比较。");
  const last = Math.max(...shipments.map(s=>s.serve));
  return { quantity:line.quantity, last, late, minutes:Math.max(0,last-deadline),
    trips:shipments.map(s=>({vehicle:s.vehicle, trip:s.trip, quantity:s.quantity, serve:s.serve})) };
}

export function compareRevision(ctx, input) {
  const {plan, orders, settings, cfg, holds} = ctx;
  if (holds.size) throw Error("存在批次拦截，先复核受影响批次，再做班前改单测算。");
  if (plan.resume || orders.some(o=>o.sent || o.shipments?.length))
    throw Error("已有开工或发运记录，请使用生产中插单并核实已发数量。");
  const base = allocateOrders(plan.demand,orders);
  const { id, quantity, workers, tables, openMinute, vehicles, hire } = input;
  const target = base.find(o=>o.id === id);
  if (!target || new Set(base.map(o=>o.id)).size !== base.length) throw Error("请核对原订单号。");
  const demand = plan.demand - target.quantity + quantity;
  if (!Number.isInteger(quantity) || quantity < 1 || demand > maxDemand)
    throw Error("改单后餐量须为正整数，整餐合计不超过 " + maxDemand + " 份。");
  if (!Number.isInteger(workers) || workers < 1 || workers > 4 || ![1,2].includes(tables)
    || !Number.isInteger(openMinute) || openMinute < 0 || openMinute >= 60
    || !Number.isInteger(vehicles) || vehicles < cfg.vehicles || vehicles > 8
    || !Number.isFinite(hire) || hire < 0 || hire > 10000 || Math.abs(hire * 100 - Math.round(hire * 100)) > 1e-6)
    throw Error("请核对打包人员、台数、车辆和单价。");
  const revised = base.map(o => o.id === id ? {...o,quantity} : o);
  const shift = {...settings,workers};
  const reservations = [...(cfg.reservations ?? [])];
  for (let v=cfg.vehicles+1; v<=vehicles; v++) reservations.push({vehicle:v,fee:hire});
  const options = [
    ["原方案",plan,settings,base,cfg],
    ["只改餐量",schedule(demand,plan.extra,plan.opening ?? changeAt,settings),settings,revised,cfg],
    ["再调资源",schedule(demand,tables===2,openMinute*60,shift),shift,revised,{...cfg,vehicles,reservations}],
  ];
  const scenarios = options.map(([title, work, team, lines, config]) => {
    const r=calculateBusiness(work,team,lines,config);
    const byOrder = new Map(r.lines.map(line=>[line.id,summarize(line,cfg.deadline)]));
    return {title, demand:work.demand, finish:work.finish, late:work.demand-r.delivery.onTime,
      pending:work.demand-work.onTime, staff:r.team.people, vehicles:config.vehicles, opening:work.opening,
      tables:work.extra?2:1, workers:team.workers, cost:r.cost, purchase:r.purchase, food:r.food, byOrder};
  });
  const [old, changed, adjusted] = scenarios;
  const customers = base.map(order => {
    const steps = scenarios.map(s=>s.byOrder.get(order.id));
    const [before, after, result] = steps;
    return { id:order.id, customer:order.customer, zone:zones[order.zone], steps,
      quantityImpact:after.late-before.late, resourceImpact:result.late-after.late,
      difference:result.last-before.last };
  });
  const food = old.food.map((row,i) => {
    const after = changed.food[i];
    return {name:row.name, grams:row.grams, loss:row.loss, stock:row.stock, need:row.need, nextNeed:after.need,
      buy:row.buy, nextBuy:after.buy, more:kgDiff(after.buy,row.buy), spend:moneyDiff(after.spend,row.spend)};
  });
  return {id, customer:target.customer, prior:target.quantity, quantity, hire, deadline:cfg.deadline,
    available:cfg.staff, capacity:cfg.capacity, scenarios, customers, food,
    purchaseDelta:moneyDiff(changed.purchase,old.purchase), resourceCost:moneyDiff(adjusted.cost,changed.cost)};
}

// Single wide CSV with a record type and stable column union, so opening it
// never silently removes ingredient fields from later rows.
export function revisionRows(report) {
  const common = {性质:"模拟班前测算",改单号:report.id,原餐量:report.prior,改后餐量:report.quantity,
    供餐截止:clock(report.deadline),出库截止:stamp(cutoff),单车容量:report.capacity,可用打包人数:report.available,增车单价:report.hire};
  const rows = [];
  for (const [i,s] of report.scenarios.entries()) {
    rows.push({类别:"排班",方案:s.title,总份数:s.demand,打包台:s.tables,每台人数:s.workers,车辆:s.vehicles,
      第二台开台:s.opening===null?"":stamp(s.opening),出完时间:stamp(s.finish),超时出库份数:s.pending,
      迟供份数:s.late,预计总成本元:s.cost,补采金额元:s.purchase});
    for (const c of report.customers) {
      const r=c.steps[i];
      rows.push({类别:"客户",方案:s.title,订单号:c.id,客户:c.customer,片区:c.zone,本单份数:r.quantity,
        最晚供餐:clock(r.last),迟供份数:r.late,最晚迟供分钟:r.minutes,
        相较上栏迟供份数变化:i===0?"":i===1?c.quantityImpact:c.resourceImpact,
        车次明细:r.trips.map(t=>t.vehicle+" 第"+t.trip+"趟 "+t.quantity+"份 "+clock(t.serve)).join(" / ")});
    }
  }
  for (const f of report.food) rows.push({类别:"食材",品名:f.name,每份净重克:f.grams,损耗百分比:f.loss,
    库存kg:f.stock,原需求kg:f.need,新需求kg:f.nextNeed,原补采kg:f.buy,新补采kg:f.nextBuy,补采变化kg:f.more,补采变化元:f.spend});
  const keys = new Set(rows.flatMap(row=>Object.keys(row)));
  const blank=Object.fromEntries([...keys].map(k=>[k,""]));
  return rows.map(row=>({...common,...blank,...row}));
}

