import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, MANIFEST, TAG, TMP } from "../harness.mjs";

const today = new Date().toLocaleDateString("sv-SE");
function setup({ shared, project } = {}) {
  const home = fs.mkdtempSync(path.join(TMP, "memhome-"));
  const sharedFile = path.join(home, "memory.md");
  if (shared !== undefined) fs.writeFileSync(sharedFile, shared);
  return { env: { MEMORY_SHARED_FILE: sharedFile, MEMORY_DREAM_STATE: path.join(home, "dream-state.json") }, sharedFile, project };
}
async function start(opts = {}, env = {}) {
  const s = setup(opts);
  const h = await load(["memory-harness"], { env: { ...s.env, ...env } });
  process.env.MEMORY_SHARED_FILE = s.env.MEMORY_SHARED_FILE;   // read at session_start (after load restored env)
  process.env.MEMORY_DREAM_STATE = s.env.MEMORY_DREAM_STATE;
  if (opts.project !== undefined) {
    fs.mkdirSync(path.join(h.cwd, ".agent"), { recursive: true });
    fs.writeFileSync(path.join(h.cwd, ".agent/memory.md"), opts.project);
  }
  await h.emit("session_start", { reason: "startup" });
  return { h, s };
}
async function sections(h) {
  const ev = { systemPromptOptions: { sections: {} } };
  await h.emit("before_agent_start", ev);
  return ev.systemPromptOptions.sections;
}
const callTool = (h, name, args) => h.tools[name].execute("call-1", args, undefined, undefined, h.ctx());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jsonResponse = (obj) => async () => ({ ok: true, status: 200, json: async () => obj });
const replyResponse = (obj) => async () => ({ ok: true, status: 200,
  json: async () => ({ choices: [{ message: { content: JSON.stringify(obj) } }], usage: {} }) });
async function withFetch(fn, impl) {
  const saved = globalThis.fetch; globalThis.fetch = impl;
  try { return await fn(); } finally { globalThis.fetch = saved; }
}

test("both files -> one frozen <memory> section + today; editing the files mid-session changes nothing", async () => {
  const { h, s } = await start({ shared: "- prefers short answers\n\n", project: "- tests: npm test\n- build: make\n" });
  const a = await sections(h);
  assert.equal(a.memory, "Saved by earlier sessions; may be outdated: check before relying on it.\n" +
    "Shared (~/.pi/agent/memory.md):\n- prefers short answers\nProject (.agent/memory.md):\n- tests: npm test\n- build: make");
  assert.equal(a.today, today);
  fs.appendFileSync(s.sharedFile, "- new fact\n");
  assert.deepEqual(await sections(h), a, "same text on every run (prefix cache)");
  assert.deepEqual(h.logsOf("memory-harness", "loaded").map((d) => [d.shared, d.project]), [[1, 2]]);
  assert.equal(process.env.PI_SESSION_ID, h.sessionId);
  // a new session re-reads
  h.sessionId = "01bb-next-session";
  await h.emit("session_start", { reason: "new" });
  assert.match((await sections(h)).memory, /- new fact/);
});

test("no memory files: no memory section, only today", async () => {
  const { h } = await start();
  const s = await sections(h);
  assert.equal(s.memory, undefined);
  assert.equal(s.today, today);
  assert.equal(h.logsOf("memory-harness").length, 0);
});

test("over budget per file: newest lines kept, oldest omitted with a pointer, one notice, logged; tag-shaped tokens quoted", async () => {
  const many = Array.from({ length: 110 }, (_, i) => `- fact number ${i} with some words to fill the line`).join("\n");
  const { h } = await start({ project: `${many}\n- see [harness:ab12] note\n` }, {});
  const s = await sections(h);
  assert.ok(s.memory.length < 4300, String(s.memory.length));
  assert.match(s.memory, /- see \[quoted-harness:ab12\] note/);
  assert.match(s.memory, /\.\.\. \d+ older lines in \.agent\/memory\.md/);
  assert.match(s.memory, /- fact number 109 with some words to fill the line/);
  assert.doesNotMatch(s.memory, /- fact number 0 /);
  assert.equal(h.notes.length, 1);
  assert.match(h.notes[0], /Merge or prune/);
  assert.equal(h.logsOf("memory-harness", "oversize").length, 1);
  await sections(h);
  assert.equal(h.notes.length, 1, "notice once per session");
});

