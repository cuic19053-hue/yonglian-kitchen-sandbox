import { decimalTotal } from "./rice-reconcile.js";

export function sameGoods(before, after) {
  return Boolean(
    before &&
    after &&
    ["sku", "name", "spec", "unit"].every((key) => before[key] === after[key]),
  );
}

export function onlyDeadline(line) {
  return (
    !line.carryPick &&
    sameGoods(line.before, line.after) &&
    line.before.quantity === line.after.quantity &&
    line.before.due !== line.after.due
  );
}

export const stageOf = live => live?.stage ?? live;

export function nextFileStage(line, progress) {
  const live = stageOf(progress);
  if (line.blocked || (!line.changes.length && !line.carryPick) || live < 2 || live === 4)
    return null;
  if (onlyDeadline(line)) return 4;
  if (live === 2 && line.toReturn > 0) return 3;
  if (live === 3 && line.toPick === 0) return null;
  return 4;
}

// A numeric stage is a legacy/full-step confirmation. A partial stage stores
// only the cumulative count in the current direction, never a cross-unit sum.
export function fileBalance(line, progress) {
  const live = stageOf(progress);
  const moves = Boolean(line.carryPick) || (line.changes.length > 0 && !onlyDeadline(line));
  const returns = moves ? line.toReturn : 0;
  const picks = moves ? line.toPick : 0;
  const countingReturns = live === 2 && returns > 0;
  const count = progress?.counted || 0;
  const returned = live >= 3 ? returns : countingReturns ? count : 0;
  const picked = live === 4 ? picks : countingReturns ? 0 : count;
  return { returned, picked, remainingReturn:decimalTotal([returns, returned], true),
    remainingPick:decimalTotal([picks, picked], true), ordinary:moves ? 0 : line.toPick };
}

export function fileSnapshot(line, progress) {
  const stage = stageOf(progress);
  const oldUnit = line.before?.unit || line.after?.unit || "";
  const newUnit = line.after?.unit || oldUnit;
  const checked = stage >= 2;
  const {returned, picked, remainingReturn, remainingPick} = fileBalance(line,progress);
  const heldOld = checked ? remainingReturn : 0;
  const stagedOld = stage === 0 ? 0 : decimalTotal([line.staged,returned],true);
  const needNew = checked ? remainingPick : 0;
  // The review pallet has its own pin. Preserve source precision on the dispatch pallet.
  const dockLabel = picked
    ? amount(decimalTotal([line.keep,picked]), newUnit)
    : amount(heldOld ? line.keep : stagedOld, oldUnit);
  const status = progress?.counted ? (heldOld ? "分批退库" : "分批补拣") : [
    "原版订单",
    "备货记录",
    line.carryPick ? "接续补拣" : line.changes.length ? "差异核对" : "两版一致",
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
