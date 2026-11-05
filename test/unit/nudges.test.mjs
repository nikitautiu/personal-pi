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

test("6 read-only turns without an edit -> one tagged checkpoint note (logged)", async () => {
  const h = await load(["nudges"]);
  let last;
  for (let t = 0; t < 6; t++) last = await readTurn(h, 2, `t${t}-`);
  assert.ok(note(last).startsWith(`${TAG} 6 read-only turns`), note(last));
  assert.equal(h.logsOf("nudges", "note").length, 1);
  assert.equal(note(await readTurn(h, 1, "x")), "", "only once until an edit");
});

test("regression: parallel reads count once per turn (2 turns x 6 reads: no checkpoint)", async () => {
  const h = await load(["nudges"]);
  const notes = [];
  for (let t = 0; t < 2; t++) { await h.emit("turn_start"); for (let i = 0; i < 6; i++) notes.push(note(await h.toolResult("read", { path: `f${t}${i}` }, "x"))); }
  assert.deepEqual(notes.filter(Boolean), []);
});

test("regression: a modifying bash command counts as an edit ('already verified' not claimed after sed -i)", async () => {
  const h = await load(["nudges"]);
  await h.toolResult("bash", { command: "pytest -q" }, "3 passed");
  await h.toolResult("bash", { command: "sed -i 's/a/b/' m.py" }, "");
  assert.equal(note(await h.toolResult("bash", { command: "pytest -q" }, "3 passed")), "");
});

test("the same passing check re-run without edits -> 'already verified'", async () => {
  const h = await load(["nudges"]);
  assert.equal(note(await h.toolResult("bash", { command: "pytest -q" }, "3 passed")), "");
  assert.match(note(await h.toolResult("bash", { command: "pytest -q" }, "3 passed")), /already passed/);
  await h.toolResult("edit", { path: "a.py" }, "ok");
  assert.equal(note(await h.toolResult("bash", { command: "pytest -q" }, "3 passed")), "", "edit resets");
});

test("8 git inspection calls in a row -> streak note", async () => {
  const h = await load(["nudges"]);
  let last;
  for (let i = 0; i < 8; i++) last = await h.toolResult("bash", { command: "git status" }, "clean");
  assert.match(note(last), /8 git inspection calls/);
});

test("regression: after a compaction the exploration count starts over", async () => {
  const h = await load(["nudges"]);
  for (let t = 0; t < 5; t++) await readTurn(h, 1, `f${t}`);
  h.bus.emit("harness:context-lost", { paths: "all" });
  const notes = [];
  for (let t = 0; t < 5; t++) notes.push(note(await readTurn(h, 1, `g${t}`)));
  assert.deepEqual(notes.filter(Boolean), [], "5 + 5 read turns around a compaction: no checkpoint yet");
});
