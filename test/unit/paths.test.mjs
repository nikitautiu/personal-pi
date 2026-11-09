// Regression (reviewer 4): "~/x" and "@x" must mean what pi's tools make of them (home dir / x), not "<cwd>/~/x".
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { load, TAG, TMP } from "../harness.mjs";

async function withHome(fn) {
  const home = fs.mkdtempSync(path.join(TMP, "pi-ext-home-"));
  const prev = process.env.HOME; process.env.HOME = home;
  try { return await fn(home); } finally { process.env.HOME = prev; }
}

test("path-guard: ~/x is outside the project", () => withHome(async () => {
  const h = await load(["edit-harness/path"]);
  assert.equal((await h.toolCall("write", { path: "~/notes.txt", content: "x" })).block, true);
  assert.equal((await h.toolCall("write", { path: "@src/a.py", content: "x" })).block, undefined, "@ prefix = project path");
}));

test("write-guard: an unread existing ~/file is protected", () => withHome(async (home) => {
  const h = await load(["edit-harness/write"]);
  fs.writeFileSync(path.join(home, "f.txt"), "old");
  assert.equal((await h.toolCall("write", { path: "~/f.txt", content: "new" })).block, true);
}));

test("syntax-check: ~/bad.py is checked (not a fake FileNotFoundError)", () => withHome(async (home) => {
  const h = await load(["edit-harness/syntax"]);
  fs.writeFileSync(path.join(home, "bad.py"), "def f(:\n");
  const r = await h.toolResult("write", { path: "~/bad.py" }, "w");
  assert.match(r.content.at(-1).text, new RegExp(`^\\${TAG} syntax check ~/bad.py: line 1`));
}));

test("edit-hint: ~/file gets a hint", () => withHome(async (home) => {
  const h = await load(["edit-harness/hint", "read-harness/missing"]);
  fs.writeFileSync(path.join(home, "m.py"), "def median(xs):\n    return 1\n");
  const r = await h.toolResult("edit", { path: "~/m.py", edits: [{ oldText: "def median(values):", newText: "x" }] },
    "Could not find the exact text", { isError: true });
  assert.match(r.content.at(-1).text, /closest lines/);
}));

test("context-guard: ~/file and its absolute path share one cache entry", () => withHome(async (home) => {
  const h = await load(["read-harness/guard"]);
  fs.writeFileSync(path.join(home, "c.py"), "x\n");
  await h.call("read", { path: "~/c.py" }, "x");
  assert.equal((await h.toolCall("read", { path: path.join(home, "c.py") })).block, true);
}));
