import { compareOpenings, lotSize } from "./line-engine.js";
import fleet from "../data/simulation.json" with { type: "json" };
import business from "../data/business.json" with { type: "json" };

export const zones = ["东区", "中区", "西区"];
const sites = ["school", "hall", "station"];
const sum = (rows, get) => rows.reduce((total, row) => total + get(row), 0);
const money = (amount) => Math.round((amount + Number.EPSILON) * 100) / 100;

export function newBudget() {
  return {
    price: 15,
    box: 1.1,
    utilities: 0.65,
    overhead: 850,
    staff: 4,
    vehicles: 2,
    capacity: fleet.defaults.capacity,
    tripFee: 55,
    minuteFee: 1.2,
    traffic: 100,
    deadline: 90,
    automatic: true,
    ingredients: [
      {
        name: "大米",
        supplier: "粮油一仓",
        grams: 105,
        loss: 2,
        stock: 92,
        price: 5.6,
      },
      {
        name: "鸡腿肉",
        supplier: "冷鲜二仓",
        grams: 120,
        loss: 10,
        stock: 80,
        price: 24,
      },
      {
        name: "青菜",
        supplier: "蔬菜三仓",
        grams: 130,
        loss: 12,
        stock: 150,
        price: 6.8,
      },
      {
        name: "胡萝卜",
        supplier: "蔬菜三仓",
        grams: 45,
        loss: 8,
        stock: 75,
        price: 5,
      },
      {
        name: "食用油",
        supplier: "粮油一仓",
        grams: 12,
        loss: 1,
        stock: 20,
        price: 12,
      },
    ],
  };
}

// Keep the simulated split and the 3D conveyor in exactly the same meal order.
// Offsets use half-open portions; a partial final tray is not billed as ten meals.
export function allocateOrders(demand, orders) {
  if (!orders.length) {
    const a = Math.round((demand * 580) / 1300);
    const b = Math.round((demand * 420) / 1300);
    orders = [a, b, demand - a - b]
      .map((quantity, i) => ({
        id: "YL-" + (101 + i),
        customer: ["一校", "二校", "三校"][i],
        quantity,
      }))
      .filter((row) => row.quantity > 0);
  }
  let offset = 0;
  const allocated = orders.map((order, index) => {
    const start = offset;
    offset += order.quantity;
    return {
      ...order,
      zone: order.zone ?? index % zones.length,
      start,
      end: offset,
      first: Math.floor(start / lotSize),
      last: Math.floor((offset - 1) / lotSize),
    };
  });
  if (offset !== demand) throw Error("订单与产线份数不一致");
  return allocated;
}

export function materials(demand, ingredients) {
  return ingredients.map((item, index) => {
    const grams = (item.grams * 100) / (100 - item.loss);
    const need = Math.ceil(demand * grams - 1e-7);
    const stock = Math.round(item.stock * 1000);
    const buy = Math.max(0, need - stock);
    const batches = [];
    const addBatch = (type, from, to, amount) => {
      if (!amount) return;
      batches.push({
        code: (type === "库存" ? "IN" : "PO") + "-0" + (index + 1),
        type,
        name: item.name,
        supplier: item.supplier,
        kg: amount / 1000,
        first: Math.floor(from / lotSize),
        last: Math.ceil(to / lotSize) - 1,
      });
    };
    // If a batch changes mid-box, both lots trace to the entire box.
    const boundary = Math.min(demand, Math.round((stock / grams) * 1e7) / 1e7);
    addBatch("库存", 0, boundary, Math.min(stock, need));
    addBatch("补采", boundary, demand, buy);
    return {
      ...item,
      need: need / 1000,
      buy: buy / 1000,
      spend: money((buy / 1000) * item.price),
      cost: money((need / 1000) * item.price),
      batches,
    };
  });
}

