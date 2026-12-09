import test from "node:test";
import assert from "node:assert/strict";
import { calculateBusiness, newBudget } from "../src/line-business.js";
import { defaults, schedule } from "../src/line-engine.js";
import {
  dockState,
  positionAt,
  reassign,
  signedAt,
} from "../src/line-delivery.js";

function simulate(cfg, orders = []) {
  const demand = orders.length
    ? orders.reduce((sum, o) => sum + o.quantity, 0)
    : 1300;
  return calculateBusiness(schedule(demand, false), defaults, orders, cfg)
    .delivery.trips;
}

test("首趟保温箱按装车时间推进，交接签收早于供餐", () => {
  const [trip] = simulate(newBudget());
  const stop = trip.stops[0];
  assert.equal(dockState(trip, trip.readyMinute).loaded, 0);
  assert.equal(dockState(trip, trip.depart).loaded, 10);
  assert.equal(positionAt(trip, stop.arrival).phase, "交接中");
  assert.ok(signedAt(stop) < stop.serve);
  assert.equal(positionAt(trip, signedAt(stop)).phase, "返厨中");
  assert.equal(positionAt(trip, trip.returnAt).phase, "已返厨");
});

test("在途故障保留位置，接驳后改派同车后续任务，避免撞车", () => {
  const cfg = newBudget();
  const trips = simulate(cfg);
  const [first, second, third] = trips;
  const original = positionAt(first, 51);
  const incident = reassign(trips, first, 51, cfg);
  const { replacement: t } = incident;
  assert.equal(incident.count, 2);
  assert.equal(t.vehicle, "备援-01");
  assert.equal(positionAt(t, 56).ratio, original.ratio);
  assert.equal(positionAt(t, 56).stop.arrival, 82);
  assert.equal(positionAt(t, t.relay.resume).ratio, original.ratio);
  assert.equal(incident.trips[1], second);
  assert.equal(incident.trips[2].vehicle, second.vehicle);
  assert.ok(incident.trips[2].readyMinute >= second.returnAt);
  assert.equal(incident.trips[2].quantity, third.quantity);
  assert.equal(first.stops[0].arrival, 63);
  assert.equal(incident.onTime, 420);
});

test("合单多站在途中断，锁定已签站点并保留剩余餐箱", () => {
  const cfg = { ...newBudget(), automatic: false, vehicles: 1 };
  const orders = [
    { id: "X", zone: 0, quantity: 67 },
    { id: "Y", zone: 1, quantity: 52 },
  ];
  const trips = simulate(cfg, orders);
  const [t] = trips;
  const [done, pending] = t.stops;
  assert.equal(reassign(trips, t, done.arrival, cfg), null);
  const now = signedAt(done) + 2;
  const { replacement } = reassign(trips, t, now, cfg);
  assert.equal(replacement.stops[0], done);
  assert.equal(replacement.stops[1].parts, pending.parts);
  assert.ok(replacement.stops[1].arrival > pending.arrival);
  assert.equal(
    positionAt(replacement, replacement.relay.resume).ratio,
    positionAt(t, now).ratio,
  );
  assert.equal(reassign(trips, t, t.returnAt, cfg), null);
});

test("装车故障优先调空闲车辆，换车后按新发车时间装满", () => {
  const cfg = { ...newBudget(), vehicles: 3 };
  const trips = simulate(cfg, [{ id: "A", quantity: 27 }]);
  const t = trips[0];
  const { replacement } = reassign(trips, t, t.readyMinute + 0.5, cfg);
  assert.equal(replacement.vehicle, "CL-02");
  assert.equal(dockState(replacement, replacement.depart).loaded, 1);
  assert.equal(positionAt(replacement, replacement.depart).phase, "配送中");
});
