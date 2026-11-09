import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { load, TAG } from "../harness.mjs";

const long = Array.from({ length: 3000 }, (_, i) => `line ${i + 1}`).join("\n");   // ~30 KB: over the 12 KB budget

test("short output is untouched", async () => {
  const h = await load(["bash-harness/cap"]);
  const r = await h.call("bash", { command: "ls" }, "a\nb");
  assert.equal(r.text, "a\nb");
  assert.equal(h.logs.length, 0);
});

test("long output: head + tail + tagged note + full output saved + logged", async () => {
  const h = await load(["bash-harness/cap"]);
  const r = await h.call("bash", { command: "make" }, long);
  assert.match(r.text, /^line 1\n/);
  assert.match(r.text, /line 3000\n/);
  assert.ok(Buffer.byteLength(r.text) < 13000, "within the budget (+ note)");
  const note = r.text.split("\n").at(-1);
  assert.ok(note.startsWith(`${TAG} output capped at ~12 KB: lines 1-`), note);
  const file = /Full output: (\S+) /.exec(note)[1];
  assert.equal(fs.readFileSync(file, "utf8"), long);
  assert.equal(h.logsOf("bash-harness", "capped").length, 1);
});

test("commands already limited with | head / tail / wc are left alone", async () => {
  const h = await load(["bash-harness/cap"]);
  const r = await h.call("bash", { command: "seq 1 3000 | tail -3000" }, long);
  assert.equal(r.text, long);
});

test("regression: full output goes to the temp dir (not the repo); same output -> same note", async () => {
  const os = await import("node:os"); const path = await import("node:path");
  const h = await load(["bash-harness/cap"]);
  const a = await h.call("bash", { command: "make" }, long);
  const b = await h.call("bash", { command: "make" }, long);
  const file = /Full output: (\S+) /.exec(a.text)[1];
  assert.ok(file.startsWith(path.join(os.tmpdir(), "pi-bash-cap")), file);
  assert.equal(fs.existsSync(path.join(h.cwd, ".agent")), false);
  assert.equal(a.text, b.text, "identical results (loop-guard can see the repeat)");
});

test("regression: when pi already kept only the tail, the note gives the real line numbers", async () => {
  const h = await load(["bash-harness/cap"]);
  const tail = Array.from({ length: 2000 }, (_, i) => `line ${i + 3001}`).join("\n") + "\n\n[Showing lines 3001-5000 of 5000. Full output: /tmp/pi-bash-x.log]";
  const r = await h.call("bash", { command: "big" }, tail, { details: { truncation: { truncated: true, totalLines: 5000, outputLines: 2000 }, fullOutputPath: "/tmp/pi-bash-x.log" } });
  const note = r.text.split("\n").at(-1);
  assert.match(note, /lines 3001-3\d{3} and the last \d+ of 5000 lines/);
  assert.match(note, /Full output: \/tmp\/pi-bash-x\.log/);
});

test("regression: many short lines under the size budget pass untouched (seq 1 400, ls)", async () => {
  const h = await load(["bash-harness/cap"]);
  const seq = Array.from({ length: 400 }, (_, i) => String(i + 1)).join("\n");
  assert.equal((await h.call("bash", { command: "seq 1 400" }, seq)).text, seq);
  const ls = Array.from({ length: 300 }, (_, i) => `src/module_${i}/component_${i}.py`).join("\n");   // ~10 KB
  assert.equal((await h.call("bash", { command: "find src -name '*.py'" }, ls)).text, ls);
});

test("regression: one huge line is cut inside the line, start and end kept", async () => {
  const h = await load(["bash-harness/cap"]);
  const blob = "{" + "\"k\":\"" + "x".repeat(200000) + "\"}";
  const r = await h.call("bash", { command: "cat dump.json" }, blob);
  assert.ok(r.text.startsWith("{\"k\":\"xxx"));
  assert.match(r.text, /…\[\d+ chars cut\]…/);
  assert.ok(r.text.split("\n")[0].endsWith("xx\"}"));
  assert.ok(Buffer.byteLength(r.text) < 13000);
});

test("the note suggests searching the saved output for errors", async () => {
  const h = await load(["bash-harness/cap"]);
  const r = await h.call("bash", { command: "make" }, long);
  assert.match(r.text.split("\n").at(-1), /rg -n 'error\|fail'/);
});
