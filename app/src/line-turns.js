import { normalizeQuestion, parseIncident } from "./line-incident.js";
import { planningDefaults } from "./line-strategy.js";

export function interpretTurn(text, ctx, previous, model) {
  const s = normalizeQuestion(text);
  const prior =
    previous && !/从头|重新开始|重置|按原订单/.test(s) ? previous : null;
  const base = prior?.demand ?? ctx.plan.demand;
  const confirmed = (key, pattern) => {
    const match = s.match(pattern);
    return match && Number(match[1]) === model?.[key] ? match : null;
  };
  const budget =
    s.match(
      /(?:预算|增支|多花|追加费用|上限|最多花)[^\d,。]{0,8}(\d+(?:\.\d{1,2})?)(万)?(?!\d|\.|份|名|人|辆|台|分|:|点)/,
    ) ?? confirmed("budget", /(\d+)(万)?(?:元|块)/);
  const staff =
    s.match(
      /(?:再|另|多)?(?:增加|增派|加派|加|补充|补|借|调来|调回|多派)(\d+)(?:个|位|名)?(?:人|员工|工人|打包员)/,
    ) ??
    confirmed(
      "helpers",
      /(\d+)(?:名|个)?(?:人|员工|工人|打包员).{0,5}(?:支援|帮忙|帮工|替班)/,
    );
  const cars =
    s.match(
      /(?:再|另|多)?(?:增加|增派|加派|加|补充|补|借|调来|调回|多派|租)(\d+)(?:辆(?:配送车|车|货车)?|台(?:配送车|车|货车))/,
    ) ?? confirmed("reserve", /(\d+)辆.{0,6}(?:支援|帮忙|可借|备用)/);
  const reverse = /反推|反向|必须|至少|预算|增支|最低成本|全量|保证全部/.test(
    s,
  );
  const batch = s.match(/(?:IN|PO)-0[1-5]/i);
  const safe = /批次异常|拦截|食安|食材异常|替代餐|补供/.test(s) || batch;
  const live = /插单|从现在|此刻/.test(s);
  const inserted = s.match(/(\d{1,2})[:点](\d{1,2})(?:分)?(?:临时)?插单/);
  if (inserted && (+inserted[1] !== 10 || +inserted[2] > 59))
    throw Error("请用 10:00 至 10:59 指定插单时间，或在回放里点「此刻插单」。");
  const clear =
    /取消延误|恢复正常|撤销停运|全员到岗|取消增派|解除拦截|取消预算|取消补供/.test(
      s,
    );
  const content = (inserted ? s.replace(inserted[0], "插单") : s).replace(
    /(?:IN|PO)-0[1-5]/gi,
    "",
  );
  const conditions = budget ? content.replace(budget[0], "") : content;
  if (/[-负]\d/.test(content) || /\d\.\d/.test(conditions))
    throw Error("数量请填非负整数，预算可精确到分。");
  if (
    /预算/.test(s) &&
    !budget &&
    !/取消预算|预算够|预算内|需要多少预算/.test(s)
  )
    throw Error("请说明可增加的预算，例如「预算只有500元」。");
  const direct = Boolean(
    budget || staff || cars || reverse || safe || live || clear,
  );
  const request = conditions.replace(
    /取消延误|取消增派|取消预算|取消补供|追加费用/g,
    "",
  );
  const parseText = direct ? request + "，当前" : s;
  const parsed = parseIncident(
    parseText,
    { ...ctx, plan: { demand: base } },
    model,
  );
  const v = { ...planningDefaults, ...(prior ?? parsed) };
  if (/份/.test(s)) v.demand = parsed.demand;
  if (/[东中西]区/.test(s)) v.zone = parsed.zone;
  for (const key of ["absent", "machines", "cars", "delay"]) {
    const added = key === "cars" ? cars : key === "absent" ? staff : null;
    if (parsed[key] && !added)
      v[key] =
        parsed[key] +
        (/又有|再有|又坏|再坏|又请假/.test(s) ? (prior?.[key] ?? 0) : 0);
  }
  if (/\d[:点]/.test(content)) v.deadline = parsed.deadline;
  if (/再(?:延误|晚|多等|推迟|延迟)/.test(s))
    v.delay = (prior?.delay ?? 0) + parsed.delay;
  if (/最快|速度|尽快|省钱|成本|准点|准时|按时/.test(s)) v.goal = parsed.goal;
  if (reverse || budget) v.reverse = true;
  if (budget)
    v.budget = Number((Number(budget[1]) * (budget[2] ? 10000 : 1)).toFixed(2));
  if (cars && !prior) v.cars = 0;
  if (staff && !prior) v.absent = 0;
  if (cars)
    v.reserve = Number(cars[1]) + (/再|另/.test(s) ? (prior?.reserve ?? 0) : 0);
  if (staff)
    v.helpers =
      Number(staff[1]) + (/再|另/.test(s) ? (prior?.helpers ?? 0) : 0);
  if (live) {
    v.now = inserted ? Number(inserted[2]) * 60 : (ctx.time ?? 0);
    v.batch = "";
    v.replace = false;
  }
  if (safe) {
    v.batch = batch?.[0].toUpperCase() ?? (v.batch || "PO-02");
    v.replace = /替代餐|补供/.test(s) && !/取消补供/.test(s);
    v.now = 0;
  }
  if (/取消预算/.test(s)) v.reverse = false;
  if (/取消延误|恢复正常/.test(s)) v.delay = 0;
  if (/撤销停运|恢复正常/.test(s)) v.cars = 0;
  if (/全员到岗|恢复正常/.test(s)) v.absent = 0;
  if (/恢复正常/.test(s)) v.machines = 0;
  if (/取消增派/.test(s)) {
    v.reserve = 0;
    v.helpers = 0;
  }
  if (/解除拦截/.test(s)) {
    v.batch = "";
    v.replace = false;
  }
  return v;
}
