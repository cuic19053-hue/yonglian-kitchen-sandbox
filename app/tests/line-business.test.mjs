import test from "node:test";
import assert from "node:assert/strict";
import { schedule, defaults } from "../src/line-engine.js";
import {
  calculateBusiness,
  compareService,
  newBudget,
  optimizeStaff,
} from "../src/line-business.js";
import { csvOrders, template } from "../src/line-orders.js";

const { orders } = csvOrders(template);
const base = schedule(1300, false);
const cfg = newBudget();
const current = calculateBusiness(base, defaults, orders, cfg);

test("入企路演复盘使用同一批餐，分别验证加台、调车和两者同时采用", () => {
  const plans = [base, schedule(1300, true)];
  const { cases, best } = compareService(plans, defaults, orders, cfg);
  assert.deepEqual(
    cases.map((c) => [c.dispatched, c.served, c.last.serve]),
    [
      [1030, 1000, 118],
      [1300, 1000, 116],
      [1030, 1000, 104],
      [1300, 1300, 89],
    ],
  );
  assert.equal(best, cases[3]);
  assert.equal(best.cost - cases[0].cost, 20);
  const limited = compareService(plans, defaults, orders, { ...cfg, staff: 2 });
  assert.equal(limited.cases[3].allowed, false);
  assert.equal(limited.best, limited.cases[0]);
  const held = compareService(
    plans,
    defaults,
    orders,
    { ...cfg, vehicles: 8 },
    new Set(["IN-05"]),
  );
  assert.equal(held.cases.length, 2);
  assert.ok(
    held.cases.every((c) => !c.last && c.served === 0 && c.held === 1300),
  );
});

test("食材按耗用计成本，库存只抵扣待采购量，避免重复入账", () => {
  const [rice] = current.food;
  assert.equal(rice.need, 139.286);
  assert.equal(rice.buy, 47.286);
  const stocked = newBudget();
  stocked.ingredients[0].stock = 200;
  const next = calculateBusiness(base, defaults, orders, stocked);
  assert.equal(next.food[0].buy, 0);
  assert.equal(next.cost, current.cost);
  assert.equal(
    Math.round((current.purchase - next.purchase) * 100),
    Math.round(rice.spend * 100),
  );
  assert.equal(current.revenue, 19500);
  assert.equal(current.cost, 10351.77);
  assert.equal(current.profit, 9148.23);
});

test("人员上限、开台时刻与费用一致，采用推荐方案后出库和配送联动", () => {
  const best = optimizeStaff(1300, defaults, 4)[0];
  assert.equal(best.people, 3);
  assert.equal(best.total, 180);
  assert.equal(best.opening, null);
  assert.equal(optimizeStaff(1300, defaults, 1)[0].people, 1);
  const settings = { ...defaults, workers: best.workers };
  const plan = schedule(1300, false, 0, settings);
  const result = calculateBusiness(plan, settings, orders, {
    ...cfg,
    vehicles: 3,
  });
  assert.equal(result.team.total, best.total);
  assert.equal(plan.onTime, 1300);
  assert.equal(result.delivery.onTime, 1300);
  assert.equal(
    result.delivery.trips[0].depart < current.delivery.trips[0].depart,
    true,
  );
});

test("分区直发可提前供餐，顺序装车可复现对照方案", () => {
  assert.equal(current.delivery.baseline.onTime, 600);
  assert.equal(current.delivery.onTime, 1000);
  assert.equal(current.delivery.fee, 313.8);
  const fifo = calculateBusiness(base, defaults, orders, {
    ...cfg,
    automatic: false,
  });
  assert.equal(fifo.delivery.onTime, 600);
  assert.equal(fifo.delivery.fee, 327);
  assert.throws(() => csvOrders("份数,配送片区\n230,未知"));
});

test("拦截整单时撤去相应装载和收入，保留已投入的人工及原料成本", () => {
  const result = calculateBusiness(
    base,
    defaults,
    orders,
    cfg,
    new Set(["PO-02"]),
  );
  assert.deepEqual(
    result.lines.map((row) => row.held),
    [false, true, true],
  );
  assert.equal(result.released, 580);
  assert.equal(result.revenue, 580 * cfg.price);
  assert.equal(result.food[1].cost, current.food[1].cost);
  assert.equal(result.team.total, current.team.total);
  assert.equal(result.delivery.trips.length, 1);
  assert.equal(result.lines[1].shipments.length, 0);
  const all = calculateBusiness(
    base,
    defaults,
    orders,
    cfg,
    new Set(["IN-05"]),
  );
  assert.equal(all.delivery.trips.length, 0);
  assert.equal(all.delivery.fee, 0);
  assert.equal(all.profit, -all.cost);
});

test("共箱可回溯，跨车拆分守恒，装车不早于末箱出库或上一趟返厨", () => {
  const rows = csvOrders("订单号,份数,配送片区\nA,613,中区\nB,700,东区").orders;
  const plan = schedule(1313, true);
  const budget = { ...cfg, vehicles: 1, capacity: 251 };
  const result = calculateBusiness(plan, defaults, rows, budget);
  assert.equal(result.lines[0].last, result.lines[1].first);
  for (const order of result.lines) {
    assert.equal(
      order.shipments.reduce((n, s) => n + s.quantity, 0),
      order.quantity,
    );
    for (const shipment of order.shipments)
      assert.ok(shipment.depart * 60 >= plan.events[3][shipment.last].end);
  }
  let ready = 0;
  for (const trip of result.delivery.trips) {
    assert.ok(trip.quantity <= budget.capacity);
    assert.ok(trip.depart >= ready);
    ready = trip.returnAt;
  }
});
