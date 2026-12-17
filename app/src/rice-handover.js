import { nextFileStage, onlyDeadline, fileBalance } from "./rice-file-flow.js";

export function handoverLine(line, live = 2, blocked = false) {
  if (blocked || line.blocked) return {
    status: "需复核", action: "核对原始单据", returned: null, picked: null,
    remainingReturn: null, remainingPick: null, kept: null, ordinary:null,
  };
  const {returned, picked, remainingReturn, remainingPick, ordinary} = fileBalance(line,live);
  const next = nextFileStage(line, live);
  let action = "";
  if (next === 3) action = remainingPick ? "先退库，再补拣" : "确认退库";
  else if (next === 4) action = onlyDeadline(line) ? "确认新交期" : remainingPick ? "确认补拣" : "确认核对结果";
  return {
    status: next === null ? "已完成" : "待处置", action,
    returned: line.before ? returned : null,
    picked: line.after ? picked : null,
    remainingReturn: line.before ? remainingReturn : null,
    remainingPick: line.after ? remainingPick : null,
    ordinary:line.after ? ordinary : null,
    kept: line.before ? line.keep : null,
  };
}

export function handoverRows(report, progress, origin, reviewNotes = new Map(), receipts = []) {
  // An unreadable header can leave issues but no addressable order lines.
  const lines = report.lines.length ? report.lines : [{ id: "", blocked: true, issues: [], picks: [] }];
  const history = new Map();
  for (const r of receipts) {
    if (r.order !== report.orderId) continue;
    if (!history.has(r.line)) history.set(r.line, []);
    history.get(r.line).push(r);
  }
  return lines.map((line, i) => {
    const state = handoverLine(line, progress[i], report.blocked);
    const entries = history.get(line.id) || [];
    const version = (report.versions?.after[0] || "").replace(/^v?0*(\d+)$/i,"V$1");
    const current = entries.filter(r => r.version === version);
    const noReceipt = [];
    if (state.returned && !current.some(r=>r.action==="退库")) noReceipt.push("退库");
    if (state.picked && !current.some(r=>r.action==="补拣")) noReceipt.push("补拣");
    if (state.status==="已完成" && onlyDeadline(line) && !current.some(r=>r.action==="核交期")) noReceipt.push("核交期");
    return {
      数据来源: origin, 订单号: report.orderId, 行号: line.id, 交接状态: state.status,
      原版本: report.versions?.before.join(" / "), 新版本: report.versions?.after.join(" / "),
      原编码: line.before?.sku, 新编码: line.after?.sku, 原需求: line.before?.quantity, 新需求: line.after?.quantity,
      原已拣: state.status === "需复核" ? null : line.staged, 接续补拣来源: line.carryPick || "",
      变更类型: state.status === "需复核" ? "" : line.changes.join("、") || "无变动",
      原品名: line.before?.name, 原规格: line.before?.spec, 原单位: line.before?.unit,
      新品名: line.after?.name, 新规格: line.after?.spec, 新单位: line.after?.unit,
      原交期: line.before?.due, 新交期: line.after?.due,
      保留原货: state.kept, 已确认退回: state.returned, 待退回: state.remainingReturn,
      已确认补拣: state.picked, 待补拣: state.remainingPick, 待办事项: state.action,
      常规备货未拣: state.ordinary,
      需复核原因: [...report.issues, ...line.issues].join(" / "),
      原单来源: line.sources?.before.join(" / ") || "",
      新单来源: line.sources?.after.join(" / ") || "",
      备货来源: line.sources?.prep.join(" / ") || "",
      原订单文件: report.files.before, 新订单文件: report.files.after, 备货文件: report.files.prep,
      关联备货单: line.picks.map(p => p.ticket + " · " + p.source).join(" / "),
      复核备注: state.status === "需复核" ? reviewNotes.get(line.id) || "" : "",
      历次确认凭证: entries.map(r => [r.version, r.action, r.sku, r.name, r.spec, r.quantity ? r.quantity + r.unit : r.due, r.at, r.id].filter(Boolean).join(" · ")).join(" / "),
      本版最后确认时间: current.at(-1)?.at || "",
      旧存档说明: noReceipt.length ? "旧存档已记" + noReceipt.join("、") + "，无对应凭证号，勿重复登记" : "",
    };
  });
}
