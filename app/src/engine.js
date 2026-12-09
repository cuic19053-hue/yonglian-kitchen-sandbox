export const minutes = (value) =>
  typeof value === "number"
    ? value
    : value.split(":").reduce((h, m) => h * 60 + Number(m), 0);
export const clock = (value) =>
  value == null
    ? "—"
    : [Math.floor(value / 60), Math.floor(value % 60)]
        .map((n) => String(n).padStart(2, "0"))
        .join(":");
export function trace(db, batch) {
  const info = db.batches[batch];
  if (!info) throw Error("未知批次");
  const ids = new Set([info.root]);
  const queue = [info.root];
  while (queue.length) {
    const parent = queue.shift();
    for (const r of db.records)
      if (r.parent === parent && !ids.has(r.id)) {
        ids.add(r.id);
        queue.push(r.id);
      }
  }
  const records = db.records
    .filter((r) => ids.has(r.id))
    .sort((a, b) => minutes(a.time) - minutes(b.time));
  const sites = [
    ...new Set(records.filter((r) => r.type === "出库").map((r) => r.site)),
  ].map((id) => {
    const loads = records.filter((r) => r.type === "出库" && r.site === id);
    return {
      id,
      ...db.sites[id],
      qty: loads.reduce((n, r) => n + r.qty, 0),
      verified: loads.every((o) =>
        records.some((r) => r.type === "签收" && r.parent === o.id),
      ),
    };
  });
  return {
    batch,
    ...info,
    records,
    sites,
    total: sites.reduce((n, s) => n + s.qty, 0),
  };
}
export function evidence(db, batch, site) {
  const tr = trace(db, batch);
  const ids = new Set();
  for (let rec of tr.records.filter((r) => r.site === site || !site)) {
    while (rec && !ids.has(rec.id)) {
      ids.add(rec.id);
      rec = tr.records.find((r) => r.id === rec.parent);
    }
  }
  return tr.records.filter((r) => ids.has(r.id));
}
export function vehicleAt(vehicle, time, layout) {
  const stops = vehicle.stops,
    t = minutes(time);
  const i = stops.findIndex(([at]) => minutes(at) > t);
  const dest = (key) => layout.roads[key];
  if (i <= 0)
    return {
      position: dest(stops[i === 0 ? 0 : stops.length - 1][1]),
      state: i === 0 ? "待发车" : "已到末站",
      heading: 0,
    };
  const [a, from] = stops[i - 1],
    [b, to] = stops[i];
  if (to === from) return { position: dest(to), state: "交接中", heading: 0 };
  const [x, z] = dest(from),
    [xx, zz] = dest(to);
  const points = [
    [x, z],
    [x, layout.roadZ],
    [xx, layout.roadZ],
    [xx, zz],
  ];
  const lengths = points
    .slice(1)
    .map((p, j) => Math.hypot(p[0] - points[j][0], p[1] - points[j][1]));
  let walked =
    ((t - minutes(a)) / (minutes(b) - minutes(a))) *
    lengths.reduce((n, d) => n + d, 0);
  for (const [j, length] of lengths.entries()) {
    if (length && walked <= length) {
      const [u, v] = points[j],
        [uu, vv] = points[j + 1];
      return {
        position: [
          u + ((uu - u) * walked) / length,
          v + ((vv - v) * walked) / length,
        ],
        state: "在途",
        heading: Math.atan2(vv - v, uu - u),
      };
    }
    walked -= length;
  }
  return { position: dest(to), state: "交接中", heading: 0 };
}
export function manifest(db, vehicle, time) {
  const t = minutes(time);
  return Object.keys(db.batches)
    .map((batch) => {
      const rows = trace(db, batch).records;
      const loaded = rows.filter(
        (r) =>
          r.type === "出库" && r.vehicle === vehicle && minutes(r.time) <= t,
      );
      const dispatched = loaded.reduce((n, r) => n + r.qty, 0);
      const received = rows
        .filter(
          (r) =>
            r.type === "签收" &&
            loaded.some((o) => o.id === r.parent) &&
            minutes(r.time) <= t,
        )
        .reduce((n, r) => n + r.qty, 0);
      return {
        batch,
        dispatched,
        received,
        pending: dispatched - received,
        orders: loaded.map((r) => r.id),
      };
    })
    .filter((row) => row.dispatched > 0);
}
export function snapshot(db, layout, batch, time) {
  const tr = trace(db, batch),
    seen = tr.records.filter((r) => minutes(r.time) <= minutes(time));
  return {
    seen,
    alert: tr.alert && minutes(time) >= minutes(tr.time),
    vehicles: db.vehicles.map((v) => ({
      id: v.id,
      ...vehicleAt(v, time, layout),
    })),
    sites: tr.sites.map((s) => ({
      ...s,
      status: seen.some((r) => r.type === "签收" && r.site === s.id)
        ? "已签收"
        : seen.some((r) => r.type === "出库" && r.site === s.id)
          ? s.verified || minutes(time) < minutes(db.now)
            ? "待签收"
            : "待核查"
          : "未出库",
    })),
  };
}
export function simulate(db, config, params) {
  const tr = trace(db, params.batch),
    origin = minutes(config.decision);
  const sites = [...tr.sites].sort(
    (a, b) =>
      Number(b.id === params.priority) - Number(a.id === params.priority),
  );
  return ["central", "reserve"].map((key) => {
    const plan = config[key],
      reserve = key === "reserve",
      disabled = reserve && !params.backup;
    const supply = tr.alert ? tr.total : 0;
    const ready = origin + plan.readyMinutes,
      requested = minutes(params.dispatch),
      car = reserve ? minutes(plan.carDue) + params.delay : origin;
    const assigned = disabled
      ? 0
      : Math.min(params.capacity, plan.stock, supply);
    const boxes = Math.ceil(assigned / config.boxCapacity);
    const loadMinutes = boxes
      ? plan.loadBase + Math.ceil(boxes / plan.boxesPerMinute)
      : 0;
    const loadStart = Math.max(ready, car),
      loaded = loadStart + loadMinutes;
    const departure = Math.max(loaded, requested);

    let available = assigned,
      shipped = 0,
      ontime = 0,
      eta = departure;
    const reasons = [];
    if (!supply) reasons.push("复检通过，无需补供");
    else if (disabled) reasons.push("备用车已停用，无法发车");
    else {
      if (departure === loaded && loadStart === ready)
        reasons.push((reserve ? "备货" : "补产") + "至 " + clock(ready));
      if (reserve && loadStart === car && params.delay > 0)
        reasons.push(
          "备用车晚到 " + params.delay + " 分钟，" + clock(car) + " 到位",
        );
      if (departure === loaded)
        reasons.push(boxes + " 箱装车复核 " + loadMinutes + " 分钟");
      if (departure === requested)
        reasons.push("指定 " + clock(requested) + " 发车");
      if (params.capacity < supply && params.capacity <= plan.stock)
        reasons.push("车辆限载 " + params.capacity + " 份");
      if (plan.stock < supply && plan.stock <= params.capacity)
        reasons.push("可用库存 " + plan.stock + " 份");
    }
    const stops = sites.map((s, i) => {
      eta += i
        ? sites[i - 1].process.handover + config.between[sites[i - 1].id][s.id]
        : plan.minutes[s.id];
      const readyToServe = eta + s.process.handover + s.process.service;
      const qty = Math.min(s.qty, available),
        limit = minutes(
          s.id === params.priority ? params.deadline : s.deadline,
        );
      shipped += qty;
      available -= qty;
      const served = readyToServe <= limit ? qty : 0;
      ontime += served;
      if (qty && readyToServe > limit)
        reasons.push(s.name + " 供餐超时 " + (readyToServe - limit) + " 分钟");
      return {
        site: s.id,
        name: s.name,
        arrival: qty ? clock(eta) : null,
        qty,
        serve: qty ? clock(readyToServe) : null,
        handover: s.process.handover,
        service: s.process.service,
        ontime: served,
        deadline: clock(limit),
        need: tr.alert ? s.qty : 0,
      };
    });
    return {
      key,
      name: plan.name,
      source: plan.source,
      lot: plan.lot,
      vehicle: plan.vehicle,
      carReady: clock(car),
      loadStart: clock(loadStart),
      loadMinutes,
      boxes,
      departure: shipped ? clock(departure) : null,
      stops,
      arrival: stops[0]?.arrival,
      ontime,
      gap: supply - ontime,
      cost: shipped ? Math.round(plan.baseCost + shipped * plan.unitCost) : 0,
      reasons,
    };
  });
}

