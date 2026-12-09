import readExcel from "read-excel-file";
import {
  csvOrders,
  parseOrders,
  tableOrders,
  template,
} from "./line-orders.js";
import { simulatedOrders } from "./line-feed.js";

const $ = (id) => document.getElementById(id);
const clock = () => new Date().toLocaleTimeString("zh-CN", { hour12: false });

async function readUpload(file) {
  if (file.size > 5 * 1024 * 1024) throw Error("文件超过 5 MB，请按餐次拆分");
  const ext = file.name.split(".").pop().toLowerCase();
  if (ext === "xlsx") {
    const table = await readExcel(file).catch(() => {
      throw Error("无法读取工作簿，请使用未加密的 XLSX 文件");
    });
    return tableOrders(table);
  }
  if (ext === "csv") return csvOrders(await file.text());
  if (ext === "json") {
    let data;
    try {
      data = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
    } catch {
      throw Error("JSON 格式错误，请提供订单数组或含 orders 数组的对象");
    }
    return parseOrders(data);
  }
  throw Error("请选择 XLSX、CSV 或 JSON 文件");
}

function describeChange(before, after) {
  const prior = new Map(before.map((order) => [order.id, order.quantity]));
  for (const order of after) {
    if (!prior.has(order.id))
      return order.customer + " 新增 " + order.quantity + " 份";
    const difference = order.quantity - prior.get(order.id);
    if (difference)
      return (
        order.customer +
        " 改单 " +
        (difference > 0 ? "+" : "") +
        difference +
        " 份"
      );
    prior.delete(order.id);
  }
  const removed = before.find((order) => prior.has(order.id));
  return removed
    ? removed.customer + " 取消 " + removed.quantity + " 份"
    : "订单无变化";
}

