import { amount, onlyDeadline, sameGoods } from "./rice-file-flow.js";
import { versionOf } from "./rice-ledger.js";
import { parcel, transferGraphic } from "./rice-parcel.js";

function part(tag, name, text) {
  const el = document.createElement(tag);
  el.className = name;
  if (text != null) el.textContent = text;
  return el;
}

// Only display motion for the increment that was acknowledged by storage.
// Never infer a transfer from the difference between two displayed snapshots.
export function movementOf(receipt) {
  if (!(receipt?.quantity > 0)) return null;
  if (receipt.action === "退库") return "return";
  if (receipt.action === "补拣") return "pick";
  return null;
}

export function ticketAmount(row, balance, next, viewed) {
  const item = next ? row.after : row.before;
  if (!item) return null;
  if (viewed === 0) return { label: "原订", value: item.quantity, unit: item.unit };
  if (viewed === 1) return { label: "已拣", value: row.staged, unit: item.unit };
  if (onlyDeadline(row)) return { label: next ? "新交期" : "原交期", note: item.due || "未填" };
  const left = next ? balance.remainingPick : balance.remainingReturn;
  const done = next ? balance.picked : balance.returned;
  const verb = next ? "补" : "退";
  if (left) return { label: "待" + verb, value: left, unit: item.unit, pending: true };
  if (done) return { label: "已" + verb, value: done, unit: item.unit, done: true };
  if (next && balance.ordinary) return { label: "原单未拣", value: balance.ordinary, unit: item.unit };
  return { note: next ? "无需补拣" : "无需退库" };
}

function quantityBlock(data, history, paused) {
  const block = part("div", "goods-amount");
  block.dataset.status = data.pending ? "pending" : data.done ? "done" : "reference";
  if (data.label) {
    const prefix = paused && data.pending ? "暂停 · " : history && data.pending ? "当时" : "";
    block.append(part("span", "goods-label", prefix + data.label));
  }
  if (data.note) block.append(part("strong", "goods-note", data.note));
  if (data.value != null) {
    const number = part("b", "goods-number", String(data.value));
    if (String(data.value).length > 4) number.classList.add("wide-quantity");
    number.append(part("small", "goods-unit", " " + data.unit));
    block.append(number);
  }
  return block;
}

function animateReceipt(host, receipt, direction) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.hidden) return;
  const slip = part("div", "movement-slip");
  slip.dataset.transfer = direction;
  const caption = receipt.action + "已登记 · " + amount(receipt.quantity, receipt.unit);
  slip.append(part("strong", "transfer-label", caption), transferGraphic(receipt));
  slip.setAttribute("aria-hidden","true");
  // Animations have no access to confirmation, progress or persistence.
  const remove = event => { if (event.target === slip) slip.remove(); };
  slip.addEventListener("animationend", remove);
  slip.addEventListener("animationcancel", remove);
  host.append(slip);
}

export function paintTicket({ report, row, balance, viewed, history, paused, action, receipt }) {
  const host = document.getElementById("file-versions");
  const due = document.getElementById("ticket-due");
  const date = viewed < 2 ? row.before?.due : row.after?.due;
  const dateLabel = viewed < 2 ? "原交期 " : date !== row.before?.due ? "新交期 " : "交期 ";
  due.textContent = date ? dateLabel + date : "";
  due.hidden = !date || (viewed >= 2 && onlyDeadline(row));
  host.replaceChildren();
  for (const next of viewed < 2 ? [false] : [false, true]) {
    const item = next ? row.after : row.before;
    const direction = next ? "pick" : "return";
    const version = versionOf(report, next ? "after" : "before") || "未标版本";
    const title = !next ? "原单" : paused ? "暂停" : history ? "新版" : "生效";
    const box = part("div", "version " + (next ? "replacement" : "original"));
    box.dataset.active = String(!history && !paused && action === direction);
    box.dataset.goods = next && !sameGoods(row.before,row.after) ? "new" : "original";
    const info = part("div", "goods-body");
    const details = part("div", "goods-info");
    const code = part("div", "goods-code");
    code.append(part("span", "version-stamp", version + " " + title));
    if (item?.sku) code.append(part("span","sku",item.sku));
    details.append(code);
    if (!item) {
      details.append(part("strong", "goods-name", next ? "新版已删除" : "原版无此行"));
      info.append(details);
      box.append(info);
    } else {
      const name = part("div", "goods-kind");
      name.append(part("strong", "goods-name", item.name), part("span", "goods-spec", item.spec));
      details.append(name);
      const notes = [];
      if (viewed > 0) notes.push((next ? "新订 " : "原订 ") + amount(item.quantity, item.unit));
      if (viewed >= 2) {
        if (!next) notes.push("已拣 " + amount(row.staged, item.unit));
        if (next && row.keep) notes.push("沿用 " + amount(row.keep, item.unit));
        const done = next ? balance.picked : balance.returned;
        if (done && (next ? balance.remainingPick : balance.remainingReturn))
          notes.push((next ? "已补 " : "已退 ") + amount(done, item.unit));
        if (!next && row.before.due && row.before.due !== row.after?.due && !onlyDeadline(row))
          notes.push("原交期 " + row.before.due);
      }
      if (notes.length) {
        const context = part("span","goods-context");
        for (const note of notes) {
          if (context.childElementCount) context.append(" · ");
          context.append(part("span","",note));
        }
        details.append(context);
      }
      info.append(parcel(item), details);
      box.append(info, quantityBlock(ticketAmount(row, balance, next, viewed), history, paused));
      if (direction === movementOf(receipt) && !history && !paused) animateReceipt(info, receipt, direction);
    }
    host.append(box);
  }
}
