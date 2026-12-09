import test from "node:test";
import assert from "node:assert/strict";
import { defaults, schedule } from "../src/line-engine.js";
import { interpretTurn } from "../src/line-turns.js";
import { impactOf, compareRisk, delayScenario } from "../src/line-strategy.js";
import { calculateBusiness, newBudget } from "../src/line-business.js";
import {
  example,
  parseIncident,
  optimizeIncident,
  isIncident,
} from "../src/line-incident.js";

function context() {
  return {
    plan: schedule(1300, false),
    settings: defaults,
    orders: [],
    holds: new Set(),
    cfg: newBudget(),
  };
}

test("追加份数按当前订单累加，模型误报不能凭空扣减资源", () => {
  const ctx = context();
  const v = parseIncident(example, ctx, {
    add: 500,
    absent: 3,
    cars: 0,
    delay: 12,
    machines: 2,
  });
  assert.deepEqual(v, {
    demand: 1800,
    absent: 2,
    cars: 1,
    machines: 0,
    delay: 0,
    deadline: 90,
    zone: 2,
    goal: "准点",
  });
  assert.equal(parseIncident("订单增加到一千五百份", ctx).demand, 1500);
  assert.ok(isIncident("再加五百份"));
  assert.ok(!isIncident("10:30 加开打包工位"));
  assert.throws(() => optimizeIncident(ctx, parseIncident("再加4000份", ctx)));
});
test("按供餐时刻比较人车组合，恢复车辆后重新测算，保留原订单", () => {
  const ctx = context(),
    v = parseIncident(example, ctx);
  const result = optimizeIncident(ctx, v);
  assert.equal(result.count, 62);
  const [best] = result.choices;
  assert.equal(best.served, 600);
  assert.equal(best.last, 177);
  assert.equal(result.recovery.proposal.served, 1000);
  for (const c of result.choices) {
    assert.equal(c.cost, c.detail.cost);
    assert.equal(c.served, c.detail.delivery.onTime);
    assert.ok(c.people <= 2 && c.vehicles === 1);
    assert.ok(c.served <= best.served);
  }
  assert.equal(ctx.plan.demand, 1300);
  assert.equal(ctx.cfg.vehicles, 2);
});
test("停机和延误作用于实际产线、每次发车和后续返程", () => {
  const ctx = context();
  const v = parseIncident("一台打包机故障，车辆延误二十分钟，12:00前供餐", ctx);
  assert.equal(v.machines, 1);
  assert.equal(v.cars, 0);
  assert.equal(v.delay, 20);
  const delayed = parseIncident("一辆车晚到半小时，十一点三十分前开餐", ctx, {
    cars: 1,
    delay: 30,
  });
  assert.equal(delayed.cars, 0);
  assert.equal(delayed.delay, 30);
  assert.equal(delayed.deadline, 90);
  assert.throws(() => parseIncident("配送延误，能准时供餐吗？", ctx));
  assert.equal(v.deadline, 120);
  const result = optimizeIncident(ctx, v);
  for (const c of result.choices) {
    assert.equal(c.opening, null);
    const returns = new Map();
    for (const t of c.detail.delivery.trips) {
      assert.ok(t.depart >= (returns.get(t.vehicle) ?? 0) + 20);
      returns.set(t.vehicle, t.returnAt);
    }
  }
  for (const change of [{ machines: 2 }, { cars: 2 }, { absent: 4 }]) {
    assert.equal(optimizeIncident(ctx, { ...v, ...change }).choices.length, 0);
  }
});
test("保留上传片区和拦截批次，零放行时禁用采用", () => {
  const ctx = context();
  ctx.orders = [{ id: "a", customer: "学校甲", quantity: 1300, zone: 1 }];
  const v = parseIncident("东区新增三十份", ctx);
  assert.deepEqual(
    optimizeIncident(ctx, v).choices[0].detail.lines.map((o) => [
      o.zone,
      o.quantity,
    ]),
    [
      [1, 1300],
      [0, 30],
    ],
  );
  assert.equal(ctx.orders.length, 1);
  ctx.holds.add("IN-01");
  assert.equal(optimizeIncident(ctx, v).choices[0].detail.released, 30);
  ctx.holds.add("PO-01");
  assert.equal(optimizeIncident(ctx, v).choices.length, 0);
});

