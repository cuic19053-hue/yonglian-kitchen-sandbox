import { icon } from "./icons.js";
import { at, stamp } from "./line-engine.js";
import { calculateBusiness, zones } from "./line-business.js";
import { fmt, minute, escape, boxes } from "./line-dashboard.js";
import {
  dockState,
  signedAt,
  positionAt,
  lastTime,
  reassign,
} from "./line-delivery.js";
import { deliveryMap } from "./line-route-map.js";
import styles from "./line-fleet.css?inline";

const $ = (id) => document.getElementById("fleet-" + id);
const hasLot = (part, index) => part.first <= index && index <= part.last;

export function createFleet(scene, dashboard, restore, onFailure) {
  const sheet = document.createElement("style");
  sheet.textContent = styles;
  document.head.append(sheet);
  const root = document.getElementById("fleet");
  const map = root.querySelector(".fleet-map");
  const drawMap = deliveryMap(map.querySelector("canvas"));
  const range = $("range"),
    select = $("trip"),
    play = $("play"),
    fault = $("fault");
  let plan,
    cfg,
    lot,
    trips,
    allTrips,
    current,
    now,
    previous,
    frame,
    incident,
    canSave,
    atDock;
  let cache;
  function scheduleFor(snapshot) {
    const { plan, settings, orders, cfg, holds } = snapshot;
    return calculateBusiness(plan, settings, orders, cfg, holds).delivery.trips;
  }
  function dockAt(plan, seconds) {
    if (!scene) return null;
    if (cache?.plan !== plan) {
      const ctx = dashboard.snapshot();
      cache = { plan, trips: scheduleFor(ctx), vehicles: ctx.cfg.vehicles };
    }
    const now = seconds / 60;
    const active = cache.trips.find(
      (t) => now >= t.readyMinute && now < t.depart + 1,
    );
    if (active) return dockState(active, now);
    const away = new Set(
      cache.trips
        .filter((t) => now >= t.depart && now < t.returnAt)
        .map((t) => t.vehicle),
    );
    return away.size >= cache.vehicles ? { exit: 1 } : null;
  }
  function running(value) {
    cancelAnimationFrame(frame);
    previous = performance.now();
    frame = value ? requestAnimationFrame(tick) : 0;
    play.innerHTML = icon(value ? "pause" : "play");
    play.setAttribute("aria-label", value ? "暂停配送" : "播放配送");
  }
  function tick(time) {
    const dt = Math.max(0, Math.min(500, time - previous)) / 1000;
    previous = time;
    const trip = visibleTrips()[current];
    let speed = Math.max(1, (trip.returnAt - trip.depart) / 20);
    if (now < trip.depart) speed = (trip.depart - trip.readyMinute) / 7;
    else if (now < trip.depart + 1) speed = 0.5;
    now = Math.min(lastTime(trips[current]), now + dt * speed);
    if (now >= lastTime(trips[current])) running(false);
    else frame = requestAnimationFrame(tick);
    render();
  }
  function seek(t) {
    running(false);
    now = t;
    render();
  }
  function toggle() {
    if (now >= lastTime(trips[current])) now = trips[current].readyMinute;
    running(!frame);
    render();
  }
  function visibleTrips() {
    return incident && now >= incident.at ? incident.trips : allTrips;
  }
  function describeIncident() {
    const { original, replacement, delay, count, onTime } = incident;
    const rescue = replacement.relay;
    const status =
      rescue && now < rescue.resume
        ? minute(Math.ceil(rescue.resume)) + " 完成接驳"
        : "第 " + original.number + " 趟延后 " + delay + " 分钟";
    const reason =
      replacement.vehicle === "备援-01"
        ? "常规车无法更早接手，备用车调集需 5 分钟。"
        : "优先利用现有车辆的空档。";
    return (
      original.vehicle +
      " 故障 · 自动改派 " +
      replacement.vehicle +
      "　" +
      status +
      "。" +
      reason +
      "重排 " +
      count +
      " 趟，预计 " +
      minute(cfg.deadline) +
      " 前供餐 " +
      fmt(onTime) +
      " 份。"
    );
  }
  function render() {
    const active = visibleTrips();
    const trip = active[current];
    const pos = positionAt(trip, now);
    const state = dockState(trip, now);
    const loading = state.exit < 1 && !trip.relay && Boolean(scene);
    map.hidden = loading;
    if (loading) {
      const seconds = now * 60;
      scene.update(
        at(plan, seconds),
        seconds,
        plan,
        Boolean(frame),
        null,
        null,
        state,
      );
      if (!atDock) scene.view(4, true);
    } else {
      if (atDock)
        scene?.update(
          at(plan, now * 60),
          now * 60,
          plan,
          false,
          null,
          null,
          state,
        );
      drawMap(active, now, trip);
    }
    atDock = loading;
    $("time").textContent = stamp(Math.floor(now * 60));
    range.value = Math.floor(now * 60);
    range.style.setProperty(
      "--pct",
      (100 * (range.value - range.min)) / (range.max - range.min) + "%",
    );
    $("id").textContent = trip.vehicle;
    $("state").textContent = pos.phase;
    $("load").textContent =
      (state.progress < 1
        ? "装车 " + state.loaded + " / " + state.count + " 保温箱"
        : "发运 " + state.count + " 保温箱") +
      "　" +
      fmt(trip.quantity) +
      " 份";
    $("bar").value = state.progress;
    const stop = pos.stop;
    let eta = minute(trip.returnAt) + " 返厨";
    if (now < trip.depart)
      eta = minute(trip.depart) + " 发车 · 限载 " + fmt(cfg.capacity) + " 份";
    else if (stop) {
      const arrival =
        now >= stop.arrival
          ? minute(signedAt(stop)) + " 签收"
          : minute(stop.arrival) + " 预计到达";
      eta = zones[stop.zone] + " · " + arrival;
    }
    $("eta").textContent = eta;
    const alert = $("incident");
    alert.hidden = active === allTrips;
    if (!alert.hidden) alert.textContent = describeIncident();
    fault.disabled = !incident && !["装车中", "配送中"].includes(pos.phase);
    const received = trip.stops.filter((s) => now >= signedAt(s));
    $("signed").textContent =
      "已签 " + fmt(received.reduce((n, s) => n + s.quantity, 0)) + " 份";
    $("save").disabled = !received.length || !canSave;
    const controls = [...$("stops").children];
    trip.stops.forEach((s, i) => {
      const row = controls[i];
      const signed = now >= signedAt(s);
      const late = s.serve > cfg.deadline;
      row.classList.toggle("received", signed);
      row.querySelector("b").textContent = signed
        ? minute(signedAt(s)) + " 已模拟签收"
        : now >= s.arrival
          ? "交接中"
          : minute(s.arrival) + " 到达";
      const time = row.querySelector("time");
      time.classList.toggle("late", late);
      time.textContent =
        minute(s.serve) +
        (now >= s.serve ? " 已供餐" : " 预计供餐") +
        (late ? " · 超时 " + (s.serve - cfg.deadline) + " 分钟" : "");
    });
  }
  function setup(index, autoplay = true) {
    current = index;
    select.value = index;
    const t = trips[index];
    range.min = t.readyMinute * 60;
    range.max = lastTime(t) * 60;
    now = t.readyMinute;
    $("note").textContent = canSave
      ? "模拟签收后可保存到经营驾驶舱"
      : "对比方案仅供回放";
    $("stops").innerHTML = t.stops
      .map(
        (s) => `<section><div><strong>${zones[s.zone]}</strong><b></b></div>
      ${s.parts.map((p) => `<p class="${hasLot(p, lot) ? "lot-match" : ""}">${escape(p.order.customer)} · ${fmt(p.quantity)} 份<small>${escape(p.order.id)}　${boxes(p.first, p.last)}</small></p>`).join("")}
      <time></time></section>`,
      )
      .join("");
    $("panel").scrollTop = 0;
    running(autoplay);
    render();
  }
  function menu() {
    select.replaceChildren();
    trips.forEach((trip, index) => {
      if (
        lot !== undefined &&
        !trip.stops.some((s) => s.parts.some((p) => hasLot(p, lot)))
      )
        return;
      const title =
        (lot === undefined ? "" : "第 " + (lot + 1) + " 箱 · ") +
        "第 " +
        trip.number +
        " 趟 · " +
        trip.stops.map((s) => zones[s.zone]).join(" → ");
      select.add(new Option(title, index));
    });
  }
  function open(trace) {
    const ctx = dashboard.snapshot();
    cache = null;
    plan = trace?.plan ?? ctx.plan;
    lot = trace?.lot;
    canSave = plan === ctx.plan;
    cfg = ctx.cfg;
    allTrips = trips = scheduleFor({ ...ctx, plan });
    incident = null;
    atDock = false;
    root.hidden = false;
    document.body.classList.add("shipping");
    document.querySelector("main").inert = true;
    menu();
    const empty = !select.options.length;
    $("empty").hidden = !empty;
    $("panel").hidden =
      select.hidden =
      root.querySelector(".fleet-controls").hidden =
        empty;
    if (empty) {
      $("empty").textContent = "当前订单已拦截，暂无可发运餐箱。";
      map.hidden = true;
    } else {
      fault.innerHTML = icon("triangle-alert") + "模拟车辆故障";
      setup(Number(select.value));
    }
    $("close").focus();
  }
  function close() {
    running(false);
    root.hidden = true;
    document.body.classList.remove("shipping");
    document.querySelector("main").inert = false;
    restore();
  }
  select.onchange = () => setup(Number(select.value));
  fault.onclick = () => {
    if (incident) {
      incident = null;
      trips = allTrips;
      fault.innerHTML = icon("triangle-alert") + "模拟车辆故障";
      setup(current, false);
      return;
    }
    incident = reassign(allTrips, trips[current], now, cfg);
    if (!incident) return;
    onFailure(incident);
    trips = incident.trips;
    range.max = lastTime(trips[current]) * 60;
    fault.innerHTML = icon("rotate-ccw") + "重置故障";
    render();
  };
  $("save").onclick = () => {
    const trip = visibleTrips()[current];
    for (const stop of trip.stops) {
      if (signedAt(stop) > now) continue;
      const vehicle =
        trip.relay && signedAt(stop) <= trip.relay.at
          ? trip.relay.original.vehicle
          : trip.vehicle;
      for (const part of stop.parts)
        dashboard.saveReceipt(part.order, trip.number, vehicle, signedAt(stop));
    }
    $("note").textContent = "本趟已签回单已保存至经营驾驶舱 · 食安追溯";
  };
  $("load-at").onclick = () => seek(trips[current].readyMinute);
  $("drive").onclick = () => {
    const trip = trips[current];
    seek((trip.depart + trip.stops[0].arrival) / 2);
  };
  $("sign").onclick = () => seek(signedAt(trips[current].stops.at(-1)));
  $("home").onclick = () => seek(lastTime(trips[current]));
  $("close").onclick = close;
  play.onclick = toggle;
  range.oninput = () => seek(Number(range.value) / 60);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && !root.hidden && frame) seek(now);
  });
  return {
    open,
    close,
    toggle,
    dockAt,
    invalidate() {
      cache = null;
    },
    get active() {
      return !root.hidden;
    },
  };
}
