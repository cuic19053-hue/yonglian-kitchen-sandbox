import {
  schedule,
  maxDemand,
  stations,
  cutoff,
  changeAt,
} from "./line-engine.js";
import {
  allocateOrders,
  calculateBusiness,
  distribute,
  prepareDispatch,
  zones,
} from "./line-business.js";
import { dispatchSlips, roundMoney, stressTest } from "./line-strategy.js";

const total = (rows, read) => rows.reduce((sum, row) => sum + read(row), 0);
const ratio = (part, whole) =>
  whole ? Math.round((1000 * part) / whole) / 10 : 0;

export function lateOrders(result, deadline) {
  return result.lines
    .filter((o) => !o.held)
    .map((o) => {
      const late = o.shipments.filter((t) => t.serve > deadline);
      return {
        id: o.id,
        customer: o.customer,
        quantity: total(late, (t) => t.quantity),
        minutes: Math.max(0, ...late.map((t) => t.serve - deadline)),
      };
    })
    .filter((o) => o.quantity)
    .sort((a, b) => b.minutes - a.minutes);
}

export function operationsSummary(ctx) {
  const { plan, settings, orders, cfg, holds } = ctx;
  const result = calculateBusiness(plan, settings, orders, cfg, holds);
  const { food, delivery, team } = result;
  const delayed = lateOrders(result, cfg.deadline);
  const atRisk = result.released - delivery.onTime;
  const loss = total(food, (f) => f.need - (plan.demand * f.grams) / 1000);
  const lossCost = total(
    food,
    (f) => (f.need - (plan.demand * f.grams) / 1000) * f.price,
  );
  const staffSeconds =
    total(plan.events[2], (job) => job.end - job.start) * settings.workers;
  const emptyMinutes = total(delivery.trips, (t) => {
    const stop = t.stops.at(-1);
    return t.returnAt - stop.arrival - stop.handover;
  });
  return {
    result,
    delayed,
    atRisk,
    loss,
    lossCost,
    emptyMinutes,
    stressed: stressTest(delivery.trips, cfg.deadline, [], 2),
    staffUse: ratio(staffSeconds, cfg.staff * team.packed),
    load: ratio(result.released, delivery.trips.length * cfg.capacity),
    onTime: ratio(delivery.onTime, plan.demand),
  };
}

function latestMeal(delivery, slips) {
  let latest = 0;
  for (const [i, trip] of delivery.trips.entries()) {
    for (const stop of trip.stops)
      latest = Math.max(latest, stop.serve + (slips?.[i] ?? 0));
  }
  return latest;
}

function meetsDeadline(delivery, config, due, disruption) {
  if (latestMeal(delivery) > due) return false;
  if (!disruption) return true;
  const slips = dispatchSlips(
    delivery.trips,
    [],
    disruption.delay,
    disruption.plan.events[3],
  );
  return latestMeal(delivery, slips) <= config.deadline;
}

// All quantities use a prefix of the same production schedule. A changed
// truck boundary can change the whole route, so search in descending order.
function capacityAt(
  limit,
  base,
  addition,
  config,
  due,
  dispatchBy,
  disruption,
) {
  const last = limit.events[3].findLast(
    (job) => job.end <= Math.min(dispatchBy, due * 60),
  );
  const test = { ...addition, start: base.at(-1).end };
  const lines = [...base, test];
  const upper = Math.min(
    last?.through ?? 0,
    disruption?.plan.onTime ?? limit.demand,
  );
  for (let end = upper; end > test.start; end--) {
    test.end = end;
    test.quantity = end - test.start;
    if (
      meetsDeadline(distribute(lines, limit, config), config, due, disruption)
    )
      return test.quantity;
  }
  return 0;
}

// Use the earliest possible shift to find a feasible portion count, then
// move the start back toward the requested time without losing either target.
function earlierOption(quote, due, currentProfit, stress) {
  const { proposed, base, shift, addition, config } = quote;
  const early = schedule(proposed.demand, proposed.extra, 0, shift);
  const disruption = stress && {
    plan: schedule(proposed.demand, proposed.extra, 0, stress.shift),
    delay: stress.delay,
  };
  const quantity = capacityAt(
    early,
    base,
    addition,
    config,
    due,
    cutoff,
    disruption,
  );
  if (!quantity) return null;
  const orders = [...base, { ...addition, quantity }];
  const demand = base.at(-1).end + quantity;
  const routes = prepareDispatch(allocateOrders(demand, orders), early, config);
  for (let opening = proposed.opening ?? 0; opening >= 0; opening -= 60) {
    const candidate = schedule(demand, proposed.extra, opening, shift);
    if (
      candidate.finish > cutoff ||
      latestMeal(routes(candidate, config.vehicles)) > due
    )
      continue;
    let underStress;
    if (stress) {
      underStress = schedule(demand, proposed.extra, opening, stress.shift);
      if (underStress.finish > cutoff) continue;
    }
    const detail = calculateBusiness(candidate, shift, orders, config);
    if (
      stress &&
      !meetsDeadline(detail.delivery, config, due, {
        plan: underStress,
        delay: stress.delay,
      })
    )
      continue;
    return {
      quantity,
      opening: candidate.opening,
      finish: candidate.finish,
      latest: latestMeal(detail.delivery),
      profit: roundMoney(detail.profit - currentProfit),
    };
  }
  return null;
}

