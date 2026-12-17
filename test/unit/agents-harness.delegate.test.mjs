// delegate: one call for helpers. With a UI it calls interactive_shell itself; without one it runs the launcher as a
// plain child and waits. A finished helper's report is delivered as a message.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, ROOT, TAG, tmpdir } from "../harness.mjs";
const remotePresets = () => Object.entries(JSON.parse(fs.readFileSync(path.join(ROOT, "config/agents/models.json"), "utf8")).models)
  .filter(([, p]) => p.location === "remote").map(([k]) => k);

const BRIEF = "Goal: how many TV episodes each JoJo part has. Done when: a table with sources.";
const dispatched = (id) => ({ content: [{ type: "text", text: `Session dispatched in background (id: ${id}).\nYou'll be notified when it completes.` }] });
const run = (h, params, ctx) => h.tools.delegate.execute("call-1", params, undefined, undefined, ctx);
const rt = () => ({ XDG_RUNTIME_DIR: tmpdir("rt-") });

test("with a UI: one nested interactive_shell spawn in the background; the result tells the model it can keep working or wait", async () => {
  const h = await load(["agents-harness"], { env: rt() });
  const calls = [];
  const ctx = h.ctx({ hasUI: true, tools: [{ name: "interactive_shell" }], executeTool: async (name, args) => { calls.push([name, args]); return dispatched("calm-reef"); } });
  const r = await run(h, { agent: "scout", brief: BRIEF }, ctx);
  assert.deepEqual(calls, [["interactive_shell", { spawn: { agent: "scout", prompt: BRIEF }, mode: "dispatch", background: true }]]);
  assert.match(r.content[0].text, /^Started scout "calm-reef" in the background\. Continue with non-overlapping work, or call `wait` \/ end your turn\. Don't poll it or do its work yourself; its report arrives as a message or from `wait`\./);
  assert.equal(r.isError, undefined);
  const [log] = h.logsOf("agents-harness", "delegate-started");
  assert.equal(log.lane, "shell"); assert.equal(log.id, "calm-reef"); assert.equal(log.mode, "fresh");
  await run(h, { agent: "general", brief: BRIEF, mode: "fork", worktree: true }, ctx);
  assert.deepEqual(calls[1][1].spawn, { agent: "general", prompt: BRIEF, mode: "fork", worktree: true });
});

test("model: the type starts under the key <type>.<preset>; the schema offers the remote presets only", async () => {
  const h = await load(["agents-harness"], { env: rt() });
  const calls = [];
  const ctx = h.ctx({ hasUI: true, tools: [{ name: "interactive_shell" }], executeTool: async (name, args) => { calls.push(args); return dispatched("far-reef"); } });
  const r = await run(h, { agent: "scout", model: "deepseek", brief: BRIEF }, ctx);
  assert.deepEqual(calls[0].spawn, { agent: "scout.deepseek", prompt: BRIEF });
  assert.match(r.content[0].text, /^Started scout\.deepseek "far-reef" in the background/);
  assert.equal(h.logsOf("agents-harness", "delegate-started")[0].agent, "scout.deepseek");
  await run(h, { agent: "worker", model: "glm", brief: BRIEF, mode: "fork" }, ctx);
  assert.deepEqual(calls[1].spawn, { agent: "worker.glm", prompt: BRIEF, mode: "fork" });
  const p = h.tools.delegate.parameters.properties;
  assert.deepEqual(p.model.enum, remotePresets(), "the remote presets of models.json, in file order");
  assert.deepEqual(p.agent.enum.sort(), ["answer", "general", "scout", "worker"]);
  assert.equal(h.tools.delegate.parameters.required.includes("model"), false);
});

test("a nested call the guards blocked comes back as the tool's error, reason intact", async () => {
  const h = await load(["agents-harness"], { env: rt() });
  const ctx = h.ctx({ hasUI: true, executeTool: async () => ({ isError: true, content: [{ type: "text", text: `${TAG} STOP: a fork copies your whole conversation` }] }) });
  const r = await run(h, { agent: "scout", brief: BRIEF, mode: "fork" }, ctx);
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /STOP: a fork copies/);
  assert.equal(h.logsOf("agents-harness", "delegate-started").length, 0);
});

