import { test } from "node:test";
import assert from "node:assert/strict";
import { load, TAG } from "../harness.mjs";

// COMPACT_TEST_SCALE=0.1: summary point S = 0.1 * (131072 - 32768) ~ 9.8K; stage-1 stub at 0.7 S ~ 6.9K,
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
  const h = await load(["compaction-harness"], { env: ENV });
  h.usage = 3000;
  const p = payload();
  assert.equal(await h.payload(p), p);
});

test("stage 1: oldest outputs stubbed with a tagged note, batch persisted, same stubs on the next request", async () => {
  const h = await load(["compaction-harness"], { env: ENV });
  let lostEvents = 0;
  h.bus.on("harness:context-lost", () => lostEvents++);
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
  assert.equal(lostEvents, 1);
  // next request (one more tool output, still above the point): the same 5 stubs, nothing new (freed < min)
  const p2 = payload(16);
  const out2 = await h.payload(p2);
  assert.deepEqual(out2.messages.slice(0, out.messages.length), out.messages, "earlier messages byte-identical");
});

test("stubs survive a restart (session_start re-reads the persisted batch)", async () => {
  const h = await load(["compaction-harness"], { env: ENV });
  h.usage = 8000;
  const first = await h.payload(payload());
  const h2 = await load(["compaction-harness"], { env: ENV });
  h2.entries.push(...h.entries);
  await h2.emit("session_start", {}, h2.ctx());
  h2.usage = 3000; // below the point: only the persisted stubs apply
  assert.deepEqual(await h2.payload(payload()), first);
});

test("regression: idle pre-warm body == the live payload (stubs + harness-guard tags), so the cache is warm", async () => {
  const h = await load(["thinking-harness/budget", "compaction-harness", "tags-harness"], { env: { ...ENV, COMPACT_IDLE_MS: "1" } });
  const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cm-home-"));   // apiKey() must not read the real key file
  const sent = [];
  const realFetch = globalThis.fetch, realHome = process.env.HOME;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/v1/status")) return { json: async () => ({ jobs: [] }) };
    sent.push(JSON.parse(init.body)); return { text: async () => "{}" };
  };
  process.env.HOME = home;
  try {
    const p = payload();
    p.messages.push({ role: "user", content: "loop-guard: you have called the same tool" });
    h.usage = 5000;                       // between the idle-stub point (~5K) and the live stub point (~7K)
    const ctx = h.ctx();
    await h.payload(p, ctx);              // live request: no stubs yet
    await h.emit("agent_settled", {}, ctx);
    for (let i = 0; i < 50 && !sent.length; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(sent.length, 1, "pre-warm sent");
    const live = await h.payload(p, ctx);  // next live request with the same history
    assert.ok(live.messages.some((m) => typeof m.content === "string" && m.content.startsWith(TAG + " old output")), "stubbed");
    assert.deepEqual(sent[0].messages, live.messages);
  } finally { globalThis.fetch = realFetch; process.env.HOME = realHome; }
});

test("regression: a stub batch announces the lost paths; compaction announces 'all'; stub text says read-only", async () => {
  const h = await load(["compaction-harness"], { env: ENV });
  const lost = [];
  h.bus.on("harness:context-lost", (d) => lost.push(d));
  h.usage = 8000;
  const out = await h.payload(payload());
  assert.deepEqual(lost[0].paths, ["f0.py", "f1.py", "f2.py", "f3.py", "f4.py"]);
  assert.equal(lost[0].cwd, h.cwd);
  assert.match(out.messages.find((m) => m.role === "tool").content, /If you need it again, re-read the file or re-run a read-only command\.$/);
  await h.emit("session_compact", { reason: "threshold" });
  assert.equal(lost[1].paths, "all");
});

test("regression: the idle summary tells the summarizer to leave out harness notes", async () => {
  const h = await load(["compaction-harness"], { env: { ...ENV, COMPACT_IDLE_MS: "1" } });
  const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path");
  const realFetch = globalThis.fetch, realHome = process.env.HOME;
  globalThis.fetch = async () => ({ json: async () => ({ jobs: [] }), text: async () => "{}" });
  process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), "cm-home-"));
  try {
    h.usage = 9000;                       // >= 0.85 S: idle summary
    await h.emit("agent_settled", {}, h.ctx());
    for (let i = 0; i < 50 && !h.compacted; i++) await new Promise((r) => setTimeout(r, 10));
    assert.match(h.compacted.customInstructions, /Leave out \[harness:/);
    assert.match(h.compacted.customInstructions, /^Keep the format above/, "adds to the shared format, doesn't replace it");
    assert.match(h.compacted.customInstructions, /Tried and failed/);
  } finally { globalThis.fetch = realFetch; process.env.HOME = realHome; }
});

