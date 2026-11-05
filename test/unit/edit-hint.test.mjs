import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, TAG } from "../harness.mjs";

test("failed edit gets the closest lines with numbers", async () => {
  const h = await load(["edit-hint"]);
  fs.writeFileSync(path.join(h.cwd, "m.py"), "import os\n\ndef median(xs):\n    xs = sorted(xs)\n    return xs[len(xs)//2]\n");
  const r = await h.toolResult("edit", { path: "m.py", edits: [{ oldText: "def median(values):\n    xs = sorted(xs)", newText: "x" }] },
    "Could not find the exact text in m.py", { isError: true });
  const note = r.content.at(-1).text;
  assert.ok(note.startsWith(`${TAG} closest lines in m.py`), note);
  assert.match(note, /3: def median\(xs\):/);
  assert.equal(h.logsOf("edit-hint", "hint").length, 1);
});

test("successful edits are untouched", async () => {
  const h = await load(["edit-hint"]);
  const r = await h.toolResult("edit", { path: "m.py", edits: [] }, "ok");
  assert.equal(r.content.length, 1);
});
