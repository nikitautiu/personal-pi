import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, ROOT, TAG, tmpdir } from "../harness.mjs";

const note = (r) => r.content.length > 1 ? r.content.at(-1).text : "";
// the deterministic volume nudges (delegate-reads, plan-first) fire in most reading scenarios; tests that target
// another hook scope them out instead of restating their text.
const volume = (t) => /distinct files or pages read|files read and no `\.agent\/plan-/.test(t);
const hint = (r) => note(r).split("\n").filter((t) => !volume(t)).join("\n");

// one turn with n parallel reads; returns a result-like object whose last part is the turn's note (if any)
async function readTurn(h, n, tag) {
  await h.emit("turn_start");
  let withNote, last;
  for (let i = 0; i < n; i++) { last = await h.toolResult("read", { path: `${tag}${i}` }, "x"); if (note(last)) withNote = last; }
  return withNote ?? last;
}

test("6 turns without an edit or write -> one tagged checkpoint note, no exit cue (logged)", async () => {
  const h = await load(["hooks-harness"]);
  let last;
  for (let t = 0; t < 6; t++) last = await readTurn(h, 2, `t${t}-`);
  assert.equal(note(last), `${TAG} 6 turns of reading with nothing written down. Put what you have established so far in your plan or a notes file under \`.agent/tmp/\` (facts with their source, what is ruled out), then continue. ` +
    `If the rest is more reading across files or pages, start a scout with what you found and ruled out.`);
  assert.doesNotMatch(note(last), /report|stop|handoff/i);
  assert.deepEqual(h.logsOf("hooks-harness").filter((l) => l.kind === "checkpoint").map((l) => [l.kind, l.mode, l.n]), [["checkpoint", "note", 1]]);
  assert.equal(note(await readTurn(h, 1, "x")), "", "only once until an edit");
});

test("in a spawned child the checkpoint note has no scout pointer (children can't spawn)", async () => {
  const h = await load(["hooks-harness"], { env: { PI_SPAWNED: "1" } });
  let last;
  for (let t = 0; t < 6; t++) last = await readTurn(h, 2, `c${t}-`);
  assert.equal(note(last), `${TAG} 6 turns of reading with nothing written down. Put what you have established so far in your plan or a notes file under \`.agent/tmp/\` (facts with their source, what is ruled out), then continue.`);
  delete process.env.PI_SPAWNED;
});

test("a helper that can't write (scout: no write/edit) gets no checkpoint; a worker still does", async () => {
  for (const [type, want] of [["scout", 0], ["worker", 1]]) {
    const h = await load(["hooks-harness"], { env: { PI_SPAWNED: "1", PI_AGENT_TYPE: type } });
    for (let t = 0; t < 7; t++) await readTurn(h, 2, `${type}${t}-`);
    assert.equal(h.logsOf("hooks-harness").filter((l) => l.kind === "checkpoint").length, want, type);
  }
  delete process.env.PI_SPAWNED; delete process.env.PI_AGENT_TYPE;
});

test("per-model modes: deepseek keeps only the delegation/plan hooks, glm has all off, local keeps hooks.json; HOOKS_MODE wins; /model switches", async () => {
  const DS = { provider: "remote-zdr", id: "deepseek/deepseek-v4.1-flash-1214", baseUrl: "https://openrouter.ai/api/v1" };
  const GLM = { provider: "remote-zdr", id: "z-ai/glm-5.4", baseUrl: "https://openrouter.ai/api/v1" };
  const MISTRAL = { provider: "remote-zdr", id: "mistralai/mistral-5-flash", baseUrl: "https://openrouter.ai/api/v1" };
  const LOCAL = { provider: "tabby", id: "qwen3.8-27b" };
  async function checkpoint(model, env = {}, switchTo) {
    const h = await load(["hooks-harness"], { env });
    await h.emit("session_start", {}, h.ctx({ model }));
    if (switchTo) await h.emit("model_select", { model: switchTo });
    let last;
    for (let t = 0; t < 6; t++) last = await readTurn(h, 1, `m${t}-`);
    return { h, note: note(last), modes: h.logsOf("hooks-harness", "checkpoint").map((l) => l.mode) };
  }
  const ds = await checkpoint(DS);
  assert.deepEqual([ds.note, ds.modes], ["", []], "deepseek: checkpoint is off; only suggest-delegate, delegate-reads, plan-first stay on");
  assert.deepEqual(ds.h.logsOf("hooks-harness", "profile").map((l) => l.preset), ["deepseek-1214"]);
  const glm = await checkpoint(GLM);
  assert.deepEqual([glm.note, glm.modes], ["", []], "glm: off");
  const mistral = await checkpoint(MISTRAL);
  assert.deepEqual([mistral.note, mistral.modes], ["", []], "mistral: off");
  assert.deepEqual(mistral.h.logsOf("hooks-harness", "profile").map((l) => l.preset), ["mistral-flash"]);
  const local = await checkpoint(LOCAL);
  assert.match(local.note, /turns of reading/); assert.deepEqual(local.modes, ["note"]);
  const forced = await checkpoint(DS, { HOOKS_MODE: "checkpoint=note" });
  assert.deepEqual(forced.modes, ["note"], "HOOKS_MODE beats the model's entry");
  const switched = await checkpoint(DS, {}, LOCAL);
  assert.deepEqual(switched.modes, ["note"], "after /model to local the global mode applies");
  const unknown = await checkpoint({ provider: "remote-zdr", id: "someone/other-model" });
  assert.deepEqual(unknown.modes, ["note"], "a remote model without a preset uses the global modes");
});

