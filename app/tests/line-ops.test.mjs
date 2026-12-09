import test from "node:test";
import assert from "node:assert/strict";
import { newBudget } from "../src/line-business.js";
import { schedule, defaults, changeAt } from "../src/line-engine.js";
import { simulatedOrders } from "../src/line-feed.js";
import { csvOrders, parseOrders } from "../src/line-orders.js";
import {
  operationsSummary,
  evaluateOrder,
  checkFulfillment,
  makeTasks,
  recallScope,
  forecast,
} from "../src/line-ops-engine.js";
import { dispatchSlips, roundMoney } from "../src/line-strategy.js";

function lunch({ orders = [], demand = 1300, settings = {} } = {}) {
  const shift = { ...defaults, ...settings };
  return {
    plan: schedule(demand, false, changeAt, shift),
    settings: shift,
    orders,
    cfg: newBudget(),
    holds: new Set(),
    opening: changeAt,
  };
}

function quote(ctx, changes = {}) {
  return evaluateOrder(ctx, operationsSummary(ctx), {
    quantity: 40,
    zone: 1,
    workers: 2,
    tables: 2,
    vehicles: 3,
    hire: 120,
    buffer: 0,
    ...changes,
  });
}

function accepted(ctx, q) {
  return {
    ...ctx,
    plan: q.proposed,
    cfg: q.config,
    orders: [...q.base, q.addition],
    settings: q.shift,
  };
}

test("加单上限按最晚供餐计算，超过一份也会改变原客户的配送路线", () => {
  const ctx = lunch();
  const q = quote(ctx);
  assert.equal(q.max, 40);
  assert.equal(q.maxBoth, 10);
  assert.equal(q.full, true);
  assert.equal(q.latest, ctx.cfg.deadline);
  assert.equal(q.affected, 0);
  const over = quote(ctx, { quantity: q.max + 1 });
  assert.equal(over.full, false);
  assert.equal(over.affected, 300);
  assert.equal(quote(ctx, { buffer: 1 }).max, 10);
  assert.equal(quote(ctx, { quantity: 10, buffer: 1 }).full, true);
  assert.throws(() => quote(ctx, { quantity: 0 }));
});

test("文件订单的零散尾箱、原订单号和片区在追加后保留", () => {
  const ctx = lunch(
    csvOrders(
      "订单号,客户,份数,片区\nADD-01,客户甲,67,东区\nB,客户乙,119,西区",
    ),
  );
  const q = quote(ctx);
  assert.equal(q.max, 1184);
  assert.equal(quote(ctx, { quantity: q.max }).full, true);
  assert.equal(quote(ctx, { quantity: q.max + 1 }).full, false);
  assert.notEqual(q.addition.id, "ADD-01");
  assert.deepEqual(
    q.detail.lines.slice(0, 2).map((o) => [o.id, o.quantity, o.zone]),
    [
      ["ADD-01", 67, 0],
      ["B", 119, 2],
    ],
  );
  assert.equal(q.detail.delivery.onTime, 226);
});

test("模拟自动导入后调车费用只计一次，区分转岗和额外补员", () => {
  const ctx = lunch(parseOrders(simulatedOrders(1)));
  const q = quote(ctx);
  assert.equal(q.addedWorkers, 2);
  assert.equal(q.extraPeople, 0);
  assert.equal(q.rental, 120);
  assert.equal(q.config.overhead, ctx.cfg.overhead);
  assert.equal(q.profit, 182.23);
  const next = accepted(ctx, q);
  const current = operationsSummary(next);
  assert.equal(
    roundMoney(current.result.profit - operationsSummary(ctx).result.profit),
    q.profit,
  );
  const again = quote(next);
  assert.equal(again.rental, 0);
  assert.equal(
    again.detail.costs.find((item) => item.name === "班前增派车辆").amount,
    120,
  );
  ctx.cfg.staff = 3;
  assert.equal(quote(ctx).extraPeople, 1);
});

test("任务按原料、实际工位和车次下发，批次召回按整单暂停", () => {
  const base = lunch();
  const ctx = accepted(base, quote(base));
  const summary = operationsSummary(ctx);
  const tasks = makeTasks(ctx, summary);
  assert.deepEqual(
    ["仓库", "生产", "配送"].map(
      (type) => tasks.filter((t) => t.type === type).length,
    ),
    [5, 5, 3],
  );
  const scope = recallScope(summary.result, "IN-01");
  assert.equal(scope.quantity, 1000);
  assert.deepEqual(scope.vehicles, ["CL-01", "CL-03"]);
  ctx.holds.add("IN-01");
  const blocked = operationsSummary(ctx);
  assert.equal(blocked.result.released, 340);
  assert.equal(blocked.result.revenue, 340 * ctx.cfg.price);
  assert.equal(quote(ctx).max, 0);
  assert.equal(quote(ctx).full, false);
  ctx.holds.clear();
  assert.equal(operationsSummary(ctx).result.released, 1340);
});

test("剩餐扣除未售收入及处置费，效益按可调营业天数外推", () => {
  const base = lunch();
  const ctx = accepted(base, quote(base));
  const summary = operationsSummary(ctx);
  const params = {
    leftovers: 12,
    disposal: 0.5,
    month: 22,
    year: 250,
    penalty: 3,
  };
  const f = forecast(ctx, summary, params);
  assert.ok(summary.stressed < summary.result.delivery.onTime);
  assert.equal(
    f.margin,
    roundMoney(summary.result.profit - 12 * ctx.cfg.price - 6),
  );
  assert.equal(
    f.day,
    roundMoney(
      f.base.cost - summary.result.cost + (1340 - f.base.delivery.onTime) * 3,
    ),
  );
  assert.equal(f.month, roundMoney(f.day * 22));
  assert.equal(f.year, roundMoney(f.day * 250));
});

