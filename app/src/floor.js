import db from "../data/floor.json";
import {
  floorState,
  validProof,
  appendWork,
  operations,
  reviewTopics,
  reviewWork,
} from "./floor-engine.js";
import { openWorkspace } from "./workspace-store.js";
import { createFloor } from "./floor-scene.js";
import { clock, evidence } from "./engine.js";
import business from "../data/business.json";
import config from "../data/simulation.json";
const sourceBatch = config.defaults.batch,
  school = config.defaults.priority;
const originalOrder = evidence(business, sourceBatch, school).find(
  (r) => r.type === "出库",
);
const originalInfo = business.batches[sourceBatch];

const $ = (id) => document.getElementById(id),
  legacyKey = "yl-floor-exercise-v1",
  cacheKey = "yl-floor-exercise-v2",
  limit = () => events.at(-1).at;
const phases = {
  future: "尚未建单",
  pick: "核对拣货",
  ready: "等待发车",
  road: "配送在途",
  unload: "等待收餐",
  dispute: "收货差异",
  done: "交接完成",
  short: "短收待补",
};
let events = [...db.events],
  selected = db.jobs[0].id,
  station = "site",
  time,
  selection = db.jobs[0].boxes - 1,
  scene,
  timer = null,
  version = 0,
  online = false;
let commands = [],
  base = null,
  connected = false;
time = limit();
const job = () => db.jobs.find((j) => j.id === selected),
  at = (j = job()) => floorState(db, events, time, j);
const status = (text) => { $("save").textContent = text; };
const store = openWorkspace("floor", status);

function replay(list) {
  if (!Array.isArray(list)) throw Error("交接命令格式无效");
  return list.reduce((rows, x) => appendWork(db, rows, x.job, x.command, x.arg), [...db.events]);
}

function resume(list) {
  events = replay(list);
  commands = list;
  time = limit();
  selected = list.at(-1)?.job ?? db.jobs[0].id;
  station = at().station;
  selection = list.length ? -1 : job().boxes - 1;
  stop();
  $("feedback").textContent = "";
  draw();
  scene?.focus(station);
}

// The v1 log stays intact. The v2 copy also records the database state from
// which offline work started, including an intentional reset to zero commands.
function remember(pending = false) {
  const record = JSON.stringify({ commands, base });
  let keptInTab = false;
  try {
    // A second tab can update the shared cache before this draft reaches
    // the database. Keep this tab's pending branch through its next reload.
    if (pending) {
      sessionStorage.setItem(cacheKey, record);
      keptInTab = true;
    } else sessionStorage.removeItem(cacheKey);
  } catch {}
  try {
    localStorage.setItem(cacheKey, record);
    return true;
  } catch { return keptInTab; }
}

