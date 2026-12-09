import test from "node:test";
import assert from "node:assert/strict";
import {
  confirmStep,
  startCase,
  warehouseAt,
  scenario,
} from "../src/rice-engine.js";

test("stock is conserved by variety through return and replacement picking", () => {
  for (const staged of [0, 20, 65]) {
    for (const replacement of [1, 65, 90]) {
      let order = startCase(staged, replacement);
      const history = [];
      history.push(warehouseAt(order, 0));
      for (let stage = 1; stage <= 4; stage++) {
        const state = warehouseAt(order);
        assert.equal(state.stage, stage);
        assert.equal(state.oldStock + state.stagedOld, scenario.originalStock);
        assert.equal(
          state.newStock + state.stagedNew,
          scenario.replacementStock,
        );
        assert.equal(state.conflict, stage === 2 && staged > 0);
        assert.equal(
          state.returnValue,
          stage < 2
            ? null
            : stage === 2
              ? staged * scenario.defaultUnitValue
              : 0,
        );
        assert.equal(state.stagedOld, stage < 3 ? staged : 0);
        assert.equal(state.returned, stage >= 3 ? staged : 0);
        assert.equal(
          state.needNew,
          stage === 2 || stage === 3 ? replacement : 0,
        );
        assert.equal(state.ready, stage === 4);
        assert.equal(state.stagedNew, stage === 4 ? replacement : 0);
        history.push(state);
        order = confirmStep(order, stage);
        assert.equal(confirmStep(order, stage), order);
      }
      assert.deepEqual(
        history,
        [0, 1, 2, 3, 4].map((stage) => warehouseAt(order, stage)),
      );
    }
  }
});

test("invalid edits, overpicking and unconfirmed future events are rejected", () => {
  for (const [old, next] of [
    [-1, 65],
    [66, 65],
    [1.5, 65],
    [20, 0],
    [20, 91],
    [20, NaN],
  ]) {
    assert.throws(() => startCase(old, next), RangeError);
  }
  assert.throws(() => startCase(20, 65, -1), RangeError);
  assert.equal(
    warehouseAt(confirmStep(startCase(4, 60, 45), 1)).returnValue,
    180,
  );
  const order = startCase();
  assert.equal(confirmStep(order, 3), order);
  assert.throws(() => warehouseAt(order, 2), RangeError);
  assert.deepEqual(warehouseAt(order, 0).stagedOld, 0);
});