export function labor(plan, workers, rate) {
  const packed = plan.events[2].at(-1).end;
  if (plan.resume) {
    // Keep contiguous shifts together so an insert never bills an unchanged
    // team twice for the same ten-minute block.
    const shifts = [];
    let current = plan,
      crew = workers,
      until = packed;
    while (current) {
      const from = current.resume?.time ?? 0;
      const stop = Math.min(until, current.events[2].at(-1).end);
      if (stop > from)
        shifts.push({ from, stop, crew, opening: current.opening });
      until = from;
      crew = current.resume?.workers;
      current = current.resume?.plan;
    }
    function charge(second) {
      let total = 0,
        run;
      for (const shift of shifts) {
        if (second && shift.opening === null) continue;
        const from = second ? Math.max(shift.from, shift.opening) : shift.from;
        if (from >= shift.stop) continue;
        if (run?.from === shift.stop && run.crew === shift.crew) {
          run.from = from;
          continue;
        }
        if (run)
          total += Math.ceil((run.stop - run.from) / 600) * run.crew * rate;
        run = { ...shift, from };
      }
      return (
        total +
        (run ? Math.ceil((run.stop - run.from) / 600) * run.crew * rate : 0)
      );
    }
    const base = charge(false),
      extra = charge(true);
    return {
      base,
      extra,
      total: base + extra,
      packed,
      people: workers * (plan.extra ? 2 : 1),
    };
  }
  const base = Math.ceil(packed / 600) * workers * rate;
  return {
    base,
    extra: plan.cost,
    total: base + plan.cost,
    packed,
    people: workers * (plan.extra ? 2 : 1),
  };
}

function rankShift(a, b) {
  return (
    b.onTime - a.onTime ||
    a.total - b.total ||
    a.finish - b.finish ||
    a.people - b.people ||
    (b.opening ?? 0) - (a.opening ?? 0)
  );
}

// Reuse the same 61 schedules used by the 3D trial for each crew size.
export function optimizeStaff(demand, settings, limit) {
  const choices = [];
  for (let workers = 1; workers <= Math.min(4, limit); workers++) {
    const { base, options } = compareOpenings(demand, { ...settings, workers });
    const feasible = 2 * workers <= limit ? [base, ...options] : [base];
    const candidates = feasible.map((plan) => ({
      workers,
      opening: plan.opening,
      finish: plan.finish,
      onTime: plan.onTime,
      seconds: plan.durations[2],
      ...labor(plan, workers, settings.rate),
    }));
    choices.push(candidates.sort(rankShift)[0]);
  }
  return choices.sort(rankShift);
}

function trayAt(dispatch, portion) {
  let low = 0,
    high = dispatch.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (dispatch[mid].through >= portion) high = mid;
    else low = mid + 1;
  }
  return low;
}

function loadsFor(orders, capacity, dispatch) {
  const loads = [];
  let current;
  for (const order of orders) {
    let cursor = order.start + (order.sent ?? 0);
    while (cursor < order.end) {
      if (!current || current.quantity === capacity) {
        current = { quantity: 0, ready: 0, parts: [] };
        loads.push(current);
      }
      const quantity = Math.min(
        order.end - cursor,
        capacity - current.quantity,
      );
      cursor += quantity;
      current.quantity += quantity;
      const last = trayAt(dispatch, cursor);
      current.ready = Math.max(
        current.ready,
        order.readyAt ?? dispatch[last].end,
      );
      current.parts.push({
        order,
        quantity,
        first: trayAt(dispatch, cursor - quantity + 1),
        last,
      });
    }
  }
  return loads;
}

const routes = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];
function scoreRoute(a, b) {
  return (
    b.onTime - a.onTime ||
    a.fee - b.fee ||
    a.drive - b.drive ||
    a.returnAt - b.returnAt
  );
}
function makeTrip(load, vehicle, route, config) {
  const boxes = Math.ceil(load.quantity / fleet.boxCapacity);
  const loading =
    (config.origin ?? fleet.central).loadBase +
    Math.ceil(boxes / (config.origin ?? fleet.central).boxesPerMinute);
  const depart =
    Math.max(vehicle.available, Math.ceil(load.ready / 60)) +
    loading +
    (config.delay ?? 0);
  const duration = (base) => Math.ceil((base * config.traffic) / 100);
  let time = depart,
    drive = 0,
    onTime = 0,
    previous;
  const stops = [];
  for (const zone of route) {
    const site = sites[zone];
    const parts = load.parts.filter((p) => p.order.zone === zone);
    if (!parts.length) continue;
    const leg = duration(
      previous
        ? fleet.between[previous][site]
        : (config.origin ?? fleet.central).minutes[site],
    );
    drive += leg;
    const arrival = time + leg;
    const { handover, service } = business.sites[site].process;
    time = arrival + handover;
    const serve = time + service;
    const quantity = sum(parts, (p) => p.quantity);
    if (serve <= config.deadline) onTime += quantity;
    stops.push({ zone, parts, quantity, arrival, handover, serve });
    previous = site;
  }
  const back = duration((config.origin ?? fleet.central).minutes[previous]);
  drive += back;
  return {
    vehicle: vehicle.name,
    readyMinute: Math.max(vehicle.available, Math.ceil(load.ready / 60)),
    depart,
    stops,
    onTime,
    returnAt: time + back,
    drive,
    quantity: load.quantity,
    fee: money(config.tripFee + drive * config.minuteFee),
  };
}