export function evaluateOrder(ctx, summary, input) {
  const { plan, settings, orders, cfg, holds } = ctx;
  const { quantity, zone, workers, tables, vehicles, hire, buffer } = input;
  for (const [value, min, max] of [
    [quantity, 1, maxDemand - plan.demand],
    [zone, 0, 2],
    [workers, 1, 4],
    [tables, 1, 2],
    [vehicles, cfg.vehicles, 8],
    [buffer, 0, 60],
  ]) {
    if (!Number.isInteger(value) || value < min || value > max)
      throw Error("请检查加单数量、车辆和工位设置");
  }
  if (!Number.isFinite(hire) || hire < 0 || hire > 10000)
    throw Error("请检查调车费用");
  const base = allocateOrders(plan.demand, orders);
  let id = "ADD-01";
  const used = new Set(base.map((o) => o.id));
  while (used.has(id)) id += "-1";
  const addition = { id, customer: zones[zone] + "加单", zone, quantity };
  const demand = plan.demand + quantity;
  const shift = { ...settings, workers };
  const opening = input.opening ?? plan.opening ?? ctx.opening ?? changeAt;
  if (
    !Number.isInteger(opening) ||
    opening < 0 ||
    opening >= cutoff ||
    opening % 60
  )
    throw Error("开台时间需为 10:00 至 10:59 的整分钟");
  const extra = tables === 2;
  const proposed = schedule(demand, extra, opening, shift);
  const extraCars = vehicles - cfg.vehicles;
  const rental = roundMoney(extraCars * hire);
  const reservations = [...(cfg.reservations ?? [])];
  for (let vehicle = cfg.vehicles + 1; vehicle <= vehicles; vehicle++)
    reservations.push({ vehicle, fee: hire });
  // Keep the route scoring deadline identical before and after adoption.
  const due = cfg.deadline - buffer;
  const config = { ...cfg, vehicles, reservations };
  const detail = calculateBusiness(
    proposed,
    shift,
    [...base, addition],
    config,
    holds,
  );
  const old = detail.lines.slice(0, -1);
  const affected = total(old, (o) =>
    total(o.shipments, (s) => (s.serve > cfg.deadline ? s.quantity : 0)),
  );
  const profit = roundMoney(detail.profit - summary.result.profit);
  const latest = latestMeal(detail.delivery);
  const blocked = holds.size > 0;
  let max = 0;
  let maxBoth = 0;
  if (!blocked) {
    const limit = schedule(maxDemand, extra, opening, shift);
    max = capacityAt(limit, base, addition, config, due, Infinity);
    maxBoth =
      limit.onTime >= plan.demand + max
        ? max
        : capacityAt(limit, base, addition, config, due, cutoff);
  }
  const quote = {
    addition,
    proposed,
    config: {
      ...config,
      staff: Math.max(cfg.staff, detail.team.people),
    },
    detail,
    shift,
    base,
    profit,
    affected,
    due,
    full: latest <= due && !blocked,
    max,
    maxBoth,
    blocked,
    rental,
    extraPeople: Math.max(0, detail.team.people - cfg.staff),
    extraCars,
    addedWorkers: Math.max(0, detail.team.people - summary.result.team.people),
    latest,
  };
  quote.alternative =
    !blocked && (!quote.full || proposed.finish > cutoff)
      ? earlierOption(quote, due, summary.result.profit)
      : null;
  return quote;
}

