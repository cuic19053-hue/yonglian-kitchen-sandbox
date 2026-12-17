import test from "node:test";
import assert from "node:assert/strict";
import { reconcileFiles } from "../src/rice-reconcile.js";

const orderHeader = [
  "订单号",
  "行号",
  "商品编码",
  "品名",
  "规格",
  "单位",
  "数量",
  "交期",
  "版本",
];
const prepHeader = [
  "订单号",
  "行号",
  "备货单号",
  "商品编码",
  "品名",
  "规格",
  "单位",
  "已拣数量",
];
const order = {
  订单号: "010",
  行号: "01",
  商品编码: "A",
  品名: "大米",
  规格: "一级",
  单位: "kg",
  数量: 5,
  交期: "2026-12-10",
};
const prep = { ...order, 备货单号: "T1", 已拣数量: 2 };
function sheet(name, fields, base, rows) {
  return {
    name,
    rows: [
      fields,
      ...rows.map((row) => {
        const data = { ...base, ...row };
        return fields.map((field) => data[field]);
      }),
    ],
  };
}
function files({
  prior = [{}],
  next = [{}],
  picks = [{}],
  orders = orderHeader,
  tickets = prepHeader,
} = {}) {
  return {
    before: sheet("原单.xlsx", orders, { ...order, 版本: "v1" }, prior),
    after: sheet("改单.csv", orders, { ...order, 版本: "v2" }, next),
    prep: sheet("拣单.csv", tickets, prep, picks),
  };
}
function quantities(line) {
  return [line.staged, line.keep, line.toReturn, line.toPick];
}
function inactive(line) {
  assert.equal(line.blocked, true);
  assert.deepEqual([line.keep, line.toReturn, line.toPick], [0, 0, 0]);
}
function globalError(input, message) {
  const result = reconcileFiles(input);
  assert.equal(result.blocked, true);
  assert.match(result.issues.join("\n"), message);
  result.lines.forEach(inactive);
  return result;
}
function valid(input) {
  const result = reconcileFiles(input);
  assert.deepEqual(result.issues, []);
  assert.equal(result.blocked, false);
  for (const line of result.lines) {
    assert.deepEqual(line.issues, []);
    assert.equal(line.blocked, false);
  }
  return result.lines;
}
function lineError(input, message) {
  const result = reconcileFiles(input);
  assert.equal(result.blocked, false);
  inactive(result.lines[0]);
  assert.match(result.lines[0].issues.join("\n"), message);
  return result.lines[0];
}

test("stable ids preserve leading zeroes and match reordered files without merging equal products", () => {
  const input = files({
    prior: [{}, { 行号: 2 }, { 行号: "3" }],
    next: [{ 行号: 4, 数量: 6 }, { 行号: "2", 数量: 2 }, {}],
    picks: [
      { 行号: "01", 已拣数量: 0 },
      { 行号: 2, 已拣数量: 4 },
      { 行号: "3", 已拣数量: 1 },
    ],
  });
  assert.equal(reconcileFiles(input).orderId, "010");
  const [same, reduced, removed, added] = valid(input);
  assert.deepEqual(
    [same, reduced, removed, added].map((l) => l.id),
    ["01", "2", "3", "4"],
  );
  assert.deepEqual(same.changes, []);
  assert.deepEqual(quantities(same), [0, 0, 0, 5]);
  assert.deepEqual(reduced.changes, ["数量变更"]);
  assert.deepEqual(quantities(reduced), [4, 2, 2, 0]);
  assert.deepEqual(removed.changes, ["删除"]);
  assert.equal(removed.after, null);
  assert.deepEqual(quantities(removed), [1, 0, 1, 0]);
  assert.deepEqual(added.changes, ["新增"]);
  assert.equal(added.before, null);
  assert.deepEqual(quantities(added), [0, 0, 0, 6]);
});

