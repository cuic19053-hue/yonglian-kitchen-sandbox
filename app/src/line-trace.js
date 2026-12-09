import {
  at,
  cutoff,
  lotJourney,
  lotSize,
  stamp,
  stations,
} from "./line-engine.js";
import { icon } from "./icons.js";

const $ = (id) => document.getElementById(id);
const label = (plan) =>
  plan.extra ? stamp(plan.opening).slice(0, 5) + " 加开" : "单台运行";

function showQueue(plans, journeys, switchPlan) {
  const [a, b] = journeys;
  const queue = $("lot-queue");
  queue.hidden = a.arrival !== b.arrival || a.ahead === b.ahead;
  if (queue.hidden) return;
  queue.textContent = stamp(a.arrival) + " 到达复核口时，前方还有";
  journeys.forEach((journey, i) => {
    const row = document.createElement("button");
    row.title = "回到" + label(plans[i]) + "方案的排队现场";
    row.onclick = () => switchPlan(i, journey.arrival);
    const boxes = "<i></i>".repeat(Math.min(18, journey.ahead));
    row.innerHTML =
      "<span>" +
      label(plans[i]) +
      "</span><span aria-hidden='true'>" +
      boxes +
      "</span><b>" +
      journey.ahead +
      " 箱</b><span>等 " +
      journey.waits[3] +
      " 秒</span>";
    queue.append(row);
  });
}

function explain(plans, journeys) {
  const [a, b] = journeys;
  const changes = b.waits.map((wait, i) => wait - a.waits[i]);
  const differences = changes
    .map((change, i) => {
      if (!change) return "";
      const where = i === 3 ? "出库复核" : stations[i].name;
      return (
        where +
        "前" +
        (change > 0 ? "多" : "少") +
        "等 " +
        Math.abs(change) +
        " 秒"
      );
    })
    .filter(Boolean);
  if (!differences.length)
    return "两种方案下，这箱餐的工序用时和排队时间相同。";
  const delta = b.end - a.end;
  if (a.arrival === b.arrival && a.end < cutoff && b.end > cutoff) {
    return (
      "复核前多等了 " +
      delta +
      " 秒，这箱 " +
      b.quantity +
      " 份餐从提前 " +
      (cutoff - a.end) +
      " 秒出库变成迟到 " +
      (b.end - cutoff) +
      " 秒。"
    );
  }
  const result =
    delta === 0
      ? "同时完成"
      : (delta > 0 ? "晚" : "早") + " " + Math.abs(delta) + " 秒出库";
  return (
    "与" +
    label(plans[0]) +
    "相比，" +
    label(plans[1]) +
    "让这箱餐在" +
    differences.join("，") +
    "，" +
    result +
    "。"
  );
}

