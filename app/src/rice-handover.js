import { nextFileStage, onlyDeadline } from "./rice-file-flow.js";

export function handoverLine(line, live = 2, blocked = false) {
  if (blocked || line.blocked) return {
    status: "需复核", action: "核对原始单据", returned: null, picked: null,
    remainingReturn: null, remainingPick: null, kept: null,
  };
  const moves = line.changes.length > 0 && !onlyDeadline(line);
  const returns = moves ? line.toReturn : 0;
  const picks = moves ? line.toPick : 0;
  const next = nextFileStage(line, live);
  let action = "";
  if (next === 3) action = picks ? "先退库，再补拣" : "确认退库";
  else if (next === 4) action = onlyDeadline(line) ? "确认新交期" : picks ? "确认补拣" : "确认核对结果";
  return {
    status: next === null ? "已完成" : "待处置", action,
    returned: line.before ? (live >= 3 ? returns : 0) : null,
    picked: line.after ? (live === 4 ? picks : 0) : null,
    remainingReturn: line.before ? (live < 3 ? returns : 0) : null,
    remainingPick: line.after ? (live < 4 ? picks : 0) : null,
    kept: line.before ? line.keep : null,
  };
}

export function handoverRows(report, progress, origin, reviewNotes = new Map()) {
  // An unreadable header can leave issues but no addressable order lines.
  const lines = report.lines.length ? report.lines : [{ id: "", blocked: true, issues: [], picks: [] }];
  return lines.map((line, i) => {
    const state = handoverLine(line, progress[i], report.blocked);
    return {
      数据来源: origin, 订单号: report.orderId, 行号: line.id, 交接状态: state.status,
      变更类型: state.status === "需复核" ? "" : line.changes.join("、") || "无变动",
      原品名: line.before?.name, 原规格: line.before?.spec, 原单位: line.before?.unit,
      新品名: line.after?.name, 新规格: line.after?.spec, 新单位: line.after?.unit,
      原交期: line.before?.due, 新交期: line.after?.due,
      保留原货: state.kept, 已确认退回: state.returned, 待退回: state.remainingReturn,
      已确认补拣: state.picked, 待补拣: state.remainingPick, 待办事项: state.action,
      需复核原因: [...report.issues, ...line.issues].join(" / "),
      原单来源: line.sources?.before.join(" / ") || "",
      新单来源: line.sources?.after.join(" / ") || "",
      备货来源: line.sources?.prep.join(" / ") || "",
      原订单文件: report.files.before, 新订单文件: report.files.after, 备货文件: report.files.prep,
      关联备货单: line.picks.map(p => p.ticket + " · " + p.source).join(" / "),
      复核备注: state.status === "需复核" ? reviewNotes.get(line.id) || "" : "",
    };
  });
}
