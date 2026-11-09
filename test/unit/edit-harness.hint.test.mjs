import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, TAG } from "../harness.mjs";

test("failed edit gets the closest lines with numbers", async () => {
  const h = await load(["edit-harness/hint", "read-harness/missing"]);
  fs.writeFileSync(path.join(h.cwd, "m.py"), "import os\n\ndef median(xs):\n    xs = sorted(xs)\n    return xs[len(xs)//2]\n");
  const r = await h.toolResult("edit", { path: "m.py", edits: [{ oldText: "def median(values):\n    xs = sorted(xs)", newText: "x" }] },
    "Could not find the exact text in m.py", { isError: true });
  const note = r.content.at(-1).text;
  assert.ok(note.startsWith(`${TAG} closest lines in m.py`), note);
  assert.match(note, /3: def median\(xs\):/);
  assert.equal(h.logsOf("edit-harness", "hint").length, 1);
});

test("successful edits are untouched", async () => {
  const h = await load(["edit-harness/hint", "read-harness/missing"]);
  const r = await h.toolResult("edit", { path: "m.py", edits: [] }, "ok");
  assert.equal(r.content.length, 1);
});

test("no close match: how to pick oldText (1-3 unique lines from a fresh read)", async () => {
  const h = await load(["edit-harness/hint", "read-harness/missing"]);
  fs.writeFileSync(path.join(h.cwd, "m.py"), "import os\n");
  const r = await h.toolResult("edit", { path: "m.py", edits: [{ oldText: "completely different text here", newText: "x" }] },
    "Could not find the exact text in m.py", { isError: true });
  assert.equal(r.content.at(-1).text, `${TAG} no close match in m.py. Read the range you want to change, then copy 1-3 unique lines from it verbatim as oldText.`);
});

test("read of a missing file: same-name files in the project, or how to find it (logged)", async () => {
  const h = await load(["edit-harness/hint", "read-harness/missing"]);
  fs.mkdirSync(path.join(h.cwd, "src/util"), { recursive: true });
  fs.mkdirSync(path.join(h.cwd, "node_modules/x"), { recursive: true });
  fs.writeFileSync(path.join(h.cwd, "src/util/Helpers.py"), "");
  fs.writeFileSync(path.join(h.cwd, "node_modules/x/helpers.py"), "");
  const err = "ENOENT: no such file or directory, access '/p/helpers.py'";
  const r = await h.toolResult("read", { path: "helpers.py" }, err, { isError: true });
  assert.equal(r.content.at(-1).text, `${TAG} helpers.py doesn't exist. Files with that name in the project: src/util/Helpers.py`);
  const r2 = await h.toolResult("read", { path: "nope.py" }, err, { isError: true });
  assert.match(r2.content.at(-1).text, /no file named nope\.py is in the project\. Find the right path with rg --files/);
  assert.equal((await h.toolResult("read", { path: "a.py" }, "Offset 9 is beyond end of file", { isError: true })).content.length, 1);
  assert.equal(h.logsOf("read-harness", "missing-file").length, 2);
});
