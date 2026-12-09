import assert from "node:assert/strict";
import test from "node:test";
import { csvOrders, parseOrders, template } from "../src/line-orders.js";
import { simulatedOrders } from "../src/line-feed.js";
import {
  at,
  compareOpenings,
  cutoff,
  defaults,
  lotJourney,
  queuePeak,
  schedule,
} from "../src/line-engine.js";

test("逐批替换模拟单据，重拉同一批不重复累计，改单及取消反映在总份数中", () => {
  const demand = [0, 1, 1, 2, 3, 4, 5, 6].map(
    (step) => parseOrders(simulatedOrders(step)).demand,
  );
  assert.deepEqual(demand, [1000, 1300, 1300, 1360, 1500, 1360, 1300, 1000]);
});

test("可回读下载的模板，跳过取消单，保留带逗号的客户名与自定义节拍", () => {
  const sample = csvOrders("\uFEFF" + template);
  assert.equal(sample.demand, 1300);
  assert.equal(sample.cancelled, 1);
  assert.deepEqual(sample.settings, defaults);
  const uploaded = csvOrders('客户,份数,打包效率(%)\n"南校,一部",1313,115');
  assert.equal(uploaded.orders[0].customer, "南校,一部");
  assert.equal(uploaded.settings.efficiency, 115);
  assert.equal(
    parseOrders({ orders: [{ orderId: "A", quantity: 1739 }] }).demand,
    1739,
  );
});

test("异常文件整批拒绝，避免部分覆盖", () => {
  for (const file of [
    "订单号,份数\na,800\na,500",
    "份数,份数\n200,300",
    "份数\n200\n1.5",
    "份数\n4000\n1001",
    "份数,状态\n200,已取消",
    "份数,每台人数\n1200,0",
    "份数,烹饪秒数\n500,45\n800,30",
  ])
    assert.throws(() => csvOrders(file));
});

test("自定义每台人数、效率与单价同时影响排程与增支，非整箱订单逐站守恒", () => {
  const settings = {
    ...defaults,
    workers: 3,
    efficiency: 115,
    rate: 12,
    review: 35,
  };
  const { options } = compareOpenings(1313, settings);
  const p = options[30];
  assert.equal(p.cost, p.blocks * 36);
  assert.deepEqual(p.durations, [26, 26, 20, 35]);
  assert.equal(lotJourney(p, 131).quantity, 3);
  assert.equal(at(p, p.finish)[3].done, 1313);
  assert.equal(at(p, cutoff)[3].done, p.onTime);
  for (const station of [1, 2, 3]) {
    const peak = queuePeak([p], station);
    if (peak.time !== null)
      assert.equal(at(p, peak.time)[station].queue, peak.count);
    for (const job of p.events[station]) {
      const rows = at(p, job.arrival);
      const row = rows[station];
      const processing = row.processing.reduce(
        (n, index) => n + p.events[station][index].quantity,
        0,
      );
      assert.equal(row.done + row.queue + processing, rows[station - 1].done);
    }
  }
  assert.equal(schedule(3, false).onTime, 3);
});
