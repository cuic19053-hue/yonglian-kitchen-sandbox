import { zones } from "./line-business.js";
import { fmt, minute } from "./line-dashboard.js";
import { positionAt, signedAt } from "./line-delivery.js";

// Schematic road network. Edge lengths only affect drawing, never the schedule.
const hub = [115, 288],
  nodes = [
    [688, 128],
    [574, 395],
    [237, 105],
  ];
const edges = new Map([
  ["-1:0", [hub, [245, 288], [350, 210], [496, 210], [606, 128], nodes[0]]],
  ["-1:1", [hub, [245, 288], [388, 395], nodes[1]]],
  ["-1:2", [hub, [115, 197], nodes[2]]],
  ["0:1", [nodes[0], [688, 308], nodes[1]]],
  ["0:2", [nodes[0], [606, 128], [575, 105], nodes[2]]],
  ["1:2", [nodes[1], [388, 395], [388, 210], [350, 210], [237, 125], nodes[2]]],
]);
const mint = "#69f1cc",
  warn = "#ffac63",
  blue = "#7ebefc";
function road(a, b) {
  if (a === b) return [nodes[a] ?? hub];
  return edges.get(a + ":" + b) ?? [...edges.get(b + ":" + a)].reverse();
}
function coords({ from, to, ratio }) {
  const path = road(from, to);
  const lengths = path
    .slice(1)
    .map(([x, y], i) => Math.hypot(x - path[i][0], y - path[i][1]));
  let distance = lengths.reduce((a, b) => a + b, 0) * ratio;
  for (const [i, len] of lengths.entries()) {
    if (distance <= len)
      return path[i].map((v, j) => v + ((path[i + 1][j] - v) * distance) / len);
    distance -= len;
  }
  return path.at(-1);
}

