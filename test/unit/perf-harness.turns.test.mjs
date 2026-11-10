import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "../harness.mjs";

const reply = (over = {}) => ({ role: "assistant", stopReason: "toolUse", durationMs: 4200,
  usage: { input: 900, cacheRead: 30000, output: 600 },
  content: [{ type: "thinking", thinking: "t".repeat(660) }, { type: "toolCall", name: "read", arguments: { path: "a.py" } },
            { type: "toolCall", name: "write", arguments: { path: "b.py", content: "x".repeat(5000) } }], ...over });

test("one turn log with sizes, timing, tool time and the biggest argument; nothing is modified", async () => {
  const h = await load(["perf-harness/turns"]);
  await h.emit("turn_start");
  const p = { messages: [] };
  assert.equal(await h.payload(p), p);
  await h.emit("provider_stream_event", { data: { choices: [{ delta: { role: "assistant" } }] } });   // no token yet
  await h.emit("provider_stream_event", { data: { choices: [{ delta: { reasoning_content: "hm" } }] } });
  await h.emit("tool_execution_end", { toolName: "read", durationMs: 12 });
  await h.emit("tool_execution_end", { toolName: "write", durationMs: 30 });
  const r = await h.turnEnd({ message: reply(), outcome: "completed", toolResults: [{}, {}] });
  assert.deepEqual(r, { entries: [], continue: false });
  const [t] = h.logsOf("perf-harness", "turn");
  assert.equal(t.in, 900); assert.equal(t.cached, 30000); assert.equal(t.out, 600); assert.equal(t.think, 200);
  assert.equal(t.ms, 4200); assert.equal(t.calls, 2); assert.equal(t.toolMs, 42); assert.equal(t.stop, "toolUse");
  assert.ok(t.first >= 0 && t.first < 1000); assert.ok(t.maxArg > 5000);
  assert.equal(t.outcome, undefined);
});

test("no streamed token: first is absent; usage.reasoning wins over the estimate; tool time resets per turn", async () => {
  const h = await load(["perf-harness/turns"]);
  await h.emit("turn_start"); await h.payload({ messages: [] });
  await h.emit("tool_execution_end", { durationMs: 99 });
  await h.turnEnd({ message: reply({ usage: { input: 1, cacheRead: 2, output: 3, reasoning: 77 } }), outcome: "aborted", toolResults: [] });
  await h.emit("turn_start");
  await h.turnEnd({ message: reply(), outcome: "completed", toolResults: [] });
  const [a, b] = h.logsOf("perf-harness", "turn");
  assert.equal(a.first, undefined); assert.equal(a.think, 77); assert.equal(a.outcome, "aborted"); assert.equal(a.toolMs, 99);
  assert.equal(b.toolMs, 0);
});