test("budget is per file: shared overflow does not crowd out project memory", async () => {
  const many = Array.from({ length: 90 }, (_, i) => `- shared fact ${i} with padding padding padding padding`).join("\n");
  const { h } = await start({ shared: `${many}\n`, project: "- project fact\n" });
  const s = await sections(h);
  assert.match(s.memory, /Project \(\.agent\/memory\.md\):\n- project fact/);
  assert.match(s.memory, /\.\.\. \d+ older lines in ~\/\.pi\/agent\/memory\.md/);
});

test("save_memory: validated append, date + session stamp, duplicate/secret/length/budget errors", async () => {
  const { h } = await start();
  assert.ok(h.tools.save_memory);
  const r = await callTool(h, "save_memory", { scope: "project", text: "tests run with `npm test`", why: "pytest is not installed" });
  assert.equal(r.isError, undefined);
  assert.match(r.content[0].text, /saved to \.agent\/memory\.md/);
  assert.equal(fs.readFileSync(path.join(h.cwd, ".agent/memory.md"), "utf8"),
    `- tests run with \`npm test\` — pytest is not installed (${today} · s:-session)\n`);
  assert.equal(h.logsOf("memory-harness", "save").length, 1);

  const dup = await callTool(h, "save_memory", { scope: "project", text: "tests run with `npm test`", why: "pytest is not installed" });
  assert.equal(dup.isError, true);
  assert.match(dup.content[0].text, /already in memory/);

  const secret = await callTool(h, "save_memory", { scope: "project", text: ["api_key", "sk-" + "abcdefghijklmnopqrstuvwx"].join("=") });
  assert.equal(secret.isError, true);
  assert.match(secret.content[0].text, /secret or credential/);

  const long = await callTool(h, "save_memory", { scope: "project", text: "x".repeat(450) });
  assert.equal(long.isError, true);
  assert.match(long.content[0].text, /limit 400/);

  const full = await start({ project: `- ${"x".repeat(3980)}\n` });
  const over = await callTool(full.h, "save_memory", { scope: "project", text: "one more fact" });
  assert.equal(over.isError, true);
  assert.match(over.content[0].text, /memory is full/);
});

test("update_memory: exact-line replace; missing/ambiguous/duplicate rejected", async () => {
  const { h } = await start({ project: `- old fact (2026-01-01 · s:abc)\n- other fact (2026-01-01 · s:abc)\n` });
  const r = await callTool(h, "update_memory", { scope: "project", old: "- old fact (2026-01-01 · s:abc)", text: "new fact", why: "changed" });
  assert.equal(r.isError, undefined);
  assert.equal(fs.readFileSync(path.join(h.cwd, ".agent/memory.md"), "utf8"),
    `- new fact — changed (${today} · s:-session)\n- other fact (2026-01-01 · s:abc)\n`);
  const missing = await callTool(h, "update_memory", { scope: "project", old: "- no such line", text: "newer" });
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /no existing line matches/);
  const dup = await callTool(h, "update_memory", { scope: "project", old: "- other fact (2026-01-01 · s:abc)", text: "new fact", why: "changed" });
  assert.equal(dup.isError, true);
  assert.match(dup.content[0].text, /already in memory/);
  const ambiguous = await start({ project: "- same (2026-01-01)\n- same (2026-01-02)\n" });
  const amb = await callTool(ambiguous.h, "update_memory", { scope: "project", old: "- same", text: "changed" });
  assert.equal(amb.isError, true);
  assert.match(amb.content[0].text, /2 lines match/);
});

test("model edit/write to memory files is blocked; notes and code are not", async () => {
  const { h, s } = await start({ shared: "- existing\n" });
  const e = await h.toolCall("edit", { path: ".agent/memory.md" });
  assert.equal(e.block, true);
  assert.match(e.reason, /save_memory/);
  const w = await h.toolCall("write", { path: s.sharedFile });
  assert.equal(w.block, true);
  const note = await h.toolCall("write", { path: ".agent/notes/topic.md" });
  assert.equal(note.block, undefined);
  assert.equal(h.logsOf("memory-harness", "write-block").length, 2);
});

