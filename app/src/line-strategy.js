import { calculateBusiness, distribute, materials } from "./line-business.js";
import fleet from "../data/simulation.json" with { type: "json" };

export const roundMoney = (n) => Math.round(n * 100) / 100;
export const planningDefaults = {
  reverse: false,
  budget: 500,
  loss: 0,
  days: 250,
  hire: 120,
  helpers: 0,
  reserve: 0,
  now: 0,
  batch: "",
  replace: false,
};

export function fixedHistory(ctx, now) {
  if (!now) return {};
  const { plan, orders, settings, cfg, holds } = ctx;
  const before =
    ctx.committed ?? calculateBusiness(plan, settings, orders, cfg, holds);
  const locked = before.delivery.trips.filter((t) => t.depart * 60 <= now);
  const returns = [];
  for (const trip of locked) {
    const i = Number(trip.vehicle.split("-").at(-1)) - 1;
    returns[i] = Math.max(returns[i] ?? 0, trip.returnAt);
  }
  return { now: Math.ceil(now / 60), locked, returns };
}

export function batchList(ctx, demand) {
  return materials(demand, ctx.cfg.ingredients).flatMap((f) => f.batches);
}

// Replacement meals travel separately. The original lots and orders stay blocked.
export function supplyFor(business, plan, config, replace) {
  const affected = business.lines.filter((o) => o.held);
  const quantity = plan.demand - business.released;
  const supply = {
    affected,
    quantity,
    count: 0,
    cost: 0,
    fee: 0,
    onTime: 0,
    last: 0,
    trips: [],
    sources: [],
  };
  if (!replace || !quantity) return supply;
  let first = 0,
    offset = 0;
  for (const origin of [fleet.reserve, fleet.central]) {
    const orders = [];
    let used = 0;
    while (first < affected.length && used < origin.stock) {
      const row = affected[first];
      const amount = Math.min(row.quantity - offset, origin.stock - used);
      orders.push({
        id: row.id,
        customer: row.customer,
        zone: row.zone,
        start: row.start + offset,
        end: row.start + offset + amount,
        quantity: amount,
        readyAt: origin.readyMinutes * 60,
      });
      used += amount;
      offset += amount;
      if (offset === row.quantity) {
        first++;
        offset = 0;
      }
    }
    if (!used) continue;
    const route = distribute(orders, plan, {
      ...config,
      origin,
      vehicles: 1,
      automatic: true,
    });
    supply.sources.push({
      lot: origin.lot,
      name: origin.name,
      quantity: used,
      vehicle: origin.vehicle,
    });
    supply.count += used;
    supply.fee += route.fee;
    supply.cost += origin.baseCost + origin.unitCost * used + route.fee;
    supply.onTime += route.onTime;
    supply.trips.push(
      ...route.trips.map((t) => ({ ...t, replacement: origin.lot })),
    );
  }
  supply.cost = roundMoney(supply.cost);
  supply.last = Math.max(
    0,
    ...supply.trips.flatMap((t) => t.stops.map((s) => s.serve)),
  );
  return supply;
}

export function includeSupport(detail, supply, rental, price) {
  const deliveries = detail.delivery;
  if (rental) detail.costs.push({ name: "临时租车", amount: rental });
  if (supply.count) {
    detail.costs.push({ name: "替代餐及独立配送", amount: supply.cost });
    detail.released += supply.count;
    detail.revenue = roundMoney(detail.revenue + supply.count * price);
    deliveries.onTime += supply.onTime;
    deliveries.trips = [...deliveries.trips, ...supply.trips]
      .sort((a, b) => a.depart - b.depart)
      .map((t, i) => ({ ...t, number: i + 1 }));
    deliveries.fee = roundMoney(deliveries.fee + supply.fee);
    deliveries.returnAt = Math.max(...deliveries.trips.map((t) => t.returnAt));
  }
  detail.cost = roundMoney(detail.cost + rental + supply.cost);
  detail.profit = roundMoney(detail.revenue - detail.cost);
  return detail;
}

export function impactOf(before, after, days, loss = 0) {
  const labor = before.detail.team.total - after.detail.team.total;
  const freight = roundMoney(
    before.detail.delivery.fee +
      before.rental -
      after.detail.delivery.fee -
      after.rental,
  );
  const saving = roundMoney(before.cost - after.cost);
  const extra = after.served - before.served;
  const avoided = roundMoney(extra * loss);
  return {
    labor,
    freight,
    saving,
    avoided,
    annual: roundMoney((saving + avoided) * days),
    minutes: before.last - after.last,
    extra,
  };
}

