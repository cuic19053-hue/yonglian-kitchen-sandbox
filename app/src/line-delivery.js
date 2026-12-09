import fleet from "../data/simulation.json" with { type: "json" };

export const signedAt = (stop) => stop.arrival + stop.handover;
const crateCount = (trip) => Math.ceil(trip.quantity / fleet.boxCapacity);
export const lastTime = (trip) =>
  Math.max(trip.returnAt, ...trip.stops.map((s) => s.serve));

export function dockState(trip, now) {
  const count = crateCount(trip);
  const start = trip.reloadAt ?? trip.readyMinute;
  const duration = trip.depart - start;
  const progress = Math.max(0, Math.min(1, (now - start) / duration));
  return {
    count,
    progress,
    loaded: Math.floor(progress * count),
    exit: Math.max(0, Math.min(1, now - trip.depart)),
  };
}

// A trip has one clock in minutes since 10:00. Handover precedes meal service.
export function positionAt(trip, now) {
  let from = -1;
  let start = trip.depart;
  if (trip.reloadAt != null && now < trip.reloadAt)
    return { from, to: from, ratio: 0, phase: "等待换车" };
  if (now < start)
    return {
      from,
      to: from,
      ratio: 0,
      phase: now < trip.readyMinute ? "待装车" : "装车中",
    };
  const relay = trip.relay;
  if (relay && now < relay.at) return positionAt(relay.original, now);
  if (relay && now < relay.resume) {
    const reached = now >= relay.reach;
    return {
      ...relay.location,
      stop: trip.stops.find((s) => s.zone === relay.location.to),
      phase: reached ? "现场转装" : "等待接驳",
    };
  }
  for (const stop of trip.stops) {
    if (relay && stop.arrival > relay.at && start <= relay.at)
      start += relay.delay;
    const to = stop.zone;
    if (now < stop.arrival)
      return {
        from,
        to,
        ratio: (now - start) / (stop.arrival - start),
        phase: "配送中",
        stop,
      };
    if (now < signedAt(stop))
      return { from: to, to, ratio: 1, phase: "交接中", stop };
    start = signedAt(stop);
    from = to;
  }
  if (now < trip.returnAt)
    return {
      from,
      to: -1,
      ratio: (now - start) / (trip.returnAt - start),
      phase: "返厨中",
    };
  return { from: -1, to: -1, ratio: 1, phase: "已返厨" };
}

// Keep existing bookings fixed. A spare needs five minutes to mobilise.
// For roadside recovery it follows the same outbound path without unloading.
export function reassign(trips, failed, now, cfg) {
  const location = positionAt(failed, now);
  if (!["装车中", "配送中"].includes(location.phase)) return null;
  const ready = Math.ceil(now);
  const travel =
    location.phase === "配送中"
      ? Math.ceil(
          now -
            failed.depart -
            failed.stops
              .filter((s) => signedAt(s) <= now)
              .reduce((sum, s) => sum + s.handover, 0),
        )
      : 0;
  const bookings = new Map();
  for (let n = 1; n <= cfg.vehicles; n++) {
    const id = "CL-0" + n;
    if (id !== failed.vehicle)
      bookings.set(
        id,
        trips.filter((t) => t.vehicle === id),
      );
  }
  bookings.set("备援-01", []);
  const replacements = new Map();
  const affected = trips
    .filter((t) => t.vehicle === failed.vehicle && t.returnAt > now)
    .sort((a, b) => a.depart - b.depart);
  for (const trip of affected) {
    const first = trip === failed;
    const roadside = first && location.phase === "配送中";
    const base = first ? ready : trip.readyMinute;
    const transfer = first ? travel + 2 : 0;
    const span = trip.returnAt - base + transfer;
    let best;
    for (const [vehicle, busy] of bookings) {
      let start = Math.max(ready + (vehicle === "备援-01" ? 5 : 0), base);
      for (const other of [...busy].sort(
        (a, b) => a.readyMinute - b.readyMinute,
      )) {
        if (start + span <= other.readyMinute) break;
        start = Math.max(start, other.returnAt);
      }
      if (!best || start < best.start)
        best = { vehicle, start, delay: start - base + transfer };
    }
    const { vehicle, start, delay } = best;
    const changed = {
      ...trip,
      vehicle,
      readyMinute: first ? trip.readyMinute : start,
      depart: roadside ? trip.depart : trip.depart + delay,
      returnAt: trip.returnAt + delay,
      stops: trip.stops.map((s) =>
        s.arrival <= now
          ? s
          : {
              ...s,
              arrival: s.arrival + delay,
              serve: s.serve + delay,
            },
      ),
    };
    if (first && !roadside) changed.reloadAt = start;
    if (roadside)
      changed.relay = {
        original: trip,
        at: now,
        location,
        start,
        reach: start + travel,
        resume: now + delay,
        delay,
      };
    changed.onTime = changed.stops.reduce(
      (n, s) => n + (s.serve <= cfg.deadline ? s.quantity : 0),
      0,
    );
    bookings.get(vehicle).push({ ...changed, readyMinute: start });
    replacements.set(trip, changed);
  }
  const replacement = replacements.get(failed);
  const updated = trips.map((trip) => replacements.get(trip) ?? trip);
  return {
    at: now,
    original: failed,
    replacement,
    trips: updated,
    count: affected.length,
    delay: replacement.returnAt - failed.returnAt,
    onTime: updated.reduce((n, t) => n + t.onTime, 0),
  };
}
