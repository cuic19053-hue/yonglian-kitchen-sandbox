import { handoverRows } from "./rice-handover.js";

const byId = id => document.getElementById(id);
function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function describe(row) {
  if (row.交接状态 === "需复核") {
    return [row.需复核原因, row.复核备注 && "交班备注 · " + row.复核备注].filter(Boolean).join("\n");
  }
  const steps = [];
  for (const [label, quantity, name, spec, unit] of [
    ["已退", row.已确认退回, row.原品名, row.原规格, row.原单位],
    ["已补拣", row.已确认补拣, row.新品名, row.新规格, row.新单位],
    ["待退", row.待退回, row.原品名, row.原规格, row.原单位],
    ["待补拣", row.待补拣, row.新品名, row.新规格, row.新单位],
  ]) {
    if (quantity > 0) steps.push([label, name, spec, quantity, unit].filter(Boolean).join(" "));
  }
  if (row.新交期 && row.原交期 !== row.新交期) steps.push("新交期 " + row.新交期);
  if (row.待办事项 && !row.待退回 && !row.待补拣) steps.push(row.待办事项);
  return steps.join(" · ") || (row.变更类型 === "无变动" ? "沿用原备货" : "本行已核对");
}

export function openShiftSheet(report, progress, origin, notes, selectLine) {
  const dialog = byId("shift-sheet");
  const rows = handoverRows(report, progress, origin, notes);
  const statuses = ["待处置", "需复核", "已完成"];
  const source = origin + " · 订单 " + report.orderId;
  const counts = statuses.map(status => status + " " + rows.filter(r => r.交接状态 === status).length + " 行").join(" / ");
  byId("shift-origin").textContent = source;
  byId("shift-summary").textContent = counts;
  const content = byId("shift-lines");
  content.replaceChildren();
  const summary = [source, counts];
  for (const status of statuses) {
    const group = rows.map((row, index) => ({row, index})).filter(entry => entry.row.交接状态 === status);
    if (!group.length) continue;
    const section = document.createElement("section");
    section.dataset.status = status;
    section.append(element("h3", status + " · " + group.length + " 行"));
    summary.push("", status);
    for (const {row, index} of group) {
      const title = "行 " + row.行号 + " · " + (row.新品名 || row.原品名 || "待核对商品");
      const button = element("button", "");
      button.type = "button";
      const detail = describe(row);
      button.append(element("strong", title), element("small", detail));
      button.onclick = () => {
        dialog.close();
        selectLine(index);
        document.querySelector('#queue-lines [aria-pressed="true"]')?.focus({ preventScroll: true });
      };
      section.append(button);
      summary.push(title, detail);
    }
    content.append(section);
  }
  const text = byId("shift-text");
  text.value = summary.join("\n");
  text.hidden = true;
  const message = byId("shift-message");
  message.textContent = "";
  byId("copy-shift").onclick = async () => {
    try {
      await navigator.clipboard.writeText(text.value);
      message.textContent = "已复制整单交班摘要";
    } catch {
      text.hidden = false;
      text.select();
      message.textContent = "摘要已选中，可手动复制";
    }
  };
  dialog.showModal();
}