test("handoff: one-time UI notice at 0.6 S pointing to /handoff; the model sees nothing (logged, survives restart)", async () => {
  const h = await load(["compaction-harness"], { env: ENV });
  h.usage = 3000;
  assert.equal(await h.toolResult("read", { path: "a" }, "x").then((r) => r.content.length), 1);
  h.usage = 6100;                                     // >= 0.6 * 9961
  const r = await h.toolResult("read", { path: "b" }, "x");
  assert.equal(r.content.length, 1, "tool result untouched");
  assert.equal(h.notes.length, 1);
  assert.match(h.notes[0], /^context ~6K of ~10K: good moment for \/handoff/);
  await h.toolResult("read", { path: "c" }, "x");
  assert.equal(h.notes.length, 1, "once");
  assert.equal(h.logsOf("compaction-harness", "handoff-notify").length, 1);
  const h2 = await load(["compaction-harness"], { env: ENV });
  h2.entries.push(...h.entries); await h2.emit("session_start", {}, h2.ctx()); h2.usage = 7000;
  await h2.toolResult("read", { path: "d" }, "x");
  assert.equal(h2.notes.length, 0, "not repeated after resume");
});

test("regression: stubs, idle skips and pre-warms are harness-log entries", async () => {
  const h = await load(["compaction-harness"], { env: { ...ENV, COMPACT_IDLE_MS: "1" } });
  const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path");
  const realFetch = globalThis.fetch, realHome = process.env.HOME;
  let busy = true;
  globalThis.fetch = async (url) => String(url).endsWith("/v1/status") ? { json: async () => ({ jobs: busy ? [{}] : [] }) } : { text: async () => "{}" };
  process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), "cm-home-"));
  try {
    h.usage = 8000;
    const ctx = h.ctx();
    await h.payload(payload(), ctx);
    assert.equal(h.logsOf("compaction-harness", "stub")[0].count, 5);
    await h.emit("agent_settled", {}, ctx);
    for (let i = 0; i < 50 && !h.logsOf("compaction-harness", "idle-skip").length; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(h.logsOf("compaction-harness", "idle-skip")[0].reason, "busy");
  } finally { globalThis.fetch = realFetch; process.env.HOME = realHome; }
});

test("after a compaction: plan file + edited files as one tagged steer message; nothing when neither exists", async () => {
  const fs = await import("node:fs"); const path = await import("node:path");
  const h = await load(["compaction-harness"], { env: ENV });
  await h.emit("session_compact", { reason: "threshold" });
  assert.equal(h.sent.length, 0, "no plan, no edits: nothing");
  fs.mkdirSync(path.join(h.cwd, ".agent"), { recursive: true });
  // a plan file this session never touched (another task's) is not attached
  fs.writeFileSync(path.join(h.cwd, ".agent/plan-old-task.md"), "- [ ] something else\n");
  await h.emit("session_compact", { reason: "threshold" });
  assert.equal(h.sent.length, 0, "untouched plan: nothing");
  fs.writeFileSync(path.join(h.cwd, ".agent/plan-fix-parser.md"), "- [x] read parser\n- [ ] fix off-by-one\nDone when: pytest -q passes\n");
  const call = (name, p) => ({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", name, arguments: { path: p } }] } });
  h.entries.push(call("write", ".agent/plan-fix-parser.md"), call("edit", "src/a.py"), call("read", "src/b.py"), call("write", "src/c.py"), call("edit", "src/a.py"));
  await h.emit("session_compact", { reason: "threshold" });
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].o.deliverAs, "steer");
  assert.equal(h.sent[0].m.content, `${TAG} the context was summarized. Plan (.agent/plan-fix-parser.md):\n- [x] read parser\n- [ ] fix off-by-one\n` +
    `Done when: pytest -q passes\nFiles you edited this session: src/c.py, src/a.py\nRe-read only what the next step needs.`);
  assert.equal(h.logsOf("compaction-harness", "resume-pointers").length, 1);
});

