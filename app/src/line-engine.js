import { clock } from "./engine.js";

// Each lot contains up to ten meals. Times are seconds from 10:00.
// These are demonstration cycle times for a flowing line, not recipe durations.
export const lotSize = 10;
export const cutoff = 3600;
export const changeAt = 1800;
export const maxDemand = 5000;
export const stations = [
  { name: "备料", seconds: 26 },
  { name: "烹饪", seconds: 26 },
  { name: "打包", seconds: 34 },
  { name: "出库", seconds: 22 },
];
export const defaults = {
  workers: 2,
  efficiency: 100,
  rate: 10,
  prep: stations[0].seconds,
  cook: stations[1].seconds,
  review: stations[3].seconds,
};
export const limits = {
  workers: [1, 4],
  efficiency: [70, 150],
  rate: [1, 500],
  prep: [10, 60],
  cook: [10, 60],
  review: [10, 60],
};
export function cycleTimes(settings) {
  // A 34-second batch assumes two packers per workstation at rated speed.
  return [
    settings.prep,
    settings.cook,
    Math.round(
      (stations[2].seconds * defaults.workers * 100) /
        (settings.workers * settings.efficiency),
    ),
    settings.review,
  ];
}
const blockSeconds = 600;
export function stamp(seconds) {
  return (
    clock(600 + seconds / 60) +
    ":" +
    String(Math.floor(seconds % 60)).padStart(2, "0")
  );
}

// FIFO at each station. A second packer can take waiting lots from its opening time,
// but cannot interrupt the lot currently being packed.
export function schedule(
  demand,
  extra,
  opening = changeAt,
  settings = defaults,
  resume = null,
) {
  const durations = cycleTimes(settings);
  const lanes = stations.map((s, index) =>
    index === 2 && extra ? [0, opening] : [0],
  );
  const events = stations.map(() => []);
  // A new order cannot fill a partial tray that has already entered prep.
  const now = resume?.time ?? 0;
  const prior = resume?.plan;
  const fixedLots = prior?.events[0].filter((job) => job.start < now) ?? [];
  let remaining = demand;
  for (let lot = 0; remaining > 0; lot++) {
    let arrival = 0;
    const quantity = fixedLots[lot]?.quantity ?? Math.min(lotSize, remaining);
    if (quantity > remaining)
      throw Error("新订单量小于已开工份数，无法回退生产");
    remaining -= quantity;
    durations.forEach((duration, index) => {
      const available = lanes[index];
      const past = prior?.events[index][lot];
      if (past && past.start < now) {
        events[index].push(past);
        if (past.lane < available.length) available[past.lane] = past.end;
        arrival = past.end;
        return;
      }
      const lane = available.indexOf(Math.min(...available));
      const start = Math.max(
        now,
        arrival,
        available[lane],
        (events[index].at(-1)?.end ?? 0) - duration,
      );
      const end = start + duration;
      const job = { arrival, start, end, lane, quantity };
      if (index === 3) job.through = demand - remaining;
      events[index].push(job);
      available[lane] = arrival = end;
    });
  }
  const last = events.at(-1);
  // The relief shift is reserved through packing completion, in started 10-minute blocks.
  const packed = events[2].at(-1).end;
  const blocks = extra
    ? Math.max(1, Math.ceil((packed - opening) / blockSeconds))
    : 0;
  return {
    resume,
    events,
    demand,
    extra,
    opening: extra ? opening : null,
    blocks,
    cost: blocks * settings.workers * settings.rate,
    durations,
    finish: last.at(-1).end,
    onTime: last.reduce(
      (sum, job) => sum + (job.end <= cutoff ? job.quantity : 0),
      0,
    ),
  };
}

// Compare every whole-minute start. Prefer more meals by the deadline, then
// lower cost, then the latest intervention with those same results.
export function compareOpenings(demand, settings = defaults) {
  const base = schedule(demand, false, changeAt, settings);
  const options = [];
  let best = base;
  for (let t = 0; t < cutoff; t += 60) {
    const plan = schedule(demand, true, t, settings);
    options.push(plan);
    if (
      plan.onTime > best.onTime ||
      (plan.onTime === best.onTime && plan.cost <= best.cost)
    )
      best = plan;
  }
  return { base, options, best };
}