test("each identity field independently forces a full return and a pick in the revised unit", () => {
  for (const change of [
    { 商品编码: "B" },
    { 品名: "新米" },
    { 规格: "二级" },
    { 单位: "袋" },
  ]) {
    const [line] = valid(
      files({ next: [{ ...change, 数量: 3, 交期: "2026-12-11" }] }),
    );
    assert.deepEqual(line.changes, ["换品", "数量变更", "交期变更"]);
    assert.deepEqual(quantities(line), [2, 0, 2, 3]);
  }
});

test("unchanged and date-only lines keep staged stock and expose only the normal outstanding demand", () => {
  for (const [next, changes] of [
    [{}, []],
    [{ 交期: "2026-12-12" }, ["交期变更"]],
  ]) {
    const [line] = valid(files({ next: [next] }));
    assert.deepEqual(line.changes, changes);
    assert.deepEqual(quantities(line), [2, 2, 0, 3]);
  }
  const [more] = valid(files({ next: [{ 数量: 7, 交期: "2027/1/1" }] }));
  assert.deepEqual(more.changes, ["数量变更", "交期变更"]);
  assert.deepEqual(quantities(more), [2, 2, 0, 5]);
});

test("XLSX typed cells and CSV text yield the same dated items with physical source row numbers", () => {
  const input = files();
  input.before = {
    name: "原单.xlsx",
    rows: [
      [
        "\uFEFF order_no ",
        "LINE-ID",
        " SKU ",
        "商品名称",
        "规格型号",
        "计量单位",
        "Qty",
        "Due Date",
        "版本号",
      ],
      [],
      [
        12,
        3,
        123,
        "<米>",
        "一级",
        "kg",
        5,
        new Date("2026-12-10T00:00:00Z"),
        1,
      ],
    ],
  };
  const fields = { 订单号: "12", 行号: "3", 品名: "<米>", 商品编码: "123" };
  input.after = files({
    next: [{ ...fields, 交期: "2026/12/10", 数量: "5.00", 版本: 2 }],
  }).after;
  input.prep = files({ picks: [{ ...fields, 备货单号: 17 }] }).prep;
  const [line] = valid(input);
  assert.deepEqual(line.before, {
    name: "<米>",
    sku: "123",
    spec: "一级",
    unit: "kg",
    quantity: 5,
    due: "2026-12-10",
    source: "原单.xlsx 第3行",
  });
  assert.deepEqual(line.after, { ...line.before, source: "改单.csv 第2行" });
  assert.deepEqual(line.picks, [
    { ticket: "17", quantity: 2, source: "拣单.csv 第2行" },
  ]);
  assert.deepEqual(line.changes, []);
});

test("delivery date normalization preserves time and rejects nonexistent dates", () => {
  for (const [prior, next] of [
    [1, "1900-01-01"],
    [61.5, "1900-03-01 12:00"],
    [new Date("2026-12-10T03:00:00Z"), "2026-12-10T11:00:00+08:00"],
    ["2026年1月3日", "2026-01-03"],
  ]) {
    assert.deepEqual(
      valid(files({ prior: [{ 交期: prior }], next: [{ 交期: next }] }))[0]
        .changes,
      [],
    );
  }
  assert.deepEqual(
    valid(files({ next: [{ 交期: "2026-12-10 03:00" }] }))[0].changes,
    ["交期变更"],
  );
  for (const due of [new Date(NaN), "2026-02-29", 60, "2026-12-10 24:00"]) {
    lineError(files({ next: [{ 交期: due }] }), /交期/);
  }
});