test("/compact-stub: stage 1 on demand below the automatic points, pre-warm == next live payload", async () => {
  const h = await load(["compaction-harness", "tags-harness"], { env: ENV });
  const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cm-home-"));
  const sent = [];
  const realFetch = globalThis.fetch, realHome = process.env.HOME;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/v1/status")) return { json: async () => ({ jobs: [] }) };
    sent.push(JSON.parse(init.body)); return { text: async () => "{}" };
  };
  process.env.HOME = home;
  try {
    const ctx = h.ctx();
    await h.commands["compact-stub"].handler("", ctx);
    assert.match(h.notes.at(-1), /no request seen/);
    h.usage = 1000;                         // far below the idle (~5K) and live (~7K) stub points
    await h.payload(payload(10), ctx);      // 10 outputs: all kept
    await h.commands["compact-stub"].handler("", ctx);
    assert.match(h.notes.at(-1), /nothing worth stubbing/);
    assert.equal(sent.length, 0);
    const p = payload();
    const before = await h.payload(p, ctx);
    assert.equal(before.messages.some((m) => typeof m.content === "string" && m.content.startsWith(TAG)), false);
    await h.commands["compact-stub"].handler("", ctx);
    assert.match(h.notes.at(-1), /done, cache warm/);
    assert.equal(h.logsOf("compaction-harness", "stub")[0].via, "manual");
    assert.equal(sent.length, 1, "pre-warm sent");
    const live = await h.payload(p, ctx);
    assert.equal(live.messages.filter((m) => typeof m.content === "string" && m.content.startsWith(TAG + " old output")).length, 5);
    assert.deepEqual(sent[0].messages, live.messages);
    await h.emit("session_compact", { reason: "manual" }, ctx);
    await h.commands["compact-stub"].handler("", ctx);
    assert.match(h.notes.at(-1), /no request seen/, "old payload dropped after a compaction");
  } finally { globalThis.fetch = realFetch; process.env.HOME = realHome; }
});

test("every compaction path gets the summary format (threshold, manual focus kept, idle not doubled)", async () => {
  const h = await load(["compaction-harness"], { env: ENV });
  // pi's runner passes the same event object to every handler (h.emit copies it)
  const emit = async (ev) => { for (const f of h.hs("session_before_compact")) await f(ev, h.ctx()); };
  const threshold = { reason: "threshold", customInstructions: undefined };
  await emit(threshold);
  assert.match(threshold.customInstructions, /^Keep the format above.*Tried and failed/s);
  const manual = { reason: "manual", customInstructions: "focus on the parser" };
  await emit(manual);
  assert.match(manual.customInstructions, /Tried and failed.*\nFocus: focus on the parser$/s);
  const idle = { reason: "manual", customInstructions: threshold.customInstructions };
  await emit(idle);
  assert.equal(idle.customInstructions, threshold.customInstructions, "not doubled");
  assert.deepEqual(h.logsOf("compaction-harness", "summary-format").map((l) => l.focus), [false, true]);
});

const REMOTE = (W) => ({ provider: "remote-zdr", id: "deepseek/deepseek-v4.1-flash-1214", contextWindow: W, baseUrl: "https://openrouter.ai/api/v1" });

test("remote: same stubs as local at the same points; remote-zdr = a local 400K model, smaller windows at W - 32K", async () => {
  const h = await load(["compaction-harness"], { env: ENV });
  const local = await load(["compaction-harness"], { env: ENV });
  const lctx = local.ctx({ model: { provider: "tabby", id: "qwen3.8-27b", contextWindow: 409600 } });
  const rctx = h.ctx({ model: REMOTE(409600) });
  h.usage = local.usage = 27000;                      // just above 0.7 * S, S = 0.1 * (400K - 32K) ~ 36.9K
  const r = await h.payload(payload(), rctx), l = await local.payload(payload(), lctx);
  assert.deepEqual(r, l, "same transform as a local model at the same window");
  assert.ok(r.messages.some((m) => m.role === "tool" && m.content.startsWith(TAG)));
  const big = await load(["compaction-harness"], { env: ENV });
  big.usage = 16100;                                  // far below 0.7 * 0.1 * (1M - 32K) ~ 71K
  const p = payload();
  assert.equal(await big.payload(p, big.ctx({ model: REMOTE(1048576) })), p, "1M window: later point");
});

const OPENCODE = (W) => ({ provider: "opencode-go", id: "deepseek-v4.1-flash", contextWindow: W, baseUrl: "https://opencode.ai/inference/go/v1" });

test("opencode-go: managed like a local model at the same window", async () => {
  const h = await load(["compaction-harness"], { env: ENV });
  h.usage = 27000;
  const r = await h.payload(payload(), h.ctx({ model: OPENCODE(409600) }));
  assert.ok(r.messages.some((m) => m.role === "tool" && m.content.startsWith(TAG)));
  const big = await load(["compaction-harness"], { env: ENV });
  big.usage = 16100;
  const p = payload();
  assert.equal(await big.payload(p, big.ctx({ model: OPENCODE(1048576) })), p, "1M window: later point");
});

test("remote: no idle timer (pre-warm is Tabby-only), handoff notice still shown", async () => {
  const h = await load(["compaction-harness"], { env: { ...ENV, COMPACT_IDLE_MS: "1" } });
  const ctx = h.ctx({ model: REMOTE(409600) });
  h.usage = 27000;
  await h.payload(payload(), ctx);
  await h.emit("agent_settled", {}, ctx);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(h.logsOf("compaction-harness", "idle-skip").length + h.logsOf("compaction-harness", "prewarm").length, 0);
  await h.toolResult("read", { path: "b" }, "x", {}, ctx);
  assert.equal(h.logsOf("compaction-harness", "handoff-notify").length, 1);
});

