import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { load, TAG } from "../harness.mjs";

const long = Array.from({ length: 400 }, (_, i) => `line ${i + 1}`).join("\n");

test("short output is untouched", async () => {
  const h = await load(["bash-cap"]);
  const r = await h.call("bash", { command: "ls" }, "a\nb");
  assert.equal(r.text, "a\nb");
  assert.equal(h.logs.length, 0);
});

test("long output: head + tail + tagged note + full output saved + logged", async () => {
  const h = await load(["bash-cap"]);
  const r = await h.call("bash", { command: "seq 1 400" }, long);
  assert.match(r.text, /^line 1\n/);
  assert.match(r.text, /line 400\n/);
  const note = r.text.split("\n").at(-1);
  assert.ok(note.startsWith(`${TAG} output capped:`), note);
  const file = /Full output: (\S+) /.exec(note)[1];
  assert.equal(fs.readFileSync(file, "utf8"), long);
  assert.equal(h.logsOf("bash-cap", "capped").length, 1);
});

test("commands already limited with | head / tail / wc are left alone", async () => {
  const h = await load(["bash-cap"]);
  const r = await h.call("bash", { command: "seq 1 400 | tail -400" }, long);
  assert.equal(r.text, long);
});

test("regression: full output goes to the temp dir (not the repo); same output -> same note", async () => {
  const os = await import("node:os"); const path = await import("node:path");
  const h = await load(["bash-cap"]);
  const a = await h.call("bash", { command: "seq 1 400" }, long);
  const b = await h.call("bash", { command: "seq 1 400" }, long);
  const file = /Full output: (\S+) /.exec(a.text)[1];
  assert.ok(file.startsWith(path.join(os.tmpdir(), "pi-bash-cap")), file);
  assert.equal(fs.existsSync(path.join(h.cwd, ".agent")), false);
  assert.equal(a.text, b.text, "identical results (loop-guard can see the repeat)");
});

test("regression: when pi already kept only the tail, the note gives the real line numbers", async () => {
  const h = await load(["bash-cap"]);
  const tail = Array.from({ length: 2000 }, (_, i) => `line ${i + 3001}`).join("\n") + "\n\n[Showing lines 3001-5000 of 5000. Full output: /tmp/pi-bash-x.log]";
  const r = await h.call("bash", { command: "big" }, tail, { details: { truncation: { truncated: true, totalLines: 5000, outputLines: 2000 }, fullOutputPath: "/tmp/pi-bash-x.log" } });
  const note = r.text.split("\n").at(-1);
  assert.match(note, /lines 3001-30\d\d and the last \d+ of 5000 lines/);
  assert.match(note, /Full output: \/tmp\/pi-bash-x\.log/);
});