test("distinct tickets add exactly and duplicate ticket ids are scoped to an order line", () => {
  const [line, other] = valid(
    files({
      prior: [{ 数量: "0.35" }, { 行号: "02" }],
      next: [{ 数量: ".28" }, { 行号: "02" }],
      picks: [
        { 已拣数量: 0.1 },
        { 已拣数量: "2e-1", 备货单号: "T2" },
        { 行号: "02", 已拣数量: "0.000003" },
      ],
    }),
  );
  assert.deepEqual(quantities(line), [0.3, 0.28, 0.02, 0]);
  assert.deepEqual(quantities(other), [0.000003, 0.000003, 0, 4.999997]);
  assert.deepEqual(
    line.picks.map((p) => p.source),
    ["拣单.csv 第2行", "拣单.csv 第3行"],
  );
  const dup = lineError(
    files({ picks: [{}, {}] }),
    /第2行.*第3行.*备货单号重复/,
  );
  assert.equal(dup.picks.length, 2);
  assert.ok(Number.isNaN(dup.staged));
});

test("missing prep rows require review even for unchanged goods; only an explicit zero confirms zero", () => {
  const [line] = valid(files({ picks:[{ 已拣数量: 0 }] }));
  assert.deepEqual(quantities(line), [0, 0, 0, 5]);
  lineError(files({picks:[]}), /缺少备货凭证/);
  for (const prep of [
    null,
    { name: "p", rows: [] },
    { name: "p", rows: [["订单号", "行号"]] },
  ]) {
    const result = globalError({ ...files(), prep }, /备货记录/);
    assert.ok(Number.isNaN(result.lines[0].staged));
  }
  for (const fields of [{ 行号: "" }, { 订单号: null }])
    globalError(files({ picks: [fields] }), /缺少有效/);
});

test("missing documents and empty snapshots cannot masquerade as full additions or deletions", () => {
  for (const side of ["before", "after"]) {
    for (const sheet of [null, { name: "empty", rows: [orderHeader] }]) {
      const result = globalError(
        { ...files(), [side]: sheet },
        /缺少文件|没有可确认的订单行/,
      );
      for (const line of result.lines) assert.deepEqual(line.changes, []);
    }
  }
});

test("the engine accepts omitted optional columns in explicitly designated slots, including identical contents", () => {
  const input = files({
    orders: ["订单号", "行号", "品名", "单位", "数量"],
    tickets: ["订单号", "行号", "备货单号", "品名", "单位", "已拣数量"],
  });
  const [line] = valid(input);
  assert.deepEqual(line.changes, []);
  assert.deepEqual(
    [line.before.sku, line.before.spec, line.before.due],
    ["", "", ""],
  );
  assert.deepEqual(quantities(line), [2, 2, 0, 3]);
  // An omitted optional prep column is acceptable with a unique matching original line.
  assert.deepEqual(valid({ ...files(), prep: input.prep })[0].changes, []);
});

test("partially provided comparison fields identify the affected row without declaring a replacement", () => {
  for (const field of ["商品编码", "规格", "交期"]) {
    const line = lineError(files({ next: [{ [field]: "" }] }), /未核实/);
    assert.deepEqual(line.changes, []);
    lineError(
      files({
        prior: [{ [field]: null }, { 行号: "02" }],
        next: [{ [field]: null }, { 行号: "02" }],
      }),
      /第2行.*未核实/,
    );
  }
  for (const field of ["商品编码", "规格"])
    lineError(files({ picks: [{ [field]: null }] }), /不匹配/);
});

test("mixed, repeated, incomplete and mismatched order/version metadata blocks the entire import", () => {
  globalError(files({ next: [{ 版本: "v1" }] }), /版本相同/);
  globalError(files({ next: [{ 版本: null }] }), /版本.*未核实/);
  assert.deepEqual(
    valid(files({ prior: [{ 版本: null }], next: [{ 版本: null }] }))[0]
      .changes,
    [],
  );
  const versionless = files({
    orders: orderHeader.filter((field) => field !== "版本"),
  });
  assert.deepEqual(
    valid({ ...files(), before: versionless.before })[0].changes,
    [],
  );
  globalError(files({ next: [{}, { 行号: 2, 版本: "v3" }] }), /多个版本/);
  globalError(files({ prior: [{}, { 行号: 2, 版本: "" }] }), /版本不完整/);
  globalError(files({ next: [{ 订单号: "other" }] }), /同一订单号/);
  globalError(
    files({ next: [{}, { 订单号: "other", 行号: "02" }] }),
    /多个订单号/,
  );
  globalError(files({ picks: [{ 订单号: "other" }] }), /订单号不匹配/);
  globalError(
    files({ picks: [{ 版本: "v2" }], tickets: [...prepHeader, "版本"] }),
    /版本与原订单不匹配/,
  );
  globalError(files({ next: [{ 行号: "" }] }), /有效行号/);
});