// a finished helper, as interactive shell announces it
function finish(h, id, report) {
  const file = path.join(tmpdir("rep-"), "r.md");
  fs.writeFileSync(file, report);
  h.bus.emit("interactive-shell:transfer", { sessionId: id, exitCode: 0, completionReason: "exit",
    completionOutput: { lines: ["head of the report", "", `REPORT (${report.split("\n").length} lines): ${file}`, "The report text follows as a message; the shell log is not the report."], totalLines: 4, truncated: false } });
  return file;
}
const started = (h, id, agent = "scout") => h.toolResult("interactive_shell", { spawn: { agent, prompt: BRIEF }, mode: "dispatch", background: true }, dispatched(id).content[0].text);

test("report while a run is going: steered in as one tagged message with the full report", async () => {
  const h = await load(["agents-harness"], { env: rt() });
  await started(h, "calm-reef");
  await h.emit("agent_start");
  finish(h, "calm-reef", "Task: JoJo episodes\nPB 9, BT 17 (wikipedia.org/...)");
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].o, undefined, "no triggerTurn: the package's notice already steers");
  assert.equal(h.sent[0].m.customType, "delegate-report");
  assert.equal(h.sent[0].m.content, `${TAG} scout "calm-reef" finished; its full report (no need to read the report file or the shell log):\nTask: JoJo episodes\nPB 9, BT 17 (wikipedia.org/...)`);
  assert.equal(h.logsOf("agents-harness", "delegate-report-sent")[0].via, "steer");
  assert.equal(h.logsOf("agents-harness", "delegate-finished")[0].report, true);
});

test("report while idle: it joins the run the notice starts; nothing is sent twice", async () => {
  const h = await load(["agents-harness"], { env: { ...rt(), DELEGATE_FALLBACK_MS: "40" } });
  await started(h, "calm-reef"); await started(h, "dry-fern", "answer");
  finish(h, "calm-reef", "A"); finish(h, "dry-fern", "B");
  assert.equal(h.sent.length, 0);
  const r = await h.emit("before_agent_start", { messageType: "custom" });
  assert.match(r.message.content, /scout "calm-reef" finished;[^]*\nA\n\n.*answer "dry-fern" finished;[^]*\nB$/);
  await new Promise((ok) => setTimeout(ok, 80));
  assert.equal(h.sent.length, 0);
  assert.equal(await h.emit("before_agent_start", { messageType: "user" }), undefined);
  assert.deepEqual(h.logsOf("agents-harness", "delegate-report-sent").map((l) => [l.via, l.reports]), [["run", 2]]);
});

test("report while idle and no run starts (lost notice): the report starts one itself", async () => {
  const h = await load(["agents-harness"], { env: { ...rt(), DELEGATE_FALLBACK_MS: "20" } });
  await started(h, "calm-reef");
  finish(h, "calm-reef", "A");
  await new Promise((ok) => setTimeout(ok, 60));
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.sent[0].o, { triggerTurn: true });
  assert.equal(h.logsOf("agents-harness", "delegate-report-sent")[0].via, "fallback");
});

test("the report path survives the helper's terminal wrapping it over two lines; the nested result's details give the id", async () => {
  const h = await load(["agents-harness"], { env: rt() });
  const ctx = h.ctx({ hasUI: true, executeTool: async () => ({ result: { content: [{ type: "text", text: "dispatched" }], details: { sessionId: "clear-shell" } }, isError: false }) });
  assert.match((await run(h, { agent: "scout", brief: BRIEF }, ctx)).content[0].text, /^Started scout "clear-shell"/);
  await h.toolResult("interactive_shell", { spawn: { agent: "scout", prompt: BRIEF } }, "dispatched", { details: { sessionId: "clear-shell" } });
  await h.emit("agent_start");
  const file = path.join(tmpdir("rep-"), "0123456789".repeat(9), "r.md");
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, "launch: 2026-12-09");
  const line = `REPORT (1 lines): ${file}`;
  h.bus.emit("interactive-shell:transfer", { sessionId: "clear-shell", exitCode: 0,
    completionOutput: { lines: [line.slice(0, 60), line.slice(60), "The report text follows as a message; the shell log is not the report."], totalLines: 3 } });
  assert.match(h.sent[0].m.content, /scout "clear-shell" finished; its full report[^]*\nlaunch: 2026-12-09$/);
});

