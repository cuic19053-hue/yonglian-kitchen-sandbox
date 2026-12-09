export const operations = {
  open: "建立备货单",
  pick: "备货交给月台",
  depart: "发车交接",
  arrive: "车辆登记到站",
  auto: "电子回单生成",
  claim: "收餐员提出差异",
  attach: "调入原始凭证",
  hold: "转交收餐员复核",
  receive: "登记实际交接",
  follow: "调度接手缺口",
};
const docsFor = (db, job, rows) =>
  db.sources.filter((s) =>
    s.event
      ? s.job === job.id && rows.some((e) => e.type === s.event)
      : rows.some((e) => e.type === "attach" && e.ref === s.id),
  );
export function validProof(doc, job) {
  return (
    doc?.job === job.id &&
    doc.site === job.site &&
    doc.lot === job.lot &&
    doc.signed?.includes("配送员") &&
    doc.signed.includes("收餐员") &&
    Number.isInteger(doc.accepted) &&
    Number.isInteger(doc.returned) &&
    doc.accepted >= 0 &&
    doc.returned >= 0 &&
    doc.accepted + doc.returned === job.boxes
  );
}
export function floorState(db, events, time, job) {
  const rows = events.filter((e) => e.at <= time && e.job === job.id);
  const has = (t) => rows.some((e) => e.type === t),
    received = rows.find((e) => e.type === "receive");
  const phase = received
    ? received.returned > 0
      ? "short"
      : "done"
    : has("claim")
      ? "dispute"
      : has("arrive")
        ? "unload"
        : has("depart")
          ? "road"
          : has("pick")
            ? "ready"
            : has("open")
              ? "pick"
              : "future";
  const station = ["future", "pick"].includes(phase)
    ? "store"
    : ["ready", "road", "short"].includes(phase)
      ? "dock"
      : "site";
  const docs = docsFor(db, job, rows),
    proof = docs.find((d) => validProof(d, job));
  const depart = rows.find((e) => e.type === "depart"),
    arrived = rows.find((e) => e.type === "arrive");
  // A model position during transit never functions as proof of delivery.
  const progress = depart
    ? Math.min(
        1,
        Math.max(
          0,
          (time - depart.at) /
            ((arrived?.at ?? depart.at + job.minutes) - depart.at || 1),
        ),
      )
    : 0;
  return {
    rows,
    phase,
    station,
    docs,
    proof,
    held: has("hold"),
    follow: rows.find((e) => e.type === "follow")?.ref ?? null,
    accepted: received?.accepted ?? null,
    returned: received?.returned ?? null,
    progress,
  };
}
export function appendWork(db, events, id, type, arg) {
  const job = db.jobs.find((j) => j.id === id);
  if (!job) throw Error("未找到这张工单");
  const now = events.at(-1).at,
    state = floorState(db, events, now, job),
    e = { job: id, type, at: now + 1 };
  switch (type) {
    case "pick":
      if (state.phase !== "pick" || arg !== job.boxes)
        throw Error("请按单核对拣出的箱数");
      break;
    case "depart":
      if (state.phase !== "ready") throw Error("该单还不能发车");
      break;
    case "arrive":
      if (state.phase !== "road") throw Error("该车不在途");
      e.at = Math.max(
        e.at,
        state.rows.find((r) => r.type === "depart").at + job.minutes,
      );
      break;
    case "hold":
      if (state.phase !== "dispute" || state.held)
        throw Error("已转交或无需复核");
      break;
    case "attach": {
      const doc = db.sources.find((s) => s.id === arg && !s.event);
      if (state.phase !== "dispute" || !doc || state.docs.includes(doc))
        throw Error("这张凭证无法再次调入");
      e.ref = arg;
      break;
    }
    case "receive": {
      if (state.phase === "dispute") {
        if (!state.proof) throw Error("缺少与本单匹配的双方联签凭证");
        e.ref = state.proof.id;
        e.accepted = state.proof.accepted;
        e.returned = state.proof.returned;
      } else if (state.phase === "unload") {
        if (!Number.isInteger(arg) || arg < 0 || arg > job.boxes)
          throw Error("请核对实收箱数");
        if (arg !== job.boxes) throw Error("数量不符，请登记收货差异");
        e.accepted = arg;
        e.returned = 0;
      } else throw Error("当前工位不能重复收货");
      break;
    }
    case "follow": {
      if (
        state.phase !== "short" ||
        state.follow ||
        !["协调独立批次补送", "联系校方确认替代菜单"].includes(arg)
      )
        throw Error("请选择本次缺口的跟进事项");
      e.ref = arg;
      break;
    }
    case "recount": {
      if (state.phase !== "unload" || state.proof)
        throw Error("当前工位无需人工复点");
      if (!Number.isInteger(arg) || arg < 0 || arg > job.boxes)
        throw Error("请填写当场联签的实收箱数");
      e.type = "receive";
      e.accepted = arg;
      e.returned = job.boxes - arg;
      e.ref = "现场联签";
      break;
    }
    default:
      throw Error("未知操作");
  }
  return [...events, e];
}
export const reviewTopics = {
  basis: "为什么系统显示八箱？",
  match: "当前哪张回单能用？",
  next: "接下来由谁处理？",
};
export function reviewWork(db, state, job, topic) {
  if (topic === "basis") {
    const electronic = state.docs.find((d) => d.event === "auto"),
      claim = state.docs.find((d) => d.event === "claim");
    return {
      text: electronic
        ? "电子回单的数量来自装车单，收餐员签字栏为空。" +
          (claim ? "现场口述另有差异，需要复点。" : "目前没有现场差异留言。")
        : "此时刻还没有电子回单。",
      refs: [electronic, claim].filter(Boolean).map((x) => x.id),
    };
  }
  if (topic === "match") {
    if (state.proof)
      return {
        text:
          "工单、学校、批次及双方签字均匹配。联签记载实收 " +
          state.proof.accepted +
          " 箱、退回 " +
          state.proof.returned +
          " 箱。",
        refs: [state.proof.id],
      };
    const wrong = state.docs.find((d) => d.signed);
    return {
      text: wrong
        ? "这张回单对应" +
          wrong.site +
          "、" +
          wrong.job +
          "、" +
          wrong.lot +
          "，无法核销本单。"
        : "当前凭证不足以确认实收，请调入本站复点联签。",
      refs: wrong ? [wrong.id] : [],
    };
  }
  return {
    text:
      state.phase === "short"
        ? "收餐差异已核销，调度需跟进 " +
          state.returned * db.boxSize +
          " 份。" +
          (state.follow || "等待调度接单。")
        : state.phase === "done"
          ? "收餐员已完成核销。实收 " +
            state.accepted +
            " 箱，退回 " +
            state.returned +
            " 箱。"
          : state.phase === "dispute"
            ? state.proof
              ? "收餐员可依双方联签登记实收与退回。"
              : "由收餐员与配送员在收货台复点，并核对本次交接单号。"
            : {
                pick: "备货员核对餐箱并移交月台。",
                ready: "调度员核对车辆并登记发车。",
                road: "配送员到站后登记，再由收餐员清点。",
                unload: "收餐员清点并登记实收。",
                future: "此时尚未建单。",
              }[state.phase],
    refs: state.proof ? [state.proof.id] : [],
  };
}
