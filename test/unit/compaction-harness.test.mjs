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
  // the plan pi-plan saved on approval comes later in the session: it wins
  fs.writeFileSync(path.join(h.cwd, ".agent/plan-next-task.md"), "- [ ] step one\nDone when: it works\n");
  h.entries.push({ type: "custom", customType: "pi-plan", data: { planFile: ".agent/plan-next-task.md" } });
  await h.emit("session_compact", { reason: "threshold" });
  assert.match(h.sent[1].m.content, /Plan \(\.agent\/plan-next-task\.md\):\n- \[ \] step one\n/);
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

const REMOTE = (W) => ({ provider: W > 262144 ? "remote-1m" : "remote-256k", id: "deepseek/deepseek-v4.1-flash-1017", contextWindow: W, baseUrl: "https://openrouter.ai/api/v1" });

test("remote: same stubs as local at the same points; remote-256k = local-256k, remote-1m = W - 32K", async () => {
  const h = await load(["compaction-harness"], { env: ENV });
  const local = await load(["compaction-harness"], { env: ENV });
  const lctx = local.ctx({ model: { provider: "local-256k", id: "qwen3.8-27b", contextWindow: 262144 } });
  const rctx = h.ctx({ model: REMOTE(262144) });
  h.usage = local.usage = 16100;                      // just above 0.7 * S, S = 0.1 * (256K - 32K) ~ 22.9K
  const r = await h.payload(payload(), rctx), l = await local.payload(payload(), lctx);
  assert.deepEqual(r, l, "same transform as the local 256K tier");
  assert.ok(r.messages.some((m) => m.role === "tool" && m.content.startsWith(TAG)));
  const big = await load(["compaction-harness"], { env: ENV });
  big.usage = 16100;                                  // far below 0.7 * 0.1 * (1M - 32K) ~ 71K
  const p = payload();
  assert.equal(await big.payload(p, big.ctx({ model: REMOTE(1048576) })), p, "1M window: later point");
});

test("remote: no idle timer (pre-warm is Tabby-only), handoff notice still shown", async () => {
  const h = await load(["compaction-harness"], { env: { ...ENV, COMPACT_IDLE_MS: "1" } });
  const ctx = h.ctx({ model: REMOTE(262144) });
  h.usage = 16100;
  await h.payload(payload(), ctx);
  await h.emit("agent_settled", {}, ctx);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(h.logsOf("compaction-harness", "idle-skip").length + h.logsOf("compaction-harness", "prewarm").length, 0);
  await h.toolResult("read", { path: "b" }, "x", {}, ctx);
  assert.equal(h.logsOf("compaction-harness", "handoff-notify").length, 1);
});

const LOCAL = { model: { provider: "local-128k", id: "qwen3.8-27b", contextWindow: 131072 } };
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

// ---- run stubs (COMPACT_RUN_STUB=1): a run that wrote its notes no longer needs what it read ------------------------
// a session with two runs: run 1 reads 3 big pages (and, if `notes`, writes a notes file); then a new prompt
function twoRuns(h, { notes = true } = {}) {
  const messages = [{ role: "system", content: "sys" }, { role: "user", content: "how many episodes?" }];
  const push = (e) => h.entries.push(e);
  push({ type: "message", message: { role: "user", content: "how many episodes?" } });
  for (let i = 0; i < 3; i++) {
    push({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: `w${i}`, name: "fetch_content", arguments: { url: `https://x.example/${i}` } }] } });
    push({ type: "message", message: { role: "toolResult", toolCallId: `w${i}`, toolName: "fetch_content", content: [{ type: "text", text: "page" }] } });
    messages.push({ role: "assistant", content: "", tool_calls: [{ id: `w${i}`, type: "function", function: { name: "fetch_content", arguments: JSON.stringify({ url: `https://x.example/${i}` }) } }] });
    messages.push({ role: "tool", tool_call_id: `w${i}`, content: `page ${i}\n` + "y".repeat(1650) });
  }
  const file = notes ? ".agent/tmp/episodes.md" : "src/table.py";
  push({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "n0", name: "write", arguments: { path: file, content: "PB 9" } }] } });
  push({ type: "message", message: { role: "toolResult", toolCallId: "n0", toolName: "write", content: [{ type: "text", text: "ok" }] } });
  messages.push({ role: "assistant", content: "", tool_calls: [{ id: "n0", type: "function", function: { name: "write", arguments: JSON.stringify({ path: file }) } }] });
  messages.push({ role: "tool", tool_call_id: "n0", content: "Successfully wrote" });
  messages.push({ role: "assistant", content: "190 episodes." });
  push({ type: "message", message: { role: "assistant", content: [{ type: "text", text: "190 episodes." }] } });
  return { model: "q", messages };
}
const nextPrompt = (h, p) => {
  h.entries.push({ type: "message", message: { role: "user", content: "why not 198?" } });
  return { ...p, messages: [...p.messages, { role: "user", content: "why not 198?" }] };
};
const RUN = { ...ENV, COMPACT_RUN_STUB: "1" };   // scale 0.1: a run's outputs must hold >= 800 tokens
const stubbedTools = (out) => out.messages.filter((m) => m.role === "tool" && String(m.content).startsWith(TAG)).map((m) => m.tool_call_id);