async function persist(label) {
  const saving = commands;
  const cached = remember(true);
  if (connected) {
    try {
      await store.save({ commands: saving }, label);
      if (commands === saving) {
        base = saving;
        remember();
      }
      return;
    } catch (error) {
      status((cached ? "记录已留在本机" : "记录仅在本页") + " · " + error.message);
      return;
    }
  }
  status(cached ? "已保存到本机，联网后刷新可同步" : "本机存储不可用，记录仅在本页");
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function continuation(start, next) {
  return Array.isArray(start) && Array.isArray(next) && start.length <= next.length &&
    same(start, next.slice(0, start.length));
}

function chooseRecord(remote) {
  status("本机和数据库各有交接记录，请选择续办版本");
  $("floor-conflict").hidden = false;
  $("use-local").onclick = async () => {
    $("floor-conflict").hidden = true;
    base = remote;
    await persist("续办本机交接记录");
    unlock();
  };
  $("use-database").onclick = () => {
    $("floor-conflict").hidden = true;
    resume(remote);
    base = remote;
    remember();
    status("已恢复数据库记录");
    unlock();
  };
}

async function loadRecord() {
  let local, legacy = false, localError = false;
  // Replay a whole candidate before replacing the live ledger. The v1 key
  // can still be read when the newer cache is damaged or unavailable.
  for (const [storage, key] of [["sessionStorage", cacheKey], ["localStorage", cacheKey], ["localStorage", legacyKey]]) {
    try {
      const raw = window[storage].getItem(key);
      if (raw === null) continue;
      legacy = key === legacyKey;
      const record = legacy ? { commands: JSON.parse(raw), base: null } : JSON.parse(raw);
      if (record.base !== null) replay(record.base);
      resume(record.commands);
      base = record.base;
      local = record;
      break;
    } catch { localError = true; }
  }

  try {
    const saved = await store.load();
    const remote = saved === null ? null : saved.commands;
    if (saved !== null) replay(remote);
    connected = true;
    const pending = local && !legacy && !same(base, commands);
    // A previous flush may already have committed some of the offline log.
    const partial = continuation(base ?? [], remote) && continuation(remote, commands);
    if (remote !== null && same(remote, commands)) {
      base = remote;
      remember();
    } else if (local && (remote === null || (pending && (same(remote, base) || partial)))) {
      base = remote;
      await persist(legacy ? "迁移本机交接记录" : "同步本机交接记录");
    } else if (pending) {
      chooseRecord(remote);
      return;
    } else if (remote !== null) {
      resume(remote);
      base = remote;
      remember();
    }
  } catch (error) {
    connected = false;
    status((local ? "已恢复本机记录" : "本机练习") + " · " + error.message);
  }
  if (localError) $("feedback").textContent = "有本机交接记录无法读取，旧版原件已保留。";
  unlock();
}

function unlock() {
  $("floor-workspace").inert = false;
  $("reset").disabled = false;
}
function el(tag, text, cl) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cl) node.className = cl;
  return node;
}
function button(text, fn, cl, attrs = {}) {
  const b = el("button", text, cl);
  b.type = "button";
  b.onclick = fn;
  for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
  return b;
}
function recordText(e) {
  let title = operations[e.type];
  if (e.type === "receive")
    title += " · 实收 " + e.accepted + " 箱，退回 " + e.returned + " 箱";
  return (
    clock(e.at) + "　" + e.job + "　" + title + (e.ref ? "　" + e.ref : "")
  );
}
function stop() {
  clearInterval(timer);
  timer = null;
  $("play").textContent = "回放";
}
function goto(t) {
  time = t;
  station = at().station;
  draw();
}
function chooseStation(id) {
  stop();
  station = id;
  const list = db.jobs.filter(
    (j) => at(j).station === id && at(j).phase !== "future",
  );
  const next =
    list.find((j) => !["done", "road"].includes(at(j).phase)) ||
    list.find((j) => at(j).phase !== "done") ||
    list[0];
  if (next) selected = next.id;
  selection = -1;
  $("feedback").textContent = "";
  draw();
  scene?.focus(id);
}
function chooseJob(j) {
  selected = j.id;
  selection = -1;
  station = at().station;
  stop();
  $("feedback").textContent = "";
  draw();
}
function docNote(d) {
  if (d.event === "auto") return "装车数量自动回填，不能据此确认实际交接。";
  if (d.event === "claim") return "现场口述，待送收双方复点。";
  if (d.event === "arrive") return "门岗登记可以证明车辆到站。";
  return validProof(d, job())
    ? "工单、收餐点、批次和双方签字均匹配。"
    : "工单、收餐点或批次不符，保持本单待核查。";
}
function ticket(title, meta, quote, note) {
  $("ticket-title").textContent = title;
  $("ticket-meta").textContent = meta;
  $("quote").textContent = quote;
  $("ticket-note").textContent = note;
  $("ticket").showModal();
}
function openDoc(d) {
  ticket(
    d.kind + "　" + d.id,
    [d.job, d.lot, d.site].join(" / "),
    d.text,
    docNote(d),
  );
}
$("close").onclick = () => $("ticket").close();
function act(type, arg) {
  if (time !== limit()) return;
  try {
    const newEvents = appendWork(db, events, selected, type, arg);
    commands = [...commands, { job: selected, command: type, arg }];
    events = newEvents;
    time = limit();
    station = at().station;
    stop();
    void persist(selected + " · " + operations[events.at(-1).type]);
    draw();
    scene?.focus(station);
    $("feedback").textContent =
      type === "attach"
        ? docNote(at().docs.find((d) => d.id === arg))
        : recordText(events.at(-1));
  } catch (e) {
    $("feedback").textContent = e.message;
  }
}
function draw() {
  version++;
  const j = job(),
    s = at(),
    live = time === limit(),
    visible = db.jobs.filter(
      (x) => at(x).station === station && at(x).phase !== "future",
    );
  const current = visible.includes(j);
  $("time").min = events[0].at;
  $("time").max = limit();
  $("time").value = time;
  $("clock").textContent = clock(time);
  $("live").disabled = live;
  $("event").textContent =
    (live ? "当前现场　" : "历史回放　") +
    recordText(events.filter((e) => e.at <= time).at(-1));
  $("stations").replaceChildren(
    ...db.stations.map((st) => {
      const count = db.jobs.filter(
        (x) =>
          at(x).station === st.id && !["done", "future"].includes(at(x).phase),
      ).length;
      return button(st.label + " " + count, () => chooseStation(st.id), "", {
        "aria-pressed": st.id === station,
        "data-st": st.id,
      });
    }),
  );
  $("jobs").replaceChildren(
    ...visible.map((x) =>
      button(x.id + " · " + x.site, () => chooseJob(x), "", {
        "aria-pressed": x.id === selected,
        "data-job": x.id,
      }),
    ),
  );
  $("forms").replaceChildren();
  $("sources").replaceChildren();
  $("stats").replaceChildren();
  $("log").replaceChildren(
    ...events
      .filter((e) => e.job === j.id && e.at <= time)
      .slice(-5)
      .reverse()
      .map((e) =>
        button(recordText(e), () => {
          stop();
          goto(e.at);
          $("feedback").textContent = "已定位该次交接";
        }),
      ),
  );
  $("kicker").textContent =
    db.stations.find((x) => x.id === station).role +
    " / " +
    (current ? j.id : "待办");
  $("title").textContent = current
    ? j.site + " · " + phases[s.phase]
    : "这个时刻没有工单";
  $("message").textContent = current
    ? {
        pick: j.item + "已排入备货，请清点后移交月台。",
        ready: j.truck + " 待发。请按已备箱数交给配送员。",
        road: j.truck + " 配送中。按实登记到站，再转交收餐点。",
        unload: "车辆已到，收餐员清点后才能登记实收。",
        dispute: s.held
          ? "收餐员复核中。对照回单原文与现场联签。"
          : "系统显示已签收，学校说少了一箱。核对现场凭证后再入账。",
        short:
          "本次收货已核销，学校仍缺 " +
          s.returned * db.boxSize +
          " 份。" +
          (s.follow
            ? "调度已接手：" + s.follow + "，尚待交付。"
            : "请调度接手补供。"),
        done: "本次交接已记录，可回拨查看各岗当时知道什么。",
      }[s.phase]
    : "切换工位可查看其他工单。";
  scene?.update(current ? j : null, s, station, selection);
  $("case-context").hidden = !current || j.id !== db.jobs[0].id;
  $("case-context").textContent =
    sourceBatch +
    " " +
    originalInfo.status +
    " · 原出库 " +
    originalOrder.id +
    " · 学校应补 " +
    originalOrder.qty +
    " 份 · 开餐 " +
    business.sites[school].deadline +
    " · 替代批次 " +
    j.lot;
  $("case-context").onclick = () =>
    ticket(
      originalOrder.id + " · 原配送需求",
      sourceBatch + " / " + business.sites[school].name,
      originalOrder.title +
        "，共 " +
        originalOrder.qty +
        " 份。" +
        originalInfo.time +
        " 原批次" +
        originalInfo.status +
        "。",
      "当前单据用于追溯原需求，临时补送由 " + j.lot + " 单独登记。",
    );
  if (!current) return;
  for (const [label, value] of [
    ["批次", j.lot],
    ["应交", j.boxes + " 箱"],
    ["实收", s.accepted === null ? "待确认" : s.accepted + " 箱"],
    ["退回", s.returned === null ? "—" : s.returned + " 箱"],
  ]) {
    const n = el("span", label);
    n.append(el("b", value));
    $("stats").append(n);
  }
  for (const d of s.docs) {
    const b = button(d.kind, () => openDoc(d), "", { "data-doc": d.id });
    b.append(el("span", d.id + " ↗"));
    $("sources").append(b);
  }
  const f = $("forms");
  if (!live) {
    f.append(el("p", "正在查看历史现场，返回当前后可办理。", "subtle"));
    return;
  }
  function row(...nodes) {
    const div = el("div", null, "controls");
    div.append(...nodes);
    f.append(div);
    return div;
  }
  function command(label, type, arg, primary = true) {
    return button(
      label,
      () => act(type, typeof arg === "function" ? arg() : arg),
      primary ? "primary" : "",
      { "data-act": type },
    );
  }
  function amount(label) {
    const lab = el("label", label + " ");
    const n = document.createElement("input");
    n.type = "number";
    n.value = j.boxes;
    n.min = 0;
    n.max = j.boxes;
    n.step = 1;
    lab.append(n);
    return { lab, amount: () => (n.value === "" ? NaN : Number(n.value)) };
  }
  if (s.phase === "pick") {
    const n = amount("拣出");
    row(n.lab, command("确认备齐，移交月台", "pick", n.amount));
  }
  if (s.phase === "ready") row(command("登记 " + j.truck + " 发车", "depart"));
  if (s.phase === "road") row(command("模拟到站，移交收餐点", "arrive"));
  if (s.phase === "unload") {
    const n = amount("实点");
    row(n.lab, command("确认收餐", "receive", n.amount));
    const check = document.createElement("input");
    check.type = "checkbox";
    const lab = el("label");
    lab.append(check, " 双方已复点并确认余箱退回");
    const b = command("登记复点差异", "recount", n.amount, false);
    b.disabled = true;
    check.onchange = () => (b.disabled = !check.checked);
    row(lab, b);
  }
  if (s.phase === "dispute") {
    const pick = document.createElement("select");
    pick.setAttribute("aria-label", "选择待核验的回单");
    db.sources
      .filter((d) => !d.event && !s.docs.includes(d))
      .forEach((d) => {
        const o = el("option", d.kind + " · " + d.site);
        o.value = d.id;
        pick.append(o);
      });
    if (pick.options.length)
      row(
        pick,
        command("调取凭证", "attach", () => pick.value, false),
      );
    const approve = command("按联签登记实收", "receive");
    approve.disabled = !s.proof;
    row(
      ...(s.held ? [] : [command("转交收餐员复核", "hold", undefined, false)]),
      approve,
    );
  }
  if (s.phase === "short") {
    if (!s.follow) {
      const method = document.createElement("select");
      method.setAttribute("aria-label", "补供跟进事项");
      for (const t of ["协调独立批次补送", "联系校方确认替代菜单"])
        method.append(el("option", t));
      row(
        method,
        command("调度接单", "follow", () => method.value),
      );
    }
    f.append(
      el(
        "p",
        "交接缺口 " +
          s.returned +
          " 箱 × " +
          db.boxSize +
          " 份。后续送达凭新回单确认。",
        "subtle",
      ),
    );
  }
  if (["dispute", "done", "short"].includes(s.phase) && j.id === db.jobs[0].id)
    questions(f, s, j);
}
function questions(f, s, j) {
  const panel = el("details", null, "ai"),
    title = el(
      "summary",
      online ? "询问证据 · 本机模型" : "询问证据 · 离线索引",
    );
  panel.append(title);
  f.append(panel);
  const bar = el("div", null, "controls"),
    out = el("p");
  out.setAttribute("role", "status");
  function show(topic) {
    const v = reviewWork(db, s, j, topic);
    out.replaceChildren(
      document.createTextNode(v.text + " "),
      ...v.refs.map((id) =>
        button(id, () => openDoc(s.docs.find((d) => d.id === id))),
      ),
    );
  }
  Object.entries(reviewTopics).forEach(([k, t]) =>
    bar.append(button(t, () => show(k))),
  );
  panel.append(bar, out);
  if (!online) return;
  const form = document.createElement("form"),
    q = document.createElement("input"),
    send = el("button", "提问");
  q.placeholder = "输入关于本单的疑问";
  q.required = true;
  q.maxLength = 500;
  q.setAttribute("aria-label", "自由提问");
  form.append(q, send);
  panel.append(form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const token = version;
    send.disabled = true;
    out.textContent = "正在定位凭证…";
    try {
      const res = await fetch("/api/floor-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q.value }),
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw Error();
      const t = await res.json();
      if (token === version) {
        if (Object.hasOwn(reviewTopics, t.topic)) show(t.topic);
        else out.textContent = "请询问签收数量、单据匹配或下一步处理。";
      }
    } catch {
      out.textContent = "模型暂不可用，可点上方问题核对。";
    } finally {
      send.disabled = false;
    }
  };
}
try {
  scene = createFloor($("world"), $("pins"), db, chooseStation, (i) => {
    selection = i;
    const s = at(),
      j = job();
    scene.update(j, s, station, i);
    ticket(
      "餐箱 " + String(i + 1).padStart(2, "0"),
      [j.id, j.lot, j.site].join(" / "),
      s.phase === "dispute"
        ? "本单记录仍待人工核销，可在右侧核对原始凭证。"
        : ["done", "short"].includes(s.phase)
          ? i < s.accepted
            ? "实收数量示意。"
            : "退回数量示意。"
          : phases[s.phase] + "，本单共 " + j.boxes + " 箱。",
      "箱号及位置用于数量示意，凭证按整单核对。",
    );
  });
} catch (e) {
  $("tip").textContent = "三维图需 WebGL 2，工位按钮和回放可继续使用";
}
$("homecam").onclick = () => scene?.home();
$("time").oninput = () => {
  stop();
  $("feedback").textContent = "";
  goto(Number($("time").value));
};
$("live").onclick = () => {
  stop();
  goto(limit());
};
$("play").onclick = () => {
  if (timer) {
    stop();
    return;
  }
  if (time >= limit()) goto(events[0].at);
  $("play").textContent = "暂停";
  timer = setInterval(() => {
    goto(Math.min(time + 1, limit()));
    if (time >= limit()) stop();
  }, 450);
};
$("reset").onclick = () => {
  resume([]);
  scene?.home();
  void persist("重置交接练习");
};
draw();
void loadRecord();
if (["localhost", "127.0.0.1"].includes(location.hostname))
  fetch("/api/status")
    .then((r) => r.json())
    .then((v) => {
      online = Boolean(v.floorModel);
      if (online) draw();
    })
    .catch(() => {});