test("duplicate order lines retain both source locations and leave unaffected lines usable", () => {
  for (const side of ["prior", "next"]) {
    const input = files({
      prior: [{}, { 行号: "02" }],
      next: [{}, { 行号: "02" }],
      picks: [{}, { 行号: "02", 已拣数量: 0 }],
      [side]: [{}, { 品名: "其他" }, { 行号: "02" }],
    });
    const line = lineError(input, /行号重复.*第2行.*第3行/);
    assert.equal(line[side === "prior" ? "before" : "after"], null);
    assert.deepEqual(line.changes, []);
    assert.equal(reconcileFiles(input).lines[1].blocked, false);
  }
});

test("unknown prep references, including after-only lines, make even apparently unpicked lines unverified", () => {
  for (const id of ["absent", "added"]) {
    const result = globalError(
      files({ next: [{}, { 行号: "added" }], picks: [{ 行号: id }] }),
      /无法对应原订单/,
    );
    assert.ok(result.lines.every((l) => Number.isNaN(l.staged)));
  }
});

test("prep evidence must describe the original stock, with a ticket and a credible staged amount", () => {
  for (const fields of [
    { 商品编码: "B" },
    { 规格: "小包" },
    { 品名: "普通米" },
    { 单位: "袋" },
  ]) {
    lineError(files({ next: [fields], picks: [fields] }), /与原订单不匹配/);
  }
  lineError(files({ picks: [{ 备货单号: "" }] }), /备货单号/);
  lineError(
    files({ picks: [{ 已拣数量: 4 }, { 备货单号: "T2", 已拣数量: 2 }] }),
    /超过原订单/,
  );
});

test("invalid numeric cells never coerce to actionable stock", () => {
  for (const value of [
    "",
    null,
    "1kg",
    "0x10",
    "-2",
    "NaN",
    Infinity,
    NaN,
    new Date(0),
    "1.00000000000000001",
  ]) {
    lineError(files({ next: [{ 数量: value }] }), /数量/);
    lineError(files({ picks: [{ 已拣数量: value }] }), /已拣数量/);
  }
  lineError(files({ prior: [{ 数量: 0 }] }), /正数/);
});

test("ambiguous header aliases and truncated required data produce source-specific issues", () => {
  globalError(files({ orders: [...orderHeader, "sku"] }), /表头重复.*商品编码/);
  globalError(
    files({ orders: orderHeader.filter((c) => c !== "单位") }),
    /缺少列.*单位/,
  );
  lineError(files({ prior: [{ 单位: null }] }), /原单.xlsx 第2行.*单位/);
  lineError(files({ picks: [{ 品名: " " }] }), /拣单.csv 第2行.*品名/);
});

test("reconciliation is synchronous, repeatable, and leaves even frozen input rows untouched", () => {
  const input = files();
  for (const file of Object.values(input)) {
    file.rows.forEach(Object.freeze);
    Object.freeze(file.rows);
    Object.freeze(file);
  }
  Object.freeze(input);
  const first = reconcileFiles(input);
  const second = reconcileFiles(input);
  assert.deepEqual(first, second);
  first.lines[0].before.name = "other";
  assert.deepEqual(second, reconcileFiles(input));
});
