import { trace, minutes } from "./engine.js";
export function normalize(db, config, current, patch) {
  const p = { ...current };
  if (patch.batch != null) {
    if (!db.batches[patch.batch]) throw Error("没有找到批次 " + patch.batch);
    p.batch = patch.batch;
  }
  const tr = trace(db, p.batch);
  if (!tr.sites.some((s) => s.id === p.priority)) {
    p.priority = tr.sites[0]?.id;
    p.deadline = db.sites[p.priority]?.deadline;
  }
  if (patch.priority != null) {
    if (!tr.sites.some((s) => s.id === patch.priority))
      throw Error("该点位没有与 " + p.batch + " 关联的出库记录");
    if (p.priority !== patch.priority)
      p.deadline = db.sites[patch.priority].deadline;
    p.priority = patch.priority;
  }
  for (const k of ["deadline", "dispatch"])
    if (patch[k] != null) {
      if (
        typeof patch[k] !== "string" ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(patch[k])
      )
        throw Error("时间请使用 HH:MM 格式");
      if (
        k === "dispatch" &&
        (minutes(patch[k]) < minutes(config.minDispatch) ||
          minutes(patch[k]) > minutes(config.maxDispatch))
      )
        throw Error(
          "指定发车时间范围为 " + config.minDispatch + "–" + config.maxDispatch,
        );
      p[k] = patch[k];
    }
  for (const [k, min, max] of [
    ["delay", 0, 180],
    ["capacity", 1, config.maxCapacity],
  ])
    if (patch[k] != null) {
      if (!Number.isInteger(patch[k]) || patch[k] < min || patch[k] > max)
        throw Error(
          (k === "delay" ? "晚到分钟数" : "车辆容量") +
            "应在 " +
            min +
            "–" +
            max +
            " 之间",
        );
      p[k] = patch[k];
    }
  if (patch.backup != null) {
    if (typeof patch.backup !== "boolean") throw Error("备用车状态无效");
    p.backup = patch.backup;
  }
  return p;
}
export function offlineParse(db, text, current = {}) {
  const t = text.toUpperCase().replaceAll("：", ":"),
    patch = {};
  const b = t.match(/\b[A-Z]\s*[-]?\s*\d{2,3}\b/);
  if (b) patch.batch = b[0].replace(/[\s-]/g, "");
  for (const [id, s] of Object.entries(db.sites))
    if (t.replaceAll(" ", "").includes(s.name.replaceAll(" ", "")))
      patch.priority = id;
  const delay = t.match(
    /(?:晚到|延迟|推迟|晚点|迟到|晚)\s*(\d+)\s*(?:分钟|分)/,
  );
  if (delay)
    patch.delay =
      (/再(?:晚到|延迟|推迟|晚点|晚)/.test(t) ? current.delay || 0 : 0) +
      Number(delay[1]);
  const capacity = t.match(
    /(?:容量|装载|限载|载重|能装)\s*(?:改为|调整为|为|到)?\s*(\d+)\s*份?/,
  );
  if (capacity) patch.capacity = +capacity[1];
  const departure = t.match(
    /(?:发车(?:时间)?(?:改为|调整为|为|到)?\s*(\d{1,2}:\d{2})|(\d{1,2}:\d{2})\s*发车)/,
  );
  if (departure)
    patch.dispatch = (departure[1] || departure[2]).padStart(5, "0");
  const time = t
    .replace(departure?.[0] || "\0", "")
    .match(/\b(\d{1,2}:\d{2})\b/);
  if (time) patch.deadline = time[1].padStart(5, "0");
  if (/停用备用车|禁用备用车|备用车停用|没有备用车/.test(t))
    patch.backup = false;
  if (/启用备用车|恢复备用车/.test(t)) patch.backup = true;
  if (!Object.keys(patch).length)
    throw Error(
      "离线模式可识别批次、点位、HH:MM 截止时间和数字参数。可点“切换批次”直接设置，或配置在线模型。",
    );
  return patch;
}
