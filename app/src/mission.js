import cover from "./assets/cold-chain-yard.jpg?inline";
import {
  clock,
  minutes,
  trace,
  evidence,
  snapshot,
  simulate,
  projectionAt,
} from "./engine.js";
import { icon } from "./icons.js";
import "./mission.css";

export function createMission({
  db,
  layout,
  config,
  getParams,
  getScene,
  commit,
  onOpenDesk,
  stopDesk,
  cancelInput,
}) {
  const $ = (id) => document.getElementById(id),
    dialog = $("operation"),
    stage = $("stage"),
    home = stage.parentNode,
    anchor = stage.nextElementSibling;
  dialog.style.setProperty("--cover-image", 'url("' + cover + '")');
  const hud = dialog.querySelector(".field-hud"),
    panel = $("op-panel"),
    map = $("op-map"),
    ctx = map.getContext("2d");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches,
    sound = createRadioSound();
  const moveKeys = [
    "KeyW",
    "KeyA",
    "KeyS",
    "KeyD",
    "ArrowUp",
    "ArrowLeft",
    "ArrowDown",
    "ArrowRight",
  ];
  let phase = "cover",
    paused = false,
    field,
    scene,
    params,
    tr,
    records = [],
    index = 0,
    plan = null,
    plans = [],
    currentRecord,
    selectedKey = "reserve";
  let rideTime = 0,
    baselineDelay = 0,
    baselinePlan = null,
    perturbed = false,
    radioState = "",
    scanHold = 0,
    mapElapsed = 0,
    motion = null,
    baseParams,
    hood = false;
  const topControls = dialog.querySelector(".op-top"),
    coverInfo = dialog.querySelector(".op-cover-info");
  const number = (n) => n.toLocaleString("zh-CN");
  function state(next) {
    phase = next;
    hud.inert = false;
    panel.inert = false;
    topControls.inert = false;
    coverInfo.inert = false;
    dialog.dataset.phase = next;
    hud.hidden = next === "cover";
    $("op-menu").hidden = next === "cover";
    panel.hidden = !["choice", "result"].includes(next);
    $("op-ride-controls").hidden = next !== "ride";
    $("op-waypoint").hidden = next !== "trace";
  }
  function say(channel, msg) {
    $("op-channel").textContent = channel;
    $("op-radio").textContent = msg;
  }
  function open() {
    stopDesk();
    params = { ...getParams() };
    tr = trace(db, params.batch);
    baseParams = { ...params };
    $("cover-limit").textContent = params.deadline;
    $("cover-batch").textContent = params.batch;
    $("cover-total").textContent = number(tr.total) + " 份";
    $("op-premise").textContent = tr.alert
      ? params.batch +
        " 批次" +
        tr.status +
        "。追查去向，调度补供，守住" +
        db.sites[params.priority].name +
        "的午餐时间。"
      : params.batch +
        " 批次复检通过。进入园区核对配送单据，查清同车批次的去向。";
    state("cover");
    $("op-error").hidden = true;
    dialog.showModal();
    document.body.classList.add("op-open");
    $("op-start").focus({ preventScroll: true });
  }
  const command = $("command"),
    notice = $("notice"),
    commandHome = command.parentNode,
    afterCommand = notice.nextElementSibling;
  function restoreForm(cancel = false) {
    if ($("op-brief").hidden) return;
    $("op-brief").hidden = true;
    coverInfo.inert = false;
    topControls.inert = false;
    commandHome.insertBefore(command, afterCommand);
    commandHome.insertBefore(notice, afterCommand);
    if (cancel) cancelInput();
  }
  function briefing() {
    $("op-brief").hidden = false;
    coverInfo.inert = true;
    topControls.inert = true;
    notice.hidden = true;
    $("op-command-slot").append(command, notice);
    $("q").focus();
  }
  function acceptQuestion(value, message) {
    if (!dialog.open || $("op-brief").hidden) return false;
    params = { ...value };
    baseParams = { ...value };
    restoreForm();
    launch();
    if (message && field) say("模型研判", message);
    return true;
  }
  function exit() {
    if (!dialog.open) return;
    restoreForm(true);
    sound.quiet();
    paused = false;
    $("op-paused").hidden = true;
    if (field) {
      scene.clearPreview();
      scene.exitField();
      field = null;
      home.insertBefore(stage, anchor);
    }
    dialog.close();
    document.body.classList.remove("op-open");
    commit(params);
    onOpenDesk();
  }
  function burst() {
    const overlay = $("op-transition");
    if (!reduced) {
      overlay.getAnimations().forEach((a) => a.cancel());
      overlay.animate([{ opacity: 0.27 }, { opacity: 0 }], {
        duration: 390,
        easing: "ease-out",
      });
    }
  }
  function launch() {
    scene = getScene();
    if (!scene) {
      $("op-error").hidden = false;
      $("op-error").textContent =
        "3D 现场需要 WebGL 2。可打开工作台查看证据与方案。";
      return;
    }
    if (field) {
      scene.clearPreview();
      scene.exitField();
    }
    params = { ...baseParams };
    tr = trace(db, params.batch);
    records = evidence(db, params.batch, params.priority);
    index = 0;
    plan = null;
    motion = null;
    scanHold = 0;
    $("op-interact").disabled = false;
    paused = false;
    $("op-paused").hidden = true;
    baselineDelay = params.delay;
    perturbed = false;
    plans = simulate(db, config, params);
    state("trace");
    $("field-view").append(stage);
    field = scene.enterField(frame);
    sound.cue("start");
    showRecord();
    field.walkAt(currentRecord.node);
    burst();
    dialog.focus();
  }
  function showRecord() {
    currentRecord = records[index];
    const r = currentRecord,
      site = db.sites[params.priority].name;
    scene.setData(tr, snapshot(db, layout, tr.batch, minutes(r.time)), r.node);
    field.target(r.node, tr.storage);
    field.scanner(tr.batch, r.id);
    $("op-phase-label").textContent =
      "证据回放　" + (index + 1) + " / " + records.length;
    $("op-objective").textContent = "核对" + r.type + "单";
    $("op-dots").innerHTML = records
      .map(
        (rec, i) =>
          '<span class="' +
          (i < index ? "done" : i === index ? "now" : "") +
          '">' +
          rec.type +
          "</span>",
      )
      .join("");
    $("op-clock").textContent = r.time;
    if (index)
      say(
        "调度席",
        records[index - 1].id +
          " 已核对，下一站 " +
          layout.nodes[r.node].name +
          "，查验 " +
          r.id +
          "。",
      );
    if (!index)
      say(
        "调度席",
        tr.batch +
          " 原始库位 " +
          (tr.storage?.slot || "待核查") +
          "。查验单据，追到" +
          site +
          "。",
      );
    $("op-waypoint").querySelector("span").textContent =
      layout.nodes[r.node].name;
  }
  function inspect() {
    if (paused || scanHold > 0) return;
    if (phase === "ride") {
      finishRide();
      return;
    }
    if (phase !== "trace") return;
    if (field.distance() > 1.32) {
      field.guide();
      say(
        "现场引导",
        "沿交接通道前往" +
          layout.nodes[currentRecord.node].name +
          "，到位后查验。",
      );
      return;
    }
    const r = currentRecord;
    say(
      r.operator,
      r.id +
        " 已核对 · " +
        r.title +
        "，" +
        r.qty +
        " 份" +
        (r.vehicle ? "，车次 " + r.vehicle : "") +
        "。",
    );
    sound.cue("scan");
    field.scan();
    burst();
    scanHold = 0.68;
    $("op-interact").disabled = true;
    $("op-interact").querySelector("span").textContent = "凭证已核对";
  }
  function choices() {
    state("choice");
    field.overview();
    sound.cue("radio");
    plans = simulate(db, config, params);
    $("op-phase-label").textContent = "现场调度";
    $("op-objective").textContent = "选择补供班次";
    $("op-dots").textContent = "";
    $("op-clock").textContent = config.decision;
    const missing = !tr.sites.find((s) => s.id === params.priority)?.verified;
    const verified = missing
      ? "签收待核查，已按出库单估算关联量。"
      : records.at(-1).id + " 已签收。";
    say(
      "调度席",
      verified +
        " 优先点 " +
        db.sites[params.priority].name +
        "，午餐截止 " +
        params.deadline +
        "。",
    );
    panel.replaceChildren();
    const header = document.createElement("div");
    header.className = "op-panel-caption";
    header.textContent = "调度席 · " + config.decision;
    panel.append(header);
    const h = document.createElement("h2");
    h.textContent = tr.alert ? "指派补供方案" : "本批次无需补供";
    panel.append(h);
    const info = document.createElement("p");
    info.textContent = tr.alert
      ? "优先保障" +
        db.sites[params.priority].name +
        "。预计可供餐时间已计入交接和分餐。"
      : "复检通过。已核对 " + records.length + " 条关联业务记录。";
    panel.append(info);
    if (!tr.alert) {
      const b = document.createElement("button");
      b.className = "field-primary";
      b.textContent = "返回工作台";
      b.onclick = exit;
      panel.append(b);
      return;
    }
    const grid = document.createElement("div");
    grid.className = "op-choices";
    plans.forEach((r, i) => {
      const s = r.stops[0],
        b = document.createElement("button");
      b.dataset.assign = r.key;
      b.className = s.ontime === s.need ? "viable" : "";
      b.innerHTML =
        "<div><small>方案 " +
        (i === 0 ? "A" : "B") +
        "</small><b>" +
        r.name +
        "</b>" +
        icon(i ? "truck" : "warehouse") +
        "</div><strong>" +
        (s.serve || "—") +
        "</strong><span>预计可供餐　·　" +
        s.ontime +
        "/" +
        s.need +
        " 份按时</span><footer>指派 " +
        r.vehicle +
        icon("arrow-right") +
        "</footer>";
      b.onclick = () => dispatch(r.key);
      grid.append(b);
    });
    panel.append(grid);
  }
  function dispatch(key) {
    hood = false;
    $("op-camera").textContent = "切换车头视角";
    selectedKey = key;
    plan = plans.find((r) => r.key === key);
    baselinePlan = plan;
    baselineDelay = params.delay;
    perturbed = false;
    radioState = "";
    rideTime = minutes(config.decision);
    state("ride");
    $("op-interact").disabled = false;
    $("op-interact").querySelector("span").textContent = "跳至供餐结果";
    $("op-phase-label").textContent = "补供试跑　" + plan.vehicle;
    $("op-objective").textContent = plan.name;
    $("op-dots").textContent =
      "替代批次 " + plan.lot + "　·　" + plan.boxes + " 箱";
    const first = plan.stops[0],
      stops = [
        ["发车", plan.departure],
        ["到点", first.arrival],
        ["供餐", first.serve],
      ];
    $("op-ride-stops").replaceChildren();
    stops.forEach(([label, stamp]) => {
      if (!stamp) return;
      const button = document.createElement("button");
      button.textContent = stamp + " " + label;
      button.onclick = () => {
        rideTime = minutes(stamp);
        ride(0);
        burst();
      };
      $("op-ride-stops").append(button);
    });
    sound.cue("dispatch");
    burst();
    if (!plan.departure) {
      finishRide();
      return;
    }
    ride(0);
  }
  function ride(dt) {
    const s = plan.stops[0],
      end = minutes(s.serve || s.deadline);
    rideTime = Math.min(end, rideTime + dt * 4.5);
    motion = projectionAt(plan, layout, rideTime);
    scene.preview(plan, motion);
    field.chase(motion, plan, rideTime, hood);
    $("op-clock").textContent = clock(rideTime);
    let key = motion.state,
      msg =
        plan.vehicle +
        " " +
        motion.state +
        "，车载 " +
        motion.remaining +
        " 份。";
    if (rideTime >= minutes(s.arrival)) {
      key = "school";
      msg =
        s.name +
        " " +
        s.arrival +
        " 到点，交接 " +
        s.handover +
        " 分钟，复热分餐 " +
        s.service +
        " 分钟。";
    }
    if (key !== radioState) {
      radioState = key;
      say("配送调度", msg);
      sound.cue("radio");
    }
    if (rideTime >= end) finishRide();
  }
  function finishRide() {
    state("result");
    field.overview();
    motion = null;
    rideTime = minutes(plan.stops[0].serve || config.decision);
    scene.preview(plan, projectionAt(plan, layout, rideTime));
    renderResult();
    burst();
  }
  function renderResult() {
    const s = plan.stops[0],
      ok = s.ontime >= s.need,
      margin = s.serve ? minutes(s.deadline) - minutes(s.serve) : null;
    const verdict = !s.serve
      ? "无可用班次"
      : !ok && margin >= 0
        ? "容量不足"
        : margin === 0
          ? "压线供餐"
          : margin > 0
            ? "按时供餐"
            : "供餐超时";
    $("op-phase-label").textContent = "行动复盘";
    $("op-objective").textContent = s.name + " · " + plan.name;
    $("op-dots").textContent = "";
    $("op-clock").textContent = s.serve || "—";
    say("调度席", plan.reasons.join("，") + "。");
    sound.cue(ok ? "success" : "late");
    panel.dataset.outcome = ok ? "good" : "late";
    panel.innerHTML =
      '<div class="op-panel-caption">模拟结果 · ' +
      s.name +
      "</div><h2>" +
      verdict +
      '</h2><div class="op-verdict-time">' +
      (perturbed
        ? "<del>" + (baselinePlan.stops[0].serve || "—") + "</del><i>→</i>"
        : "") +
      "<strong>" +
      (s.serve || "—") +
      "</strong><span>" +
      (margin == null
        ? "车辆不可用"
        : (margin >= 0 ? "余量 " : "逾时 ") + Math.abs(margin) + " 分钟") +
      '</span></div><div class="op-scores"><div><small>优先点按时供餐</small><b>' +
      s.ontime +
      " / " +
      s.need +
      " 份</b></div><div><small>全部点位缺口</small><b>" +
      plan.gap +
      " 份</b></div><div><small>新增费用</small><b>¥ " +
      number(plan.cost) +
      '</b></div></div><div class="op-result-actions">' +
      (selectedKey === "reserve" && params.backup && baselineDelay <= 177
        ? '<button class="field-primary" id="op-inject">' +
          (perturbed ? "撤回延误变更" : "备用车再晚 3 分钟") +
          icon("clock-3") +
          "</button>"
        : "") +
      '<button class="field-secondary" id="op-rechoose">换方案</button><button class="field-secondary" data-desk>工作台</button></div>';
    const inject = $("op-inject");
    if (inject)
      inject.onclick = () => {
        perturbed = !perturbed;
        params.delay = baselineDelay + (perturbed ? 3 : 0);
        plans = simulate(db, config, params);
        plan = plans.find((r) => r.key === selectedKey);
        scene.preview(
          plan,
          projectionAt(
            plan,
            layout,
            minutes(plan.stops[0].serve || params.deadline),
          ),
        );
        renderResult();
        burst();
      };
    $("op-rechoose").onclick = () => {
      scene.clearPreview();
      choices();
    };
  }
  function drawMap() {
    const w = map.width,
      h = map.height,
      s = Math.min((w - 24) / layout.width, (h - 18) / layout.depth);
    const to = (x, z) => [w / 2 + x * s, h / 2 + z * s];
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#11201f";
    ctx.fillRect(0, 0, w, h);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#29413c";
    for (let i = 0; i < w; i += 18) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, h);
      ctx.stroke();
    }
    for (let j = 0; j < h; j += 18) {
      ctx.beginPath();
      ctx.moveTo(0, j);
      ctx.lineTo(w, j);
      ctx.stroke();
    }
    ctx.fillStyle = "#485a54";
    ctx.fillRect(8, to(0, layout.roadZ)[1] - 7, w - 16, 14);
    for (const [id, n] of Object.entries(layout.nodes)) {
      const [x, y] = to(...n.position),
        active =
          phase === "trace"
            ? id === currentRecord.node
            : plan && id === plan.stops[0].site;
      ctx.fillStyle = active ? "#ffc46a" : "#68847b";
      ctx.fillRect(x - 12, y - 7, 24, 14);
      if (active) {
        ctx.strokeStyle = "#ffb14b";
        ctx.lineWidth = 2;
        ctx.strokeRect(x - 16, y - 11, 32, 22);
      }
    }
    if (phase === "trace") {
      const [x, y] = to(field.position.x, field.position.z);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(field.heading);
      ctx.fillStyle = "#ebfaed";
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(5, 6);
      ctx.lineTo(0, 3);
      ctx.lineTo(-5, 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else if (motion?.vehiclePresent) {
      const [x, y] = to(...motion.position);
      ctx.fillStyle = "#d2ee85";
      ctx.fillRect(x - 4, y - 4, 8, 8);
    }
  }
  function frame(dt) {
    if (paused) return;
    if (phase === "trace") {
      if (scanHold > 0) {
        scanHold -= dt;
        if (scanHold <= 0) {
          $("op-interact").disabled = false;
          index++;
          if (index >= records.length) {
            choices();
            return;
          }
          showRecord();
        }
      }
      const near = field.distance() <= 1.32;
      if (scanHold <= 0)
        $("op-interact").querySelector("span").textContent = near
          ? "查验" + currentRecord.type + "单"
          : field.auto
            ? "正在前往工位"
            : "引导前往工位";
      const marker = field.worldMarker();
      $("op-waypoint").hidden = !marker?.visible;
      if (marker?.visible) {
        $("op-waypoint").style.left = marker.x + "%";
        $("op-waypoint").style.top = marker.y + "%";
      }
    } else if (phase === "ride") ride(dt);
    mapElapsed += dt;
    if (mapElapsed > 0.1) {
      mapElapsed = 0;
      drawMap();
      const deg =
        ((Math.round((field.heading * 180) / Math.PI) % 360) + 360) % 360;
      $("op-heading").textContent =
        ["北", "东北", "东", "东南", "南", "西南", "西", "西北"][
          Math.round(deg / 45) % 8
        ] +
        "　" +
        String(deg).padStart(3, "0") +
        "°";
    }
  }
  function pause(flag) {
    if (phase === "cover" || !field) return;
    paused = flag;
    field.setPaused(flag);
    hud.inert = flag;
    panel.inert = flag;
    topControls.inert = flag;
    $("op-paused").hidden = !flag;
    if (flag) {
      sound.quiet();
      $("op-resume").focus();
    } else {
      dialog.focus();
      sound.cue("radio");
    }
  }
  $("op-camera").onclick = () => {
    hood = !hood;
    $("op-camera").textContent = hood ? "切换外部跟拍" : "切换车头视角";
    ride(0);
  };
  $("op-audio").onclick = () => {
    const on = sound.toggle();
    $("op-audio").setAttribute("aria-pressed", String(on));
    $("op-audio").querySelector("span").textContent = on ? "音效开" : "音效关";
  };
  $("op-start").onclick = launch;
  $("op-interact").onclick = inspect;
  $("op-waypoint").onclick = inspect;
  $("op-menu").onclick = () => pause(true);
  $("op-resume").onclick = () => pause(false);
  $("op-restart").onclick = launch;
  $("field-launch").onclick = open;
  dialog.addEventListener("click", (e) => {
    if (e.target.closest("[data-desk]")) exit();
  });
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    !$("op-brief").hidden
      ? restoreForm(true)
      : phase === "cover"
        ? exit()
        : pause(!paused);
  });
  dialog.addEventListener("keydown", (e) => {
    if (phase === "cover" || e.repeat) return;
    if (e.code === "Space") {
      e.preventDefault();
      pause(!paused);
      return;
    }
    if (paused) return;
    if (e.code === "KeyE") {
      e.preventDefault();
      inspect();
    }
    if (phase === "choice" && ["Digit1", "Digit2"].includes(e.code) && tr.alert)
      dispatch(e.code === "Digit1" ? "central" : "reserve");
    if (moveKeys.includes(e.code) && phase === "trace") {
      e.preventDefault();
      field.key(e.code, true);
    }
  });
  window.addEventListener("keyup", (e) => {
    if (field && moveKeys.includes(e.code)) field.key(e.code, false);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && dialog.open && field) pause(true);
  });
  const stick = $("op-joystick");
  let finger = null;
  function stickMove(e) {
    if (e.pointerId !== finger || paused) return;
    const r = stick.getBoundingClientRect(),
      x = (e.clientX - r.left - r.width / 2) / (r.width * 0.35),
      z = (r.top + r.height / 2 - e.clientY) / (r.height * 0.35),
      len = Math.max(1, Math.hypot(x, z));
    field.touch(x / len, z / len);
    stick.firstElementChild.style.transform =
      "translate(" + (x / len) * 17 + "px," + (-z / len) * 17 + "px)";
  }
  stick.onpointerdown = (e) => {
    finger = e.pointerId;
    stick.setPointerCapture(finger);
    stickMove(e);
  };
  stick.onpointermove = stickMove;
  stick.onlostpointercapture = () => {
    finger = null;
    field?.touch(0, 0);
    stick.firstElementChild.style.transform = "";
  };
  $("op-brief-open").onclick = briefing;
  $("op-brief-back").onclick = () => restoreForm(true);
  return { open, acceptQuestion };
}
function createRadioSound() {
  let audio,
    bus,
    on = false;
  function quiet() {
    if (audio && bus) {
      bus.gain.cancelScheduledValues(audio.currentTime);
      bus.gain.setTargetAtTime(0, audio.currentTime, 0.018);
    }
  }
  function cue(name) {
    if (!on || !audio) return;
    const seq = {
      start: [164, 247, 330],
      scan: [660, 990],
      radio: [466],
      dispatch: [196, 294, 392],
      success: [330, 415, 494],
      late: [246, 207],
    }[name];
    const t = audio.currentTime;
    bus.gain.cancelScheduledValues(t);
    bus.gain.setValueAtTime(0.12, t);
    seq.forEach((freq, i) => {
      const o = audio.createOscillator(),
        g = audio.createGain(),
        s = t + 0.09 * i;
      o.type = name === "radio" ? "triangle" : "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.001, s);
      g.gain.exponentialRampToValueAtTime(0.35, s + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.21);
      o.connect(g);
      g.connect(bus);
      o.start(s);
      o.stop(s + 0.23);
      o.onended = () => {
        g.disconnect();
        o.disconnect();
      };
    });
  }
  return {
    cue,
    quiet,
    toggle() {
      if (!audio) {
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return false;
        audio = new C();
        bus = audio.createGain();
        bus.connect(audio.destination);
      }
      on = !on;
      if (on) {
        audio.resume().catch(() => {});
        cue("radio");
      } else quiet();
      return on;
    },
  };
}
