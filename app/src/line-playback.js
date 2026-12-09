import { icon } from "./icons.js";
import { at } from "./line-engine.js";
import { fmt, minute, cash } from "./line-dashboard.js";
import { zones } from "./line-business.js";
import { dockState, positionAt, signedAt } from "./line-delivery.js";
import { routeMap } from "./line-route-map.js";
import { impactOf, delayScenario } from "./line-strategy.js";

const $ = (id) => document.getElementById(id);
const supplied = (c, t) =>
  c.detail.delivery.trips
    .flatMap((trip) => trip.stops)
    .reduce((n, s) => n + (s.serve * 60 <= t ? s.quantity : 0), 0);

function chapters(ctx, v, result, c) {
  const ref = result.reference;
  const diff = impactOf(ref, c, v.days);
  const finish = Math.max(ref.last, c.last) * 60;
  const finalTrip = c.detail.delivery.trips.find((t) =>
    t.stops.some((s) => s.serve === c.last),
  );
  return [
    {
      end: 5,
      from: 0,
      to: v.now,
      kicker: "正常生产",
      title: `${fmt(ctx.plan.demand)} 份午餐正在生产`,
      note: "模拟午餐订单 · 12:00 前供完",
    },
    {
      end: 10,
      from: v.now,
      to: v.now + 120,
      kicker: "突发事件",
      title: "临时加单 200 份",
      note: "2 人请假，1 台打包机停机，1 辆车停运",
    },
    {
      end: 16,
      from: v.now + 120,
      to: 2100,
      kicker: "预算反推",
      title: `${result.reverse.full} 组方案可在预算内供齐`,
      note: `增支上限 ${cash(v.budget)} · 最低增支 ${cash(result.reverse.need)}`,
    },
    {
      end: 24,
      from: 2100,
      to: 3900,
      kicker: "同步对比",
      title: `增派 ${Math.max(0, c.people - result.staff)} 人、${Math.max(0, c.vehicles - result.vehicles)} 辆车`,
      note: "同一时刻对比原排班与抗延误方案",
    },
    {
      end: 36,
      trip: finalTrip,
      from: 3900,
      to: c.last * 60,
      kicker: "恢复供餐",
      title: `预计 ${minute(c.last)} 全部供完`,
      note: `每趟再晚发 10 分钟，仍能按时供应 ${fmt(c.stress)} 份`,
    },
    {
      end: 42,
      from: c.last * 60,
      to: finish,
      kicker: "效益复盘",
      title: `按时多供 ${fmt(diff.extra)} 份`,
      note: `本次增支 ${cash(-diff.saving)} · 末站提前 ${diff.minutes} 分钟供完`,
    },
  ];
}