test("多轮追问保留缺勤、订单和预算，增派与故障分开核实", () => {
  const ctx = context();
  const first = interpretTurn(example, ctx, null, { reserve: 1 });
  assert.equal(first.reserve, 0);
  const budget = interpretTurn("预算只有五百元呢？", ctx, first);
  const more = interpretTurn("再增加一辆车呢？", ctx, budget, {
    cars: 1,
    add: 1,
    helpers: 2,
  });
  assert.equal(more.reserve, 1);
  assert.equal(more.cars, 1);
  assert.equal(more.absent, 2);
  assert.equal(more.budget, 500);
  assert.equal(more.demand, 1800);
  const r = optimizeIncident(ctx, more);
  assert.equal(r.reverse.minimum, undefined);
  assert.ok(r.reverse.earliest.last > 90);
  const later = interpretTurn("改到十二点呢", ctx, more);
  const solution = optimizeIncident(ctx, later);
  assert.equal(solution.reverse.need, 140);
  assert.equal(solution.choices[0].served, 1800);
  assert.ok(
    solution.choices.every(
      (c) => c.vehicles <= 2 && c.cost <= solution.reference.cost + 500,
    ),
  );
  const short = optimizeIncident(ctx, { ...later, budget: 139 });
  assert.equal(short.reverse.full, 0);
  assert.equal(short.reverse.need, 140);
  assert.ok(short.choices.every((c) => c.served < 1800));
});

test("实时插单保留已开工工序、已发车辆与未满一箱的原单", () => {
  const ctx = context();
  ctx.plan = schedule(973, true, 600);
  ctx.time = 3600;
  const orig = calculateBusiness(ctx.plan, ctx.settings, [], ctx.cfg);
  const locked = orig.delivery.trips.filter((t) => t.depart <= 60);
  assert.ok(locked.length);
  const v = interpretTurn("此刻插单237份，要求12点前供餐", ctx);
  const r = optimizeIncident(ctx, v);
  for (const c of r.choices) {
    for (const [i, stage] of ctx.plan.events.entries()) {
      const started = stage.filter((j) => j.start < ctx.time);
      assert.deepEqual(
        c.plan.events[i].filter((j) => j.start < ctx.time),
        started,
      );
      assert.equal(
        c.plan.events[i].reduce((n, j) => n + j.quantity, 0),
        1210,
      );
    }
    assert.equal(c.plan.events[0][97].quantity, 3);
    assert.ok(c.plan.events[0][98].start >= ctx.time);
    const trips = c.detail.delivery.trips;
    assert.deepEqual(
      trips
        .filter((t) => t.depart <= 60)
        .map((t) => [t.vehicle, t.depart, t.quantity]),
      locked.map((t) => [t.vehicle, t.depart, t.quantity]),
    );
    assert.equal(
      trips.reduce((n, t) => n + t.quantity, 0),
      1210,
    );
    for (const row of c.detail.lines)
      assert.equal(
        row.shipments.reduce((n, s) => n + s.quantity, 0),
        row.quantity,
      );
    assert.equal(c.served, c.detail.delivery.onTime);
    assert.equal(c.cost, c.detail.cost);
  }
});