test("regression: parallel reads count once per turn (2 turns x 6 reads: no checkpoint)", async () => {
  const h = await load(["hooks-harness"]);
  const notes = [];
  for (let t = 0; t < 2; t++) { await h.emit("turn_start"); for (let i = 0; i < 6; i++) notes.push(hint(await h.toolResult("read", { path: `f${t}${i}` }, "x"))); }
  assert.deepEqual(notes.filter(Boolean), []);
});

test("regression: a modifying bash command counts as an edit ('already verified' not claimed after sed -i)", async () => {
  const h = await load(["hooks-harness"]);
  await h.toolResult("bash", { command: "pytest -q" }, "3 passed");
  await h.toolResult("bash", { command: "sed -i 's/a/b/' m.py" }, "");
  assert.equal(note(await h.toolResult("bash", { command: "pytest -q" }, "3 passed")), "");
});

test("the same passing check re-run without edits -> 'already verified'", async () => {
  const h = await load(["hooks-harness"]);
  assert.equal(note(await h.toolResult("bash", { command: "pytest -q" }, "3 passed")), "");
  assert.match(note(await h.toolResult("bash", { command: "pytest -q" }, "3 passed")), /already passed/);
  await h.toolResult("edit", { path: "a.py" }, "ok");
  assert.equal(note(await h.toolResult("bash", { command: "pytest -q" }, "3 passed")), "", "edit resets");
});

test("8 git inspection calls in a row -> streak note", async () => {
  const h = await load(["hooks-harness"]);
  let last;
  for (let i = 0; i < 8; i++) last = await h.toolResult("bash", { command: "git status" }, "clean");
  assert.match(note(last), /8 git inspection calls/);
});

test("regression: after a compaction the exploration count starts over", async () => {
  const h = await load(["hooks-harness"]);
  for (let t = 0; t < 5; t++) await readTurn(h, 1, `f${t}`);
  h.bus.emit("harness:context-lost", { paths: "all" });
  const notes = [];
  for (let t = 0; t < 5; t++) notes.push(hint(await readTurn(h, 1, `g${t}`)));
  assert.deepEqual(notes.filter(Boolean), [], "5 + 5 read turns around a compaction: no checkpoint yet");
});

test("regression: curl/grep/variable pipelines are turns without an edit (the note never fired in a 168-call loop)", async () => {
  const h = await load(["hooks-harness"]);
  const cmds = ["curl -s https://x.example/a | grep -o 'href=[^ ]*' | sort -u | head", "U=https://x.example/b; curl -s $U > p.html",
    "python3 -c 'print(1)'", "grep -c item p.html", "curl -sI https://x.example/c", "cat p.html | wc -l"];
  let last;
  for (const c of cmds) { await h.emit("turn_start"); last = await h.toolResult("bash", { command: c }, "out"); }
  assert.match(note(last), /6 turns of reading with nothing written down/);
});

test("an edit or write resets the count; bash never does", async () => {
  const h = await load(["hooks-harness"]);
  for (let t = 0; t < 5; t++) await readTurn(h, 1, `a${t}`);
  await h.emit("turn_start"); await h.toolResult("edit", { path: "a.py" }, "ok");
  for (let t = 0; t < 5; t++) assert.equal(note(await readTurn(h, 1, `b${t}`)), "");
  await h.emit("turn_start");
  assert.match(note(await h.toolResult("bash", { command: "sed -i s/a/b/ x" }, "")), /6 turns of reading with nothing written down/);
});

test("no tests ran is not a pass: note, and no 'verified' on the re-run; '10 passed' still verifies", async () => {
  const h = await load(["hooks-harness"]);
  for (const out of ["collected 0 items\n\nno tests ran in 0.01s", "running 0 tests\ntest result: ok. 0 passed", "ok  \tpkg\t[no test files]"]) {
    const r = note(await h.toolResult("bash", { command: "pytest -k nomatch" }, out));
    assert.match(r, /no tests ran \(the selector matched nothing\): this is not a pass/, out);
    assert.doesNotMatch(note(await h.toolResult("bash", { command: "pytest -k nomatch" }, out)), /verified/);
  }
  await h.toolResult("bash", { command: "pytest -q" }, "10 passed in 0.2s");
  assert.match(note(await h.toolResult("bash", { command: "pytest -q" }, "10 passed in 0.2s")), /already passed/);
});

// ---- the engine: runs, caps, modes ------------------------------------------------------------------------------
// a config with every rule in note mode (the shipped file keeps new rules in shadow until they have earned it)
function allNotes(over = {}) {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "config/hooks.json"), "utf8"));
  for (const id of Object.keys(cfg.hooks)) cfg.hooks[id] = over[id] ?? "note";
  const f = path.join(tmpdir("hooks-"), "hooks.json");
  fs.writeFileSync(f, JSON.stringify(cfg));
  return { env: { HOOKS_CONFIG: f } };
}
const kinds = (h) => h.logsOf("hooks-harness").map((l) => `${l.kind}:${l.mode}`);

