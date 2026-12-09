export const scenario = Object.freeze({
  originalQuantity: 65,
  originalStock: 80,
  replacementStock: 90,
  defaultStaged: 20,
  defaultUnitValue: 80,
});

export const events = [
  { title: "学校下单", role: "学校食堂", time: "08:00" },
  { title: "原米备货", role: "仓库拣货", time: "08:20" },
  { title: "学校改单", role: "学校食堂", time: "08:35" },
  { title: "旧货核清", role: "仓库复核", time: "08:40" },
  { title: "新米备齐", role: "仓库拣货", time: "08:50" },
];

function checkedQuantity(value, low, high) {
  if (!Number.isInteger(value) || value < low || value > high) {
    throw new RangeError(`请输入 ${low} 至 ${high} 之间的整数袋数`);
  }
  return value;
}

export function startCase(
  staged = scenario.defaultStaged,
  replacement = scenario.originalQuantity,
  unitValue = scenario.defaultUnitValue,
) {
  return {
    staged: checkedQuantity(staged, 0, scenario.originalQuantity),
    replacement: checkedQuantity(replacement, 1, scenario.replacementStock),
    unitValue: checkedQuantity(unitValue, 0, 999),
    live: 1,
  };
}

// Each confirmation is tied to the stage the operator actually saw.
export function confirmStep(order, expectedStage) {
  if (expectedStage !== order.live || order.live >= 4) return order;
  return { ...order, live: order.live + 1 };
}

export function warehouseAt(order, stage = order.live) {
  if (!Number.isInteger(stage) || stage < 0 || stage > order.live) {
    throw new RangeError("只能回看已发生的节点");
  }
  const amended = stage >= 2;
  const stagedOld = stage === 1 || stage === 2 ? order.staged : 0;
  const stagedNew = stage === 4 ? order.replacement : 0;
  return {
    stage,
    amended,
    oldStock: scenario.originalStock - stagedOld,
    newStock: scenario.replacementStock - stagedNew,
    stagedOld,
    stagedNew,
    needNew: amended ? order.replacement - stagedNew : 0,
    returned: stage >= 3 ? order.staged : 0,
    returnValue: amended ? stagedOld * order.unitValue : null,
    conflict: amended && stagedOld > 0,
    ready: stage === 4,
  };
}