test("异常批次按整单隔离，独立替代批次受库存约束", () => {
  const ctx = context();
  const v = interpretTurn("PO-02 批次异常", ctx);
  const held = optimizeIncident(ctx, v);
  assert.equal(held.supply.quantity, 720);
  const other = optimizeIncident(ctx, { ...v, replace: true });
  assert.equal(other.supply.count, 720);
  assert.equal(other.choices[0].detail.released, 1300);
  assert.equal(
    other.choices[0].detail.lines
      .filter((l) => l.held)
      .every((l) => l.shipments.length === 0),
    true,
  );
  assert.equal(
    other.supply.trips.every((t) => t.vehicle === "BD-01"),
    true,
  );
  assert.equal(ctx.holds.size, 0);
  const huge = optimizeIncident(ctx, { ...v, demand: 4000, replace: true });
  assert.equal(huge.supply.count, 1680);
  assert.equal(
    huge.choices[0].detail.released,
    4000 - huge.supply.quantity + 1680,
  );
  assert.equal(huge.choices[0].cost, huge.choices[0].detail.cost);
});

test("比赛场景成本、迟供风险和年度净效益按同一数据结算", () => {
  const ctx = context();
  const v = interpretTurn(
    "10:16插单200份，2人请假，1台打包机故障，1辆车停运，增支上限500元，12:00前供齐",
    ctx,
  );
  assert.equal(v.now, 960);
  assert.equal(v.deadline, 120);
  const r = optimizeIncident(ctx, v);
  const best = r.choices.find((c) => c.title.includes("抗延误"));
  assert.equal(best.stress, 1500);
  assert.equal(best.served, 1500);
  assert.equal(r.reference.served, 600);
  const diff = impactOf(r.reference, best, 250, 2);
  assert.equal(diff.extra, 900);
  assert.equal(diff.minutes, 79);
  assert.equal(diff.annual, Math.round((diff.saving + 1800) * 250 * 100) / 100);
  assert.equal(impactOf(r.reference, best, 250).annual, -59200);
});

test("按分校验预算，把额外晚发时间带进地图、压力测试和报告", () => {
  const ctx = context();
  const initial = interpretTurn(
    "10:16插单200份，2人请假，1台打包机故障，1辆车停运，增支上限500元，12:00前供齐",
    ctx,
  );
  const r = optimizeIncident(ctx, initial);
  assert.equal(r.reverse.need, 106.8);
  const enough = interpretTurn("预算只有106.80元呢", ctx, initial);
  assert.ok(optimizeIncident(ctx, enough).reverse.full);
  assert.equal(
    optimizeIncident(ctx, { ...enough, budget: 106.79 }).reverse.full,
    0,
  );
  const normal = compareRisk(r, initial, 0);
  const late = compareRisk(r, initial, 10);
  assert.equal(normal.low.scenario.served, 1500);
  assert.equal(late.low.scenario.served, 1000);
  assert.equal(late.safe.scenario.served, 1500);
  assert.equal(late.extra, 500);
  assert.equal(late.difference, 130);
  assert.equal(late.safe.scenario.last, 107);
  assert.equal(late.safe.choice.stress, late.safe.scenario.served);
  assert.equal(late.safe.choice.last, 97);
  assert.equal(compareRisk(r, initial, 30).extra, 0);
  const first = r.reference.detail.delivery.trips[0];
  const frozen = delayScenario(r.reference, 120, [first], 15);
  assert.equal(frozen.detail.delivery.trips[0].depart, first.depart);
  assert.equal(
    frozen.detail.delivery.trips[1].depart,
    r.reference.detail.delivery.trips[1].depart + 15,
  );
  assert.equal(
    frozen.detail.delivery.trips[2].depart,
    r.reference.detail.delivery.trips[2].depart + 30,
  );
});

test("延误追问累加时长并可撤销，预算和生产约束留在当前轮", () => {
  const ctx = context();
  const a = interpretTurn("配送晚到10分钟，预算五百元", ctx);
  const b = interpretTurn("再晚发五分钟呢", ctx, a);
  const c = interpretTurn("取消延误", ctx, b);
  assert.equal(b.delay, 15);
  assert.equal(c.delay, 0);
  assert.equal(c.budget, 500);
  assert.equal(c.reverse, true);
});