test("a new user prompt starts a new run: counters start over", async () => {
  const h = await load(["hooks-harness"]);
  for (let t = 0; t < 5; t++) await readTurn(h, 1, `p${t}`);
  await h.emit("before_agent_start", { messageType: "user" });
  for (let t = 0; t < 5; t++) assert.equal(hint(await readTurn(h, 1, `q${t}`)), "");
  await h.toolResult("bash", { command: "pytest -q" }, "3 passed");
  await h.emit("before_agent_start", { messageType: "user" });
  assert.equal(note(await h.toolResult("bash", { command: "pytest -q" }, "3 passed")), "", "asked again in a new run: not 'already verified'");
});

test("cap: a rule notes twice per run, then is only logged; shadow rules never reach the model", async () => {
  const h = await load(["hooks-harness"]);
  const seen = [];
  for (let i = 0; i < 4; i++) {
    for (let t = 0; t < 6; t++) seen.push(hint(await readTurn(h, 1, `r${i}${t}`)));
    await h.emit("turn_start"); await h.toolResult("edit", { path: "a.py" }, "ok");      // re-arms the checkpoint
  }
  assert.equal(seen.filter(Boolean).length, 2);
  assert.deepEqual(kinds(h).filter((k) => k.startsWith("checkpoint")), ["checkpoint:note", "checkpoint:note", "checkpoint:capped", "checkpoint:capped"]);
  assert.ok(kinds(h).includes("batch:shadow"), "single-read turns: batch fired in shadow");
  assert.ok(!seen.some((s) => /one lookup each/.test(s)));
});

