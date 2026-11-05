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
