import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";

test(
  "模型协议联调：模型选择工具，服务端返回真实追溯与重算结果",
  { timeout: 15000 },
  async () => {
    const interactions = [];
    const adapter = http.createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      interactions.push(body);
      const tools = body.messages.filter((m) => m.role === "tool");
      const make = (id, name, args) => ({
        id,
        type: "function",
        function: { name, arguments: JSON.stringify(args) },
      });
      const msg =
        tools.length === 0
          ? {
              role: "assistant",
              content: null,
              tool_calls: [
                make("t1", "trace_batch", { batch: "A17" }),
                make("t2", "query_evidence", { batch: "A17", site: "school" }),
                make("t3", "simulate_plans", {
                  batch: "A17",
                  priority: "school",
                  deadline: "11:30",
                  delay: 33,
                }),
              ],
            }
          : {
              role: "assistant",
              content:
                "备用车延迟 33 分钟后，学校 A 预计 11:31 到达，11:41 可供餐，超过截止时间 11 分钟。",
            };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: msg }] }));
    });
    adapter.listen(0, "127.0.0.1");
    await once(adapter, "listening");
    const probe = http.createServer();
    probe.listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise((r) => probe.close(r));
    const child = spawn(process.execPath, ["server.mjs"], {
      env: {
        ...process.env,
        PORT: String(port),
        MODEL_NAME: "protocol-fixture",
        MODEL_API_KEY: "local-test",
        MODEL_BASE_URL: "http://127.0.0.1:" + adapter.address().port + "/v1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    try {
      await once(child.stdout, "data");
      const url = "http://127.0.0.1:" + port;
      assert.equal(
        (await (await fetch(url + "/api/status")).json()).online,
        true,
      );
      const response = await fetch(url + "/api/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "把备用车的延误改成半小时再加三分钟，学校还来得及吗？",
        }),
      });
      const answer = await response.json();
      assert.equal(response.status, 200);
      assert.deepEqual(answer.calls, [
        "trace_batch",
        "query_evidence",
        "simulate_plans",
      ]);
      assert.equal(answer.params.delay, 33);
      assert.equal(answer.focus, "school");
      const actual = interactions[1].messages
        .filter((m) => m.role === "tool")
        .map((m) => JSON.parse(m.content));
      assert.equal(actual[0].total, 720);
      assert.deepEqual(
        actual[1].records.map((r) => r.id),
        ["IN-A17", "PR-017", "OUT-171", "RC-171"],
      );
      assert.equal(actual[2][1].arrival, "11:31");
      assert.equal(actual[2][1].stops[0].ontime, 0);
    } finally {
      const closed = once(child, "close");
      child.kill();
      await closed;
      adapter.closeAllConnections();
      await new Promise((r) => adapter.close(r));
    }
  },
);
