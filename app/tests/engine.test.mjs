import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  trace,
  evidence,
  snapshot,
  minutes,
  simulate,
  projectionAt,
} from "../src/engine.js";
import { normalize, offlineParse } from "../src/scenario.js";
const read = async (k) =>
  JSON.parse(
    await readFile(new URL("../data/" + k + ".json", import.meta.url)),
  );
const [db, layout, cfg] = await Promise.all(
  ["business", "layout", "simulation"].map(read),
);
test("切换批次改变范围，CL-02 同车配送不传播异常", () => {
  assert.deepEqual(
    trace(db, "A17").sites.map((s) => s.id),
    ["school", "hall"],
  );
  assert.deepEqual(
    trace(db, "B08").sites.map((s) => s.id),
    ["station"],
  );
  assert.equal(
    trace(db, "A17").records.find((r) => r.vehicle).vehicle,
    trace(db, "B08").records.find((r) => r.vehicle).vehicle,
  );
  assert.deepEqual(evidence(db, "A17", "station"), []);
  assert.deepEqual(
    evidence(db, "A17", "school").map((r) => r.id),
    ["IN-A17", "PR-017", "OUT-171", "RC-171"],
  );
});
test("回拨到签收前，恢复车辆、节点、异常和可见证据", () => {
  const state = (t) => snapshot(db, layout, "A17", minutes(t));
  const before = state("10:05"),
    now = state("10:40");
  assert.equal(before.vehicles[0].state, "在途");
  assert.notDeepEqual(before.vehicles[0].position, now.vehicles[0].position);
  assert.equal(before.sites[0].status, "待签收");
  assert.equal(now.sites[0].status, "已签收");
  assert.equal(before.alert, false);
  assert.equal(now.alert, true);
  assert(!before.seen.some((r) => r.type === "签收"));
  assert.deepEqual(state("10:05"), before);
});
test("独立计划计算到达、份数、缺口和费用，禁用备用车后重新计算", () => {
  const [c, r] = simulate(db, cfg, cfg.defaults);
  assert.deepEqual(
    [c.arrival, c.ontime, c.gap, c.cost],
    ["11:34", 0, 720, 1260],
  );
  assert.deepEqual(
    [r.arrival, r.ontime, r.gap, r.cost],
    ["11:18", 600, 120, 900],
  );
  assert.equal(r.stops[0].ontime, 480);
  const [same, off] = simulate(db, cfg, { ...cfg.defaults, backup: false });
  assert.deepEqual(c, same);
  assert.deepEqual(
    [off.arrival, off.ontime, off.gap, off.cost],
    [null, 0, 720, 0],
  );
});
test("延后发车和改变容量，联动两种方案；恰在截止时可供餐也计入", () => {
  const calc = (params) => simulate(db, cfg, { ...cfg.defaults, ...params });
  assert.deepEqual(
    calc({ dispatch: "11:20" }).map((p) => p.arrival),
    ["11:44", "11:35"],
  );
  assert.deepEqual(
    calc({ capacity: 300 }).map((p) => p.stops[0].qty),
    [300, 300],
  );
  assert.equal(calc({ delay: 22 })[1].stops[0].ontime, 480);
  assert.equal(calc({ delay: 23 })[1].stops[0].ontime, 0);
});
test("缺少签收时保留出库证据，明确待核查", () => {
  assert.equal(trace(db, "C24").sites[0].verified, false);
  assert.equal(
    snapshot(db, layout, "C24", minutes(db.now)).sites[0].status,
    "待核查",
  );
  assert(!evidence(db, "C24", "school").some((r) => r.type === "签收"));
});
test("离线指令提取，拒绝无关优先点与越界参数", () => {
  const s = offlineParse(
    db,
    "A17 批次复检异常，备用车晚到 20 分钟。学校 A 还能赶上 11:30 的午餐吗？",
  );
  assert.deepEqual(s, {
    batch: "A17",
    priority: "school",
    delay: 20,
    deadline: "11:30",
  });
  assert.deepEqual(offlineParse(db, "11:15发车，容量300份，停用备用车"), {
    capacity: 300,
    dispatch: "11:15",
    backup: false,
  });
  assert.throws(() =>
    normalize(db, cfg, cfg.defaults, { priority: "station" }),
  );
  assert.throws(() => normalize(db, cfg, cfg.defaults, { capacity: -1 }));
  const p = normalize(db, cfg, cfg.defaults, { batch: "B08" });
  assert.equal(p.priority, "station");
  assert.equal(simulate(db, cfg, p)[0].cost, 0);
});

test("补供试跑与方案卡共用时钟、装车和交接进度", () => {
  const plan = simulate(db, cfg, cfg.defaults)[1];
  assert.equal(plan.loadStart, "11:00");
  assert.equal(plan.loadMinutes, 3);
  assert.equal(plan.departure, "11:03");
  assert.equal(plan.stops[0].serve, "11:28");
  const at = (t) => projectionAt(plan, layout, minutes(t));
  assert.equal(at("10:59").state, "等备用车");
  assert.equal(at("10:59").vehiclePresent, false);
  assert.equal(at("11:01").state, "装车复核");
  assert.equal(at("11:10").remaining, 600);
  assert.equal(at("11:10").state, "在途");
  assert.equal(at("11:19").state, "交接中");
  assert.equal(at("11:20").remaining, 120);
  assert.equal(at("11:36").remaining, 0);
  const off = simulate(db, cfg, { ...cfg.defaults, backup: false })[1];
  assert.equal(projectionAt(off, layout, minutes("11:10")).state, "无补供班次");
});
test("车辆载单按历史单据核销，未签收仍为待核销", async () => {
  const { manifest } = await import("../src/engine.js");
  const before = manifest(db, "CL-02", "10:05"),
    after = manifest(db, "CL-02", "10:20");
  assert.deepEqual(
    before.map((x) => [x.batch, x.pending]),
    [
      ["A17", 720],
      ["B08", 300],
    ],
  );
  assert.deepEqual(
    after.map((x) => [x.batch, x.pending]),
    [
      ["A17", 240],
      ["B08", 300],
    ],
  );
  assert.equal(manifest(db, "CL-03", "10:40")[0].pending, 360);
});
