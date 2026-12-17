import { handoverRows } from "./rice-handover.js";
import { receiptRows, versionOf } from "./rice-ledger.js";

export const rosterGroups = ["作业暂停", "需复核", "待处置", "常规备货", "已完成"];

// An order can be put on hold after movements have been recorded. Its previous
// balance is then evidence only. No pending quantity or due date is actionable.
export function orderRoster(h, held, warning = "") {
  const order = h.result.orderId;
  const reason = [held && held.version + " 草稿待核", warning].filter(Boolean).join(" · ");
  const lines = handoverRows(h.result,h.progress,h.label,new Map(Object.entries(h.reviewNotes || {})),h.receipts);
  const rows = lines.map(line => {
    const ordinary = line.交接状态 === "已完成" && line.常规备货未拣 > 0;
    const status = reason ? "作业暂停" : ordinary ? "常规备货" : line.交接状态;
    return {
      订单号:order, 生效版本:versionOf(h.result), 行号:line.行号, 交接状态:status, 待核版本:held?.version || "",
      待办事项:reason ? (warning ? "核对原件" : "核对新版") : ordinary ? "沿用原备货单" : line.待办事项,
      新交期:reason ? "" : line.新交期,
      待退回:reason ? null : line.待退回, 原单位:line.原单位,
      待补拣:reason ? null : line.待补拣, 新单位:line.新单位,
      常规备货未拣:reason ? null : line.常规备货未拣,
      原编码:line.原编码, 原品名:line.原品名, 原规格:line.原规格,
      新编码:line.新编码, 新品名:line.新品名, 新规格:line.新规格,
      需复核原因:[reason,line.需复核原因].filter(Boolean).join(" · "), 复核备注:line.复核备注,
      本版已退:line.已确认退回, 本版已补:line.已确认补拣,
      本版最后确认时间:line.本版最后确认时间, 关联备货单:line.关联备货单,
      历次确认凭证:line.历次确认凭证, 旧存档说明:line.旧存档说明, 数据来源:line.数据来源,
    };
  });
  // Use the order's entire ledger, including lines removed in a later version.
  const receipts = receiptRows(order,h.receipts || []).map(r => ({...r,当前订单暂停原因:reason}));
  return {rows,receipts};
}

export function filterRoster(rows,group,query) {
  const needle = query.trim().toLowerCase();
  return rows.filter(r =>
    (group === "全部" || (group === "待交接" ? r.交接状态 !== "已完成" : r.交接状态 === group)) &&
    (!needle || Object.values(r).some(v => String(v ?? "").toLowerCase().includes(needle)))
  ).sort((a,b) => {
    const rank = rosterGroups.indexOf(a.交接状态) - rosterGroups.indexOf(b.交接状态);
    if (rank) return rank;
    // Normalized dates sort lexically. Don't invent a deadline when none was given.
    const dueA = a.新交期 || "~", dueB = b.新交期 || "~";
    return dueA === dueB ? 0 : dueA < dueB ? -1 : 1;
  });
}
