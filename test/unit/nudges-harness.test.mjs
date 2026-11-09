import { test } from "node:test";
import assert from "node:assert/strict";
import { load, TAG } from "../harness.mjs";

const note = (r) => r.content.length > 1 ? r.content.at(-1).text : "";

// one turn with n parallel reads; returns a result-like object whose last part is the turn's note (if any)
async function readTurn(h, n, tag) {
  await h.emit("turn_start");
  let withNote, last;
  for (let i = 0; i < n; i++) { last = await h.toolResult("read", { path: `${tag}${i}` }, "x"); if (note(last)) withNote = last; }
  return withNote ?? last;
}

test("6 turns without an edit -> one tagged checkpoint note, no exit cue (logged)", async () => {
  const h = await load(["nudges-harness"]);
  let last;
  for (let t = 0; t < 6; t++) last = await readTurn(h, 2, `t${t}-`);
  assert.equal(note(last), `${TAG} 6 turns without an edit. In one line: your current step and its done-when; then continue. ` +
    `If the rest is more reading across files or pages, hand it to a scout with what you found and ruled out.`);
  assert.doesNotMatch(note(last), /report|stop|handoff/i);
  assert.equal(h.logsOf("nudges-harness", "note").length, 1);
  assert.equal(note(await readTurn(h, 1, "x")), "", "only once until an edit");
});

test("in a spawned child the checkpoint note has no scout pointer (children can't spawn)", async () => {
  const h = await load(["nudges-harness"], { env: { PI_SPAWNED: "1" } });
  let last;
  for (let t = 0; t < 6; t++) last = await readTurn(h, 2, `c${t}-`);
  assert.equal(note(last), `${TAG} 6 turns without an edit. In one line: your current step and its done-when; then continue.`);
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
  assert.match(note(last), /6 turns without an edit/);
});

test("an edit or write resets the count; bash never does", async () => {
  const h = await load(["nudges-harness"]);
  for (let t = 0; t < 5; t++) await readTurn(h, 1, `a${t}`);
  await h.emit("turn_start"); await h.toolResult("edit", { path: "a.py" }, "ok");
  for (let t = 0; t < 5; t++) assert.equal(note(await readTurn(h, 1, `b${t}`)), "");
  await h.emit("turn_start");
  assert.match(note(await h.toolResult("bash", { command: "sed -i s/a/b/ x" }, "")), /6 turns without an edit/);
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
