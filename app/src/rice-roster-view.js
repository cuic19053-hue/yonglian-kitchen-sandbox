import { filterRoster, orderRoster } from "./rice-roster.js";
import { downloadRows } from "./rice-csv.js";

const byId = id => document.getElementById(id);
function node(tag,text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}
function describe(r) {
  const part = (label,n,name,spec,unit) => n>0 && label+" "+n+" "+unit+" · "+name+(spec ? "（"+spec+"）" : "");
  const work = [
    part("待退",r.待退回,r.原品名,r.原规格,r.原单位),
    part("待补",r.待补拣,r.新品名,r.新规格,r.新单位),
    part("原计划未拣",r.常规备货未拣,r.新品名,r.新规格,r.新单位),
  ].filter(Boolean);
  if (!work.length) work.push([r.新品名 || r.原品名,r.新品名 ? r.新规格 : r.原规格].filter(Boolean).join(" "));
  return [...work,r.需复核原因,r.复核备注,r.旧存档说明].filter(Boolean).join(" · ");
}

let generation = 0;
export function openRoster({orders,inspect,verify,select}) {
  const dialog = byId("roster"), list = byId("roster-list"), info = byId("roster-info");
  const group = byId("roster-status"), query = byId("roster-query");
  const exportRows = byId("roster-export"), exportAll = byId("roster-ledger");
  let rows = [], receipts = [], matches = [], loaded = false;
  query.value = "";
  group.value = "待交接";

  function reset(message) {
    loaded = false;
    list.replaceChildren();
    info.textContent = message;
    exportRows.disabled = exportAll.disabled = true;
    exportRows.textContent = "筛选结果 CSV";
    exportAll.textContent = "全部凭证 CSV";
  }
  async function checked(fn) {
    const ticket = generation;
    try {
      await verify();
      if (dialog.open && ticket === generation) await fn();
    } catch (error) {
      if (ticket === generation) reset(error.message + "。请重查工作区记录。");
    }
  }
  function render() {
    if (!loaded) return;
    matches = filterRoster(rows,group.value,query.value);
    const tasks = rows.filter(r=>r.交接状态 !== "已完成");
    const count = new Set(tasks.map(r=>r.订单号)).size;
    info.textContent = "共 " + orders.length + " 单，" + count + " 单待交接 · 显示 " + matches.length + " / " + rows.length + " 行";
    exportRows.disabled = !matches.length;
    exportAll.disabled = !receipts.length;
    exportRows.textContent = "筛选结果 CSV · " + matches.length + " 行";
    exportAll.textContent = "全部凭证 CSV · " + receipts.length + " 笔";
    const content = document.createDocumentFragment();
    if (!matches.length) content.append(node("p",tasks.length || group.value!=="待交接" || query.value ?
      "未找到匹配的订单行，请调整筛选。" : "没有待交接行，可切换到「全部」核对已完成记录。"));
    let status;
    for (const r of matches) {
      if (r.交接状态 !== status) {
        status = r.交接状态;
        const heading = node("h3",status + " · " + matches.filter(x=>x.交接状态 === status).length + " 行");
        heading.dataset.status = status;
        content.append(heading);
      }
      const button = node("button","");
      button.type = "button";
      button.dataset.status = status;
      const title = [r.订单号,r.生效版本,"行 "+r.行号].join(" · ");
      const due = r.新交期 ? "交期 " + r.新交期 : "";
      button.append(node("strong",title),node("span",describe(r)),
        node("small",[due,r.待办事项 || "查看记录"].filter(Boolean).join(" · ")));
      button.onclick = async () => {
        // A prior order may still say "saved" while this row is being checked.
        if (list.inert) return;
        const ticket = generation;
        const refresh = byId("roster-refresh");
        const switching = state => {
          list.inert = group.disabled = query.disabled = refresh.disabled = state;
          if (state) exportRows.disabled = exportAll.disabled = true;
        };
        switching(true);
        info.textContent = "正在核对 " + title + "，载入后再确认退补。";
        try { await checked(() => select(r,dialog)); }
        finally { if (ticket === generation) switching(false); }
      };
      content.append(button);
    }
    list.replaceChildren(content);
    list.scrollTop = 0;
  }
  async function load() {
    const ticket = ++generation;
    reset("正在逐单核对存档和原件…");
    rows = [];
    receipts = [];
    await checked(async () => {
      for (const h of orders) {
        const {held,warning} = await inspect(h);
        if (!dialog.open || ticket !== generation) return;
        const data = orderRoster(h,held,warning);
        rows.push(...data.rows);
        receipts.push(...data.receipts);
      }
      await verify();
      if (!dialog.open || ticket !== generation) return;
      loaded = true;
      render();
    });
  }

  group.onchange = query.oninput = render;
  byId("roster-refresh").onclick = load;
  exportRows.onclick = () => checked(()=>downloadRows(matches,"模拟跨单交接清单.csv"));
  exportAll.onclick = () => checked(()=>downloadRows(receipts,"模拟全部订单凭证.csv"));
  list.inert = group.disabled = query.disabled = byId("roster-refresh").disabled = false;
  dialog.showModal();
  void load();
}
