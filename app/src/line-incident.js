import {
  fixedHistory,
  planningDefaults,
  includeSupport,
  reverseChoices,
  roundMoney,
  stressTest,
  supplyFor,
} from "./line-strategy.js";
import {
  allocateOrders,
  calculateBusiness,
  prepareDispatch,
  labor,
  zones,
} from "./line-business.js";
import {
  schedule,
  stations,
  queuePeak,
  maxDemand,
  cutoff,
} from "./line-engine.js";

export const example =
  "今天增加500份订单，两名员工请假，一辆配送车故障，能不能保证准时供餐？";
export const goals = ["准点", "速度", "成本"];

export function normalizeQuestion(text) {
  return text
    .normalize("NFKC")
    .replace(/\s/g, "")
    .replace(/(?<=\d),(?=\d{3}份)/g, "")
    .replace(
      /[零〇一二两三四五六七八九十百千]+(?=份|名|人|位|辆|台|个|分|小时|点|元|块|万|$)/g,
      (raw) => {
        let n = 0,
          digit = 0;
        for (const c of raw.replaceAll("两", "二").replaceAll("〇", "零")) {
          const power = { 十: 10, 百: 100, 千: 1000 }[c];
          if (power) {
            n += (digit || 1) * power;
            digit = 0;
          } else digit = digit * 10 + "零一二三四五六七八九".indexOf(c);
        }
        return n + digit;
      },
    )
    .replace(/半小时/g, "30分钟")
    .replace(/(\d+)小时/g, (_, n) => n * 60 + "分钟");
}
export function isIncident(text) {
  return /反推|反向求解|预算|增派|至少需要|必须.*送达|插单|批次异常|食材异常|食安|补供|(?:IN|PO)-0[1-5]|请假|缺勤|缺岗|缺席|休假|病假|少了?\d+人|没来|故障|坏了|停机|停运|检修|抛锚|延误|晚到|晚点|堵车|停用|宕机|延迟\d+分|推迟\d+分|加单|追加|临时加|增加到\d+份|增至\d+份|(?:增加|再加|多做|新增|多了|减少|减单|多加|加|减)\d+份|准时供餐|按时供餐|应急调度/.test(
    normalizeQuestion(text),
  );
}
const events = [
  [
    "absent",
    /请假|缺勤|缺岗|缺席|没来|不到岗|无法到岗|休假|病假|缺人|少了?\d+(?:人|名|位)|缺\d+人/,
    /(\d+)(?:名|位|个)?(?:员工|工人|人|打包员|同事)|(\d+)(?:名|位)/,
  ],
  [
    "cars",
    /故障|坏|抛锚|停运|检修|趴窝|不能用|无法出车|少了?/,
    /(\d+)(?:辆|台(?:配送|送餐|货)?车)/,
  ],
  [
    "machines",
    /故障|坏|停机|停用|检修|停运|不能用|维修|宕机/,
    /(\d+)台(?!车|货车|配送车|送餐车)/,
  ],
  ["delay", /晚|延迟|推迟|延误|堵车|延后|迟到|堵了/, /(\d+)分(?:钟)?/],
];
const nouns = {
  absent: /员工|打包员|人|工人|请假|缺勤|同事/,
  cars: /车|辆/,
  machines: /设备|打包机|打包台|工位|机器|台/,
  delay: /分/,
};