test("no hook text carries an exit cue or invites working around a block", () => {
  const src = fs.readFileSync(path.join(ROOT, "extensions/hooks-harness/hooks.ts"), "utf8");
  assert.ok([...src.matchAll(/\{ id: "([\w-]+)"/g)].length >= 16);
  assert.doesNotMatch(src.replace(/^\s*\/\/.*$/gm, ""), /handoff|fresh session|try another way/i);
});

// ---- new rules ---------------------------------------------------------------------------------------------------
test("cycle: the same two calls with the same results, three times -> one note; changing results don't count", async () => {
  const h = await load(["hooks-harness"], allNotes());
  let last;
  for (let i = 0; i < 3; i++) {
    await h.toolResult("bash", { command: "make build" }, "error: undefined symbol foo", { isError: true });
    last = await h.toolResult("bash", { command: "nm lib.a | grep foo" }, "");
  }
  assert.match(note(last), /your last 6 calls are the same 2 calls three times over/);
  await h.toolResult("bash", { command: "make build" }, "error: undefined symbol foo", { isError: true });
  assert.equal(kinds(h).filter((k) => k.startsWith("cycle")).length, 1, "the same pattern is reported once");
  const g = await load(["hooks-harness"], allNotes());
  for (let i = 0; i < 4; i++) { await g.toolResult("bash", { command: "make build" }, `error ${i}`); await g.toolResult("bash", { command: "ls build" }, `f${i}`); }
  assert.equal(kinds(g).filter((k) => k.startsWith("cycle")).length, 0);
});

test("cycle is not one call repeated (that is the loop guard's case)", async () => {
  const h = await load(["hooks-harness"], allNotes());
  for (let i = 0; i < 9; i++) await h.toolResult("bash", { command: "ls" }, "a b");
  assert.deepEqual(kinds(h).filter((k) => /^(cycle|repeat)/.test(k)), []);
});

test("repeat: the same call and result four times, spread over the run", async () => {
  const h = await load(["hooks-harness"], allNotes());
  let last;
  for (let i = 0; i < 4; i++) {
    last = await h.toolResult("read", { path: "config.py" }, "TIMEOUT = 3");
    await h.toolResult("bash", { command: `echo ${i}` }, `${i}`);
  }
  assert.equal(kinds(h).filter((k) => k.startsWith("repeat")).length, 1);
  const h2 = await load(["hooks-harness"], allNotes());
  for (let i = 0; i < 3; i++) { await h2.toolResult("read", { path: "config.py" }, "TIMEOUT = 3"); await h2.toolResult("bash", { command: `echo ${i}` }, `${i}`); }
  assert.match(note(await h2.toolResult("read", { path: "config.py" }, "TIMEOUT = 3")), /this exact call 4 times in this task/);
  const h3 = await load(["hooks-harness"], allNotes());
  for (let i = 0; i < 4; i++) { await h3.toolResult("read", { path: "log.txt" }, `line ${i}`); await h3.toolResult("bash", { command: `echo ${i}` }, `${i}`); }
  assert.equal(kinds(h3).filter((k) => k.startsWith("repeat")).length, 0, "a result that changes is polling, not a repeat");
});

test("same-error: three different calls, one error -> the note quotes it; blocks and one repeated call don't count", async () => {
  const h = await load(["hooks-harness"], allNotes());
  const err = "Traceback...\nModuleNotFoundError: No module named 'yaml'";
  await h.toolResult("bash", { command: "python3 run.py" }, err, { isError: true });
  await h.toolResult("bash", { command: "python3 -m run" }, err, { isError: true });
  const r = await h.toolResult("bash", { command: "PYTHONPATH=. python3 run.py" }, err, { isError: true });
  assert.match(note(r), /3 different calls ended in the same error: "ModuleNotFoundError: No module named 'yaml'"/);
  assert.doesNotMatch(note(r), /another way|work around/i);
  const g = await load(["hooks-harness"], allNotes());
  for (const c of ["rm -rf a", "rm -r a", "rm -fr ./a"]) await g.toolResult("bash", { command: c }, "[Blocked by pi-guard: rm]", { isError: true });
  for (let i = 0; i < 3; i++) await g.toolResult("bash", { command: "false" }, "boom at line 3", { isError: true });
  assert.equal(kinds(g).filter((k) => k.startsWith("same-error")).length, 0);
  const k = await load(["hooks-harness"], allNotes());
  for (const n of [12, 40, 7]) await k.toolResult("bash", { command: `curl x/${n}` }, `curl: (22) error ${n}00 after ${n} ms`, { isError: true });
  assert.equal(kinds(k).filter((x) => x.startsWith("same-error")).length, 1, "numbers are folded");
});

test("batch: three turns with one lookup each -> note on the next turn, once per run; batched or mixed turns don't count", async () => {
  const h = await load(["hooks-harness"], allNotes());
  for (let t = 0; t < 3; t++) assert.equal(note(await readTurn(h, 1, `s${t}`)), "");
  assert.match(note(await readTurn(h, 1, "s3")), /3 turns in a row with one lookup each/);
  for (let t = 0; t < 4; t++) await readTurn(h, 1, `u${t}`);
  assert.deepEqual(kinds(h).filter((k) => k.startsWith("batch")), ["batch:note", "batch:capped"]);
  const g = await load(["hooks-harness"], allNotes());
  await readTurn(g, 1, "a"); await readTurn(g, 2, "b"); await readTurn(g, 1, "c"); await readTurn(g, 1, "d");
  await g.emit("turn_start"); await g.toolResult("bash", { command: "make" }, "ok");
  await readTurn(g, 1, "e"); await readTurn(g, 1, "f"); await readTurn(g, 1, "g");
  await g.emit("turn_start");
  assert.equal(hint(await g.toolResult("write", { path: "plan.md" }, "ok")), "", "the lookups are over: no note on a write");
  assert.equal(kinds(g).filter((k) => k.startsWith("batch")).length, 0);
});

// ---- run end, delegate briefs, judges ----------------------------------------------------------------------------
// the end of a run as pi presents it: the final assistant message is on the branch, handlers may add a note + continue
async function settle(h, answer = "Done.", stopReason = "stop") {
  h.entries.push({ type: "message", message: { role: "assistant", stopReason, content: [{ type: "text", text: answer }] } });
  let entries = [], cont = false;
  for (const f of h.hs("agent_before_settle")) { const r = await f({ type: "agent_before_settle", entries }, h.ctx()); if (r?.entries) entries = r.entries; if (r?.continue) cont = true; }
  return { note: entries.at(-1)?.content ?? "", continue: cont };
}
// a judge's reply (the side call goes through fetch); the session needs a last request for the judge to sit on
const verdict = (ok, reason = "") => async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ok, reason }) } }], usage: { prompt_tokens: 900, completion_tokens: 12 } }));
async function withJudge(h, impl, fn) {
  globalThis[Symbol.for("pi-config.side-call.last-payload")] = { session: h.sessionId, payload: { model: "q", messages: [{ role: "system", content: "s" }, { role: "user", content: "task" }] } };
  const saved = globalThis.fetch; globalThis.fetch = impl;
  try { return await fn(); } finally { globalThis.fetch = saved; delete globalThis[Symbol.for("pi-config.side-call.last-payload")]; }
}
const logOf = (h, id) => h.logsOf("hooks-harness", id).map((l) => [l.mode, l.judge].filter(Boolean).join("/"));

test("unchecked-edit: files edited after the last passing check -> one note and one continuation at the run's end", async () => {
  const h = await load(["hooks-harness"]);
  await h.toolResult("bash", { command: "pytest -q" }, "3 passed");
  await h.toolResult("edit", { path: "src/auth.py" }, "ok");
  await h.toolResult("write", { path: ".agent/plan-fix.md" }, "ok");
  const r = await settle(h, "Fixed.");
  assert.equal(r.continue, true);
  assert.equal(r.note, `${TAG} you edited src/auth.py after your last passing check (\`pytest -q\`). Run it again, or say in your answer that the change is unchecked.`);
  assert.deepEqual(await settle(h, "It is unchecked."), { note: "", continue: false }, "once per run: the model's choice stands");
  assert.deepEqual(logOf(h, "unchecked-edit"), ["note", "capped"]);
});