// Replay has its own clock. Closing restores the exact scenario and frame
// that launched the inspection, even when it came from the split view.
export function createTrace(scene, restore) {
  const root = $("tracking"),
    range = $("lot-range"),
    button = $("lot-play");
  let plans,
    journeys,
    selected,
    time,
    segment,
    last,
    frame = 0;
  function render() {
    const plan = plans[selected];
    const journey = journeys[selected];
    const done = time >= journey.end;
    const step =
      journey.steps.find((s) => time < s.end) ?? journey.steps.at(-1);
    if (segment !== step) {
      segment = step;

      Array.from($("lot-steps").children).forEach((node, i) => {
        node.setAttribute("aria-current", String(journey.steps[i] === step));
      });
    }
    const seconds = Math.floor(time);
    $("lot-time").textContent = stamp(seconds);
    range.value = seconds;
    range.setAttribute("aria-valuetext", stamp(seconds));
    range.style.setProperty(
      "--pct",
      (100 * (time - journey.start)) / (journey.end - journey.start) + "%",
    );
    $("lot-status").textContent = done
      ? "已出库 · " + stamp(journey.end)
      : step.name +
        " · " +
        (seconds - step.start) +
        " / " +
        (step.end - step.start) +
        " 秒";
    const rows = at(plan, time);
    const callout = $("lot-callout");
    callout.classList.toggle("complete", done);
    callout.firstElementChild.textContent = done ? "已出库" : step.name;
    if (step.waiting && step.station === 3) {
      const ahead = journey.index - rows[3].done / lotSize;
      callout.firstElementChild.textContent = "前方 " + ahead + " 箱";
    }
    callout.lastElementChild.textContent = done
      ? stamp(journey.end)
      : "还剩 " + (step.end - seconds) + " 秒";
    $("lot-steps").style.setProperty(
      "--elapsed",
      (100 * (time - step.start)) / (step.end - step.start) + "%",
    );
    scene?.update(rows, time, plan, Boolean(frame), null, {
      step,
      index: journey.index,
      done,
    });
  }
  function pause() {
    cancelAnimationFrame(frame);
    frame = 0;
    button.innerHTML = icon("play");
    button.setAttribute("aria-label", "播放单箱回放");
  }
  function seek(t) {
    pause();
    time = t;
    render();
  }
  function tick(now) {
    const dt = Math.max(0, now - last) / 1000;
    last = now;
    // Give short handoffs and long queues comparable screen time.
    time = Math.min(
      segment.end,
      time + (dt * (segment.end - segment.start)) / (segment.waiting ? 5 : 3),
    );
    if (time >= journeys[selected].end) pause();
    else frame = requestAnimationFrame(tick);
    render();
  }
  function play() {
    if (frame) {
      pause();
      render();
      return;
    }
    if (time >= journeys[selected].end) seek(journeys[selected].start);
    last = performance.now();
    button.innerHTML = icon("pause");
    button.setAttribute("aria-label", "暂停单箱回放");
    frame = requestAnimationFrame(tick);
  }
  function switchPlan(index, t) {
    selected = index;
    const journey = journeys[index];
    segment = null;
    range.min = journey.start;
    range.max = journey.end;
    $("lot-plans").replaceChildren(
      ...plans.map((p, i) => {
        const b = document.createElement("button");
        const late = journeys[i].end > cutoff;
        b.innerHTML =
          label(p) + "<strong>" + stamp(journeys[i].end) + "</strong>";
        b.classList.toggle("late", late);
        b.setAttribute("aria-pressed", String(i === selected));
        b.onclick = () => switchPlan(i, time);
        return b;
      }),
    );
    $("lot-steps").replaceChildren(
      ...journey.steps.map((s) => {
        const b = document.createElement("button");
        b.classList.toggle("waiting", s.waiting);
        b.innerHTML =
          "<span>" +
          s.name +
          "</span><time>" +
          stamp(s.start) +
          "</time><b>" +
          (s.end - s.start) +
          " 秒</b>";
        b.onclick = () => seek(s.start);
        return b;
      }),
    );
    seek(Math.max(journey.start, Math.min(t, journey.end)));
  }
  function close() {
    if (root.hidden) return;
    pause();
    root.hidden = true;
    document.body.classList.remove("tracking");
    scene?.reserve(0);
    restore();
  }
  button.onclick = play;
  $("lot-end").onclick = () => seek(journeys[selected].end);
  $("leave").onclick = close;
  range.oninput = () => seek(Number(range.value));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && !root.hidden) pause();
  });
  return {
    close,
    play,
    delivery() {
      pause();
      return { plan: plans[selected], lot: journeys[selected].index };
    },
    resumeView() {
      render();
      scene?.view(segment.station, true);
    },
    open(candidates, idx, lot, atTime) {
      plans = candidates;
      journeys = plans.map((p) => lotJourney(p, lot));
      root.hidden = false;
      document.body.classList.add("tracking");
      $("lot-title").textContent =
        "第 " + (lot + 1) + " 箱 · " + journeys[idx].quantity + " 份";
      showQueue(plans, journeys, switchPlan);
      $("lot-reason").textContent = explain(plans, journeys);
      $("lot-panel").scrollTop = 0;
      scene?.reserve($("lot-panel").offsetWidth + 42);
      const start = journeys[idx].start;
      switchPlan(idx, atTime ?? start);
      if (atTime === undefined) play();
    },
  };
}