function dispatchLoads(loads, config, optimize) {
  const cars = Array.from({ length: config.vehicles }, (_, i) => ({
    name: config.origin?.vehicle ?? "CL-0" + (i + 1),
    available: Math.max(config.now ?? 0, config.returns?.[i] ?? 0),
  }));
  const trips = loads.map((load, index) => {
    const car = cars.reduce((a, b) => (a.available <= b.available ? a : b));
    const sequence = [...new Set(load.parts.map((p) => p.order.zone))];
    const options = optimize && sequence.length > 1 ? routes : [sequence];
    const trip = options
      .map((route) => makeTrip(load, car, route, config))
      .sort(scoreRoute)[0];
    car.available = trip.returnAt;
    return { ...trip, number: index + 1 };
  });
  return {
    trips,
    onTime: sum(trips, (t) => t.onTime),
    drive: sum(trips, (t) => t.drive),
    fee: money(sum(trips, (t) => t.fee)),
    returnAt: Math.max(0, ...trips.map((t) => t.returnAt)),
  };
}

function splitShipments(orders, config) {
  if (!config.locked?.length) return { past: [], remaining: orders };
  const byId = new Map(orders.map((o) => [o.id, o]));
  const sent = new Map();
  const past = config.locked.map((trip) => {
    let onTime = 0;
    const stops = trip.stops.map((stop) => {
      if (stop.serve <= config.deadline) onTime += stop.quantity;
      const parts = stop.parts.map((part) => {
        const id = part.order.id;
        const order = byId.get(id);
        if (!order) throw Error("涉及已发运订单，请进入食安处置核查");
        sent.set(id, (sent.get(id) ?? 0) + part.quantity);
        return { ...part, order };
      });
      return { ...stop, parts };
    });
    return { ...trip, stops, onTime };
  });
  const remaining = orders.map((order) => ({
    ...order,
    sent: sent.get(order.id) ?? 0,
  }));
  return { past, remaining };
}

function attachShipments(routes, past, config) {
  if (!past.length) return routes;
  const combine = (route) => ({
    trips: [
      ...past,
      ...route.trips.map((trip) => ({
        ...trip,
        number: trip.number + past.length,
      })),
    ],
    fee: money(route.fee + sum(past, (t) => t.fee)),
    drive: route.drive + sum(past, (t) => t.drive),
    onTime: route.onTime + sum(past, (t) => t.onTime),
    returnAt: Math.max(route.returnAt, ...past.map((t) => t.returnAt)),
  });
  const baseline = combine(routes.baseline),
    best = combine(routes.best);
  return { baseline, best, ...(config.automatic ? best : baseline) };
}

function manifests(orders, plan, capacity) {
  const dispatch = plan.events[3];
  const loads = loadsFor(orders, capacity, dispatch);
  const grouped = loadsFor(
    [...orders].sort((a, b) => a.zone - b.zone),
    capacity,
    dispatch,
  );
  const direct = zones.flatMap((_, zone) =>
    loadsFor(
      orders.filter((order) => order.zone === zone),
      capacity,
      dispatch,
    ),
  );
  return { loads, grouped, direct };
}

function planRoutes({ loads, grouped, direct }, config) {
  const baseline = dispatchLoads(loads, config, false);
  // A zone-specific partial truck may be ready before a mixed full load.
  const byReady = (a, b) => a.ready - b.ready;
  const alternatives = [
    baseline,
    dispatchLoads(direct.sort(byReady), config, false),
    dispatchLoads(loads, config, true),
    dispatchLoads(grouped.sort(byReady), config, true),
  ];
  const best = alternatives.sort(scoreRoute)[0];
  return { baseline, best, ...(config.automatic ? best : baseline) };
}

export function distribute(orders, plan, config) {
  const { past, remaining } = splitShipments(orders, config);
  const loads = manifests(remaining, plan, config.capacity);
  return attachShipments(planRoutes(loads, config), past, config);
}