export function createOrderSource(apply, canPull, workspace) {
  let timer,
    generation = 0,
    busy = false,
    automatic = false,
    step = 0;
  let previous = [],
    mode = "manual",
    notice = "";
  let original = null;
  let fileUrl = "";
  let uploading = false;
  const changed = label => workspace()?.save(label);
  function setOriginal(ref, file) {
    original = ref;
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    fileUrl = file ? URL.createObjectURL(file) : "";
    const link = $("source-original");
    link.hidden = !file;
    link.href = fileUrl;
    link.download = file?.name || "";
  }
  $("template").href =
    "data:text/csv;charset=utf-8," + encodeURIComponent("\uFEFF" + template);
  function render() {
    const name =
      mode === "file"
        ? "文件导入"
        : mode === "planning"
          ? "模拟接单"
          : mode === "simulation"
            ? "模拟订单"
            : "模拟数据";
    $("source-tag").lastElementChild.textContent = automatic
      ? "自动导入中"
      : "订单导入";
    $("source-tag").classList.toggle("active", automatic);
    $("origin").textContent = name;
    $("auto-import").textContent = automatic
      ? "暂停自动导入"
      : step
        ? "继续自动导入"
        : "开始自动导入";
    $("pull-order").disabled = busy;
    $("auto-import").disabled = uploading;
    $("feed-plan").hidden = mode === "manual";
    $("pulse").hidden = !notice;
    $("pulse").textContent = notice;
  }
  let progress;
  function clearTimer() {
    clearTimeout(timer);
    progress?.cancel();
  }
  function pause() {
    clearTimer();
    generation++;
    automatic = false;
    uploading = false;
    busy = false;
    render();
  }
  function manual() {
    pause();
    mode = "manual";
    setOriginal(null, null);
    previous = [];
    step = 0;
    notice = "";
    $("feed-name").textContent = "手动推演";
    $("feed-note").textContent = "模拟学校新增、修改和取消午餐订单。";
    $("pull-time").textContent = "";
    $("order-list").replaceChildren();
    $("import-error").hidden = true;
    render();
  }
  function commit(
    snapshot,
    fileName,
    sourceMode = fileName ? "file" : "simulation",
  ) {
    const { orders, demand, cancelled, settings } = snapshot;
    mode = sourceMode;
    const detail = fileName
      ? "已导入 " + orders.length + " 单 · " + demand + " 份"
      : step === 0
        ? "首批 " + orders.length + " 单 · " + demand + " 份"
        : describeChange(previous, orders);
    step = fileName ? 0 : step + 1;
    previous = orders;
    apply(demand, settings);
    $("feed-name").textContent = fileName || "模拟导入 · 第 " + step + " 批";
    $("pull-time").textContent = clock();
    notice = detail;
    $("feed-note").textContent = detail;
    if (fileName && cancelled)
      $("feed-note").textContent += "，已排除 " + cancelled + " 笔取消单";
    if (!fileName && step > 1)
      $("feed-note").textContent += " · 共 " + demand + " 份";
    drawOrders(orders);
    $("import-error").hidden = true;
    render();
  }
  function drawOrders(orders) {
    $("order-list").replaceChildren(
      ...orders.map((order) => {
        const row = document.createElement("div");
        const label = document.createElement("span");
        label.textContent =
          order.customer === order.id
            ? order.id
            : order.id + " · " + order.customer;
        const value = document.createElement("strong");
        value.textContent = order.quantity + " 份";
        row.append(label, value);
        return row;
      }),
    );
  }
  function schedule() {
    clearTimer();
    if (!automatic) return;
    const interval = Number($("interval").value) * 1000;
    timer = setTimeout(pull, interval);
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      progress = $("feed-progress").animate(
        [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }],
        interval,
      );
    }
  }
  function fail(message) {
    $("import-error").hidden = false;
    $("import-error").textContent = message;
    notice = "导入失败 · 已保留原方案";
  }
  async function pull() {
    if (busy) return;
    clearTimer();
    if (document.hidden || !canPull()) return schedule();
    busy = true;
    const version = ++generation;
    render();
    try {
      let data;
      if (
        location.protocol === "file:" ||
        import.meta.env.DEV ||
        location.hostname.endsWith(".github.io")
      )
        data = simulatedOrders(step);
      else {
        const response = await fetch("/api/line-orders?step=" + step, {
          cache: "no-store",
          signal: AbortSignal.timeout(4500),
        });
        if (!response.ok) throw Error();
        data = await response.json();
      }
      if (version !== generation || !canPull()) return;
      if (data.simulated !== true || data.step !== step) throw Error();
      const snapshot = parseOrders(data);
      setOriginal(null, null);
      commit(snapshot);
      changed("模拟导入 · 第 " + step + " 批");
    } catch {
      if (version === generation)
        fail(
          "模拟订单源暂时无法读取。" +
            (automatic ? "下轮自动重试。" : "请重新导入。"),
        );
    } finally {
      if (version === generation) {
        busy = false;
        render();
        schedule();
      }
    }
  }
  $("interval").onchange = () => {
    schedule();
    changed("调整自动导入间隔");
  };
  $("auto-import").onclick = () => {
    if (automatic) {
      pause();
      changed("暂停自动导入");
      return;
    }
    automatic = true;
    changed("开始自动导入");
    pull();
  };
  $("pull-order").onclick = pull;
  $("pick-orders").onclick = () => $("upload").click();
  $("upload").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = "";
    const wasAutomatic = automatic;
    pause();
    if (wasAutomatic) changed("上传订单前暂停自动导入");
    const version = generation;
    busy = uploading = true;
    render();
    try {
      const snapshot = await readUpload(file);
      if (version !== generation) return;
      if (!canPull()) throw Error("请在当前演示结束后重新导入文件");
      let ref;
      try {
        ref = await workspace().store.putFile(file);
      } catch {
        ref = null;
      }
      if (version !== generation) return;
      if (!canPull()) throw Error("请在当前演示结束后重新导入文件");
      setOriginal(ref, file);
      commit(snapshot, file.name);
      if (!ref) {
        $("import-error").textContent = "原件未保存，当前订单仅供本页推演。可重新选择文件再试。";
        $("import-error").hidden = false;
      }
      changed("导入订单 · " + file.name);
    } catch (err) {
      if (version === generation) fail(err.message);
    } finally {
      if (version === generation) {
        busy = uploading = false;
        render();
      }
    }
  };
  render();
  return {
    manual,
    snapshot() {
      if (fileUrl && !original) return null;
      return {
        mode, step, automatic, notice, orders: previous, original,
        interval: $("interval").value, name: $("feed-name").textContent,
        note: $("feed-note").textContent, at: $("pull-time").textContent,
      };
    },
    async restore(saved) {
      pause();
      let file = null;
      if (saved.original) {
        try {
          file = await workspace().store.getFile(saved.original);
        } catch {
          $("import-error").textContent = "订单原件读取失败，已恢复上次核对的订单明细。";
        }
      }
      setOriginal(saved.original, file);
      mode = saved.mode;
      step = saved.step;
      previous = saved.orders;
      notice = saved.notice;
      automatic = saved.automatic;
      $("interval").value = saved.interval;
      $("feed-name").textContent = saved.name;
      $("pull-time").textContent = saved.at;
      $("feed-note").textContent = saved.note;
      $("import-error").hidden = !saved.original || Boolean(file);
      drawOrders(previous);
      render();
      schedule();
    },
    accept(orders, settings) {
      pause();
      commit(
        {
          orders,
          settings,
          demand: orders.reduce((sum, o) => sum + o.quantity, 0),
        },
        "班前接单方案",
        "planning",
      );
      $("feed-note").textContent = "模拟接单 · 保留原有订单并追加一单";
      render();
      changed("采用班前接单方案");
    },
    get orders() {
      return previous;
    },
    get feedControl() {
      return automatic ? "暂停导入" : step ? "继续导入" : "";
    },
    get label() {
      if (mode === "planning") return "模拟接单";
      return mode === "file"
        ? "文件订单"
        : automatic
          ? "模拟自动导入"
          : mode === "simulation"
            ? "模拟订单"
            : "模拟分单";
    },
    get custom() {
      return mode !== "manual" || automatic;
    },
  };
}