test("提前到 10:26 可接 50 份，试算、采用和回到首页的供餐时刻及利润一致", () => {
  const ctx = lunch();
  const request = quote(ctx, { quantity: 100 });
  const option = request.alternative;
  assert.deepEqual(option, {
    quantity: 50,
    opening: 1560,
    finish: 3592,
    latest: 89,
    profit: 242.79,
  });
  const chosen = quote(ctx, {
    quantity: option.quantity,
    opening: option.opening,
  });
  assert.equal(chosen.full, true);
  assert.equal(chosen.alternative, null);
  assert.equal(chosen.max, 70);
  assert.equal(chosen.maxBoth, 50);
  assert.equal(chosen.proposed.finish, option.finish);
  const after = operationsSummary(accepted(ctx, chosen));
  assert.equal(after.result.delivery.onTime, 1350);
  assert.equal(
    roundMoney(after.result.profit - operationsSummary(ctx).result.profit),
    option.profit,
  );
  assert.equal(
    quote(ctx, { quantity: 50, opening: 1620 }).proposed.onTime < 1350,
    true,
  );
  assert.equal(quote(ctx, { quantity: 100, tables: 1 }).alternative, null);
  assert.equal(quote(ctx, { quantity: 100, vehicles: 2 }).alternative, null);
});

test("建议遵守预留时间、客户实际需求和批次拦截", () => {
  const ctx = lunch();
  const option = quote(ctx, { quantity: 100, buffer: 2 }).alternative;
  assert.equal(option.quantity, 30);
  const chosen = quote(ctx, {
    quantity: option.quantity,
    opening: option.opening,
    buffer: 2,
  });
  const after = operationsSummary(accepted(ctx, chosen));
  assert.equal(after.result.delivery.onTime, 1330);
  assert.equal(after.stressed, 1330);
  assert.equal(quote(ctx, { quantity: 37 }).alternative.quantity, 37);
  ctx.holds.add("IN-01");
  assert.equal(quote(ctx).alternative, null);
  assert.equal(quote(ctx).maxBoth, 0);
  assert.throws(() => quote(ctx, { opening: 61 }));
});

test("建议排班的同车原单和追加单按实装份数计算迟供，备选排班复算通过", () => {
  const ctx = lunch();
  const q = quote(ctx, { quantity: 100 });
  const risk = checkFulfillment(q, 5, 2);
  assert.equal(risk.quantity, 50);
  assert.equal(risk.pending, 20);
  assert.equal(risk.late, 470);
  assert.equal(risk.latest, 92);
  assert.deepEqual(
    risk.delayed.map((row) => [row.id, row.quantity, row.minutes]),
    [
      ["YL-102", 420, 2],
      ["ADD-01", 50, 2],
    ],
  );
  const { quantity, opening, profit } = risk.fallback;
  assert.equal(quantity, 20);
  assert.equal(opening, 24 * 60);
  assert.equal(profit, 1.14);
  assert.equal(risk.hireCeiling, 121.14);
  assert.equal(
    quote(ctx, { quantity, opening, hire: risk.hireCeiling }).profit,
    0,
  );
  assert.equal(quote(ctx, { quantity, opening, hire: 121.15 }).profit, -0.01);
  const offer = quote(ctx, { quantity, opening });
  const verified = checkFulfillment(offer, 5, 2);
  assert.equal(verified.late, 0);
  assert.equal(verified.pending, 0);
  assert.equal(verified.fallback, null);
  assert.equal(offer.shift.efficiency, ctx.settings.efficiency);
  assert.equal(q.addition.quantity, 100);
});

test("零扰动还原原计划，单独延误不改变出库，拦截期间停止推演", () => {
  const ctx = lunch();
  const q = quote(ctx, { quantity: 50, opening: 26 * 60 });
  const unchanged = checkFulfillment(q, 0, 0);
  assert.equal(unchanged.finish, q.proposed.finish);
  assert.equal(unchanged.latest, q.latest);
  assert.equal(unchanged.late, 0);
  const delayed = checkFulfillment(q, 0, 2);
  assert.equal(delayed.pending, 0);
  assert.equal(delayed.latest, 91);
  assert.equal(delayed.fallback.quantity, 30);
  assert.equal(checkFulfillment(q, 10, 6).fallback, null);
  assert.throws(() => checkFulfillment(q, 31, 0));
  ctx.holds.add("IN-01");
  assert.equal(checkFulfillment(quote(ctx), 5, 2), null);
});

test("装车等末箱和返程车辆两者中较迟的一方，车次间空档能吸收延误", () => {
  const dispatch = [{ end: 661 }, { end: 1510 }, { end: 2400 }];
  const trips = [
    [10, 21],
    [21, 32],
    [42, 53],
  ].map(([readyMinute, returnAt], last) => ({
    vehicle: "CL-01",
    readyMinute,
    returnAt,
    stops: [{ parts: [{ last }] }],
  }));
  assert.deepEqual(dispatchSlips(trips, [], 2, dispatch), [4, 7, 2]);
});