export function parseIncident(text, context, model = null) {
  const s = normalizeQuestion(text);
  if (/[负\-]\d|\d\.\d|不要|没有故障|不用加|未请假/.test(s))
    throw Error("请用非负整数描述实际发生的事件，或直接调整下方参数。");
  const base = context.plan.demand;
  const goal = /省钱|成本优先|最便宜|最低成本|少花|节约|最省/.test(s)
    ? "成本"
    : /最快|速度优先|尽快|越快|早点/.test(s)
      ? "速度"
      : /准时|按时|准点|保证|履约/.test(s)
        ? "准点"
        : goals.includes(model?.goal)
          ? model.goal
          : "准点";
  const values = {
    demand: base,
    absent: 0,
    cars: 0,
    machines: 0,
    delay: 0,
    deadline: context.cfg.deadline,
    zone: zones.findIndex((z) => s.includes(z)),
    goal,
  };
  if (values.zone < 0) values.zone = 2;
  const amounts = [...s.matchAll(/(\d+)份/g)];
  if (amounts.length > 1) throw Error("本次请指定一个总量或一次追加量。");
  if (amounts.length) {
    const qty = Number(amounts[0][1]);
    const before = s.slice(0, amounts[0].index);
    const total =
      /改为|调整为|增至|增加到|一共|共计|总量|合计|减至|减少到/.test(before);
    const adding =
      /插单|追加|增加|临时加|新增|加单|多做|再来|再加|多了|多加|加订|加餐|加$/.test(
        before,
      );
    const decreasing = /减单|减少|取消|减掉|减$/.test(before);
    if (!total && adding && decreasing)
      throw Error("请直接输入变更后的总份数。");
    values.demand = total
      ? qty
      : decreasing
        ? base - qty
        : adding || (model?.add === qty && /多|增|加|再/.test(before))
          ? base + qty
          : qty;
  }
  if (!amounts.length && /加单|追加|新增订单|增加订单|减单/.test(s))
    throw Error("请写明变动份数，例如「追加 200 份」。");
  const deadline = s.match(/(\d{1,2})(?::|点)(\d{1,2}|半)?/);
  if (deadline) {
    const minute = deadline[2] === "半" ? 30 : Number(deadline[2] || 0);
    if (minute >= 60 || /加开|开台/.test(s))
      throw Error("请用 10:00 至 15:00 的时刻指定供餐截止时间。");
    values.deadline = (Number(deadline[1]) - 10) * 60 + minute;
  }
  const eventText = s.replace(/\d{1,2}(?::|点)(?:\d{1,2}分?|半)?/g, "");
  if (
    /延误|堵车|晚到|晚点|配送延迟|车辆延迟/.test(
      eventText.replace(/取消延误|抗延误/g, ""),
    ) &&
    !/\d+分/.test(eventText)
  )
    throw Error("请指定配送延误分钟数，例如「车辆延误 20 分钟」。");
  for (const part of eventText.split(/[,，。;；、?!？]/).filter(Boolean)) {
    for (const [key, action, quantity] of events) {
      if (!nouns[key].test(part)) continue;
      const match = part.match(quantity);
      const number = match ? Number(match[1] ?? match[2]) : undefined;
      // Model-only readings need a matching quantity, unit and noun in the same clause.
      const supported =
        number > 0 &&
        model?.[key] === number &&
        !/可用|正常|还剩|在岗|到岗|足够|可调配|还能|能用|共计/.test(part) &&
        (key === "delay" || !/延误|晚点|迟到|推迟|延迟|堵车|晚到/.test(part));
      if (!action.test(part) && !supported) continue;
      if (
        key === "machines" &&
        !match &&
        (!/设备|打包机|打包台|工位|机器/.test(part) ||
          /台(?:配送|送餐|货)?车/.test(part))
      )
        continue;
      if (
        key === "cars" &&
        !match &&
        /设备|打包机|打包台|工位/.test(part) &&
        !/(?:车|辆).{0,3}(?:故障|坏|抛锚)/.test(part)
      )
        continue;
      if (key === "delay" && number == null)
        throw Error("请指定配送延误分钟数，例如「车辆延误 20 分钟」。");
      values[key] += number ?? 1;
    }
  }
  if (
    !amounts.length &&
    !deadline &&
    !events.some(([key]) => values[key]) &&
    !/准时|按时|准点|调度|成本|最快|省钱|现有|当前/.test(s)
  )
    throw Error("请描述加单、请假、打包设备故障或配送延误，也可以直接调参数。");
  return values;
}

function scenarioOrders(context, values) {
  const base = context.plan.demand;
  const orders = allocateOrders(base, context.orders);
  if (values.demand > base) {
    let id = "TEMP";
    while (orders.some((o) => o.id === id)) id += "-1";
    orders.push({
      id,
      customer: "临时加单",
      zone: values.zone,
      quantity: values.demand - base,
    });
  }
  if (values.demand >= base) return orders;
  return orders
    .filter((o) => o.start < values.demand)
    .map((o) => ({
      ...o,
      quantity: Math.min(o.quantity, values.demand - o.start),
    }));
}

function compare(a, b, goal) {
  return (
    (goal === "速度" ? a.last - b.last : 0) ||
    b.served - a.served ||
    (goal === "准点" ? a.last - b.last : 0) ||
    a.cost - b.cost ||
    a.last - b.last ||
    b.dispatched - a.dispatched ||
    a.vehicles - b.vehicles ||
    a.people - b.people ||
    b.opening - a.opening
  );
}

