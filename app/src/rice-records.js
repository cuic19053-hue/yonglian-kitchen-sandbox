import { handoverRows } from "./rice-handover.js";
import { versionsText } from "./rice-ledger.js";
import { warehouseAt, events } from "./rice-engine.js";

const $ = id => document.getElementById(id);

// No order data or credentials in the channel. Look up only the latest
// revision of this browser's own workspace. The transaction still arbitrates
// simultaneous writes and clients which do not receive focus notifications.
export function watchRice(getWorkspace, failure) {
  let channel, checking = false, repeat = false;
  try { channel = new BroadcastChannel("yl-17:rice:" + location.pathname); } catch {}
  async function check() {
    const panel = getWorkspace();
    if (!panel || panel.reading || document.hidden || $("save-guard").open) return;
    if (checking) { repeat = true; return; }
    const base = panel.store.savedRevision;
    if (base == null) return;
    checking = true;
    try {
      const [head] = await panel.store.history({limit:1});
      if (panel.store.savedRevision === base && (head?.revision || 0) !== base)
        failure(Object.assign(Error("当前页版本已过期，请重新读取最新作业单"),{status:409}));
    } catch (error) {
      if (panel.store.savedRevision === base) failure(error);
    } finally {
      checking = false;
      if (repeat) { repeat = false; void check(); }
    }
  }
  if (channel) channel.onmessage = check;
  window.addEventListener("focus",check);
  window.addEventListener("pageshow",event=>{ if (event.persisted) void check(); });
  document.addEventListener("visibilitychange",check);
  // A second counter can stay visible all shift and never receive focus
  // events. Only the local, visible work order needs this bounded lookup.
  if (["localhost","127.0.0.1"].includes(location.hostname)) {
    window.setInterval(() => { if (!$("file-order").hidden) void check(); },10000);
  }
  return () => channel?.postMessage("updated");
}
function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

// Preview never calls restore() or retargets the workspace's write revision.
export function previewRice(saved, revision, store) {
  const h = saved.handover;
  const rows = $("past-rows");
  rows.replaceChildren();
  $("rice-history-title").textContent = "历史 #" + revision + " · 只读";
  const summary = ["当时的快照，仅供核对。当前作业进度保持不变。"];
  if (h) {
    summary.push(h.result.orderId + " · " + versionsText(h.result));
    for (const r of handoverRows(h.result, h.progress, h.label, new Map(Object.entries(h.reviewNotes || {})), h.receipts)) {
      const card = document.createElement("article");
      const detail = [r.需复核原因, r.复核备注];
      if (r.交接状态 !== "需复核") {
        if (r.原品名) detail.push([r.原品名, r.原规格, "已退", r.已确认退回, r.原单位, "待退", r.待退回, r.原单位].join(" "));
        if (r.新品名) detail.push([r.新品名, r.新规格, "已补", r.已确认补拣, r.新单位, "待补", r.待补拣, r.新单位, r.新交期].join(" "));
      }
      detail.push(r.关联备货单, r.旧存档说明, r.历次确认凭证);
      card.append(element("strong", "行 " + r.行号 + " · " + r.交接状态), element("p", detail.filter(Boolean).join("\n")));
      rows.append(card);
    }
  } else {
    const s = warehouseAt(saved.order, saved.order.live);
    summary.push("手动推演 · " + events[s.stage].title + " · 原米 " + s.stagedOld + " 袋 · 新米 " + s.stagedNew + " 袋");
  }
  const sources = new Map();
  for (const slots of [h?.inputs, saved.draft?.slots]) {
    for (const slot of Object.values(slots || {})) if (slot?.ref) sources.set(slot.ref.id, slot.ref);
  }
  for (const ref of sources.values()) {
    const link = element("button", "下载历史原件 · " + ref.name);
    link.className = "subtle";
    link.onclick = async () => {
      try {
        const file = await store.getFile(ref);
        const anchor = document.createElement("a");
        anchor.href = URL.createObjectURL(file);
        anchor.download = file.name;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(anchor.href), 10000);
      } catch { link.textContent = "读取失败，点此重试 · " + ref.name; }
    };
    rows.append(link);
  }
  $("past-summary").textContent = summary.join(" ");
  $("back-live").onclick = () => {
    $("rice-history").close();
    document.querySelector("dialog.rice-import .ri-close").click();
    $("file-confirm").focus({preventScroll:true});
  };
  $("rice-history").showModal();
}

export function guardRice() {
  const dialog = $("save-guard");
  let blocked = false;
  dialog.oncancel = e => e.preventDefault();
  $("save-retry").onclick = () => location.reload();
  function failure(error) {
    blocked = true;
    // Withdraw the old simulated plan immediately, including an open TXT preview.
    document.getElementById("restart-plan")?.close();
    $("save-title").textContent = error.status === 409 ? "另一页面已更新，暂停本页作业" : "尚未核实记录，暂停本页作业";
    $("save-reason").textContent = error.message + "。请核对最新凭证和实物，勿重复退库或补拣。";
    $("save-retry").hidden = false;
    if (!dialog.open) dialog.showModal();
  }
  return {
    failure,
    async commit(save) {
      if (dialog.open || blocked) return false;
      $("save-reason").textContent = "正在登记，请稍候。收到保存回执后才会进入下一步。";
      dialog.showModal();
      try {
        const result = await save();
        if (!result && !blocked) failure(Error("原件尚未保存，本次确认未登记"));
        return Boolean(result) && !blocked;
      } catch (error) {
        failure(error);
        return false;
      } finally {
        if (!blocked) dialog.close();
      }
    },
  };
}