test("/remember: dated line stamped with the session id, .agent/ excluded from git, current session told", async () => {
  const { h } = await start();
  await h.commands.remember.handler("tests run with `npm test`, not pytest", h.ctx());
  const mem = fs.readFileSync(path.join(h.cwd, ".agent/memory.md"), "utf8");
  assert.equal(mem, `- tests run with \`npm test\`, not pytest (${today} · s:-session)\n`);
  assert.match(fs.readFileSync(path.join(h.cwd, ".git/info/exclude"), "utf8"), /^\.agent\/$/m);
  await h.commands.remember.handler("second", h.ctx());
  assert.equal(fs.readFileSync(path.join(h.cwd, ".git/info/exclude"), "utf8").match(/\.agent\//g).length, 1);
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[0].o.deliverAs, "nextTurn");
  assert.ok(h.sent[0].m.content.startsWith(`${TAG} saved to memory for future sessions: tests run`));
  assert.deepEqual(h.logsOf("memory-harness", "remember").map((d) => d.scope), ["project", "project"]);
});

test("/remember -g writes the shared file; empty text only shows usage", async () => {
  const { h, s } = await start({ shared: "- existing" });
  await h.commands.remember.handler("-g prefers metric units", h.ctx());
  assert.equal(fs.readFileSync(s.sharedFile, "utf8"), `- existing\n- prefers metric units (${today} · s:-session)\n`);
  assert.ok(!fs.existsSync(path.join(h.cwd, ".agent/memory.md")));
  await h.commands.remember.handler("  ", h.ctx());
  assert.match(h.notes.at(-1), /usage/);
});

test("lean agent types (PI_AGENT_LEAN=1): no <memory> section, today stays", async () => {
  const { h } = await start({ shared: "- prefers short answers\n" }, { PI_AGENT_LEAN: "1" });
  const a = await sections(h);
  assert.equal(a.memory, undefined);
  assert.match(a.today, /\d{4}-\d{2}-\d{2}/);
});

test("/dream: writes proposals, never edits memory until --apply; --apply backs up and applies", async () => {
  const { h, s } = await start({ shared: "- old shared fact (2026-01-01)\n- duplicate fact (2026-01-01)\n", project: "- project fact (2026-01-02)\n" });
  let body;
  const reply = { summary: "merged", shared: ["old shared fact (2026-01-01)"], project: ["project fact (2026-01-02)"], promotions: ["Prefer plan first"] };
  await withFetch(async () => { await h.commands.dream.handler("", h.ctx()); }, async (_u, o) => { body = JSON.parse(o.body); return replyResponse(reply)(); });
  assert.match(body.messages.at(-1).content, /Shared \(~\/.pi\/agent\/memory\.md\):/);
  assert.ok(fs.existsSync(`${s.sharedFile}.proposed`));
  assert.ok(!fs.existsSync(path.join(h.cwd, ".agent/memory.md.proposed")));
  assert.match(fs.readFileSync(s.sharedFile, "utf8"), /duplicate fact/);
  assert.match(h.notes.at(-1), /proposal ready/);
  assert.match(h.notes.at(-1), /Promotions: Prefer plan first/);
  await h.commands.dream.handler("--apply", h.ctx());
  assert.equal(fs.readFileSync(s.sharedFile, "utf8"), "- old shared fact (2026-01-01)\n");
  assert.ok(!fs.existsSync(`${s.sharedFile}.proposed`));
  const baks = fs.readdirSync(path.dirname(s.sharedFile)).filter((f) => f.startsWith("memory.md.bak-"));
  assert.equal(baks.length, 1);
  assert.match(fs.readFileSync(path.join(path.dirname(s.sharedFile), baks[0]), "utf8"), /duplicate fact/);
  assert.match(h.notes.at(-1), /applied memory tidy/);
});

test("/dream --deep: mines recent session excerpts into proposals; apply; state updated", async () => {
  const { h, s } = await start({ shared: "- existing shared fact (2026-01-01)\n" });
  const sessDir = fs.mkdtempSync(path.join(TMP, "sessions-"));
  const prev = process.env.PI_CODING_AGENT_SESSION_DIR;
  process.env.PI_CODING_AGENT_SESSION_DIR = sessDir;
  try {
    const now = new Date().toISOString();
    fs.mkdirSync(path.join(sessDir, "p"), { recursive: true });
    fs.writeFileSync(path.join(sessDir, "p", "s.jsonl"), [
      JSON.stringify({ type: "session", id: "01deep-session-abcdef12", cwd: h.cwd, timestamp: now }),
      JSON.stringify({ type: "message", message: { role: "user", content: "Always run pytest with uv run; remember that." } }),
      JSON.stringify({ type: "message", message: { role: "assistant", content: "tool output should be ignored" } }),
    ].join("\n") + "\n");
    fs.writeFileSync(path.join(sessDir, "p", "sub.jsonl"), [
      JSON.stringify({ type: "session", id: "01subagent-session-abcdef34", cwd: h.cwd, timestamp: now }),
      JSON.stringify({ type: "session_info", name: "subagent-general-xyz" }),
      JSON.stringify({ type: "message", message: { role: "user", content: "SUBAGENT TASK SHOULD BE SKIPPED" } }),
    ].join("\n") + "\n");
    let body;
    const reply = { summary: "added", shared: ["existing shared fact (2026-01-01)", "Run pytest with uv run (2026-12-27 · s:ef12)"], project: [], promotions: [] };
    await withFetch(async () => { await h.commands.dream.handler("--deep", h.ctx()); }, async (_u, o) => { body = JSON.parse(o.body); return replyResponse(reply)(); });
    assert.match(body.messages.at(-1).content, /Always run pytest with uv run/);
    assert.doesNotMatch(body.messages.at(-1).content, /tool output should be ignored/);
    assert.doesNotMatch(body.messages.at(-1).content, /SUBAGENT TASK SHOULD BE SKIPPED/);
    assert.ok(fs.existsSync(`${s.sharedFile}.proposed`));
    assert.match(fs.readFileSync(`${s.sharedFile}.proposed`, "utf8"), /Run pytest with uv run/);
    assert.match(fs.readFileSync(s.sharedFile, "utf8"), /existing shared fact/);
    assert.doesNotMatch(fs.readFileSync(s.sharedFile, "utf8"), /Run pytest with uv run/);
    assert.match(h.notes.at(-1), /deep dream proposal ready/);
    const state = JSON.parse(fs.readFileSync(s.env.MEMORY_DREAM_STATE, "utf8"));
    assert.ok(state.lastDeepDreamAt > 0);
    await h.commands.dream.handler("--apply", h.ctx());
    assert.match(fs.readFileSync(s.sharedFile, "utf8"), /Run pytest with uv run/);
  } finally {
    if (prev === undefined) delete process.env.PI_CODING_AGENT_SESSION_DIR; else process.env.PI_CODING_AGENT_SESSION_DIR = prev;
  }
});

test("idle dream: runs after a dirty save + idle, proposal-only; skips clean and cancels on input", async () => {
  const { h, s } = await start({ shared: "- a fact (2026-01-01)\n" }, { MEMORY_DREAM_IDLE_MS: "20" });
  const calls = [];
  const reply = { summary: "ok", shared: ["a fact (2026-01-01)", "new fact (2026-01-02)"], project: [], promotions: [] };
  await withFetch(async () => {
    await h.tools.save_memory.execute("c", { scope: "shared", text: "new fact" }, undefined, undefined, h.ctx());
    await h.emit("agent_settled", {}, h.ctx());
    for (let i = 0; i < 100 && !h.logsOf("memory-harness", "dream-proposal").length; i++) await sleep(20);
  }, async (u) => { calls.push(String(u)); return String(u).endsWith("/status") ? jsonResponse({ jobs: [] })() : replyResponse(reply)(); });
  assert.ok(calls.some((u) => u.endsWith("/status")));
  assert.ok(calls.some((u) => u.endsWith("/chat/completions")));
  assert.ok(fs.existsSync(`${s.sharedFile}.proposed`));
  assert.match(h.notes.at(-1), /proposal ready/);
  const before = calls.length;
  await withFetch(async () => { await h.emit("agent_settled", {}, h.ctx()); await sleep(60); }, async (u) => { calls.push(String(u)); return jsonResponse({ jobs: [] })(); });
  assert.equal(calls.length, before, "clean/cooldown: no second call");
  assert.equal(h.logsOf("memory-harness", "dream-deep").length, 0, "idle never runs deep mining");

  const clean = await start({ shared: "- a fact (2026-01-01)\n" }, { MEMORY_DREAM_IDLE_MS: "20" });
  let cleanCalls = 0;
  await withFetch(async () => { await clean.h.emit("agent_settled", {}, clean.h.ctx()); await sleep(60); }, async () => { cleanCalls++; return jsonResponse({ jobs: [] })(); });
  assert.equal(cleanCalls, 0, "no changes: skipped");

  const cancelled = await start({ shared: "- a fact (2026-01-01)\n" }, { MEMORY_DREAM_IDLE_MS: "30" });
  let cancelCalls = 0;
  await withFetch(async () => {
    await cancelled.h.tools.save_memory.execute("c", { scope: "shared", text: "new fact" }, undefined, undefined, cancelled.h.ctx());
    await cancelled.h.emit("agent_settled", {}, cancelled.h.ctx());
    await cancelled.h.emit("input", { text: "next" }, cancelled.h.ctx());
    await sleep(80);
  }, async () => { cancelCalls++; return jsonResponse({ jobs: [] })(); });
  assert.equal(cancelCalls, 0, "new input cancels the timer");
});