test("unchecked-edit stays quiet: check after the edit, no check in the run, notes only, an aborted run", async () => {
  const a = await load(["hooks-harness"]);
  await a.toolResult("bash", { command: "pytest -q" }, "3 passed");
  await a.toolResult("edit", { path: "src/auth.py" }, "ok");
  await a.toolResult("bash", { command: "pytest -q" }, "3 passed");
  assert.equal((await settle(a)).continue, false);
  const b = await load(["hooks-harness"]);
  await b.toolResult("edit", { path: "README.md" }, "ok");
  assert.equal((await settle(b)).continue, false, "no check ran: nothing to compare with");
  const c = await load(["hooks-harness"]);
  await c.toolResult("bash", { command: "pytest -q" }, "3 passed");
  await c.toolResult("write", { path: ".agent/tmp/notes.md" }, "ok");
  assert.equal((await settle(c)).continue, false);
  const d = await load(["hooks-harness"]);
  await d.toolResult("bash", { command: "pytest -q" }, "3 passed");
  await d.toolResult("edit", { path: "src/auth.py" }, "ok");
  assert.equal((await settle(d, "", "aborted")).continue, false);
});

test("brief-check (gate): a flagged brief is blocked once with the judge's reason; an ok brief and a missing verdict pass", async () => {
  const h = await load(["hooks-harness"], allNotes());
  await h.emit("before_agent_start", { messageType: "user", prompt: "3 recent findings about obelisks in biology" });
  const call = () => h.toolCall("subagent", { agent: "scout", task: "Goal: recent findings about ostriches. Done when: 3 facts." });
  const r = await withJudge(h, verdict(false, "the brief says ostriches, the user asked about obelisks"), call);
  assert.equal(r.block, true);
  assert.equal(r.reason, `${TAG} before this brief goes out: the brief says ostriches, the user asked about obelisks. Use the user's own ` +
    `words for the subject and mark guesses as unverified, then call subagent again.`);
  assert.equal((await withJudge(h, verdict(false, "still wrong"), call)).block, undefined, "cap 1: the repeat passes");
  const g = await load(["hooks-harness"], allNotes());
  let seen = "";
  assert.equal((await withJudge(g, async (_u, o) => { seen = JSON.parse(o.body).messages.at(-1).content; return verdict(true)(); }, () => g.toolCall("subagent", { agent: "scout", task: "Goal: obelisks in biology, 3 findings with sources." }))).block, undefined);
  assert.match(seen, /The user's message:\n"""\n\n"""\nThe brief for the scout helper:\n"""\nGoal: obelisks/);
  assert.equal((await withJudge(g, async () => { throw new Error("timeout"); }, () => g.toolCall("subagent", { agent: "scout", task: "x" }))).block, undefined);
  assert.deepEqual(logOf(h, "brief-check"), ["note/flag", "capped"]);
  assert.deepEqual(logOf(g, "brief-check"), ["judged-ok/ok", "no-verdict/none"]);
  const nested = { type: "tool_call", toolName: "subagent", parentToolCallId: "p", input: { agent: "scout", task: "x" } };
  for (const f of g.hs("tool_call")) assert.equal(await f(nested, g.ctx()), undefined);
});

test("shipped config: brief-check only logs (shadow), with the judge's verdict next to it", async () => {
  const h = await load(["hooks-harness"]);
  const r = await withJudge(h, verdict(false, "guess stated as fact"), () => h.toolCall("subagent", { agent: "scout", task: "Goal: the 2023 OVA of Part 5." }));
  assert.equal(r.block, undefined);
  const [l] = h.logsOf("hooks-harness", "brief-check");
  assert.equal(l.mode, "shadow"); assert.equal(l.judge, "flag"); assert.equal(l.reason, "guess stated as fact");
});

test("ungrounded-claim (gate): sources were read and the answer has specifics -> the judge's unsupported claims as a note", async () => {
  const h = await load(["hooks-harness"], allNotes());
  await h.toolResult("fetch_content", { url: "https://x.example/lion-king" }, "Zazu is voiced by John Oliver.");
  const r = await withJudge(h, verdict(false, "Seth Rogen voiced Zazu"), () => settle(h, "Zazu is voiced by John Oliver; Seth Rogen voiced him in 2019."));
  assert.equal(r.continue, true);
  assert.equal(r.note, `${TAG} no tool result in this session supports: Seth Rogen voiced Zazu. Leave them out unless the question needs them; if it does, look them up or say you don't know.`);
  const g = await load(["hooks-harness"], allNotes());
  let calls = 0;
  const count = async () => { calls++; return verdict(true)(); };
  assert.equal((await withJudge(g, count, () => settle(g, "all good, nothing specific"))).continue, false, "no specifics: no judge call");
  assert.equal(calls, 0);
  await g.toolResult("read", { path: "notes.md" }, "x");
  assert.equal((await withJudge(g, count, () => settle(g, "The answer is 190 episodes."))).continue, false, "the judge found it supported");
  assert.equal(calls, 1);
});

test("stuck rules: the judge only annotates (shadow); the mechanical note still goes out, with what the judge saw", async () => {
  const h = await load(["hooks-harness"], allNotes());
  let seen = "", last;
  const impl = async (_u, o) => { seen = JSON.parse(o.body).messages.at(-1).content; return verdict(true)(); };
  await withJudge(h, impl, async () => {
    for (let i = 0; i < 3; i++) {
      await h.toolResult("bash", { command: "make build" }, "error: undefined symbol foo", { isError: true });
      last = await h.toolResult("bash", { command: "nm lib.a | grep foo" }, "");
    }
  });
  assert.match(note(last), /your last 6 calls are the same 2 calls three times over/);
  assert.match(seen, /The same 2 calls, three times over:\n- bash make build -> ERROR error: undefined symbol foo\n- bash nm lib\.a \| grep foo -> /);
  assert.deepEqual(logOf(h, "cycle"), ["note/ok"]);
});

test("batch counts bash lookups (grep, ls, cat ...): pi has no such tools, the model uses bash for them", async () => {
  const h = await load(["hooks-harness"], allNotes());
  const turn = async (command) => { await h.emit("turn_start"); return h.toolResult("bash", { command }, "out"); };
  await turn("grep -rn TIMEOUT services/ 2>/dev/null | head"); await turn("cd src && ls -la"); await turn("cat services/auth/config.py");
  assert.match(note(await turn("find . -name '*.py' | wc -l")), /3 turns in a row with one lookup each/);
  const g = await load(["hooks-harness"], allNotes());
  const t2 = async (command) => { await g.emit("turn_start"); return g.toolResult("bash", { command }, "out"); };
  await t2("grep -c x a.txt > counts.txt"); await t2("python3 run.py"); await t2("cat a.txt >> b.txt"); await t2("ls");
  await t2("ls"); await t2("make test"); await t2("ls");
  assert.equal(kinds(g).filter((k) => k.startsWith("batch")).length, 0, "writing, running and mixed turns are not lookups");
});

test("regression: a judge at the run's end never turns pi's working indicator on (it stayed on: 'Working' on an idle session)", async () => {
  const h = await load(["hooks-harness"], allNotes());
  await h.toolResult("fetch_content", { url: "https://x.example/a" }, "John Oliver voices Zazu.");
  h.entries.push({ type: "message", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "John Oliver voices Zazu." }] } });
  const ui = { working: [], widgets: [], setWorkingMessage: (t) => ui.working.push(t), setWorkingVisible: (v) => ui.working.push(v),
               setWidget: (id, v) => ui.widgets.push(v ? "on" : "off"), notify() {} };
  const ctx = h.ctx({ hasUI: true, ui, isIdle: () => false });
  await withJudge(h, verdict(true), async () => { for (const f of h.hs("agent_before_settle")) await f({ type: "agent_before_settle", entries: [] }, ctx); });
  assert.deepEqual(ui.working, [], "the working indicator is not touched");
  assert.deepEqual([ui.widgets[0], ui.widgets.at(-1)], ["on", "off"], "a widget shows the wait and is removed");
  const long = "x ".repeat(3000) + "The last sentence names 1999.";
  let seen = "";
  const g = await load(["hooks-harness"], allNotes());
  await g.toolResult("read", { path: "a.md" }, "x");
  await withJudge(g, async (_u, o) => { seen = JSON.parse(o.body).messages.at(-1).content; return verdict(true)(); }, () => settle(g, long));
  assert.ok(seen.includes("The last sentence names 1999."), "a 6K answer reaches the judge whole");
});