export function createPlayback(scene, onReturn) {
  const replay = $("inc-replay"),
    slider = $("inc-scrub"),
    toggle = $("inc-toggle");
  const stage = $("inc-stage"),
    versus = $("inc-versus"),
    map = $("inc-map"),
    drawMap = routeMap(map);
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const navigation = $("chapters");
  const deltaLabel = $("inc-delta");
  let frame,
    t,
    until,
    previous,
    playing,
    focus,
    dual,
    ctx,
    result,
    v,
    c,
    story,
    elapsed,
    chapter;
  function running(active) {
    playing = active;
    toggle.innerHTML = icon(active ? "pause" : "play");
    toggle.setAttribute("aria-label", active ? "暂停回放" : "继续回放");
  }
  function setupNavigation() {
    navigation.hidden = !story;
    navigation.replaceChildren();
    story?.forEach((step, i) => {
      const button = document.createElement("button");
      button.textContent = step.kicker;
      button.onclick = () => {
        elapsed = i ? story[i - 1].end : 0;
        previous = performance.now();
        showFrame();
      };
      navigation.append(button);
    });
  }
  function showFrame() {
    const ref = result.reference;
    let display = c;
    let delivery;
    if (story) {
      const i = story.findIndex(
        (step, index) => elapsed < step.end || index === story.length - 1,
      );
      const step = story[i];
      const start = i ? story[i - 1].end : 0;
      t =
        step.from +
        ((step.to - step.from) * (elapsed - start)) / (step.end - start);
      delivery = step.trip;
      if (delivery) {
        // Allow the load and the departure to be seen before following the route.
        const cut = (delivery.depart + 1) * 60;
        const progress = elapsed - start;
        t =
          progress < 5
            ? step.from + ((cut - step.from) * progress) / 5
            : cut + ((step.to - cut) * (progress - 5)) / (step.end - start - 5);
      }
      dual = i === 3;
      if (i === 0) display = ctx.normal;
      else if (i === 1) display = ref;
      if (chapter !== i) {
        chapter = i;
        navigation
          .querySelector("[aria-current]")
          ?.removeAttribute("aria-current");
        navigation.children[i].setAttribute("aria-current", "step");
        stage.classList.toggle("disruption", i === 1);
        stage.children[0].textContent = step.kicker;
        stage.children[1].textContent = step.title;
        stage.children[2].textContent = step.note;
        if (!reducedMotion.matches && !dual) {
          stage.animate(
            [
              { opacity: 0, transform: "translateY(10px)" },
              { opacity: 1, transform: "translateY(0)" },
            ],
            { duration: 320, easing: "ease-out" },
          );
        }
        $("inc-track").textContent =
          `比赛路演 · ${i + 1} / ${story.length} · ${step.kicker}`;
      }
    }
    const plan = display.plan;
    const rows = at(plan, t);
    const trips = display.detail.delivery.trips;
    const now = t / 60;
    const loading =
      delivery ??
      trips.find((trip) => trip.readyMinute <= now && now < trip.depart + 1);
    const dock = loading ? dockState(loading, now) : null;
    const enRoute = Boolean(delivery && dock.exit >= 1);
    replay.classList.toggle("inc-road", enRoute);
    if (delivery) {
      const stop = delivery.stops.at(-1);
      const received = now >= signedAt(stop);
      stage.children[0].textContent =
        delivery.vehicle + " · 第 " + delivery.number + " 趟";
      stage.children[1].textContent = enRoute
        ? received
          ? zones[stop.zone] + "已签收 " + fmt(stop.quantity) + " 份"
          : zones[stop.zone] + " · " + minute(stop.arrival) + " 到站"
        : now >= delivery.depart
          ? "车辆驶离央厨"
          : "装车 " + dock.loaded + " / " + dock.count + " 保温箱";
      stage.children[2].textContent = enRoute
        ? received
          ? "预计 " + minute(stop.serve) + " 供餐"
          : positionAt(delivery, now).phase +
            " · " +
            fmt(delivery.quantity) +
            " 份"
        : minute(delivery.depart) + " 发车 · " + fmt(delivery.quantity) + " 份";
    }
    let view = -1;
    if (delivery) view = 4;
    else if (!dual && story && (chapter === 1 || chapter === 2)) view = 2;
    else if (
      !dual &&
      !story &&
      t > plan.finish * 0.28 &&
      t < plan.finish * 0.87
    )
      view = c.peak.count ? c.peak.index : 2;
    const pair = dual
      ? [
          { plan: ref.plan, rows: at(ref.plan, t), t },
          { plan, rows, t },
        ]
      : null;
    document.body.classList.toggle("inc-dual", dual);
    versus.hidden = !dual;
    deltaLabel.hidden = !dual;
    map.hidden = dual;
    if (!enRoute || view !== focus)
      scene.update(
        rows,
        t,
        plan,
        playing && !enRoute,
        pair,
        null,
        dual ? null : dock,
      );
    if (view !== focus) {
      scene.view(view);
      focus = view;
    }
    if (dual) {
      const gap = rows[3].done - pair[0].rows[3].done;
      const advance = ref.last - c.last;
      const output =
        gap === 0
          ? "出库进度相同"
          : `所选方案${gap > 0 ? "多" : "少"}出库 ${fmt(Math.abs(gap))} 份`;
      const finish =
        advance === 0
          ? "预计同时供完"
          : `末站预计${advance > 0 ? "提前" : "推迟"} ${Math.abs(advance)} 分钟`;
      deltaLabel.textContent = `${output}　·　${finish}`;
      pair.forEach((side, i) => {
        const option = i ? c : ref;
        const card = versus.children[i];
        card.innerHTML = `<b>${i ? "所选方案" : "原排班"}</b><strong>已出库 ${fmt(side.rows[3].done)} 份</strong>
        <span>打包积压 ${fmt(side.rows[2].queue)} 份 · 已供 ${fmt(supplied(option, t))} 份</span>
        <small>预计 ${minute(option.last)} 供完 · ${cash(option.cost)}</small>`;
      });
    } else drawMap(display, t, v.deadline, enRoute ? delivery : null);
    const sent = trips.filter((trip) => trip.depart * 60 <= t).length;
    const next = trips
      .flatMap((trip) => trip.stops)
      .filter((stop) => stop.serve * 60 > t)
      .sort((a, b) => a.serve - b.serve)[0];
    $("inc-time").textContent = minute(Math.floor(t / 60));
    $("inc-phase").textContent =
      !story && t >= until
        ? `回放完成 · 按时供餐 ${fmt(c.served)} 份`
        : t < plan.finish
          ? `已出库 ${fmt(rows[3].done)} / ${fmt(plan.demand)} 份`
          : `已发车 ${sent} / ${trips.length} 趟${next ? " · " + minute(next.serve) + " " + zones[next.zone] + "供餐" : ""}`;
    $("inc-progress").textContent =
      `${rows[2].queue ? "打包排队 " + fmt(rows[2].queue) + " 份　" : ""}已供 ${fmt(supplied(display, t))} 份　·　${minute(v.deadline)} 截止`;
    $("inc-next").disabled = t < v.now || plan.demand >= 5000 || t >= 86400;
    slider.value = story ? elapsed * 100 : t;
    slider.style.setProperty(
      "--pct",
      (100 * Number(slider.value)) / Number(slider.max) + "%",
    );
  }
  function leave(insert = false) {
    cancelAnimationFrame(frame);
    replay.hidden = true;
    replay.classList.remove("inc-road");
    document.querySelector("main").inert = false;
    document.body.classList.remove("responding", "inc-dual", "inc-story");
    onReturn({ insert, time: Math.floor(t), competition: Boolean(story) });
  }
  function tick(now) {
    const delta = Math.max(0, Math.min(500, now - previous));
    previous = now;
    if (playing && !document.hidden) {
      if (story) {
        elapsed = Math.min(story.at(-1).end, elapsed + delta / 1000);
        if (elapsed >= story.at(-1).end) return leave();
      } else {
        t = Math.min(until, t + (delta * until) / 20000);
        if (t >= until) running(false);
      }
      showFrame();
    }
    frame = requestAnimationFrame(tick);
  }
  slider.oninput = () => {
    running(false);
    if (story) elapsed = Number(slider.value) / 100;
    else t = Number(slider.value);
    showFrame();
  };
  toggle.onclick = () => {
    if (!story && t >= until) t = 0;
    running(!playing);
    showFrame();
  };
  $("inc-return").onclick = () => leave();
  $("inc-next").onclick = () => leave(true);
  $("inc-switch").onclick = () => {
    dual = !dual;
    focus = null;
    $("inc-switch").lastElementChild.textContent = dual
      ? "配送地图"
      : "双屏对决";
    showFrame();
  };
  return function start(
    context,
    values,
    solution,
    index,
    compare,
    competition,
    slip = 0,
  ) {
    const delayed = (choice) =>
      delayScenario(choice, values.deadline, solution.locked, slip);
    ctx = context;
    v = values;
    result = { ...solution, reference: delayed(solution.reference) };
    c = delayed(solution.choices[index]);
    dual = compare;
    story = competition ? chapters(ctx, v, result, c) : null;
    setupNavigation();
    stage.hidden = !story;
    chapter = -1;
    elapsed = 0;
    document.body.classList.add("responding");
    document.body.classList.toggle("inc-story", competition);
    document.querySelector("main").inert = true;
    replay.hidden = false;
    $("inc-next").hidden =
      competition ||
      slip > 0 ||
      Boolean(v.batch) ||
      Boolean(result.supply.count);
    $("inc-switch").hidden = competition || !result.reference.valid;
    $("inc-switch").lastElementChild.textContent = dual
      ? "配送地图"
      : "双屏对决";
    $("inc-track").textContent =
      `${slip ? "每趟晚发 " + slip + " 分钟" : "应急模拟"} · ${c.people} 人 · ${c.vehicles} 辆车${v.machines ? " · 停机 " + v.machines + " 台" : ""}`;
    until = Math.max(
      c.plan.finish,
      c.last * 60,
      result.reference.valid ? result.reference.last * 60 : 0,
      v.now,
    );
    slider.max = story ? story.at(-1).end * 100 : until;
    focus = null;
    t = v.now || 0;
    previous = performance.now();
    running(true);
    showFrame();
    frame = requestAnimationFrame(tick);
    $("inc-return").focus();
  };
}
