import { handoverLine } from "./rice-handover.js";
import { nextFileStage, onlyDeadline, stageOf } from "./rice-file-flow.js";
import { checkStockDiff, decimalTotal, quantityOf } from "./rice-reconcile.js";

// File names, row offsets, file dates and array order are not business keys.
export function versionKey(value) {
  const digits = /^v?(\d+)$/i.exec(value ?? "")?.[1];
  return digits ? "V" + BigInt(digits) : value || "";
}
export const versionOf = (report, side = "after") => versionKey(report.versions?.[side]?.[0]);
export const laterVersion = (a,b) => /^V\d+$/.test(a) && /^V\d+$/.test(b) && BigInt(a.slice(1)) > BigInt(b.slice(1));
export const versionsText = report =>
  [versionOf(report, "before"), versionOf(report)].map(v => v || "未标版本").join(" → ");

const item = r => r && [r.sku, r.name, r.spec, r.unit, r.quantity, r.due];
const matchItem = (a, b) => JSON.stringify(item(a)) === JSON.stringify(item(b));
function lineKey(line) {
  const picks = line.picks.map(p => JSON.stringify([p.ticket, p.quantity])).sort();
  const disputed = line.blocked ? Object.entries(line.evidence || {}).map(([side, rows]) =>
    [side, rows.map(r => JSON.stringify([r.ticket, ...item(r)])).sort()]) : null;
  return JSON.stringify([item(line.before), item(line.after), picks, disputed]);
}

// Downloading the templates and uploading them again must not start a new order.
export const orderKey = report => report.orderId;

// An older release may have accepted a report whose sources would now be
// quarantined. Recheck the actual applied files, never a replacement draft.
export function verifyRestored(saved, source) {
  if (!source) return "原件读取失败，请先核对作业单三表。";
  if (source.readOnly) return source.readOnly;
  if (source.blocked) return source.issues.join(" / ");
  const old = saved.result;
  if (source.orderId !== old.orderId || versionsText(source) !== versionsText(old))
    return "原件的单号或版本与存档不符。";
  const issue = planHandover(source).error;
  if (issue) return issue;
  const rows = new Map(source.lines.map(row => [row.id,row]));
  if (rows.size !== old.lines.length) return "原件行数与存档不符。";
  for (const row of old.lines) {
    const current = rows.get(row.id);
    if (!current) return "原件缺少行 " + row.id;
    if (row.blocked) continue;
    if (current.blocked) return current.issues.join(" / ");
    if (lineKey(row)!==lineKey(current)) return "行 " + row.id + " 的品规、数量或凭证与存档不符。";
    try { checkStockDiff(row); } catch (error) { return error.message; }
  }
  return "";
}

function currentQuantity(line, progress) {
  const state = handoverLine(line, progress);
  if (state.status === "需复核" || state.remainingReturn) return null;
  return state.picked ? decimalTotal([line.keep,state.picked]) : line.keep;
}

