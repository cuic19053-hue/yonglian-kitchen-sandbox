import Papa from "papaparse";
import { zones } from "./line-business.js";
import { limits, maxDemand } from "./line-engine.js";

const columns = {
  id: ["订单号", "订单编号", "orderId", "id"],
  customer: ["客户", "学校", "客户名称", "customer"],
  quantity: ["份数", "订单量", "数量", "午餐份数", "quantity"],
  status: ["状态", "订单状态", "status"],
  zone: ["片区", "配送片区", "zone"],
  workers: ["每台人数", "workers"],
  efficiency: ["打包效率", "打包效率(%)", "efficiency"],
  rate: ["每人每10分钟单价", "rate"],
  prep: ["备料秒数", "prep"],
  cook: ["烹饪秒数", "cook"],
  review: ["复核秒数", "review"],
};
function field(row, key) {
  const name = columns[key].find((k) => Object.hasOwn(row, k));
  return name === undefined ? "" : String(row[name] ?? "").trim();
}

function integer(value, min, max, name) {
  const n = Number(value);
  if (!/^\d+$/.test(value) || n < min || n > max)
    throw Error(name + "需为 " + min + "–" + max + " 的整数");
  return n;
}

// Both simulated pulls and uploads replace a complete lunch order snapshot.
// Reject ambiguous duplicates instead of charging a repeated order twice.
export function parseOrders(data) {
  const rows = Array.isArray(data) ? data : data?.orders;
  if (!Array.isArray(rows) || !rows.length || rows.length > 5000)
    throw Error("请提供 1–5,000 行午餐订单");
  const settings = {};
  const seen = new Set();
  const orders = [];
  let demand = 0,
    cancelled = 0;
  for (const [index, row] of rows.entries()) {
    const prefix = "第 " + (index + 1) + " 条";
    if (!row || typeof row !== "object" || Array.isArray(row))
      throw Error(prefix + "订单格式不正确");
    const id = field(row, "id") || "行-" + (index + 1);
    if (seen.has(id)) throw Error(prefix + "订单号重复，请检查文件");
    seen.add(id);
    const status = field(row, "status").toLowerCase();
    if (["已取消", "取消", "作废", "cancelled", "canceled"].includes(status)) {
      cancelled++;
      continue;
    }
    if (
      !["", "正常", "已确认", "有效", "未取消", "active", "confirmed"].includes(
        status,
      )
    )
      throw Error(prefix + "状态需为正常或已取消");
    const quantity = integer(
      field(row, "quantity"),
      1,
      maxDemand,
      prefix + "份数",
    );
    demand += quantity;
    if (demand > maxDemand)
      throw Error("本轮推演最多支持 " + maxDemand + " 份，请分批导入");
    const area = field(row, "zone");
    if (area && !zones.includes(area))
      throw Error(prefix + "配送片区请填写东区、中区或西区");
    const order = { id, customer: field(row, "customer") || id, quantity };
    if (area) order.zone = zones.indexOf(area);
    orders.push(order);
    for (const [key, range] of Object.entries(limits)) {
      const value = field(row, key);
      if (!value) continue;
      const n = integer(value, ...range, prefix + columns[key][0]);
      if (key in settings && settings[key] !== n)
        throw Error(columns[key][0] + "有多个值，请统一生产参数");
      settings[key] = n;
    }
  }
  if (!demand) throw Error("没有有效的午餐订单，已保留原方案");
  return { orders, demand, cancelled, settings };
}

export function tableOrders(table) {
  const [header, ...rows] = table;
  const names = (header ?? []).map((name) => String(name ?? "").trim());
  if (!names.some((name) => columns.quantity.includes(name)))
    throw Error("首行缺少「份数」列，请按模板填写");
  for (const aliases of Object.values(columns))
    if (names.filter((name) => aliases.includes(name)).length > 1)
      throw Error("请只保留一列「" + aliases[0] + "」");
  return parseOrders(
    rows
      .filter((row) => row.some((v) => String(v ?? "").trim()))
      .map((row) => Object.fromEntries(names.map((name, i) => [name, row[i]]))),
  );
}
export function csvOrders(text) {
  const parsed = Papa.parse(text, {
    skipEmptyLines: "greedy",
    delimitersToGuess: [",", ";", "\t"],
  });
  if (parsed.errors.some((e) => e.code !== "UndetectableDelimiter"))
    throw Error("CSV 分隔符或引号不完整");
  return tableOrders(parsed.data);
}

export const template = [
  "订单号,客户,份数,状态,每台人数,打包效率(%),每人每10分钟单价,备料秒数,烹饪秒数,复核秒数,配送片区",
  "YL-001,一校,580,正常,2,100,10,26,26,22,东区",
  "YL-002,二校,420,正常,,,,,,,中区",
  "YL-003,三校,300,正常,,,,,,,西区",
  "YL-004,四校,50,已取消,,,,,,,东区",
].join("\r\n");
