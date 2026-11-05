import { test } from "node:test";
import assert from "node:assert/strict";
import { load, TAG } from "../harness.mjs";

// COMPACT_TEST_SCALE=0.1: summary point S = 0.1 * min(0.76 * 131072, 160K) ~ 9.96K; stage-1 stub at 0.7 S ~ 7K,
// min freed 2K tokens. 15 tool outputs of ~500 tokens: the oldest 5 are stubbed, the last 10 kept.
const ENV = { COMPACT_TEST_SCALE: "0.1" };
function payload(n = 15) {
  const messages = [{ role: "system", content: "sys" }, { role: "user", content: "task" }];
  for (let i = 0; i < n; i++) {
    messages.push({ role: "assistant", content: "", tool_calls: [{ id: `c${i}`, type: "function", function: { name: "read", arguments: JSON.stringify({ path: `f${i}.py` }) } }] });
    messages.push({ role: "tool", tool_call_id: `c${i}`, content: `content of f${i}\n` + "x".repeat(1650) });
  }
  return { model: "q", messages };
}

test("below the stub point nothing changes", async () => {
  const h = await load(["compaction-manager"], { env: ENV });
  h.usage = 3000;
  const p = payload();
  assert.equal(await h.payload(p), p);
});

test("stage 1: oldest outputs stubbed with a tagged note, batch persisted, same stubs on the next request", async () => {
  const h = await load(["compaction-manager"], { env: ENV });
  let cleared = 0;
  h.bus.on("context-guard:clear-cache", () => cleared++);
  h.usage = 8000;
  const out = await h.payload(payload());
  const tools = out.messages.filter((m) => m.role === "tool");
  const stubbed = tools.filter((m) => m.content.startsWith(TAG));
  assert.equal(stubbed.length, 5);
  assert.match(stubbed[0].content, /old output of read f0\.py removed/);
  assert.equal(tools.at(-1).content.startsWith("content of f14"), true, "last 10 kept");
  const batch = h.entries.filter((e) => e.customType === "compaction-manager");
  assert.equal(batch.length, 1);
  assert.deepEqual(batch[0].data.stubbed, ["t:c0", "t:c1", "t:c2", "t:c3", "t:c4"]);
  assert.equal(cleared, 1);
  // next request (one more tool output, still above the point): the same 5 stubs, nothing new (freed < min)
  const p2 = payload(16);
  const out2 = await h.payload(p2);
  assert.deepEqual(out2.messages.slice(0, out.messages.length), out.messages, "earlier messages byte-identical");
});

test("stubs survive a restart (session_start re-reads the persisted batch)", async () => {
  const h = await load(["compaction-manager"], { env: ENV });
  h.usage = 8000;
  const first = await h.payload(payload());
  const h2 = await load(["compaction-manager"], { env: ENV });
  h2.entries.push(...h.entries);
  await h2.emit("session_start", {}, h2.ctx());
  h2.usage = 3000; // below the point: only the persisted stubs apply
  assert.deepEqual(await h2.payload(payload()), first);
});