// Reconcile one incoming snapshot against the last applied version of THIS order.
// An unresolved row can be corrected without losing other rows' progress.
export function planHandover(result, previous) {
  const progress = result.lines.map(() => 2);
  const notes = new Map();
  const plan = { progress, notes, receipts: previous?.receipts || [], error: "", resumed: false };
  const stop = error => ({ ...plan, error });
  if (result.readOnly) return stop(result.readOnly);
  if (result.blocked) return plan;
  if (!versionOf(result) || !versionOf(result,"before"))
    return stop("两份订单均需填写版本。可先查看原始差异，核清版本再交接。");
  const from = versionOf(result,"before");
  const next = versionOf(result);
  if (!/^V\d+$/.test(from) || !/^V\d+$/.test(next))
    return stop("无法比较版本先后，请补齐数字版本及对应的备货凭证。");
  if (BigInt(next.slice(1)) <= BigInt(from.slice(1)))
    return stop("新版须晚于原版，请核对订单版本。");
  if (!previous) return plan;
  const prev = previous.result;
  if (prev.orderId !== result.orderId) throw Error("订单不一致");
  const prior = versionOf(prev);
  const byId = new Map(prev.lines.map((line, i) => [line.id, {line, stage:previous.progress[i]}]));
  if (prior !== next || versionOf(prev,"before") !== versionOf(result,"before")) {
    if (!/^V\d+$/.test(prior) || !/^V\d+$/.test(next))
      return stop("无法比较版本先后，请补齐数字版本及对应的备货凭证。");
    if (BigInt(next.slice(1)) <= BigInt(prior.slice(1)))
      return stop("旧版晚到或版本链冲突。当前已载入 " + prior + "，请沿用当前作业单。");
    if (versionOf(result,"before") !== prior)
      return stop("当前已载入 " + prior + "，请用该版作为变更前订单并核对实拣。");
    const incoming = new Map(result.lines.map(line => [line.id,line]));
    for (const {line, stage} of byId.values()) {
      const row = incoming.get(line.id);
      const reason = "行 " + line.id + " · ";
      const qty = currentQuantity(line, stage);
      if (qty === null) return stop(reason + "上一版有待退或待复核凭证，先核清实物。");
      if (!matchItem(line.after, row?.before ?? null))
        return stop(reason + "变更前明细与 " + prior + " 不符，请核对品规、数量、单位和交期。");
      if (!line.after) continue;
      if (row.blocked || !row.picks.length || qty !== row.staged)
        return stop(reason + prior + " 记录在待发区 " + qty + " " + line.after.unit + "，请提供一致的逐行实拣凭证（零拣也要登记）。");
      if (handoverLine(line, stage).remainingPick && (!row.changes.length || onlyDeadline(row))) {
        // An unchanged demand still owes the unpicked work from the superseded order.
        row.carryPick = prior;
      }
    }
    if (result.lines.some(row => row.before && !byId.has(row.id)))
      return stop("变更前订单含上一版没有的行，请核实订单和行号。");
    return plan;
  }
  const ids = new Set(result.lines.map(row => row.id));
  for (const {line} of byId.values()) {
    if (!line.blocked && !ids.has(line.id)) return stop("同一版本缺少行 " + line.id + "，请提供新版本。");
  }
  for (const [i, row] of result.lines.entries()) {
    const old = byId.get(row.id);
    if (!old) return stop("同一版本新增行 " + row.id + "，请核对版本。");
    const {line, stage} = old;
    if (lineKey(row) !== lineKey(line)) {
      if (line.blocked) continue;
      if (stage !== 2 || line.carryPick || plan.receipts.some(r=>r.line===row.id) ||
          !matchItem(row.before, line.before) || !matchItem(row.after, line.after))
        return stop("行 " + row.id + " · 同一版本的订单或已确认凭证不一致，请核对原件并提供新版。");
      continue;
    }
    if (line.carryPick) row.carryPick = line.carryPick;
    if (prev.lines[previous.lineIndex]?.id === row.id) plan.selected = i;
    progress[i] = stage;
    if (stage !== 2) plan.resumed = true;
    if (Object.hasOwn(previous.reviewNotes || {}, row.id)) notes.set(row.id, previous.reviewNotes[row.id]);
  }
  return plan;
}

export function countedMove(row, live, input) {
  const next = nextFileStage(row,live);
  const returning = next === 3;
  const total = returning ? row.toReturn : row.toPick;
  if (!next || !total || onlyDeadline(row)) throw Error("本行没有可分批登记的动作");
  const current = live?.counted ?? 0;
  const counted = quantityOf(input,true);
  if (counted == null || counted > total) throw Error("累计量须在本版任务量以内");
  if (counted <= current) throw Error("累计量没有增加，请核对已登记凭证，勿重复登记");
  const quantity = decimalTotal([counted,current],true);
  const remaining = decimalTotal([total,counted],true);
  const dock = returning ? decimalTotal([row.staged,counted], true) : decimalTotal([row.keep,counted]);
  if (quantity == null || remaining == null || dock == null) throw Error("该数量无法精确复算，请核对精度");
  return {quantity,remaining,counted};
}

export function confirmation(report, index, progress, receipts, id, at, cumulative) {
  const row = report.lines[index];
  const stage = nextFileStage(row, progress[index]);
  if (report.blocked || stage == null) throw Error("没有可确认的动作");
  const state = handoverLine(row, progress[index]);
  const action = stage === 3 ? "退库" : state.remainingPick ? "补拣" : onlyDeadline(row) ? "核交期" : "核对";
  const goods = (stage === 3 ? row.before : row.after) || row.before;
  const version = versionOf(report);
  const prior = progress[index];
  const partial = cumulative != null || prior?.counted;
  const move = partial ? countedMove(row,prior,cumulative ?? (stage===3?row.toReturn:row.toPick)) : null;
  if (!prior?.counted && receipts.some(r => r.line === row.id && r.version === version && r.action === action))
    throw Error("动作已登记，请核对凭证");
  const receipt = {
    id, at, order: report.orderId, line: row.id, version, from: versionOf(report,"before"),
    action, quantity: move ? move.quantity : stage === 3 ? state.remainingReturn : state.remainingPick || 0,
    ...(move && {cumulative:move.counted}),
    sku: goods.sku, name: goods.name, spec: goods.spec, unit: goods.unit,
    due: row.after?.due || "", tickets: row.picks.map(p => p.ticket),
  };
  const updated = progress.slice();
  updated[index] = move?.remaining ? {stage:stageOf(prior),counted:move.counted} : stage;
  return { progress: updated, receipts: [...receipts, receipt], viewed: stageOf(updated[index]), zone: "dock" };
}