test("a long report is cut to its first part with the path; a session without a REPORT line is not ours", async () => {
  const h = await load(["agents-harness"], { env: rt() });
  await started(h, "calm-reef");
  await h.emit("agent_start");
  const file = finish(h, "calm-reef", Array.from({ length: 90 }, (_, i) => `line ${i + 1}`).join("\n"));
  const c = h.sent[0].m.content;
  assert.match(c, new RegExp(`first part of its 90-line report \\(the rest: ${file.replace(/[.\\/]/g, "\\$&")}\\):\\nline 1\\n`));
  assert.ok(c.includes("line 60") && !c.includes("line 61"));
  h.bus.emit("interactive-shell:transfer", { sessionId: "npm-build", exitCode: 0, completionOutput: { lines: ["built in 3s"], totalLines: 1 } });
  assert.equal(h.sent.length, 1);
  h.bus.emit("interactive-shell:transfer", { sessionId: "calm-reef", exitCode: 1, completionReason: "auto-close-quiet", completionOutput: { lines: ["Working"], totalLines: 1 } });
  assert.equal(h.logsOf("agents-harness", "delegate-finished").at(-1).report, false, "a helper that ended without a report is logged");
});

// a stand-in for tools/pi-agent in print mode: JSONL events, then the report line
function fakeLauncher(body) {
  const f = path.join(tmpdir("bin-"), "pi-agent");
  fs.writeFileSync(f, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return f;
}
const ev = (text, calls = [], usage = { input: 900, cacheRead: 6000, output: 50 }) =>
  `printf '%s\\n' '${JSON.stringify({ type: "message_end", message: { role: "assistant", usage, content: [...calls.map((name) => ({ type: "toolCall", name })), ...(text ? [{ type: "text", text }] : [])] } })}'`;

test("without a UI: the launcher runs as a plain child and its final answer is the result", async () => {
  const bin = fakeLauncher(`echo "$@" > "$(dirname "$0")/argv"\n${ev("", ["web_search"])}\n${ev("Task: JoJo\nPB 9", [])}\necho "REPORT (2 lines): /tmp/x.md"`);
  const h = await load(["agents-harness"], { env: { ...rt(), PI_AGENT_BIN: bin } });
  const updates = [];
  const r = await h.tools.delegate.execute("c", { agent: "scout", brief: BRIEF }, undefined, (u) => updates.push(u.content[0].text), h.ctx());
  assert.equal(r.content[0].text, "Report of scout (2 turns):\nTask: JoJo\nPB 9");
  assert.equal(r.isError, undefined);
  assert.equal(fs.readFileSync(path.join(path.dirname(bin), "argv"), "utf8").trim(), `scout --spawned -p --mode json ${BRIEF}`);
  assert.deepEqual(updates, ["scout: turn 1, web_search", "scout: turn 2"]);
  const fin = h.logsOf("agents-harness", "delegate-finished")[0];
  assert.equal(fin.lane, "child"); assert.equal(fin.turns, 2); assert.equal(fin.out, 100); assert.equal(fin.peak, 6900);
});

const wait = (h, params = {}, signal) => h.tools.wait.execute("w", params, signal, undefined, h.ctx());

test("wait: no running helpers returns immediately", async () => {
  const h = await load(["agents-harness"], { env: rt() });
  assert.ok(h.tools.wait);
  const r = await wait(h);
  assert.match(r.content[0].text, /^No background helpers are running\.$/);
  assert.equal(r.details.waited, false);
  assert.equal(h.logsOf("agents-harness", "wait-returned")[0].reason, "none");
});

test("wait: returns a helper report inline and suppresses the duplicate message", async () => {
  const h = await load(["agents-harness"], { env: { ...rt(), WAIT_MAX_MS: "1000" } });
  await started(h, "calm-reef");
  const p = wait(h);
  finish(h, "calm-reef", "Task: JoJo episodes\nPB 9, BT 17");
  const r = await p;
  assert.match(r.content[0].text, new RegExp(`^${TAG.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} scout "calm-reef" finished; its full report[^]*\\nTask: JoJo episodes\\nPB 9, BT 17$`));
  assert.equal(r.details.reports, 1);
  assert.equal(h.sent.length, 0, "the wait result replaces the message");
  assert.deepEqual(h.logsOf("agents-harness", "delegate-report-sent").map((l) => [l.via, l.reports]), [["wait", 1]]);
  assert.equal(h.logsOf("agents-harness", "wait-returned")[0].reports, 1);
});

test("wait: sessionId waits for that helper only; another helper's report still goes through normally", async () => {
  const h = await load(["agents-harness"], { env: { ...rt(), WAIT_MAX_MS: "1000" } });
  await started(h, "calm-reef"); await started(h, "dry-fern", "answer");
  await h.emit("agent_start");
  const p = wait(h, { sessionId: "dry-fern" });
  finish(h, "calm-reef", "A");
  assert.equal(h.sent.length, 1, "unmatched helper is steered as before");
  assert.match(h.sent[0].m.content, /scout "calm-reef" finished/);
  finish(h, "dry-fern", "B");
  const r = await p;
  assert.match(r.content[0].text, /answer "dry-fern" finished[^]*\nB$/);
  assert.equal(r.details.reports, 1);
});

test("wait: timeout lists still-running helpers; abort cancels; missing report is an error", async () => {
  const h = await load(["agents-harness"], { env: { ...rt(), WAIT_MAX_MS: "20" } });
  await started(h, "calm-reef");
  const timed = await wait(h);
  assert.equal(timed.details.timedOut, true);
  assert.match(timed.content[0].text, /^Still running after 0s: scout "calm-reef" \(0s\)\. Call `wait` again/);
  assert.equal(h.logsOf("agents-harness", "wait-timeout").length, 1);

  const h2 = await load(["agents-harness"], { env: { ...rt(), WAIT_MAX_MS: "1000" } });
  await started(h2, "calm-reef");
  const ac = new AbortController();
  const p = wait(h2, {}, ac.signal);
  ac.abort();
  const cancelled = await p;
  assert.equal(cancelled.details.cancelled, true);
  assert.match(cancelled.content[0].text, /^Wait cancelled\.$/);
  assert.equal(h2.logsOf("agents-harness", "wait-cancelled").length, 1);

  const h3 = await load(["agents-harness"], { env: { ...rt(), WAIT_MAX_MS: "1000" } });
  await started(h3, "calm-reef");
  const p3 = wait(h3);
  h3.bus.emit("interactive-shell:transfer", { sessionId: "calm-reef", exitCode: 1, completionReason: "auto-close-quiet", completionOutput: { lines: ["Working"], totalLines: 1 } });
  const missing = await p3;
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /helper "calm-reef" finished without a report \(auto-close-quiet\)/);
  assert.equal(missing.details.reports, 0);
});

