import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, ROOT, TAG, tmpdir } from "../harness.mjs";

const note = (r) => r.content.length > 1 ? r.content.at(-1).text : "";

// one turn with n parallel reads; returns a result-like object whose last part is the turn's note (if any)
async function readTurn(h, n, tag) {
  await h.emit("turn_start");
  let withNote, last;
  for (let i = 0; i < n; i++) { last = await h.toolResult("read", { path: `${tag}${i}` }, "x"); if (note(last)) withNote = last; }
  return withNote ?? last;
}

test("6 turns without an edit or write -> one tagged checkpoint note, no exit cue (logged)", async () => {
  const h = await load(["nudges-harness"]);
  let last;
  for (let t = 0; t < 6; t++) last = await readTurn(h, 2, `t${t}-`);
  assert.equal(note(last), `${TAG} 6 turns of reading with nothing written down. Put what you have established so far in your plan or a notes file under \`.agent/tmp/\` (facts with their source, what is ruled out), then continue. ` +
    `If the rest is more reading across files or pages, delegate it to a scout with what you found and ruled out.`);
  assert.doesNotMatch(note(last), /report|stop|handoff/i);
  assert.deepEqual(h.logsOf("nudges-harness").map((l) => [l.kind, l.mode, l.n]), [["checkpoint", "note", 1]]);
  assert.equal(note(await readTurn(h, 1, "x")), "", "only once until an edit");
});

test("in a spawned child the checkpoint note has no scout pointer (children can't spawn)", async () => {
  const h = await load(["nudges-harness"], { env: { PI_SPAWNED: "1" } });
  let last;
  for (let t = 0; t < 6; t++) last = await readTurn(h, 2, `c${t}-`);
  assert.equal(note(last), `${TAG} 6 turns of reading with nothing written down. Put what you have established so far in your plan or a notes file under \`.agent/tmp/\` (facts with their source, what is ruled out), then continue.`);
  delete process.env.PI_SPAWNED;
});

test("regression: parallel reads count once per turn (2 turns x 6 reads: no checkpoint)", async () => {
  const h = await load(["nudges-harness"]);
  const notes = [];
  for (let t = 0; t < 2; t++) { await h.emit("turn_start"); for (let i = 0; i < 6; i++) notes.push(note(await h.toolResult("read", { path: `f${t}${i}` }, "x"))); }
  assert.deepEqual(notes.filter(Boolean), []);
});

test("regression: a modifying bash command counts as an edit ('already verified' not claimed after sed -i)", async () => {
  const h = await load(["nudges-harness"]);
  await h.toolResult("bash", { command: "pytest -q" }, "3 passed");
  await h.toolResult("bash", { command: "sed -i 's/a/b/' m.py" }, "");
  assert.equal(note(await h.toolResult("bash", { command: "pytest -q" }, "3 passed")), "");
});

test("the same passing check re-run without edits -> 'already verified'", async () => {
  const h = await load(["nudges-harness"]);
  assert.equal(note(await h.toolResult("bash", { command: "pytest -q" }, "3 passed")), "");
  assert.match(note(await h.toolResult("bash", { command: "pytest -q" }, "3 passed")), /already passed/);
  await h.toolResult("edit", { path: "a.py" }, "ok");
  assert.equal(note(await h.toolResult("bash", { command: "pytest -q" }, "3 passed")), "", "edit resets");
});

test("8 git inspection calls in a row -> streak note", async () => {
  const h = await load(["nudges-harness"]);
  let last;
  for (let i = 0; i < 8; i++) last = await h.toolResult("bash", { command: "git status" }, "clean");
  assert.match(note(last), /8 git inspection calls/);
});

test("regression: after a compaction the exploration count starts over", async () => {
  const h = await load(["nudges-harness"]);
  for (let t = 0; t < 5; t++) await readTurn(h, 1, `f${t}`);
  h.bus.emit("harness:context-lost", { paths: "all" });
  const notes = [];
  for (let t = 0; t < 5; t++) notes.push(note(await readTurn(h, 1, `g${t}`)));
  assert.deepEqual(notes.filter(Boolean), [], "5 + 5 read turns around a compaction: no checkpoint yet");
});

test("regression: curl/grep/variable pipelines are turns without an edit (the note never fired in a 168-call loop)", async () => {
  const h = await load(["nudges-harness"]);
  const cmds = ["curl -s https://x.example/a | grep -o 'href=[^ ]*' | sort -u | head", "U=https://x.example/b; curl -s $U > p.html",
    "python3 -c 'print(1)'", "grep -c item p.html", "curl -sI https://x.example/c", "cat p.html | wc -l"];
  let last;
  for (const c of cmds) { await h.emit("turn_start"); last = await h.toolResult("bash", { command: c }, "out"); }
  assert.match(note(last), /6 turns of reading with nothing written down/);
});

