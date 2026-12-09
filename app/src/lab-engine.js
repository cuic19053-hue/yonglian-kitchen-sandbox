// Small candidate sets allow every valid order or time window to be evaluated.
function permutations(items) {
  if (!items.length) return [[]];
  return items.flatMap((item, index) =>
    permutations(items.filter((_, i) => i !== index)).map((rest) => [
      item,
      ...rest,
    ]),
  );
}

function best(plans, score) {
  return plans.reduce((previous, next) => {
    const left = score(previous),
      right = score(next);
    const difference = right.findIndex((entry, i) => entry !== left[i]);
    return difference !== -1 && right[difference] < left[difference]
      ? next
      : previous;
  });
}

export function scheduleSteel(data, tons, due) {
  const jobs = [...data.jobs, { ...data.rush, tons, due }];
  function schedule(order) {
    let clock = data.start,
      grade = data.initialGrade,
      setup = 0;
    const rows = order.map((job) => {
      const change = grade === job.grade ? 0 : data.changeover;
      const start = clock + change;
      clock = start + Math.ceil(job.tons / data.tonsPerMinute);
      setup += change;
      grade = job.grade;
      return {
        ...job,
        change,
        start,
        end: clock,
        late: Math.max(0, clock - job.due),
      };
    });
    const lateCount = rows.filter((row) => row.late > 0).length;
    return {
      rows,
      setup,
      lateCount,
      totalLate: rows.reduce((a, r) => a + r.late, 0),
      rushEnd: rows.find((r) => r.id === data.rush.id).end,
    };
  }
  const options = permutations(jobs).map(schedule);
  return [
    schedule(jobs),
    best(options, (p) => [p.lateCount, p.totalLate, p.setup, p.rushEnd]),
  ];
}

export function shiftPower(data, limit, finishHour) {
  const lastStart =
    Math.min(data.base.length, finishHour - data.startHour) - data.hours;
  function schedule(start) {
    const rows = data.base.map((base, i) => {
      const charging = i >= start && i < start + data.hours;
      return {
        hour: data.startHour + i,
        base,
        charge: charging ? data.chargeKW : 0,
        total: base + (charging ? data.chargeKW : 0),
        price: data.tariff[i],
      };
    });
    const cost = rows.reduce((a, r) => a + r.charge * r.price, 0);
    const excess = rows.reduce((a, r) => a + Math.max(0, r.total - limit), 0);
    return {
      rows,
      startHour: start + data.startHour,
      endHour: start + data.startHour + data.hours,
      cost,
      peak: Math.max(...rows.map((r) => r.total)),
      excess,
    };
  }
  const options = Array.from({ length: lastStart + 1 }, (_, i) => schedule(i));
  return [
    schedule(Math.min(lastStart, data.usualStart)),
    best(options, (p) => [p.excess, p.cost, p.peak, p.startHour]),
  ];
}

export function recoverBoxes(data, capacity, cutoff) {
  function trip(order) {
    let previous = 0,
      clock = data.start,
      load = 0,
      transit = 0;
    const rows = [];
    for (const site of order) {
      if (load === capacity) break;
      const drive = data.travel[previous][site.id];
      transit += drive;
      const arrive = clock + drive;
      const count = Math.min(capacity - load, site.boxes);
      clock =
        Math.max(arrive, site.ready) +
        data.stopMinutes +
        Math.ceil(count / data.boxesPerMinute);
      rows.push({ ...site, arrive, depart: clock, count });
      load += count;
      previous = site.id;
    }
    const returnDrive = data.travel[previous][0];
    const end = clock + returnDrive;
    return {
      rows,
      end,
      load,
      transit: transit + returnDrive,
      onTime: end <= cutoff ? load : 0,
    };
  }
  const options = [trip([])];
  for (const order of permutations(data.sites)) {
    for (let length = 1; length <= order.length; length++)
      options.push(trip(order.slice(0, length)));
  }
  return [
    trip(data.sites),
    best(options, (p) => [-p.onTime, p.transit, p.end]),
  ];
}