test("shipped config: a flagged claim in a run that read sources is sent back once; a memory-only answer is judged in shadow", async () => {
  const h = await load(["hooks-harness"]);
  await h.toolResult("fetch_content", { url: "https://x.example/lion-king" }, "Zazu is voiced by John Oliver.");
  let label = "";
  const ui = { setWidget: (_id, v) => { if (v) label = v[0]; }, notify() {} };
  h.entries.push({ type: "message", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "John Oliver in 2019; Rowan Atkinson in 1994." }] } });
  const r = await withJudge(h, verdict(false, "Rowan Atkinson; 1994"), async () => {
    let out; for (const f of h.hs("agent_before_settle")) out = (await f({ type: "agent_before_settle", entries: [] }, h.ctx({ hasUI: true, ui, isIdle: () => false }))) ?? out; return out; });
  assert.equal(r.continue, true);
  assert.equal(r.entries.at(-1).content, `${TAG} no tool result in this session supports: Rowan Atkinson; 1994. Leave them out unless the question needs them; if it does, look them up or say you don't know.`);
  assert.match(label, /Checking the answer against its sources…/, "the judge's own waiting line");
  const g = await load(["hooks-harness"]);
  const s2 = await withJudge(g, verdict(false, "why the spinner is shown"), () => settle(g, "The spinner is the normal pi indicator since version 1.5."));
  assert.deepEqual(s2, { note: "", continue: false });
  const [l] = g.logsOf("hooks-harness", "unsourced-answer");
  assert.equal(l.mode, "shadow"); assert.equal(l.judge, "flag");
});