export function optimizeIncident(context, input, checkRecovery = true) {
  const v = { ...planningDefaults, ...input };
  const { settings, cfg } = context;
  const { demand, absent, cars, machines, delay, deadline, goal } = v;
  for (const [label, n, min, max] of [
    ["总份数", demand, 1, maxDemand],
    ["请假人数", absent, 0, cfg.staff],
    ["停运车辆", cars, 0, cfg.vehicles],
    ["停用工位", machines, 0, 2],
    ["延误分钟", delay, 0, 180],
    ["供餐截止（10:00 起的分钟数）", deadline, 0, 300],
    ["片区", v.zone, 0, 2],
    ["运营天数", v.days, 1, 366],
    ["租车单价", v.hire, 0, 10000],
    ["可增派人员", v.helpers, 0, 8 - cfg.staff + absent],
    ["可增派车辆", v.reserve, 0, 8 - cfg.vehicles + cars],
    ["插单时刻", v.now, 0, 86400],
  ]) {
    if (!Number.isInteger(n) || n < min || n > max)
      throw Error(`${label}需为 ${min}–${max} 的整数`);
  }
  if (
    !Number.isFinite(v.budget) ||
    v.budget < 0 ||
    v.budget > 1000000 ||
    Math.abs(v.budget * 100 - Math.round(v.budget * 100)) > 1e-6
  )
    throw Error("增支上限应为 0 至 1000000 元，最多两位小数");
  if (
    !Number.isFinite(v.loss) ||
    v.loss < 0 ||
    v.loss > 10000 ||
    Math.abs(v.loss * 100 - Math.round(v.loss * 100)) > 1e-6
  )
    throw Error("每份迟供损失应为 0 至 10000 元，最多两位小数");
  const staff = cfg.staff - absent,
    vehicles = cfg.vehicles - cars,
    tables = 2 - machines;
  const maxPeople = v.reverse && !v.helpers ? 8 : staff + v.helpers;
  const maxCars = v.reverse && !v.reserve ? 8 : vehicles + v.reserve;
  const blocked = [];
  if (!maxPeople) blocked.push("打包人员全部缺勤，需安排替班");
  if (!maxCars) blocked.push("配送车辆全部停运，需调配备用车");
  if (!tables) blocked.push("打包工位全部停用，需恢复至少一台设备");
  if (v.now && demand < context.plan.demand)
    throw Error("实时插单仅支持保留或追加原有订单");
  if (v.now && v.batch)
    throw Error("食安处置按发车前的独立场景模拟，请先退出实时插单");
  const result = { staff, vehicles, tables, blocked, count: 0, choices: [] };
  if (blocked.length) return result;
  const orders = scenarioOrders(context, v);
  const history = fixedHistory(context, v.now);
  result.locked = history.locked;
  const resume = v.now
    ? { plan: context.plan, time: v.now, workers: settings.workers }
    : null;
  const config = {
    ...cfg,
    ...history,
    vehicles: Math.max(1, vehicles),
    delay,
    deadline,
    automatic: true,
  };
  const holds = new Set(context.holds);
  if (v.batch) holds.add(v.batch);
  const baseWorkers = Math.max(1, Math.min(staff, settings.workers));
  function build(workers, opening) {
    const plan = schedule(
      demand,
      opening !== null,
      opening,
      { ...settings, workers },
      resume,
    );
    plan.faultAt = machines ? v.now : null;
    return plan;
  }
  const initial = build(baseWorkers, null);
  const business = calculateBusiness(
    initial,
    { ...settings, workers: baseWorkers },
    orders,
    { ...config, automatic: false },
    holds,
  );
  const released = business.lines.filter((o) => !o.held);
  const supply = (result.supply = supplyFor(
    business,
    initial,
    config,
    v.replace,
  ));
  const fixed = business.cost - business.team.total - business.delivery.fee;
  if (!released.length && !supply.count) {
    blocked.push("全部订单已拦截，请先核查食材批次");
    return result;
  }
  function evaluate(plan, workers, fleet, delivery) {
    const team = labor(plan, workers, settings.rate);
    const rental = Math.max(
      context.paidRental ?? 0,
      Math.max(0, fleet - vehicles) * v.hire,
    );
    const last = Math.max(
      supply.last,
      ...delivery.trips.flatMap((t) => t.stops.map((s) => s.serve)),
    );
    return {
      workers,
      people: team.people,
      opening: plan.opening,
      vehicles: fleet,
      served: delivery.onTime + supply.onTime,
      dispatched: plan.onTime,
      last,
      rental,
      stress: stressTest(
        [...delivery.trips, ...supply.trips],
        deadline,
        history.locked,
      ),
      cost: roundMoney(
        fixed + team.total + delivery.fee + supply.cost + rental,
      ),
    };
  }
  const ref = evaluate(
    initial,
    baseWorkers,
    Math.max(vehicles, 1),
    business.delivery,
  );
  const reference = (result.reference = {
    ...ref,
    plan: initial,
    detail: includeSupport(business, supply, ref.rental, cfg.price),
    valid: Boolean(staff && vehicles),
  });
  if (!reference.valid) reference.cost = roundMoney(fixed + supply.cost);
  const dispatch = prepareDispatch(released, initial, config);
  const options = [];
  const firstMinute = Math.ceil(v.now / 60) * 60;
  for (let workers = 1; workers <= Math.min(4, maxPeople); workers++) {
    const single = build(workers, null);
    const latest =
      tables > 1 && workers * 2 <= maxPeople
        ? Math.min(cutoff, single.events[2].at(-1).start)
        : firstMinute;
    const starts = [null];
    for (let t = firstMinute; t < latest; t += 60) starts.push(t);
    for (const opening of starts) {
      const plan = opening === null ? single : build(workers, opening);
      for (let fleet = 1; fleet <= maxCars; fleet++) {
        const delivery = dispatch(plan, fleet);
        options.push(evaluate(plan, workers, fleet, delivery));
      }
    }
  }
  result.count = options.length;
  function materialize(item, title) {
    const shift = { ...settings, workers: item.workers };
    const plan = build(item.workers, item.opening);
    const detail = calculateBusiness(
      plan,
      shift,
      orders,
      { ...config, vehicles: item.vehicles },
      holds,
    );
    includeSupport(detail, supply, item.rental, cfg.price);
    const peak = stations
      .slice(1)
      .map((station, i) => ({
        ...queuePeak([plan], i + 1),
        station: station.name,
        index: i + 1,
      }))
      .sort((a, b) => b.count - a.count)[0];
    return { ...item, plan, detail, peak, title };
  }
  if (v.reverse) {
    const reverse = (result.reverse = reverseChoices(options, reference, v));
    result.choices = reverse.ranked.map(({ item, title }) =>
      materialize(item, title),
    );
    if (!result.choices.length)
      blocked.push("预算内暂无可执行方案，请提高预算或恢复人车资源");
    return result;
  }
  options.sort((a, b) => compare(a, b, goal));
  const best = options[0];
  const baseline = options.find(
    (o) =>
      o.workers === baseWorkers && o.opening === null && o.vehicles === maxCars,
  );
  const least = options.reduce((a, b) => (compare(a, b, "成本") <= 0 ? a : b));
  const fastest = options.reduce((a, b) => (a.last <= b.last ? a : b));
  const cheapest = options.reduce((a, b) => (a.cost <= b.cost ? a : b));
  const selected = new Set();
  for (const item of [best, baseline, least, fastest, cheapest, ...options]) {
    if (selected.size >= 3) break;
    const key = [item.workers, item.opening !== null, item.vehicles].join("/");
    if (selected.has(key)) continue;
    selected.add(key);
    const title =
      item === best
        ? "推荐"
        : item === baseline
          ? "单台基准"
          : item === least
            ? "控费方案"
            : item === fastest
              ? "最早供完"
              : item === cheapest
                ? "最低费用"
                : "备选";
    result.choices.push(materialize(item, title));
  }
  if (
    checkRecovery &&
    best.served < business.released &&
    !v.batch &&
    !v.reserve &&
    !v.helpers
  ) {
    const remedies = [
      ["cars", "调回 1 辆车"],
      ["absent", "补 1 名打包员"],
      ["machines", "恢复 1 台打包机"],
      ["delay", "消除发车延误"],
    ];
    const recovery = [];
    for (const [key, label] of remedies) {
      if (!v[key]) continue;
      const change = {
        ...v,
        [key]: key === "delay" ? 0 : v[key] - 1,
        goal: "准点",
      };
      const proposal = optimizeIncident(context, change, false).choices[0];
      if (proposal.served > best.served)
        recovery.push({ label, change, proposal });
    }
    result.recovery = recovery.sort((a, b) =>
      compare(a.proposal, b.proposal, "准点"),
    )[0];
  }
  return result;
}
