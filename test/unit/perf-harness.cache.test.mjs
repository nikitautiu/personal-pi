import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "../harness.mjs";

const req = (n, sys = "sys", tools = [{ name: "read" }]) => ({ model: "q", tools,
  messages: [{ role: "system", content: sys }, ...Array.from({ length: n }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `m${i}` }))] });

test("append-only requests: nothing logged; the payload is never modified", async () => {
  const h = await load(["perf-harness/cache"]);
  for (const n of [1, 3, 5]) { const p = req(n); assert.equal(await h.payload(p), p); }
  assert.equal(h.logsOf("perf-harness").length, 0);
});

test("an earlier message changed -> cache-break with the index; unexpected unless context was dropped", async () => {
  const h = await load(["perf-harness/cache"]);
  await h.payload(req(5));
  const p = req(7); p.messages[2] = { role: "assistant", content: "changed" };
  await h.payload(p);
  const [b] = h.logsOf("perf-harness", "cache-break");
  assert.equal(b.index, 2); assert.equal(b.of, 6); assert.equal(b.expected, false);
  h.bus.emit("harness:context-lost", { paths: ["x"] });
  const q = req(9); q.messages[3] = { role: "user", content: "stubbed" };
  await h.payload(q);
  assert.equal(h.logsOf("perf-harness", "cache-break")[1].expected, true);
});

test("system prompt or tool list change is logged as such", async () => {
  const h = await load(["perf-harness/cache"]);
  await h.payload(req(3));
  await h.payload(req(5, "sys v2"));
  await h.payload(req(7, "sys v2", [{ name: "read" }, { name: "zoom_image" }]));
  const b = h.logsOf("perf-harness", "cache-break");
  assert.equal(b[0].system, true); assert.equal(b[0].index, 0);
  assert.equal(b[1].tools, true);
});