// Preview uses the same feasible departure and stop times as the scorecard.
export function projectionAt(result, layout, time) {
  const t = minutes(time),
    origin = result.source;
  const stops = result.stops.filter((s) => s.qty > 0);
  if (!result.departure || !stops.length)
    return {
      position: layout.roads[origin],
      heading: 0,
      state: "无补供班次",
      remaining: 0,
    };
  const itinerary = [[result.departure, origin]];
  for (const s of stops) {
    itinerary.push(
      [s.arrival, s.site],
      [clock(minutes(s.arrival) + s.handover), s.site],
    );
  }
  const motion = vehicleAt({ stops: itinerary }, t, layout);
  const staged = stops.filter((s) => t < minutes(s.arrival) + s.handover);
  const remaining = staged.reduce((n, s) => n + s.qty, 0);
  let state = motion.state;
  if (t < minutes(result.carReady)) state = "等备用车";
  else if (t < minutes(result.loadStart))
    state = result.key === "central" ? "补产备货" : "备货中";
  else if (t < minutes(result.loadStart) + result.loadMinutes)
    state = "装车复核";
  else if (t < minutes(result.departure)) state = "等待指定发车";
  else if (t >= minutes(stops.at(-1).serve)) state = "供餐完成";
  else if (state === "已到末站") state = "复热分餐";
  return {
    ...motion,
    state,
    remaining: t < minutes(result.departure) ? 0 : remaining,
    vehiclePresent: t >= minutes(result.carReady),
  };
}
