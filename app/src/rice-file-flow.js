export function sameGoods(before, after) {
  return Boolean(
    before &&
    after &&
    ["sku", "name", "spec", "unit"].every((key) => before[key] === after[key]),
  );
}

export function onlyDeadline(line) {
  return (
    sameGoods(line.before, line.after) &&
    line.before.quantity === line.after.quantity &&
    line.before.due !== line.after.due
  );
}

export function nextFileStage(line, live) {
  if (line.blocked || !line.changes.length || live < 2 || live === 4)
    return null;
  if (onlyDeadline(line)) return 4;
  if (live === 2 && line.toReturn > 0) return 3;
  if (live === 3 && line.toPick === 0) return null;
  return 4;
}

export function fileSnapshot(line, stage) {
  const oldUnit = line.before?.unit || line.after?.unit || "";
  const newUnit = line.after?.unit || oldUnit;
  const checked = stage >= 2;
  const hasPickTask = line.changes.length > 0 && !onlyDeadline(line);
  const returned = stage >= 3 && hasPickTask ? line.toReturn : 0;
  const heldOld = stage === 2 && hasPickTask ? line.toReturn : 0;
  const picked = stage === 4 && hasPickTask ? line.toPick : 0;
  const stagedOld =
    stage === 0 ? 0 : stage >= 3 && hasPickTask ? line.keep : line.staged;
  const needNew = checked && hasPickTask && stage < 4 ? line.toPick : 0;
  // The review pallet has its own pin. Preserve source precision on the dispatch pallet.
  const dockLabel = picked
    ? amount(line.after.quantity, newUnit)
    : amount(heldOld ? line.keep : stagedOld, oldUnit);
  const status = [
    "原版订单",
    "备货记录",
    line.changes.length ? "差异核对" : "两版一致",
    "退库核对",
    onlyDeadline(line) ? "交期已核" : "处置复核",
  ][stage];
  return {
    stage,
    oldStock: returned,
    newStock: needNew,
    stagedOld,
    stagedNew: picked,
    heldOld,
    returned,
    needNew,
    conflict: heldOld > 0,
    product: {
      imported: true,
      oldName: line.before ? productName(line.before) : "无原单货品",
      newName: line.after ? productName(line.after) : "已取消",
      oldUnit,
      newUnit,
      dockLabel,
      rackLabel: "待拣需求",
      hideNew: !line.after || !checked,
      single: sameGoods(line.before, line.after),
      status,
    },
  };
}

export function amount(quantity, unit) {
  return String(quantity) + (unit ? " " + unit : "");
}

export function productName(item) {
  return [item.name, item.spec].filter(Boolean).join(" · ");
}
