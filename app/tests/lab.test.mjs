import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { scheduleSteel, shiftPower, recoverBoxes } from "../src/lab-engine.js";
const db = JSON.parse(
  await readFile(new URL("../data/lab.json", import.meta.url)),
);

test("精整重排计入换型，急单和原单均可查验交期", () => {
  const [fixed, planned] = scheduleSteel(db.steel, 30, 570);
  assert.equal(fixed.rushEnd, 658);
  assert.equal(planned.rushEnd, 557);
  assert.equal(planned.lateCount, 0);
  assert.equal(planned.setup, 24);
  assert.equal(planned.rows.length, 4);
  assert.ok(scheduleSteel(db.steel, 80, 570)[1].lateCount > 0);
});

test("错峰充电维持充电量，收紧出车窗口触发重新择时", () => {
  const [original, shifted] = shiftPower(db.power, 500, 16);
  assert.equal(original.excess, 97);
  assert.equal(shifted.excess, 0);
  assert.equal(shifted.cost, 83.2);
  assert.equal(shifted.startHour, 14);
  const noon = shiftPower(db.power, 500, 12)[1];
  assert.equal(noon.startHour, 8);
  assert.equal(
    noon.rows.reduce((sum, r) => sum + r.charge, 0),
    160,
  );
  assert.ok(shiftPower(db.power, 400, 12)[1].excess > 0);
});

test("空箱只有返仓才计入清洗，装载受容量限制，恰在截止也按时", () => {
  const [fixed, route] = recoverBoxes(db.returns, 110, 835);
  assert.equal(fixed.onTime, 0);
  assert.deepEqual(
    route.rows.map((r) => r.name),
    ["园区食堂", "社区餐站"],
  );
  assert.equal(route.onTime, 84);
  assert.equal(recoverBoxes(db.returns, 110, 820)[1].onTime, 48);
  assert.equal(recoverBoxes(db.returns, 40, 835)[1].onTime, 40);
  assert.equal(recoverBoxes(db.returns, 110, fixed.end)[0].onTime, 110);
});