test("verbatim pre-check: numbers and names of the answer that the session never showed", async () => {
  const { specifics, notSeen } = await import(path.join(ROOT, "extensions/hooks-harness/hooks.ts"));
  assert.deepEqual(specifics("1. **Rowan Atkinson** voiced Zazu in 1994.\n2. The Lion King made $1,845 on 2019-07-19, see https://x.example/2024/page9"),
    ["Rowan Atkinson", "1994", "Lion King", "1845", "2019", "19"], "list numbering, URLs and a leading 'The' are left out; an ISO date is year + day");
  const seen = "Cast (1994): Rowan Atkinson as Zazu.\nGross: 1845 dollars. 35 marine clusters. Released 19 July 2019. Episode 09.";
  assert.deepEqual(notSeen("Rowan Atkinson, 1994, $1,845, 2019-07-19, episode 9.", seen), []);
  assert.deepEqual(notSeen("John Oliver found 335 clusters, 5 of them new.", seen), ["John Oliver", "335", "5"], "35 is not 335, and 5 is not in 35 or 1845");
  assert.deepEqual(notSeen("rowan atkinson's role", "x"), [], "no specifics, nothing missing");
});

test("the grounding hooks' own check: missing items are named to the judge; the judge runs even when everything is found", async () => {
  const page = "Cast: Seth Rogen as Pumbaa, John Oliver as Zazu. Released 2019.";
  const run = async (answer, impl) => {
    const h = await load(["hooks-harness"], allNotes());
    await h.toolResult("fetch_content", { url: "https://x.example/lion-king" }, page);
    const r = await withJudge(h, impl, () => settle(h, answer));
    return { r, log: h.logsOf("hooks-harness", "ungrounded-claim")[0] };
  };
  let seen = "", calls = 0;
  const flag = async (_u, o) => { calls++; seen = JSON.parse(o.body).messages.at(-1).content; return verdict(false, "Rowan Atkinson; 1994")(); };
  const a = await run("John Oliver in 2019; Rowan Atkinson in 1994.", flag);
  assert.match(seen, /\nNot found verbatim in any tool result: Rowan Atkinson; 1994$/);
  assert.equal(a.r.continue, true);
  assert.deepEqual([a.log.mode, a.log.judge, a.log.missing], ["note", "flag", 2]);
  calls = 0;
  const b = await run("Seth Rogen voiced Zazu in 2019.", flag);
  assert.equal(calls, 1, "all found: the judge still runs (a right name in a wrong role)");
  assert.doesNotMatch(seen, /"""\nNot found verbatim/);
  assert.deepEqual([b.log.mode, b.log.judge, b.log.verbatim], ["note", "flag", "ok"]);
});

test("pre-check haystack: earlier runs' results, user messages and helper reports on the session branch count as seen", async () => {
  const h = await load(["hooks-harness"], allNotes({ "suggest-delegate": "off", "suggest-skill": "off", "lookup-first": "off", "unsure-reading": "off" }));
  h.entries.push({ type: "message", message: { role: "toolResult", content: [{ type: "text", text: "Stardust Crusaders: 48 episodes." }] } });
  h.entries.push({ type: "custom_message", customType: "delegate-report", content: "scout finished: Golden Wind has 39 episodes." });
  await h.emit("before_agent_start", { messageType: "user", prompt: "and Stone Ocean has 38, right?" });
  await withJudge(h, verdict(true), () => settle(h, "Stardust Crusaders 48, Golden Wind 39, Stone Ocean 38."));
  const l = h.logsOf("hooks-harness", "unsourced-answer")[0];
  assert.deepEqual([l.verbatim, l.missing, l.judge], ["ok", undefined, "ok"]);
});

test("grounding-recheck: the answer after a grounding note is judged again; shadow = log only, off = no call, note = a second push", async () => {
  const run = async (mode) => {
    const h = await load(["hooks-harness"], allNotes({ "grounding-recheck": mode }));
    await h.toolResult("fetch_content", { url: "https://x.example/lion-king" }, "Zazu is voiced by John Oliver.");
    let calls = 0;
    const flag = async () => { calls++; return verdict(false, "Seth Rogen voiced Zazu")(); };
    const first = await withJudge(h, flag, () => settle(h, "Zazu: John Oliver; Seth Rogen voiced him in 2019."));
    assert.equal(first.continue, true);
    assert.equal(calls, 1, "the pass that sends the note does not also recheck that answer");
    const second = await withJudge(h, flag, () => settle(h, "Corrected: John Oliver; Seth Rogen in the 2019 newer dub."));
    return { calls, again: second.continue, claim: logOf(h, "ungrounded-claim"), recheck: logOf(h, "grounding-recheck"), note: second.note };
  };
  const shadow = await run("shadow");
  assert.deepEqual([shadow.calls, shadow.again, shadow.claim, shadow.recheck], [2, false, ["note/flag", "capped"], ["shadow/flag"]]);
  const off = await run("off");
  assert.deepEqual([off.calls, off.again, off.claim, off.recheck], [1, false, ["note/flag", "capped"], []]);
  const note = await run("note");
  assert.deepEqual([note.calls, note.again, note.recheck], [2, true, ["note/flag"]]);
  assert.match(note.note, /still no tool result in this session supports: Seth Rogen voiced Zazu/);
});

test("a call runs only for a hook in note or shadow: a grounding hook that is off makes no call", async () => {
  const h = await load(["hooks-harness"], allNotes({ "ungrounded-claim": "off", "grounding-recheck": "off", "unverified-label": "off" }));
  await h.toolResult("fetch_content", { url: "https://x.example/lion-king" }, "Zazu is voiced by John Oliver.");
  let calls = 0;
  await withJudge(h, async () => { calls++; return verdict(false, "x")(); }, () => settle(h, "Zazu: Seth Rogen in 2019."));
  assert.equal(calls, 0);
});

test("shipped config: modes only, no other switches", () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "config/hooks.json"), "utf8"));
  assert.deepEqual(Object.keys(cfg).sort(), ["_doc", "hooks", "models"]);
  assert.ok(Object.values(cfg.hooks).every((m) => ["note", "shadow", "off"].includes(m)), "the config holds modes only");
  const presets = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "config/agents/models.json"), "utf8")).models);
  for (const [p, over] of Object.entries(cfg.models).filter(([k]) => k !== "_doc")) {
    assert.ok(presets.includes(p), `models.${p}: not a preset of config/agents/models.json`);
    for (const [id, m] of Object.entries(over)) {
      assert.ok(id in cfg.hooks, `models.${p}.${id}: not a hook`);
      assert.ok(["note", "shadow", "off"].includes(m), `models.${p}.${id}: ${m}`);
    }
  }
  assert.equal(cfg.hooks["grounding-recheck"], "shadow");
});

// ---- deterministic volume nudges ---------------------------------------------------------------------------------
test("delegate-reads: 5 distinct files in the main context with no helper -> one note; a helper resets it", async () => {
  const h = await load(["hooks-harness"]);
  for (let i = 0; i < 4; i++) assert.equal(note(await h.toolResult("read", { path: `d${i}` }, "x")), "");
  assert.match(note(await h.toolResult("read", { path: "d4" }, "x")), /5 distinct files or pages read in the main context and no helper/);
  assert.equal(hint(await h.toolResult("read", { path: "d5" }, "x")), "", "once per run");
  await h.toolResult("subagent", { agent: "scout", task: "x".repeat(30) }, "started");
  for (let i = 0; i < 5; i++) assert.equal(note(await h.toolResult("read", { path: `e${i}` }, "x")), "", "once per run, helper or not");
  const g = await load(["hooks-harness"], { env: { PI_SPAWNED: "1" } });
  for (let i = 0; i < 6; i++) assert.equal(note(await g.toolResult("read", { path: `s${i}` }, "x")), "", "not in a helper");
  delete process.env.PI_SPAWNED;
});

test("plan-first: first edit after 3+ files read and no .agent plan -> one note; a plan file or 2 reads: none", async () => {
  const h = await load(["hooks-harness"]);
  for (const p of ["a", "b", "c"]) await h.toolResult("read", { path: p }, "x");
  assert.match(note(await h.toolResult("edit", { path: "src/x.py" }, "ok")), /files read and no `\.agent\/plan-\*\.md` for this task yet/);
  assert.equal(hint(await h.toolResult("write", { path: "src/y.py" }, "ok")), "", "once per run");

  const withPlan = await load(["hooks-harness"]);
  fs.mkdirSync(path.join(withPlan.cwd, ".agent"), { recursive: true });
  fs.writeFileSync(path.join(withPlan.cwd, ".agent/plan-t.md"), "# t\n\n- [ ] 1. x\n\nDone when: tests pass\n");
  for (const p of ["a", "b", "c"]) await withPlan.toolResult("read", { path: p }, "x");
  assert.equal(hint(await withPlan.toolResult("edit", { path: "src/x.py" }, "ok")), "");

  const few = await load(["hooks-harness"]);
  await few.toolResult("read", { path: "a" }, "x");
  await few.toolResult("read", { path: "b" }, "x");
  assert.equal(note(await few.toolResult("edit", { path: "src/x.py" }, "ok")), "", "two files is still a small change");

  const stale = await load(["hooks-harness"]);
  fs.mkdirSync(path.join(stale.cwd, ".agent"), { recursive: true });
  const pf = path.join(stale.cwd, ".agent/plan-older-task.md");
  fs.writeFileSync(pf, "# older-task\n\n- [ ] 1. x\n\nDone when: tests pass\n");
  const old = (Date.now() - 6 * 3600 * 1000) / 1000;
  fs.utimesSync(pf, old, old);
  for (const p of ["a", "b", "c"]) await stale.toolResult("read", { path: p }, "x");
  assert.match(note(await stale.toolResult("edit", { path: "src/x.py" }, "ok")), /files read and no `\.agent\/plan-\*\.md`/,
    "a plan left by an earlier task is not this task's plan");
});

test("delegate-reads counts a fetched page, not a bare search", async () => {
  const h = await load(["hooks-harness"]);
  for (let i = 0; i < 4; i++) await h.toolResult("read", { path: `p${i}` }, "x");
  assert.match(note(await h.toolResult("get_search_content", { url: "https://example.com/x" }, "page text")), /5 distinct files or pages read/);
  const g = await load(["hooks-harness"]);
  for (let i = 0; i < 6; i++) assert.equal(note(await g.toolResult("web_search", { query: `q${i}` }, "hits")), "", "a search is not a page read");
});