export function deliveryMap(canvas) {
  const base = document.createElement("canvas");
  base.width = canvas.width = 1600;
  base.height = canvas.height = 1000;
  const bg = base.getContext("2d"),
    ctx = canvas.getContext("2d");
  bg.scale(2, 2);
  ctx.scale(2, 2);
  function line(c, path, color, width) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.lineJoin = c.lineCap = "round";
    c.beginPath();
    for (const p of path) c.lineTo(...p);
    c.stroke();
  }
  bg.fillStyle = "#192c37";
  bg.fillRect(0, 0, 800, 500);
  for (let n = -616; n < 1450; n += 44) {
    line(
      bg,
      [
        [n, 0],
        [n - 665, 500],
      ],
      "#233b46",
      n % 176 === 0 ? 3 : 1,
    );
    line(
      bg,
      [
        [n, 0],
        [n + 665, 500],
      ],
      "#233b46",
      2,
    );
  }
  const river = [
    [388, -15],
    [454, 40],
    [454, 123],
    [525, 184],
    [525, 279],
    [457, 337],
    [457, 466],
    [390, 515],
  ];
  line(bg, river, "#244d5b", 39);
  line(bg, river, "#123d51", 33);
  const streets = [
    ...edges.values(),
    [
      [0, 288],
      [800, 288],
    ],
    [
      [115, 0],
      [115, 500],
    ],
    [
      [688, 0],
      [688, 500],
    ],
    [
      [0, 105],
      [800, 105],
    ],
    [
      [574, 500],
      [574, 240],
      [800, 69],
    ],
    [
      [0, 395],
      [800, 395],
    ],
  ];
  for (const points of streets) line(bg, points, "#13222d", 13);
  for (const points of streets) line(bg, points, "#36515c", 8);
  function dot(p, r, color) {
    ctx.beginPath();
    ctx.fillStyle = color;
    ctx.arc(...p, r, 0, 2 * Math.PI);
    ctx.fill();
  }
  function label([x, y], text, ink, dy, size) {
    ctx.font = "bold " + size + "px system-ui";
    ctx.textAlign = "center";
    ctx.lineWidth = 7;
    ctx.strokeStyle = "#10202c";
    ctx.strokeText(text, x, y + dy);
    ctx.fillStyle = ink;
    ctx.fillText(text, x, y + dy);
  }
  function marker(point, color, id) {
    dot(point, 25, color + "35");
    dot(point, 17, color);
    const [x, y] = point;
    ctx.fillStyle = "#102932";
    ctx.fillRect(x - 11, y - 6, 13, 10);
    ctx.fillRect(x + 3, y - 3, 7, 7);
    for (const dx of [-6, 6]) dot([x + dx, y + 6], 2.5, "#102932");
    label(point, id, color, -29, 20);
  }
  return (trips, now, focus) => {
    ctx.drawImage(base, 0, 0, 800, 500);
    const selected = focus
      ? [focus]
      : trips.filter((t) => now >= t.depart && now < t.returnAt);
    for (const trip of selected) {
      let last = -1;
      for (const stop of trip.stops) {
        line(
          ctx,
          road(last, stop.zone),
          now >= signedAt(stop) ? mint : blue,
          6,
        );
        last = stop.zone;
      }
      ctx.setLineDash([8, 10]);
      line(
        ctx,
        road(last, -1),
        now >= signedAt(trip.stops.at(-1)) ? mint : "#94b0bd",
        3,
      );
      ctx.setLineDash([]);
    }
    const size = focus ? 23 : 31;
    for (const [i, p] of [...nodes, hub].entries()) {
      const stop = focus?.stops.find((s) => s.zone === i);
      const color =
        i === 3 || (stop && now >= signedAt(stop))
          ? mint
          : !focus || stop
            ? "#edf7ff"
            : "#8cabb7";
      dot(p, 17, color + "32");
      dot(p, 10, "#102837");
      dot(p, 6, color);
      label(p, zones[i] ?? "永联央厨", color, 45, size);
      if (stop)
        label(
          p,
          now >= signedAt(stop) ? "已签收" : minute(stop.arrival) + " 到站",
          color,
          72,
          19,
        );
    }
    for (const trip of trips) {
      if (now < trip.depart || now >= trip.returnAt || trip === focus) continue;
      const p = coords(positionAt(trip, now));
      if (focus) dot(p, 7, "#acc2d1");
      else marker(p, mint, trip.vehicle);
    }
    if (!focus) return;
    const pos = coords(positionAt(focus, now));
    const relay = focus.relay;
    if (relay && now >= relay.at && now < relay.resume) {
      marker(pos, warn, "故障点");
      const progress =
        now < relay.start
          ? 0
          : Math.min(
              1,
              (now - relay.start) / Math.max(0.01, relay.reach - relay.start),
            );
      if (progress < 1 && relay.at > focus.depart) {
        const travel = focus.stops
          .filter((s) => signedAt(s) <= relay.at)
          .reduce((n, s) => n + s.handover, 0);
        let clock =
          focus.depart + progress * (relay.at - focus.depart - travel);
        for (const stop of focus.stops)
          if (clock >= stop.arrival) clock += stop.handover;
        marker(coords(positionAt(relay.original, clock)), mint, focus.vehicle);
      }
    } else marker(pos, mint, focus.vehicle);
  };
}

export function routeMap(root) {
  const draw = deliveryMap(root.querySelector("canvas"));
  const list = root.querySelector("#inc-arrivals");
  const labels = zones.map((zone) => {
    const row = document.createElement("div");
    row.innerHTML = "<span>" + zone + "</span><strong></strong><small></small>";
    list.append(row);
    return row;
  });
  return function drawRoute(c, t, deadline, focus) {
    const now = t / 60;
    const trips = c.detail.delivery.trips;
    draw(trips, now, focus);
    const data = zones.map(() => ({ total: 0, served: 0, last: 0, signed: 0 }));
    let inTransit = 0;
    for (const trip of trips) {
      if (now >= trip.depart && now < trip.returnAt) inTransit++;
      for (const stop of trip.stops) {
        const row = data[stop.zone];
        row.total += stop.quantity;
        row.last = Math.max(row.last, stop.serve);
        if (stop.serve <= now) row.served += stop.quantity;
        if (signedAt(stop) <= now) row.signed += stop.quantity;
      }
    }
    data.forEach((row, i) => {
      const el = labels[i];
      el.style.color = !row.total
        ? "#86a3b6"
        : row.last > deadline
          ? warn
          : row.served === row.total
            ? mint
            : blue;
      el.children[1].textContent =
        fmt(row.served) + " / " + fmt(row.total) + " 份";
      el.children[2].textContent = !row.total
        ? "未发运"
        : row.signed === row.total && row.served < row.total
          ? "已签收"
          : minute(row.last) +
            (row.last > deadline
              ? " 延迟"
              : row.served === row.total
                ? " 供完"
                : " 预计");
    });
    root.querySelector("small").textContent =
      "片区示意 · 在途 " + inTransit + " 辆";
  };
}
