import test from "node:test";
import assert from "node:assert/strict";
import {
  at,
  compareOpenings,
  queuePeak,
  schedule,
  cutoff,
  changeAt,
  lotSize,
  lotJourney,
  instruction,
  stamp,
} from "../src/line-engine.js";

test("按事件找同屏峰值，区分等待、复核中和已出库的餐箱", () => {
  const pair = [schedule(1300, false), schedule(1300, true)];
  assert.deepEqual(queuePeak(pair, 2), { time: 3380, count: 310 });
  assert.deepEqual(queuePeak(pair, 3), { time: 2582, count: 110 });
  assert.deepEqual(queuePeak([pair[0]], 3), { time: null, count: 0 });
  const review = at(pair[1], 2582)[3];
  assert.deepEqual(review.processing, [85]);
  assert.deepEqual(
    review.waiting,
    Array.from({ length: 11 }, (_, i) => 86 + i),
  );
  const next = at(pair[1], pair[1].events[3][85].end)[3];
  assert.equal(next.done, 860);
  assert.deepEqual(next.processing, [86]);
  assert.equal(next.waiting[0], 87);
});

test("末箱两案同一时刻打包完成，出库前的排队解释了 22 秒差距", () => {
  const { options } = compareOpenings(1300);
  const [a, b] = [31, 32].map((minute) => lotJourney(options[minute], 129));
  assert.deepEqual([a.ahead, b.ahead], [6, 7]);
  assert.equal(a.arrival, b.arrival);
  assert.deepEqual(a.waits, [0, 0, 0, 120]);
  assert.deepEqual(b.waits, [0, 0, 0, 142]);
  assert.equal(stamp(a.steps[2].end), "10:57:20");
  assert.equal(a.steps[2].end, b.steps[2].end);
  assert.equal(b.end - a.end, 22);
});

test("任意一箱从实际备料起算，含排队的各段连续且不重复", () => {
  for (const plan of [
    schedule(1500, false),
    schedule(1300, true),
    schedule(1000, true, 0),
  ]) {
    for (let i = 0; i < plan.demand / lotSize; i++) {
      const { steps, start, end } = lotJourney(plan, i);
      assert.equal(start, plan.events[0][i].start);
      assert.equal(end, plan.events[3][i].end);
      for (const [j, step] of steps.entries()) {
        assert.ok(step.end > step.start);
        if (j) assert.equal(step.start, steps[j - 1].end);
      }
    }
  }
});

test("一分钟对决的最后一批由出库复核决定，回放与预测一致", () => {
  const { best, options } = compareOpenings(1300);
  const later = options[32];
  assert.equal(best.opening, 31 * 60);
  assert.equal(best.finish, cutoff - 18);
  assert.equal(later.finish, cutoff + 4);
  assert.equal(best.cost, later.cost);
  assert.equal(at(later, cutoff)[2].done, 1300);
  assert.equal(at(later, cutoff)[3].done, 1290);
  assert.equal(at(later, cutoff + 4)[3].done, 1300);
  assert.deepEqual(instruction("1300份，10:32 加开打包台"), {
    demand: 1300,
    extra: true,
    opening: 1920,
  });
  assert.equal(instruction("11:03 加开打包台"), null);
});

test("单台足够时不增支，双台不足时给出最大按时份数", () => {
  assert.equal(compareOpenings(1000).best.cost, 0);
  const { best, options } = compareOpenings(1500);
  assert.equal(best.onTime, 1350);
  assert.equal(best.opening, 26 * 60);
  assert.ok(options.every((p) => p.onTime <= best.onTime));
  assert.equal(options[30].cost, 80);
});

test("订单增长 30% 时，增开工位只影响 10:30 之后的排队和出库", () => {
  const base = schedule(1300, false);
  const extra = schedule(1300, true);
  for (let t = 0; t < changeAt; t += 13)
    assert.deepEqual(at(extra, t), at(base, t));
  assert.equal(at(base, 2280)[2].queue, 200);
  assert.equal(at(extra, 2280)[2].queue, 50);
  assert.equal(base.onTime, 1030);
  assert.equal(extra.onTime, 1300);
  assert.equal(stamp(extra.finish), "10:59:18");
  assert.equal(extra.cost - base.cost, 60);
});

test("整批流转守恒，峰值订单下双台仍有迟交", () => {
  for (let demand = 1000; demand <= 1500; demand += 10) {
    for (const extra of [false, true]) {
      const plan = schedule(demand, extra);
      assert.equal(at(plan, cutoff).at(-1).done, plan.onTime);
      assert.equal(at(plan, plan.finish).at(-1).done, demand);
      for (const t of [
        changeAt - 1,
        changeAt,
        changeAt + 34,
        cutoff,
        plan.finish,
      ]) {
        const rows = at(plan, t);
        for (const [i, row] of rows.entries()) {
          if (!i) continue;
          const processing =
            row.active.filter((v) => v !== undefined).length * lotSize;
          assert.equal(rows[i - 1].done, row.done + processing + row.queue);
        }
      }
    }
  }
  assert.equal(schedule(1500, true).onTime, 1310);
});

test("离线指令拒绝小数、非整批和越界订单", () => {
  assert.deepEqual(instruction("午餐订单增加 30%，加开一个打包工位"), {
    demand: 1300,
    extra: true,
  });
  for (const text of [
    "加 51%",
    "订单减少 20%",
    "增加 3.5%",
    "1001份",
    "2200份",
  ])
    assert.equal(instruction(text), null);
});
