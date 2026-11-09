import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, TAG } from "../harness.mjs";

test("python syntax error after a write -> one tagged note, max 3 times for the same error", async () => {
  const h = await load(["edit-harness/syntax"]);
  fs.writeFileSync(path.join(h.cwd, "bad.py"), "def f(:\n  pass\n");
  for (let i = 1; i <= 4; i++) {
    const r = await h.toolResult("write", { path: "bad.py" }, "written");
    if (i <= 3) assert.ok(r.content.at(-1).text.startsWith(`${TAG} syntax check bad.py: line 1`), r.content.at(-1).text);
    else assert.equal(r.content.length, 1);
  }
  assert.equal(h.logsOf("edit-harness", "error").length, 3);
});

test("valid files and unknown languages: no note", async () => {
  const h = await load(["edit-harness/syntax"]);
  fs.writeFileSync(path.join(h.cwd, "ok.py"), "x = 1\n");
  fs.writeFileSync(path.join(h.cwd, "a.rs"), "fn main( {");
  assert.equal((await h.toolResult("write", { path: "ok.py" }, "w")).content.length, 1);
  assert.equal((await h.toolResult("write", { path: "a.rs" }, "w")).content.length, 1);
});

test("regression: JSONC files (tsconfig, .vscode, *.jsonc) are not reported as broken JSON", async () => {
  const h = await load(["edit-harness/syntax"]);
  fs.mkdirSync(path.join(h.cwd, ".vscode"));
  for (const f of ["tsconfig.json", "tsconfig.build.json", ".vscode/settings.json", "a.jsonc", "devcontainer.json"]) {
    fs.writeFileSync(path.join(h.cwd, f), '{ // comment\n "a": 1, }\n');
    assert.equal((await h.toolResult("write", { path: f }, "w")).content.length, 1, f);
  }
  fs.writeFileSync(path.join(h.cwd, "data.json"), "{ bad");
  assert.equal((await h.toolResult("write", { path: "data.json" }, "w")).content.length, 2, "plain JSON still checked");
});
