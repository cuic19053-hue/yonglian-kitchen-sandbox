import test from "node:test";
import assert from "node:assert/strict";
import { fileSnapshot, nextFileStage } from "../src/rice-file-flow.js";
import { handoverRows } from "../src/rice-handover.js";
import { reconcileFiles } from "../src/rice-reconcile.js";

function inputs(quantity = 65, name = "普通大米", due = "2026-12-15") {
  const header = ["订单号", "行号", "品名", "单位", "数量", "交期", "版本"];
  return {
    before: {
      name: "before",
      rows: [header, ["A", "1", "原米", "袋", 65, "2026-12-15", "V1"]],
    },
    after: {
      name: "after",
      rows: [header, ["A", "1", name, "袋", quantity, due, "V2"]],
    },
    prep: {
      name: "prep",
      rows: [
        ["订单号", "行号", "品名", "单位", "备货单号", "已拣数量"],
        ["A", "1", "原米", "袋", "P", 20],
      ],
    },
  };
}
test("same quantity replacement changes goods and physically isolates only held stock", () => {
  const [line] = reconcileFiles(inputs()).lines;
  assert.deepEqual(line.changes, ["换品"]);
  assert.equal(fileSnapshot(line, 2).product.dockLabel, "0 袋");
  assert.equal(fileSnapshot(line, 2).heldOld, 20);
  assert.equal(fileSnapshot(line, 3).oldStock, 20);
  assert.equal(fileSnapshot(line, 4).product.dockLabel, "65 袋");
  assert.deepEqual(
    [2, 3, 4].map((s) => nextFileStage(line, s)),
    [3, 4, null],
  );
});
test("quantity reduction keeps the required goods and returns only the surplus", () => {
  const [line] = reconcileFiles(inputs(12, "原米")).lines;
  assert.equal(fileSnapshot(line, 2).heldOld, 8);
  assert.equal(fileSnapshot(line, 2).product.dockLabel, "12 袋");
  assert.equal(fileSnapshot(line, 3).oldStock, 8);
  assert.equal(nextFileStage(line, 3), null);
});
test("date-only and unchanged results do not release stock or generate picking work", () => {
  for (const date of ["2026-12-15", "2026-12-17"]) {
    const [line] = reconcileFiles(inputs(65, "原米", date)).lines;
    assert.equal(fileSnapshot(line, 2).needNew, 0);
    assert.equal(fileSnapshot(line, 4).stagedNew, 0);
    assert.equal(fileSnapshot(line, 4).stagedOld, 20);
    assert.equal(nextFileStage(line, 2), date === "2026-12-15" ? null : 4);
  }
});
test("swapped and duplicated exports cannot generate warehouse work", () => {
  const x = inputs();
  assert.ok(reconcileFiles({ ...x, before: x.after, after: x.before }).blocked);
  const unversioned = {
    name: "copy.csv",
    rows: x.before.rows.map((row) => row.slice(0, -1)),
  };
  assert.ok(
    reconcileFiles({ ...x, before: unversioned, after: unversioned }).blocked,
  );
});

test("handover exports retain original units and sources for removed, added and uncertain lines", () => {
  const files = inputs();
  files.after.rows[1][1] = "2";
  files.after.rows[1][3] = "箱";
  const report = reconcileFiles(files);
  const [retired, added] = handoverRows(report, [3, 4], "本地文件");
  assert.equal(retired.交接状态, "已完成");
  assert.deepEqual([retired.原单位, retired.已确认退回, retired.已确认补拣], ["袋", 20, null]);
  assert.deepEqual([added.新单位, added.已确认补拣, added.已确认退回], ["箱", 65, null]);
  assert.equal(added.原单来源, "");
  assert.equal(added.新单来源, "after 第2行");
  assert.equal(retired.新单来源, "");
  const missing = reconcileFiles({ prep: files.prep });
  const [blocked] = handoverRows(missing, [4], "本地文件");
  assert.equal(blocked.交接状态, "需复核");
  assert.match(blocked.备货来源, /prep 第2行/);
  assert.equal(blocked.已确认补拣, null);
  assert.equal(blocked.已确认退回, null);
});