// The candidate schedules share tray boundaries and order placement. Keep the
// zone totals for scoring and reconstruct per-order shipments only for finalists.
export function prepareDispatch(orders, initial, config) {
  const { past, remaining } = splitShipments(orders, config);
  const groups = manifests(remaining, initial, config.capacity);
  for (const loads of Object.values(groups)) {
    for (const load of loads) {
      const totals = new Map();
      load.last = 0;
      for (const part of load.parts) {
        const zone = part.order.zone;
        totals.set(zone, (totals.get(zone) ?? 0) + part.quantity);
        load.last = Math.max(load.last, part.last);
      }
      load.parts = [...totals].map(([zone, quantity]) => ({
        order: { zone },
        quantity,
      }));
    }
  }
  return (plan, vehicles) => {
    const cfg = { ...config, vehicles };
    const timed = (loads) =>
      loads.map((load) => ({ ...load, ready: plan.events[3][load.last].end }));
    const routes = planRoutes(
      {
        loads: timed(groups.loads),
        grouped: timed(groups.grouped),
        direct: timed(groups.direct),
      },
      cfg,
    );
    return attachShipments(routes, past, cfg);
  };
}

export function calculateBusiness(
  plan,
  settings,
  orders,
  config,
  holds = new Set(),
) {
  const demand = plan.demand;
  const food = materials(demand, config.ingredients);
  const batches = food.flatMap((item) => item.batches);
  const lines = allocateOrders(demand, orders).map((order) => {
    const lots = batches.filter(
      (lot) => lot.first <= order.last && lot.last >= order.first,
    );
    return {
      ...order,
      lots,
      held: lots.some((lot) => holds.has(lot.code)),
      shipments: [],
    };
  });
  const release = lines.filter((row) => !row.held);
  const released = sum(release, (row) => row.quantity);
  const delivery = distribute(release, plan, config);
  for (const trip of delivery.trips)
    for (const stop of trip.stops) {
      for (const part of stop.parts)
        part.order.shipments.push({
          trip: trip.number,
          vehicle: trip.vehicle,
          depart: trip.depart,
          arrival: stop.arrival,
          serve: stop.serve,
          quantity: part.quantity,
          first: part.first,
          last: part.last,
        });
    }
  const team = labor(plan, settings.workers, settings.rate);
  const costs = [
    { name: "食材耗用", amount: money(sum(food, (item) => item.cost)) },
    { name: "打包人工", amount: team.total },
    { name: "餐盒包材", amount: money(demand * config.box) },
    { name: "水电燃气", amount: money(demand * config.utilities) },
    { name: "配送费用", amount: delivery.fee },
    { name: "其他人工及固定分摊", amount: config.overhead },
  ];
  const rental = money(sum(config.reservations ?? [], (r) => r.fee));
  if (rental) costs.push({ name: "班前增派车辆", amount: rental });
  const cost = money(sum(costs, (item) => item.amount));
  const revenue = money(released * config.price);
  const profit = money(revenue - cost);
  return {
    demand,
    lines,
    batches,
    food,
    team,
    delivery,
    costs,
    cost,
    revenue,
    profit,
    released,
    purchase: money(sum(food, (item) => item.spend)),
    shortages: food.filter((item) => item.buy > 0).length,
  };
}

// Compare the same lunch and routes. A reserve truck changes availability,
// while the existing cost model charges only trips and time on the road.
export function compareService(plans, settings, orders, config, holds) {
  const cases = [];
  for (const vehicles of [config.vehicles, config.vehicles + 1]) {
    if (vehicles > 8) break;
    for (const plan of plans) {
      const r = calculateBusiness(
        plan,
        settings,
        orders,
        { ...config, vehicles },
        holds,
      );
      const reserve = vehicles !== config.vehicles;
      let last = null;
      for (const trip of r.delivery.trips) {
        for (const stop of trip.stops) {
          if (!last || stop.serve > last.serve) {
            last = {
              vehicle: trip.vehicle,
              depart: trip.depart,
              zone: stop.zone,
              quantity: stop.quantity,
              arrival: stop.arrival,
              serve: stop.serve,
            };
          }
        }
      }
      cases.push({
        name: reserve
          ? plan.extra
            ? "加台并调车"
            : "只调备用车"
          : plan.extra
            ? "只加打包台"
            : "原方案",
        opening: plan.opening,
        vehicles,
        people: r.team.people,
        allowed: r.team.people <= config.staff,
        dispatched: plan.onTime,
        served: r.delivery.onTime,
        held: r.demand - r.released,
        cost: r.cost,
        labor: r.team.total,
        freight: r.delivery.fee,
        last,
      });
    }
  }
  const feasible = cases.filter((item) => item.allowed);
  const best = feasible.sort(
    (a, b) =>
      b.served - a.served ||
      a.cost - b.cost ||
      a.vehicles - b.vehicles ||
      a.people - b.people ||
      b.dispatched - a.dispatched,
  )[0];
  return { cases, best };
}
