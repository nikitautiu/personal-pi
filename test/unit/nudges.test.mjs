import { test } from "node:test";
import assert from "node:assert/strict";
import { load, TAG } from "../harness.mjs";

const note = (r) => r.content.length > 1 ? r.content.at(-1).text : "";

test("12 read-only calls without an edit -> one tagged checkpoint note (logged)", async () => {
  const h = await load(["nudges"]);
  let last;
  for (let i = 0; i < 12; i++) last = await h.toolResult("read", { path: `f${i}` }, "x");
  assert.ok(note(last).startsWith(`${TAG} 12 read-only calls`), note(last));
  assert.equal(h.logsOf("nudges", "note").length, 1);
  assert.equal(note(await h.toolResult("read", { path: "g" }, "x")), "", "only once until an edit");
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
  for (let i = 0; i < 11; i++) await h.toolResult("read", { path: `f${i}` }, "x");
  h.bus.emit("harness:context-lost", { paths: "all" });
  const notes = [];
  for (let i = 0; i < 11; i++) notes.push(note(await h.toolResult("read", { path: `g${i}` }, "x")));
  assert.deepEqual(notes.filter(Boolean), [], "11 + 11 reads around a compaction: no checkpoint yet");
});