test("an edit or write resets the count; bash never does", async () => {
  const h = await load(["nudges-harness"]);
  for (let t = 0; t < 5; t++) await readTurn(h, 1, `a${t}`);
  await h.emit("turn_start"); await h.toolResult("edit", { path: "a.py" }, "ok");
  for (let t = 0; t < 5; t++) assert.equal(note(await readTurn(h, 1, `b${t}`)), "");
  await h.emit("turn_start");
  assert.match(note(await h.toolResult("bash", { command: "sed -i s/a/b/ x" }, "")), /6 turns of reading with nothing written down/);
});

test("no tests ran is not a pass: note, and no 'verified' on the re-run; '10 passed' still verifies", async () => {
  const h = await load(["nudges-harness"]);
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
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "config/nudges.json"), "utf8"));
  for (const [id, r] of Object.entries(cfg.rules)) Object.assign(r, { mode: "note" }, over[id]);
  const f = path.join(tmpdir("nudges-"), "nudges.json");
  fs.writeFileSync(f, JSON.stringify(cfg));
  return { env: { NUDGES_CONFIG: f } };
}
const kinds = (h) => h.logsOf("nudges-harness").map((l) => `${l.kind}:${l.mode}`);

test("a new user prompt starts a new run: counters start over", async () => {
  const h = await load(["nudges-harness"]);
  for (let t = 0; t < 5; t++) await readTurn(h, 1, `p${t}`);
  await h.emit("before_agent_start", { messageType: "user" });
  for (let t = 0; t < 5; t++) assert.equal(note(await readTurn(h, 1, `q${t}`)), "");
  await h.toolResult("bash", { command: "pytest -q" }, "3 passed");
  await h.emit("before_agent_start", { messageType: "user" });
  assert.equal(note(await h.toolResult("bash", { command: "pytest -q" }, "3 passed")), "", "asked again in a new run: not 'already verified'");
});

test("cap: a rule notes twice per run, then is only logged; shadow rules never reach the model", async () => {
  const h = await load(["nudges-harness"]);
  const seen = [];
  for (let i = 0; i < 4; i++) {
    for (let t = 0; t < 6; t++) seen.push(note(await readTurn(h, 1, `r${i}${t}`)));
    await h.emit("turn_start"); await h.toolResult("edit", { path: "a.py" }, "ok");      // re-arms the checkpoint
  }
  assert.equal(seen.filter(Boolean).length, 2);
  assert.deepEqual(kinds(h).filter((k) => k.startsWith("checkpoint")), ["checkpoint:note", "checkpoint:note", "checkpoint:capped", "checkpoint:capped"]);
  assert.ok(kinds(h).includes("batch:shadow"), "single-read turns: batch fired in shadow");
  assert.ok(!seen.some((s) => /one lookup each/.test(s)));
});

