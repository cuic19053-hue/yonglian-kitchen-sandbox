import { unzipSync } from "fflate";
import { decimalTotal, quantityOf } from "./rice-reconcile.js";
import { versionKey, versionOf } from "./rice-ledger.js";

// 01's comparison archive describes a reduction that has already been reviewed.
// Its snapshots can explain a difference but cannot authorize another move.
const member = /^(before|after|prep)-(YR-\d+)-V(\d+)\.csv$/i;
const roles = ["before", "after", "prep"];
const limit = 4 * 1024 * 1024;
const invalid = "请选择原始 01 对照包，内含同单 before、after 和 prep 三份 CSV。";
export async function unpackComparison(file) {
  if (!file.size || file.size > limit) throw Error("对照包为空或超出 4 MiB。");
  const files = new Map();
  let total = 0;
  let data;
  try {
    data = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter(entry) {
      const match = member.exec(entry.name);
      const key = match?.[1].toLowerCase();
      total += entry.originalSize;
      if (!key || files.has(key) || !entry.originalSize || total > limit ||
          ![0,8].includes(entry.compression) || (!entry.compression && entry.size !== entry.originalSize))
        throw Error(invalid);
      files.set(key,{name:entry.name,order:match[2],version:match[3],size:entry.originalSize});
      return true;
    }});
  } catch { throw Error(invalid); }
  const original = files.get("before");
  if (files.size !== 3 || roles.some(k=>files.get(k).order !== original.order) ||
      original.version !== files.get("prep").version || BigInt(original.version) >= BigInt(files.get("after").version))
    throw Error(invalid);
  return Object.fromEntries(roles.map(key => {
    const {name,size} = files.get(key);
    if (data[name]?.length !== size) throw Error(invalid);
    return [key,new File([data[name]],name,{type:"text/csv",lastModified:file.lastModified})];
  }));
}

const headers = file => file?.rows?.[0]?.map(value=>String(value).trim()) || [];
const all = (keys, ...wanted) => wanted.every(k=>keys.includes(k));
const keyOf = name => member.exec(name || "");
const numericVersion = s => /^V\d+$/.test(s);
export function reviewArchive(files, report) {
  const prep = headers(files.prep);
  const peer = roles.some(k=>keyOf(files[k]?.name)) ||
    ["before","after"].some(k=>all(headers(files[k]),"原消息序号","平台单号","减量前数量")) ||
    (all(prep,"备货单号","已发数量","当前待发") && (prep.includes("规格依据") || prep.includes("首批上限")));
  const issues = [...report.issues];
  const shipped = prep.indexOf("已发数量"), waiting = prep.indexOf("当前待发");
  const picked = prep.findIndex(k=>["已拣数量","已拣货数量","实拣数量"].includes(k));
  if (shipped >= 0 || waiting >= 0) {
    for (const key of ["已发数量","当前待发"]) if (prep.filter(c=>c===key).length>1) issues.push("备货表头重复 · " + key);
    for (const [i,row] of files.prep.rows.entries()) {
      if (!i || row.every(c=>!String(c ?? "").trim())) continue;
      const where = "备货表第 " + (i+1) + " 行";
      const sent = shipped < 0 ? null : quantityOf(row[shipped],true);
      const staged = quantityOf(row[picked],true);
      const pending = waiting < 0 ? null : quantityOf(row[waiting],true);
      if (sent == null || staged == null || sent > staged ||
          (waiting >= 0 && (pending == null || decimalTotal([sent,pending]) !== staged)))
        issues.push(where + " · 已发、当前待发与已拣不一致或缺失，请查流水");
      else if (sent > 0) issues.push(where + " · 已有发车，累计已拣包含已发数量，请核对配送表和逐笔流水");
    }
  }
  if (!peer && issues.length === report.issues.length) return null;
  const from = versionOf(report,"before"), to = versionOf(report);
  const prepVersion = versionOf(report,"prep");
  if (!numericVersion(from) || !numericVersion(to) || prepVersion !== from)
    issues.push("版本不完整或原订单与备货快照版本不一致");
  if (peer && (shipped<0 || waiting<0)) issues.push("缺少已发数量或当前待发，无法核实待发区");
  for (const key of roles) {
    const match = keyOf(files[key]?.name);
    if (match && (match[1].toLowerCase() !== key || match[2] !== report.orderId ||
      versionKey(match[3]) !== (key==="after" ? to : from)))
      issues.push("对照包文件名与单内订单号、版本或表格位置不符");
  }
  const source = peer ? "01 订单与备货快照" : "含发车信息的单据";
  const note = source + " · 仅供历史复算，不生成退库或补拣任务。按原单逐笔流水核查实际动作。";
  const rows = report.lines.map(line => {
    const reasons = [...new Set([...issues,...line.issues])];
    const ok = !line.blocked && !reasons.length;
    return {
      用途:"仅历史复算，禁止据此再次退补",来源:source,订单号:report.orderId,行号:line.id,
      原版本:from,备货版本:prepVersion,新版本:to,核对结果:ok?"只读差额":"需复核",
      原编码:line.before?.sku,原品名:line.before?.name,原规格:line.before?.spec,原单位:line.before?.unit,
      新编码:line.after?.sku,新品名:line.after?.name,新规格:line.after?.spec,新单位:line.after?.unit,
      原需求:line.before?.quantity,新需求:line.after?.quantity,新交期:line.after?.due || "",
      原累计已拣:ok && line.before ? line.staged : "",复算保留:ok && line.before ? line.keep : "",
      复算退拣差额:ok && line.before ? line.toReturn : "",原已拣未覆盖新需求:ok && line.after ? line.toPick : "",
      备货单号:line.picks.map(p=>p.ticket).join(" / "),需核实事项:reasons.join(" / "),
      原单来源:line.before?.source,新版来源:line.after?.source,备货来源:line.sources.prep.join(" / "),
    };
  });
  return {note,from,to,issues:[...new Set(issues)],rows};
}

