import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { floorState, appendWork, reviewWork } from "../src/floor-engine.js";
const db = JSON.parse(
  readFileSync(new URL("../data/floor.json", import.meta.url)),
);
const j = db.jobs[0];
const state = (events, time = events.at(-1).at, job = j) =>
  floorState(db, events, time, job);
test("到站和司机回单不核销，外校回单无法抵扣，联签核销后可回拨", () => {
  let e = db.events;
  assert.equal(state(e, 677).phase, "road");
  assert.equal(state(e, 678).phase, "unload");
  assert.equal(state(e, 678).docs.length, 1);
  assert.equal(state(e).accepted, null);
  e = appendWork(db, e, j.id, "attach", "RC-B4");
  assert.equal(state(e).proof, undefined);
  assert.throws(() => appendWork(db, e, j.id, "receive"));
  e = appendWork(db, e, j.id, "hold");
  assert.throws(() => appendWork(db, e, j.id, "hold"));
  e = appendWork(db, e, j.id, "attach", "RC-A8");
  assert.equal(state(e).accepted, null);
  assert.deepEqual(reviewWork(db, state(e), j, "match").refs, ["RC-A8"]);
  e = appendWork(db, e, j.id, "receive");
  assert.equal(state(e).accepted, 7);
  assert.equal(state(e).returned, 1);
  assert.equal(state(e, 680).phase, "dispute");
  assert.equal(state(e, 680).docs.length, 3);
  assert.throws(() => appendWork(db, e, j.id, "receive"));
});
test("备货、发车、到站、收餐依次交岗，工单彼此独立", () => {
  let e = db.events;
  const h = db.jobs[2];
  assert.throws(() => appendWork(db, e, h.id, "depart"));
  assert.throws(() => appendWork(db, e, h.id, "pick", 1));
  for (const [type, arg] of [
    ["pick", 4],
    ["depart"],
    ["arrive"],
    ["receive", 4],
  ])
    e = appendWork(db, e, h.id, type, arg);
  assert.equal(state(e, undefined, h).accepted, 4);
  assert.equal(state(e).phase, "dispute");
  const route = e.find((v) => v.job === h.id && v.type === "depart");
  assert.equal(state(e, route.at + 7, h).phase, "road");
  assert(
    state(e, route.at + 7, h).progress > 0 &&
      state(e, route.at + 7, h).progress < 1,
  );
});