// Stress the feasible offer shown to the dispatcher. Route assignment comes
// from the normal plan, so a delay cannot silently move meals to another van.
export function checkFulfillment(quote, drop, delay) {
  if (
    quote.blocked ||
    (!quote.alternative && (!quote.full || quote.proposed.finish > cutoff))
  )
    return null;
  if (
    !Number.isInteger(drop) ||
    drop < 0 ||
    drop > 30 ||
    !Number.isInteger(delay) ||
    delay < 0 ||
    delay > 30
  )
    throw Error("请将降幅和发车延误设为 0 至 30 的整数");
  const { base, config, shift, proposed, alternative } = quote;
  const addition = {
    ...quote.addition,
    quantity: alternative?.quantity ?? quote.addition.quantity,
  };
  const demand = base.at(-1).end + addition.quantity;
  const opening = alternative?.opening ?? proposed.opening;
  const expected = alternative
    ? schedule(demand, proposed.extra, opening, shift)
    : proposed;
  const delivery = alternative
    ? distribute(allocateOrders(demand, [...base, addition]), expected, config)
    : quote.detail.delivery;
  const slower = {
    ...shift,
    efficiency: (shift.efficiency * (100 - drop)) / 100,
  };
  const actual = schedule(demand, proposed.extra, opening, slower);
  const slips = dispatchSlips(delivery.trips, [], delay, actual.events[3]);
  const affected = new Map();
  for (const [i, trip] of delivery.trips.entries()) {
    for (const stop of trip.stops) {
      const late = stop.serve + slips[i] - config.deadline;
      if (late <= 0) continue;
      for (const { order, quantity } of stop.parts) {
        const row = affected.get(order.id) ?? {
          id: order.id,
          customer: order.customer,
          quantity: 0,
          minutes: 0,
        };
        row.quantity += quantity;
        row.minutes = Math.max(row.minutes, late);
        affected.set(order.id, row);
      }
    }
  }
  const delayed = [...affected.values()].sort((a, b) => b.minutes - a.minutes);
  const pending = demand - actual.onTime;
  const fallback =
    pending || delayed.length
      ? earlierOption(
          { ...quote, addition, proposed: expected },
          quote.due,
          quote.detail.profit - quote.profit,
          { shift: slower, delay },
        )
      : null;
  // A flat per-vehicle quote is billed in whole cents. Round the maximum
  // payable rate down so agreeing to that rate never turns a gain into a loss.
  const profit = fallback?.profit ?? alternative?.profit ?? quote.profit;
  const hireCeiling = quote.extraCars
    ? Math.floor(Math.round((profit + quote.rental) * 100) / quote.extraCars) /
      100
    : null;
  return {
    quantity: addition.quantity,
    opening,
    finish: actual.finish,
    pending,
    latest: latestMeal(delivery, slips),
    hireCeiling,
    late: total(delayed, (row) => row.quantity),
    delayed,
    fallback,
  };
}

export function forecast(ctx, summary, params) {
  const { plan, cfg, settings, orders, holds } = ctx;
  const { result } = summary;
  const base = calculateBusiness(
    schedule(plan.demand, false, 0, settings),
    settings,
    orders,
    { ...cfg, automatic: false },
    holds,
  );
  const wasteCost = roundMoney((params.leftovers * result.cost) / plan.demand);
  const handling = roundMoney(params.leftovers * params.disposal);
  const estimate = roundMoney(
    base.cost -
      result.cost +
      (result.delivery.onTime - base.delivery.onTime) * params.penalty,
  );
  const margin = roundMoney(
    result.profit - params.leftovers * cfg.price - handling,
  );
  return {
    base,
    wasteCost,
    handling,
    margin,
    day: estimate,
    month: roundMoney(estimate * params.month),
    year: roundMoney(estimate * params.year),
  };
}

export function makeTasks(ctx, summary) {
  const { result } = summary;
  const tasks = [];
  const add = (type, title, owner, content, at) =>
    tasks.push({ type, title, owner, content, at, status: "待确认" });
  for (const item of result.food) {
    add(
      "仓库",
      item.name + "领料",
      "仓管员 01",
      item.need +
        " kg · " +
        item.batches.map((b) => b.code + " / " + b.kg + " kg").join("，"),
      0,
    );
  }
  ctx.plan.events.forEach((jobs, i) => {
    for (const lane of new Set(jobs.map((j) => j.lane))) {
      const rows = jobs.filter((j) => j.lane === lane);
      const crew =
        i === 2
          ? Array.from(
              { length: ctx.settings.workers },
              (_, n) => "包装员 " + (lane * ctx.settings.workers + n + 1),
            ).join("、")
          : stations[i].name + "员 01";
      add(
        "生产",
        stations[i].name + " " + (lane + 1) + " 号工位",
        crew,
        total(rows, (j) => j.quantity) + " 份 · " + rows.length + " 批",
        rows[0].start,
      );
    }
  });
  for (const trip of result.delivery.trips) {
    const driver = "司机 " + trip.vehicle.split("-").at(-1);
    const route = trip.stops
      .map((stop) => zones[stop.zone] + " " + stop.quantity + " 份")
      .join(" → ");
    add(
      "配送",
      trip.vehicle + " · 第 " + trip.number + " 趟",
      driver,
      route,
      trip.depart * 60,
    );
  }
  return tasks;
}

export function recallScope(result, code) {
  const affected = result.lines.filter((o) =>
    o.lots.some((b) => b.code === code),
  );
  return {
    affected,
    quantity: total(affected, (o) => o.quantity),
    vehicles: [
      ...new Set(affected.flatMap((o) => o.shipments.map((t) => t.vehicle))),
    ],
  };
}
