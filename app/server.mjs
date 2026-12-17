import { handleWorkspace } from "./backend/local.mjs";
import http from "node:http";
import { simulatedOrders } from "./src/line-feed.js";
import { readFile } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { trace, evidence, simulate } from "./src/engine.js";
import { normalize } from "./src/scenario.js";
const base = fileURLToPath(new URL(".", import.meta.url)),
  root = resolve(base, "dist");
const data = async (name) =>
  JSON.parse(await readFile(resolve(base, "data", name + ".json"), "utf8"));
const [db, config] = await Promise.all([data("business"), data("simulation")]);
const model = process.env.MODEL_NAME,
  key = process.env.MODEL_API_KEY,
  url = (process.env.MODEL_BASE_URL || "https://api.openai.com/v1").replace(
    /\/$/,
    "",
  );
const online = Boolean(key && model);
const floorModel = process.env.FLOOR_MODEL;
const reviewRoutes = {
  数量来源: "basis",
  单据匹配: "match",
  岗位跟进: "next",
  题外问题: "other",
};
async function classifyQuestion(
  question,
  modelName,
  routes,
  description,
  examples,
) {
  if (!modelName) throw Error("未配置本机证据问答");
  if (typeof question !== "string" || !question.trim() || question.length > 500)
    throw Error("请输入 1–500 字的问题");
  const res = await fetch("http://127.0.0.1:11434/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(24000),
    body: JSON.stringify({
      model: modelName,
      stream: false,
      options: { temperature: 0, num_predict: 36 },
      format: {
        type: "object",
        properties: {
          topic: { type: "string", enum: Object.keys(routes) },
        },
        required: ["topic"],
      },
      messages: [
        {
          role: "system",
          content: description,
        },
        ...examples.flatMap(([q, topic]) => [
          { role: "user", content: q },
          { role: "assistant", content: JSON.stringify({ topic }) },
        ]),
        { role: "user", content: question },
      ],
    }),
  });
  if (!res.ok) throw Error("本机模型暂不可用");
  const payload = await res.json(),
    topic = JSON.parse(payload.message.content).topic;
  return { topic: routes[topic] ?? "other" };
}
function reviewFloor(question) {
  return classifyQuestion(
    question,
    floorModel,
    reviewRoutes,
    "选择最贴近员工提问的一类。数量来源：账面、实点为什么不一致。单据匹配：能否用某张回单、本站是否有证明。岗位跟进：谁去办、之后怎么处理。题外问题：和工作无关。只返回类别。",
    [
      ["电脑上的件数从哪里来的？", "数量来源"],
      ["别的学校也盖章了，这个凭据算吗？", "单据匹配"],
      ["该让哪一岗来接手？", "岗位跟进"],
      ["今天体育比赛谁赢了？", "题外问题"],
    ],
  );
}
const lineModel = process.env.LINE_MODEL;
async function readIncident(question, previous) {
  if (
    !lineModel ||
    typeof question !== "string" ||
    !question.trim() ||
    question.length > 500
  )
    throw Error("请检查调度问题和本机模型配置");
  const count = { type: "integer", minimum: 0 };
  const properties = {
    add: count,
    absent: count,
    cars: count,
    machines: count,
    delay: count,
    budget: count,
    helpers: count,
    reserve: count,
    goal: { type: "string", enum: ["准点", "速度", "成本"] },
  };
  const state = {};
  for (const field of [
    "demand",
    "absent",
    "cars",
    "machines",
    "delay",
    "deadline",
    "budget",
    "helpers",
    "reserve",
  ]) {
    if (Number.isInteger(previous?.[field])) state[field] = previous[field];
  }
  const response = await fetch("http://127.0.0.1:11434/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(9000),
    body: JSON.stringify({
      model: lineModel,
      stream: false,
      options: { temperature: 0, num_predict: 150 },
      format: {
        type: "object",
        properties,
        required: Object.keys(properties),
        additionalProperties: false,
      },
      messages: [
        {
          role: "system",
          content:
            "提取午餐突发事件。add 是追加份数，absent 是缺勤人数，cars 是停运车辆数，machines 是停用打包台数，delay 是配送延误分钟，budget 是增支预算，helpers 是额外增派的人数，reserve 是额外增派的车辆数。只提取本轮变更。没提到的数字填0。goal 为准点、速度或成本，默认准点。",
        },
        {
          role: "user",
          content: "多做200份，1个人没来，2台打包机坏了，尽量省钱",
        },
        {
          role: "assistant",
          content:
            '{"add":200,"absent":1,"cars":0,"machines":2,"delay":0,"budget":0,"helpers":0,"reserve":0,"goal":"成本"}',
        },
        {
          role: "user",
          content: "3人请假，1辆车趴窝了，送餐延误15分钟，还能按时吗？",
        },
        {
          role: "assistant",
          content:
            '{"add":0,"absent":3,"cars":1,"machines":0,"delay":15,"budget":0,"helpers":0,"reserve":0,"goal":"准点"}',
        },
        {
          role: "user",
          content: "如果能再借1辆车，2人过来帮忙，最多花500元呢？",
        },
        {
          role: "assistant",
          content:
            '{"add":0,"absent":0,"cars":0,"machines":0,"delay":0,"budget":500,"helpers":2,"reserve":1,"goal":"准点"}',
        },
        ...(Object.keys(state).length
          ? [
              {
                role: "system",
                content:
                  "上一轮参数仅供理解指代，未提到的数字填0。" +
                  JSON.stringify(state),
              },
            ]
          : []),
        { role: "user", content: question },
      ],
    }),
  });
  if (!response.ok) throw Error("本机模型暂不可用");
  return JSON.parse((await response.json()).message.content);
}
function reviewLine(question) {
  return classifyQuestion(
    question,
    lineModel,
    {
      瓶颈: "queue",
      加开时间: "opening",
      增支费用: "cost",
      履约: "deadline",
      无关: "other",
    },
    "按用户问题选择一个类别。瓶颈指工位积压与排队原因，加开时间指何时增加设备，增支费用指价格和成本，履约指交期和产量，其他返回无关。",
    [
      ["哪个工序拖慢了速度？", "瓶颈"],
      ["几点需要加人？", "加开时间"],
      ["多花多少钱？", "增支费用"],
      ["午饭前能做完吗？", "履约"],
      ["明天什么天气？", "无关"],
    ],
  );
}
const fields = {
  batch: { type: "string", enum: Object.keys(db.batches) },
  priority: { type: "string", enum: Object.keys(db.sites) },
  deadline: { type: "string", description: "优先点供餐截止时间 HH:MM" },
  dispatch: { type: "string", description: "指定发车 HH:MM" },
  delay: { type: "integer", description: "备用车晚到分钟数" },
  capacity: { type: "integer", description: "单车容量（份）" },
  backup: { type: "boolean", description: "是否启用备用车辆" },
};
const fn = (name, description, properties, required = []) => ({
  type: "function",
  function: {
    name,
    description,
    parameters: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
  },
});
const toolDefs = [
  fn("trace_batch", "沿记录父子关系追溯批次波及范围", { batch: fields.batch }, [
    "batch",
  ]),
  fn(
    "query_evidence",
    "查询指定点位的加工、出库、签收证据",
    { batch: fields.batch, site: fields.priority },
    ["batch"],
  ),
  fn("simulate_plans", "更新调度条件并计算两种补供方案", fields),
];
async function dispatch(body) {
  if (!online) throw Error("未连接在线模型");
  if (
    typeof body.text !== "string" ||
    !body.text.trim() ||
    body.text.length > 2000
  )
    throw Error("请输入 1–2000 字的调度问题");
  let state = normalize(db, config, config.defaults, body.state || {}),
    focus = null;
  const messages = [
    {
      role: "system",
      content:
        "你是永联央厨模拟演示调度员。理解中文口语并提取批次、优先点、截止时间、延迟、容量等。依据问题自主选用工具，范围和原因用追溯及证据，供餐可行性务必运行模拟。时间、数量、费用只引用工具结果。判断午餐能否赶上要用stops的serve和ontime，明确到点、交接、可供餐三个节点，指出首要约束。不同方案的库存和车辆独立。签收缺失须写待核查。给出80字以内中文答复。点位键名 " +
        JSON.stringify(db.sites) +
        "。当前参数 " +
        JSON.stringify(state),
    },
    { role: "user", content: body.text },
  ];
  const calls = [];
  for (let i = 0; i < 6; i++) {
    const res = await fetch(url + "/chat/completions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages,
        tools: toolDefs,
        tool_choice: i === 0 ? "required" : "auto",
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) throw Error("模型服务返回 HTTP " + res.status);
    const msg = (await res.json()).choices?.[0]?.message;
    if (!msg) throw Error("模型回复为空");
    if (!msg.tool_calls?.length) {
      if (!calls.length) throw Error("模型没有返回业务工具结果");
      return { params: state, answer: String(msg.content || ""), calls, focus };
    }
    messages.push(msg);
    for (const call of msg.tool_calls) {
      let result;
      try {
        const a = JSON.parse(call.function.arguments);
        switch (call.function.name) {
          case "trace_batch":
            state = normalize(db, config, state, { batch: a.batch });
            result = trace(db, state.batch);
            break;
          case "query_evidence":
            state = normalize(db, config, state, { batch: a.batch });
            if (a.site && !db.sites[a.site]) throw Error("未知供餐点");
            result = {
              records: evidence(db, state.batch, a.site),
              sites: trace(db, state.batch).sites,
            };
            focus = a.site || null;
            break;
          case "simulate_plans":
            state = normalize(db, config, state, a);
            result = simulate(db, config, state);
            break;
          default:
            throw Error("未知工具");
        }
        calls.push(call.function.name);
      } catch (e) {
        result = { error: e.message };
      }
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify(result),
      });
    }
  }
  throw Error("模型在工具调用轮数内未完成研判");
}
const mime = {
  ".html": "text/html;charset=utf-8",
  ".js": "text/javascript;charset=utf-8",
  ".css": "text/css;charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};
function json(res, status, obj) {
  res.writeHead(status, {
    "Content-Type": "application/json;charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(obj));
}
http
  .createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(
        new URL(req.url, "http://localhost").pathname,
      );
      if (path.startsWith("/api/workspaces/")) return await handleWorkspace(req, res);
      if (path === "/api/line-orders" && req.method === "GET") {
        const step = Number(
          new URL(req.url, "http://localhost").searchParams.get("step"),
        );
        if (!Number.isSafeInteger(step) || step < 0)
          return json(res, 400, { error: "无效的模拟批次" });
        return json(res, 200, simulatedOrders(step));
      }
      if (path === "/api/status")
        return json(res, 200, {
          online,
          model: online ? model : null,
          floorModel: floorModel || null,
          lineModel: lineModel || null,
        });
      if (
        [
          "/api/dispatch",
          "/api/floor-review",
          "/api/line-review",
          "/api/line-incident",
        ].includes(path) &&
        req.method === "POST"
      ) {
        if (
          req.headers.origin &&
          new URL(req.headers.origin).host !== req.headers.host
        )
          return json(res, 403, { error: "仅接受本地页面请求" });
        let raw = "";
        for await (const buf of req) {
          raw += buf;
          if (raw.length > 12000) return json(res, 413, { error: "指令过长" });
        }
        try {
          const body = JSON.parse(raw);
          if (path === "/api/line-incident")
            return json(
              res,
              200,
              await readIncident(body.question, body.previous),
            );
          if (path === "/api/line-review")
            return json(res, 200, await reviewLine(body.question));
          if (path === "/api/floor-review")
            return json(res, 200, await reviewFloor(body.question));
          return json(res, 200, await dispatch(body));
        } catch (e) {
          return json(res, 400, { error: e.message });
        }
      }
      const file = resolve(root, "." + (path === "/" ? "/index.html" : path));
      if (!file.startsWith(root + sep) || req.method !== "GET") {
        res.writeHead(404);
        return res.end();
      }
      // The one-click release carries its own pages. A previous development build can be stale.
      const packaged = process.env.YL_PACKAGED_PAGES === "1" && /^\/(?:index|rice|floor|lab|line|show|workday)\.html$/.test(path);
      const bytes = await readFile(packaged ? resolve(base, "..", path.slice(1)) : file);
      res.writeHead(200, {
        "Content-Type": mime[extname(file)] || "application/octet-stream",
        "Cache-Control": "no-cache",
      });
      res.end(bytes);
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  })
  .listen(Number(process.env.PORT || 4186), "127.0.0.1", function () {
    console.log("永联央厨沙盘 http://127.0.0.1:" + this.address().port);
  });