export function receiptText(r) {
  const time = new Date(r.at).toLocaleString("zh-CN",{hour12:false});
  return [r.version || "未标版本", "行 " + r.line, r.action, r.quantity ? r.quantity + " " + r.unit : r.due,
    r.name, r.spec, time, "凭证 " + r.id].filter(Boolean).join(" · ");
}

// Keep the item's original identity even when a later revision removed the line.
// Full moves have no cumulative field. They settle the entire task in one step.
export function receiptRows(orderId, receipts) {
  return receipts.filter(r => r.order === orderId).map((r, i) => {
    const moved = r.action === "退库" || r.action === "补拣";
    return {
      记录性质: "模拟确认", 登记顺序: i + 1, 订单号: r.order, 原版本: r.from, 生效版本: r.version,
      行号: r.line, 动作: r.action, 商品编码: r.sku, 品名: r.name, 规格: r.spec,
      单位: r.unit, 本次移动量: moved ? r.quantity : "", 本版同向累计: moved ? r.cumulative ?? r.quantity : "",
      新交期: r.due, 关联备货单号: r.tickets.join(" / "), 确认时间UTC: r.at, 凭证号: r.id,
    };
  });
}

// Also check transitions inside the storage transaction. A stale client with a
// fresh workspace revision must not replace a settled order with an old snapshot.
export function validateRiceUpdate(last, next) {
  function ordersOf(state) {
    const map = new Map();
    for (const h of [state?.handover, ...(state?.otherOrders || [])]) {
      if (!h) continue;
      const key = orderKey(h.result);
      if (!key || map.has(key) || h.result.blocked) throw Error("订单重复或核对未通过");
      map.set(key,h);
    }
    return map;
  }
  const old = ordersOf(last);
  const current = ordersOf(next);
  const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  for (const key of old.keys()) if (!current.has(key)) throw Error("不能移除已有的作业记录");
  // Switching the active document must never acknowledge a newer school order.
  // Only loading it or explicitly withdrawing its draft releases the prior one.
  const holds = new Map();
  for (const hold of next?.heldDrafts || []) {
    const h = current.get(hold.order);
    if (!h || holds.has(hold.order) || !hold.draft?.slots?.after ||
        !laterVersion(hold.version,versionOf(h.result))) throw Error("待核草稿与作业单不符");
    if (!same(h.receipts || [],old.get(hold.order)?.receipts || []))
      throw Error(hold.order + " 有新版草稿待核，不能登记旧版动作");
    holds.set(hold.order,hold);
  }
  for (const {order,version} of last?.heldDrafts || []) {
    const h = current.get(order);
    if (!laterVersion(version,versionOf(h.result))) continue;
    const held = holds.get(order);
    if (held && !laterVersion(version,held.version)) continue;
    if (held || next.draftRelease?.order !== order || next.draftRelease.version !== version ||
        h !== next.handover || !same(h.inputs,next.draft?.slots) ||
        !same(h.receipts || [],old.get(order).receipts || []))
      throw Error(order + " 仍有 " + version + " 草稿待核，请先核对新版");
  }
  for (const [key,h] of current) {
    const previous = old.get(key);
    if (previous && same(h.result,previous.result) && same(h.inputs,previous.inputs) &&
        same(h.progress,previous.progress) && same(h.receipts || [],previous.receipts || [])) continue;
    const ids = new Set();
    const lines = h.result.lines.map(({carryPick, ...line}) => {
      if (!line.id || ids.has(line.id)) throw Error("订单行号缺失或重复");
      ids.add(line.id);
      checkStockDiff(line);
      return line;
    });
    const plan = planHandover({...h.result, lines}, previous);
    if (plan.error) throw Error(plan.error);
    if (!lines.length || lines.some((row,i) => row.carryPick !== h.result.lines[i].carryPick))
      throw Error("接续补拣来源与上一版凭证不符");
    const receipts = h.receipts || [];
    let expected = plan;
    if (receipts.length > plan.receipts.length) {
      const {id, at} = receipts.at(-1);
      if (!id || !Number.isFinite(Date.parse(at)) || plan.receipts.some(r => r.id === id))
        throw Error("凭证编号或时间无效");
      expected = confirmation(h.result, h.lineIndex, plan.progress, plan.receipts, id, at, receipts.at(-1).cumulative);
    }
    if (!same(expected.receipts,receipts) || !same(h.progress,expected.progress))
      throw Error("确认凭证与订单进度不符");
  }
}