test("run stubs are off by default", async () => {
  const h = await load(["compaction-harness"], { env: ENV });
  const p = nextPrompt(h, twoRuns(h));
  await h.emit("before_agent_start", { messageType: "user" });
  assert.equal(await h.payload(p), p);
});

test("COMPACT_RUN_STUB=1: at the next prompt the previous run's outputs are stubbed, far below the usual stub point", async () => {
  const h = await load(["compaction-harness"], { env: RUN });
  h.usage = 3000;
  const p = nextPrompt(h, twoRuns(h));
  await h.emit("before_agent_start", { messageType: "user" });
  const out = await h.payload(p);
  assert.deepEqual(stubbedTools(out), ["w0", "w1", "w2"]);
  assert.equal(out.messages.find((m) => m.tool_call_id === "n0").content, "Successfully wrote", "small results stay");
  const [log] = h.logsOf("compaction-harness", "stub");
  assert.equal(log.via, "run"); assert.equal(log.count, 3); assert.ok(log.freed > 1200);
  assert.deepEqual(await h.payload(p), out, "the same request again: same stubs, no second batch");
  assert.equal(h.logsOf("compaction-harness", "stub").length, 1);
});

test("no run stubs when the run wrote no notes, or its outputs are small; a later request of the same run doesn't look again", async () => {
  const a = await load(["compaction-harness"], { env: RUN });
  const pa = nextPrompt(a, twoRuns(a, { notes: false }));
  await a.emit("before_agent_start", { messageType: "user" });
  assert.equal(await a.payload(pa), pa);
  const b = await load(["compaction-harness"], { env: { ...RUN, COMPACT_RUN_MIN_FREE: "80000" } });
  const pb = nextPrompt(b, twoRuns(b));
  await b.emit("before_agent_start", { messageType: "user" });
  assert.equal(await b.payload(pb), pb);
  const c = await load(["compaction-harness"], { env: RUN });
  const pc = twoRuns(c);                       // still inside run 1: nothing yet
  assert.equal(await c.payload(pc), pc);
});

test("COMPACT_RUN_STUB=1, idle: after the run settles the outputs are stubbed and the cache pre-warmed", async () => {
  const h = await load(["compaction-harness"], { env: { ...RUN, COMPACT_RUN_STUB_MS: "15" } });
  const p = twoRuns(h);
  await h.payload(p);
  const bodies = [];
  const saved = globalThis.fetch;
  globalThis.fetch = async (url, o) => { if (String(url).endsWith("/v1/status")) return new Response(JSON.stringify({ jobs: [] })); bodies.push(JSON.parse(o.body)); return new Response("{}"); };
  try {
    await h.emit("agent_settled", { aborted: false });
    await new Promise((ok) => setTimeout(ok, 120));
  } finally { globalThis.fetch = saved; }
  assert.equal(h.logsOf("compaction-harness", "stub")[0].via, "run");
  assert.equal(bodies.length, 1);
  assert.deepEqual(stubbedTools(bodies[0]), ["w0", "w1", "w2"]);
  assert.equal(h.logsOf("compaction-harness", "prewarm").length, 1);
  await h.emit("session_shutdown");
});