// Preserve the assigned vehicle, load and stop order. Loading has to wait
// for both the returning truck and the last tray in its original manifest.
export function dispatchSlips(trips, locked, delay, dispatch) {
  const returns = new Map();
  return trips.map((trip) => {
    const prior = returns.get(trip.vehicle) ?? 0;
    const fixed = locked?.some(
      (t) => t.vehicle === trip.vehicle && t.depart === trip.depart,
    );
    let ready = Math.max(prior, trip.readyMinute);
    if (dispatch && !fixed) {
      for (const stop of trip.stops) {
        for (const part of stop.parts) {
          ready = Math.max(ready, Math.ceil(dispatch[part.last].end / 60));
        }
      }
    }
    const slip = fixed ? 0 : delay + ready - trip.readyMinute;
    returns.set(trip.vehicle, trip.returnAt + slip);
    return slip;
  });
}
export function stressTest(trips, deadline, locked, delay = 10) {
  const slips = dispatchSlips(trips, locked, delay);
  let served = 0;
  for (const [i, trip] of trips.entries()) {
    for (const stop of trip.stops)
      if (stop.serve + slips[i] <= deadline) served += stop.quantity;
  }
  return served;
}

export function delayScenario(choice, deadline, locked, delay) {
  if (!delay) return choice;
  const { detail } = choice;
  const { delivery } = detail;
  const slips = dispatchSlips(delivery.trips, locked, delay);
  let served = 0,
    last = 0;
  const trips = delivery.trips.map((trip, i) => {
    const slip = slips[i];
    let onTime = 0;
    const stops = trip.stops.map((stop) => {
      const serve = stop.serve + slip;
      if (serve <= deadline) onTime += stop.quantity;
      last = Math.max(last, serve);
      return { ...stop, arrival: stop.arrival + slip, serve };
    });
    served += onTime;
    return {
      ...trip,
      stops,
      onTime,
      depart: trip.depart + slip,
      returnAt: trip.returnAt + slip,
    };
  });
  const adjusted = {
    ...delivery,
    trips,
    onTime: served,
    returnAt: Math.max(0, ...trips.map((t) => t.returnAt)),
  };
  return { ...choice, last, served, detail: { ...detail, delivery: adjusted } };
}

export function compareRisk(result, v, delay) {
  const economical = result.choices.find((c) => c.title.includes("最低成本"));
  const resilient = result.choices.find((c) => c.title.includes("抗延误"));
  if (!economical || !resilient || economical === resilient) return null;
  const compare = (choice) => ({
    choice,
    index: result.choices.indexOf(choice),
    scenario: delayScenario(choice, v.deadline, result.locked, delay),
    increase: roundMoney(choice.cost - result.reference.cost),
  });
  const low = compare(economical),
    safe = compare(resilient);
  const difference = roundMoney(safe.increase - low.increase);
  const extra = safe.scenario.served - low.scenario.served;
  return {
    low,
    safe,
    difference,
    extra,
    advance: economical.last - resilient.last,
  };
}

export function reverseChoices(options, baseline, v) {
  const byCost = (a, b) =>
    a.cost - b.cost ||
    a.people - b.people ||
    a.vehicles - b.vehicles ||
    a.last - b.last;
  const bySpeed = (a, b) => a.last - b.last || byCost(a, b);
  const bySafety = (a, b) => b.stress - a.stress || bySpeed(a, b);
  const cheapest = options.filter((o) => o.served === v.demand).sort(byCost);
  const within = options.filter(
    (o) => o.cost <= roundMoney(baseline.cost + v.budget),
  );
  const feasible = within.filter((o) => o.served === v.demand);
  const top = Math.max(0, ...within.map((o) => o.served));
  const pool = feasible.length
    ? feasible
    : within.filter((o) => o.served === top);
  const minimum = cheapest[0];
  const ranked = [];
  for (const [label, sort] of [
    ["最低成本", byCost],
    ["最快交付", bySpeed],
    ["抗延误", bySafety],
  ]) {
    const item = pool.sort(sort)[0];
    if (!item) break;
    const found = ranked.find((r) => r.item === item);
    if (found) found.title += " / " + label;
    else ranked.push({ item, title: label });
  }
  for (const item of within.sort(
    (a, b) => b.served - a.served || byCost(a, b),
  )) {
    if (ranked.length >= 3) break;
    if (
      ranked.some(
        (r) =>
          r.item.people === item.people &&
          r.item.vehicles === item.vehicles &&
          r.item.opening === item.opening,
      )
    )
      continue;
    ranked.push({ item, title: "备选" });
  }
  const earliest = options.reduce((a, b) => (bySpeed(a, b) <= 0 ? a : b));
  return {
    ranked,
    minimum,
    earliest,
    within: within.length,
    full: feasible.length,
    top,
    need: minimum
      ? Math.max(0, roundMoney(minimum.cost - baseline.cost))
      : null,
    minPeople: minimum ? Math.min(...cheapest.map((o) => o.people)) : null,
    minCars: minimum ? Math.min(...cheapest.map((o) => o.vehicles)) : null,
  };
}