test("without a UI: the same checks as a spawn (unknown type, approval types), and a failed child is an error", async () => {
  const h = await load(["agents-harness"], { env: { ...rt(), PI_AGENT_BIN: fakeLauncher("echo boom >&2; exit 3") } });
  assert.match((await run(h, { agent: "claude", brief: BRIEF }, h.ctx())).content[0].text, /unknown agent type "claude"/);
  const remote = await run(h, { agent: "scout", model: "deepseek", brief: BRIEF }, h.ctx());
  assert.equal(remote.isError, true);
  assert.match(remote.content[0].text, /"scout\.deepseek" needs the user's approval, which is not available in this run/);
  assert.match((await run(h, { agent: "general", brief: BRIEF }, h.ctx())).content[0].text, /"general" needs the user's approval/);
  const r = await run(h, { agent: "scout", brief: BRIEF }, h.ctx());
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /ended without an answer \(exit 3\)\. boom/);
});

test("a fresh helper has no delegate tool; a fork keeps it (same tool list as its parent) and the guard stops the call", async () => {
  assert.equal((await load(["agents-harness"], { env: { PI_SPAWNED: "1" } })).tools.delegate, undefined);
  const h = await load(["agents-harness"], { env: { PI_SPAWNED: "1", PI_FORKED: "1", PI_AGENT_TYPE: "general" } });
  assert.ok(h.tools.delegate);
  const r = await h.toolCall("interactive_shell", { spawn: { agent: "scout", prompt: BRIEF }, mode: "dispatch", background: true });
  assert.match(r.reason, /you are a spawned helper: don't spawn agents/);
  assert.equal((await load(["agents-harness"], { env: { DELEGATE_DISABLE: "1" } })).tools.delegate, undefined);
  delete process.env.PI_SPAWNED; delete process.env.PI_FORKED; delete process.env.PI_AGENT_TYPE;
});

test("a direct interactive_shell spawn still works and is logged as the old form; delegate's nested call is not", async () => {
  const h = await load(["agents-harness"], { env: rt() });
  const input = { spawn: { agent: "scout", prompt: BRIEF }, mode: "dispatch", background: true };
  assert.equal((await h.toolCall("interactive_shell", input)).block, undefined);
  assert.equal(h.logsOf("agents-harness", "direct-spawn").length, 1);
  const ev2 = { type: "tool_call", toolName: "interactive_shell", toolCallId: "call-1/1", parentToolCallId: "call-1", input };
  for (const f of h.hs("tool_call")) await f(ev2, h.ctx());
  assert.equal(h.logsOf("agents-harness", "direct-spawn").length, 1);
});