// A lot enters the physical line when prep starts. The upstream order book
// is not a conveyor queue. Keep downstream waits separate from work time.
export function lotJourney(plan, index) {
  const steps = [];
  const waits = [];
  for (const [station, jobs] of plan.events.entries()) {
    const job = jobs[index];
    const wait = station === 0 ? 0 : job.start - job.arrival;
    waits.push(wait);
    if (wait > 0) {
      steps.push({
        station,
        waiting: true,
        start: job.arrival,
        end: job.start,
        name: station === 3 ? "等待复核" : "等待" + stations[station].name,
      });
    }
    steps.push({
      station,
      waiting: false,
      start: job.start,
      end: job.end,
      lane: job.lane,
      name: station === 3 ? "出库复核" : stations[station].name,
    });
  }
  const dispatch = plan.events[3];
  const arrival = dispatch[index].arrival;
  const ahead = dispatch
    .slice(0, index)
    .filter((job) => job.end > arrival).length;
  return {
    steps,
    quantity: dispatch[index].quantity,
    waits,
    index,
    ahead,
    arrival,
    start: steps[0].start,
    end: steps.at(-1).end,
  };
}

// A queue can only grow at an arrival. Count simultaneous starts first,
// matching the half-open [arrival, start) intervals used by the renderer.
export function queuePeak(plans, station) {
  let peak = { time: null, count: 0 };
  for (const plan of plans) {
    const jobs = plan.events[station];
    let started = 0,
      arrivedMeals = 0,
      startedMeals = 0;
    for (const job of jobs) {
      arrivedMeals += job.quantity;
      while (started < jobs.length && jobs[started].start <= job.arrival)
        startedMeals += jobs[started++].quantity;
      const count = arrivedMeals - startedMeals;
      if (
        count > 0 &&
        (count > peak.count ||
          (count === peak.count && job.arrival < peak.time))
      )
        peak = { time: job.arrival, count };
    }
  }
  return peak;
}

export function at(plan, time) {
  return plan.events.map((jobs, i) => {
    let done = 0,
      queue = 0;
    const active = [];
    const processing = [];
    const waiting = [];
    for (const [index, job] of jobs.entries()) {
      if (job.end <= time) done += job.quantity;
      else if (job.start <= time) {
        active[job.lane] = (time - job.start) / (job.end - job.start);
        processing[job.lane] = index;
      } else if (i && job.arrival <= time) {
        waiting.push(index);
        queue += job.quantity;
      }
    }
    return {
      done,
      queue,
      active,
      processing,
      waiting,
    };
  });
}

export function instruction(text) {
  const timing = text.match(/(\d{1,2})[:：](\d{1,2})(?!\d)/);
  if (timing && (+timing[1] !== 10 || +timing[2] > 59)) return null;
  const order = text.match(/(\d+)\s*份/);
  const surge = text.match(/(\d+)\s*[%％]/);
  const add =
    /加开|增开|增加一|双工位|加一|再开|加个/.test(text) &&
    /打包|工位/.test(text);
  const remove = /关闭|撤销|取消|单工位|恢复原/.test(text);
  if (!order && !surge && !add && !remove) return null;
  const demand = order
    ? Number(order[1])
    : surge
      ? 1000 + Number(surge[1]) * 10
      : undefined;
  if (
    demand !== undefined &&
    (demand < 1000 || demand > 1500 || demand % lotSize)
  )
    return null;
  if (/减少|下降|降低|减单|不要|不加|[-负]\s*\d|\d\.\d/.test(text)) return null;
  if (timing && (!add || remove)) return null;
  const command = { demand, extra: remove ? false : add ? true : undefined };
  if (timing) command.opening = Number(timing[2]) * 60;
  return command;
}