const LOCAL = { model: { provider: "tabby", id: "qwen3.8-27b", contextWindow: 131072 } };
const fail = (h, ctx, extra = {}) => h.emit("session_compact_failed", { reason: "threshold", errorMessage: "boom", ...extra }, ctx);

test("breaker: 2 failures then a success: no trip, count reset; every failure logged", async () => {
  const h = await load(["compaction-harness"], { env: ENV });
  const ctx = h.ctx(LOCAL);
  await fail(h, ctx); await fail(h, ctx);
  await h.emit("session_compact", { reason: "threshold" }, ctx);
  await fail(h, ctx); await fail(h, ctx);
  assert.equal((await h.emit("session_before_compact", { reason: "threshold" }, ctx))?.cancel, undefined);
  assert.equal(h.logsOf("compaction-harness", "compact-failed").length, 4);
  assert.equal(h.logsOf("compaction-harness", "breaker-tripped").length, 0);
});

test("breaker: 3 failures in a row pause automatic compaction; /compact still runs and a success resets", async () => {
  const h = await load(["compaction-harness"], { env: ENV });
  const ctx = h.ctx(LOCAL);
  await fail(h, ctx, { aborted: true, errorMessage: undefined });     // a cancel is not a failure
  await fail(h, ctx); await fail(h, ctx, { reason: "overflow" }); await fail(h, ctx);
  assert.equal(h.logsOf("compaction-harness", "breaker-tripped").length, 1);
  assert.equal(h.notes.filter((n) => /compaction failed 3 times in a row/.test(n)).length, 1, "one notice");
  assert.equal((await h.emit("session_before_compact", { reason: "threshold" }, ctx))?.cancel, true);
  assert.equal((await h.emit("session_before_compact", { reason: "overflow" }, ctx))?.cancel, true);
  await fail(h, ctx);
  assert.equal(h.notes.filter((n) => /compaction failed/.test(n)).length, 1, "no second notice");
  const manual = { reason: "manual", customInstructions: "" };
  assert.equal((await h.emit("session_before_compact", manual, ctx))?.cancel, undefined, "/compact runs");
  await h.emit("session_compact", { reason: "manual" }, ctx);
  assert.equal((await h.emit("session_before_compact", { reason: "threshold" }, ctx))?.cancel, undefined, "reset");
  assert.equal(h.logsOf("compaction-harness", "breaker-cancel").length, 2);
});

// ---- thinking stubs (COMPACT_STUB_THINKING=1) ---------------------------------------------------------------------
function thinkingPayload(n = 15) {
  const p = payload(n);
  for (const m of p.messages) if (m.role === "assistant") m.reasoning_content = "because ".repeat(100);   // ~240 tokens
  return p;
}

test("thinking stubs are off by default: a stub batch leaves all thinking in place", async () => {
  const h = await load(["compaction-harness"], { env: ENV });
  h.usage = 8000;
  const out = await h.payload(thinkingPayload());
  assert.ok(out.messages.filter((m) => m.role === "assistant").every((m) => m.reasoning_content.length === 800));
  assert.equal(h.logsOf("compaction-harness", "stub")[0].thinkingFreed, undefined);
});

test("COMPACT_STUB_THINKING=1: thinking older than the newest stubbed output is emptied in the same batch, and stays so", async () => {
  const h = await load(["compaction-harness"], { env: { ...ENV, COMPACT_STUB_THINKING: "1" } });
  h.usage = 8000;
  const out = await h.payload(thinkingPayload());
  const asst = out.messages.filter((m) => m.role === "assistant");
  assert.deepEqual(asst.map((m) => m.reasoning_content.length > 0), [...Array(5).fill(false), ...Array(10).fill(true)]);
  assert.equal(asst[0].tool_calls[0].id, "c0", "the call itself is untouched");
  const batch = h.entries.filter((e) => e.customType === "compaction-manager");
  assert.equal(batch.length, 1, "one batch, one cache break");
  assert.deepEqual(batch[0].data.stubbed.filter((k) => k.startsWith("a:")), ["a:c0", "a:c1", "a:c2", "a:c3", "a:c4"]);
  const log = h.logsOf("compaction-harness", "stub")[0];
  assert.ok(log.thinkingFreed > 1000 && log.freed > log.thinkingFreed);
  // deterministic: the same request again is byte-identical, and a restart replays the batch
  assert.deepEqual(await h.payload(thinkingPayload()), out);
  const h2 = await load(["compaction-harness"], { env: { ...ENV, COMPACT_STUB_THINKING: "1" } });
  h2.entries.push(...batch);
  await h2.emit("session_start");
  h2.usage = 3000;
  assert.deepEqual(await h2.payload(thinkingPayload()), out);
});