test("every rule in the table has a config entry with a mode and a text", async () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "config/nudges.json"), "utf8"));
  const src = fs.readFileSync(path.join(ROOT, "extensions/nudges-harness/rules.ts"), "utf8");
  const ids = [...src.matchAll(/\{ id: "([\w-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(Object.keys(cfg.rules).sort(), [...ids].sort());
  for (const [id, r] of Object.entries(cfg.rules)) {
    assert.match(r.mode, /^(note|shadow|off)$/, id); assert.ok(r.text.length > 20, id);
    assert.doesNotMatch(r.text, /handoff|fresh session|try another way/i, id);
  }
});

// ---- new rules ---------------------------------------------------------------------------------------------------
test("cycle: the same two calls with the same results, three times -> one note; changing results don't count", async () => {
  const h = await load(["nudges-harness"], allNotes());
  let last;
  for (let i = 0; i < 3; i++) {
    await h.toolResult("bash", { command: "make build" }, "error: undefined symbol foo", { isError: true });
    last = await h.toolResult("bash", { command: "nm lib.a | grep foo" }, "");
  }
  assert.match(note(last), /your last 6 calls are the same 2 calls three times over/);
  await h.toolResult("bash", { command: "make build" }, "error: undefined symbol foo", { isError: true });
  assert.equal(kinds(h).filter((k) => k.startsWith("cycle")).length, 1, "the same pattern is reported once");
  const g = await load(["nudges-harness"], allNotes());
  for (let i = 0; i < 4; i++) { await g.toolResult("bash", { command: "make build" }, `error ${i}`); await g.toolResult("bash", { command: "ls build" }, `f${i}`); }
  assert.equal(kinds(g).filter((k) => k.startsWith("cycle")).length, 0);
});

test("cycle is not one call repeated (that is the loop guard's case)", async () => {
  const h = await load(["nudges-harness"], allNotes());
  for (let i = 0; i < 9; i++) await h.toolResult("bash", { command: "ls" }, "a b");
  assert.deepEqual(kinds(h).filter((k) => /^(cycle|repeat)/.test(k)), []);
});

test("repeat: the same call and result four times, spread over the run", async () => {
  const h = await load(["nudges-harness"], allNotes());
  let last;
  for (let i = 0; i < 4; i++) {
    last = await h.toolResult("read", { path: "config.py" }, "TIMEOUT = 3");
    await h.toolResult("bash", { command: `echo ${i}` }, `${i}`);
  }
  assert.equal(kinds(h).filter((k) => k.startsWith("repeat")).length, 1);
  const h2 = await load(["nudges-harness"], allNotes());
  for (let i = 0; i < 3; i++) { await h2.toolResult("read", { path: "config.py" }, "TIMEOUT = 3"); await h2.toolResult("bash", { command: `echo ${i}` }, `${i}`); }
  assert.match(note(await h2.toolResult("read", { path: "config.py" }, "TIMEOUT = 3")), /this exact call 4 times in this task/);
  const h3 = await load(["nudges-harness"], allNotes());
  for (let i = 0; i < 4; i++) { await h3.toolResult("read", { path: "log.txt" }, `line ${i}`); await h3.toolResult("bash", { command: `echo ${i}` }, `${i}`); }
  assert.equal(kinds(h3).filter((k) => k.startsWith("repeat")).length, 0, "a result that changes is polling, not a repeat");
});

test("same-error: three different calls, one error -> the note quotes it; blocks and one repeated call don't count", async () => {
  const h = await load(["nudges-harness"], allNotes());
  const err = "Traceback...\nModuleNotFoundError: No module named 'yaml'";
  await h.toolResult("bash", { command: "python3 run.py" }, err, { isError: true });
  await h.toolResult("bash", { command: "python3 -m run" }, err, { isError: true });
  const r = await h.toolResult("bash", { command: "PYTHONPATH=. python3 run.py" }, err, { isError: true });
  assert.match(note(r), /3 different calls ended in the same error: "ModuleNotFoundError: No module named 'yaml'"/);
  assert.doesNotMatch(note(r), /another way|work around/i);
  const g = await load(["nudges-harness"], allNotes());
  for (const c of ["rm -rf a", "rm -r a", "rm -fr ./a"]) await g.toolResult("bash", { command: c }, "[Blocked by pi-guard: rm]", { isError: true });
  for (let i = 0; i < 3; i++) await g.toolResult("bash", { command: "false" }, "boom at line 3", { isError: true });
  assert.equal(kinds(g).filter((k) => k.startsWith("same-error")).length, 0);
  const k = await load(["nudges-harness"], allNotes());
  for (const n of [12, 40, 7]) await k.toolResult("bash", { command: `curl x/${n}` }, `curl: (22) error ${n}00 after ${n} ms`, { isError: true });
  assert.equal(kinds(k).filter((x) => x.startsWith("same-error")).length, 1, "numbers are folded");
});

test("batch: three turns with one lookup each -> note on the next turn, once per run; batched or mixed turns don't count", async () => {
  const h = await load(["nudges-harness"], allNotes());
  for (let t = 0; t < 3; t++) assert.equal(note(await readTurn(h, 1, `s${t}`)), "");
  assert.match(note(await readTurn(h, 1, "s3")), /3 turns in a row with one lookup each/);
  for (let t = 0; t < 4; t++) await readTurn(h, 1, `u${t}`);
  assert.deepEqual(kinds(h).filter((k) => k.startsWith("batch")), ["batch:note", "batch:capped"]);
  const g = await load(["nudges-harness"], allNotes());
  await readTurn(g, 1, "a"); await readTurn(g, 2, "b"); await readTurn(g, 1, "c"); await readTurn(g, 1, "d");
  await g.emit("turn_start"); await g.toolResult("bash", { command: "make" }, "ok");
  await readTurn(g, 1, "e"); await readTurn(g, 1, "f"); await readTurn(g, 1, "g");
  await g.emit("turn_start");
  assert.equal(note(await g.toolResult("write", { path: "plan.md" }, "ok")), "", "the lookups are over: no note on a write");
  assert.equal(kinds(g).filter((k) => k.startsWith("batch")).length, 0);
});
