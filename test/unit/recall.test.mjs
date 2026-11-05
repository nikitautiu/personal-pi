// recall skill: recall.py over synthetic session files (pi session format v3), no model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT, TMP } from "../harness.mjs";

const SCRIPT = path.join(ROOT, "skills/recall/recall.py");
const root = fs.mkdtempSync(path.join(TMP, "recall-"));
const proj = fs.mkdirSync(path.join(root, "proj"), { recursive: true }) ?? path.join(root, "proj");
const other = fs.mkdirSync(path.join(root, "other"), { recursive: true }) ?? path.join(root, "other");
const sdir = path.join(root, "sessions");

function session(file, { id, cwd, ts, entries }) {
  const lines = [{ type: "session", version: 3, id, timestamp: ts, cwd }, ...entries];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}
const msg = (role, content) => ({ type: "message", message: { role, content } });
session(path.join(sdir, "--proj--", "a.jsonl"), {
  id: "0190aaaa-0000-7000-8000-00000000aaaa", cwd: proj, ts: "2026-11-01T10:00:00.000Z", entries: [
    { type: "session_info", name: "cache work" },
    msg("user", "let's name the cache flag FROSTBITE"),
    msg("assistant", [{ type: "thinking", thinking: "secret thinking FROSTBITE" }, { type: "text", text: "Named it FROSTBITE in config.py." },
      { type: "toolCall", id: "c1", name: "edit", arguments: {} }]),
    msg("toolResult", [{ type: "text", text: "tool output FROSTBITE line" }]),
    msg("user", [{ type: "text", text: "and the [harness:ab12] note?" }]),
    { type: "compaction", summary: "Goal: cache flag. Decision: FROSTBITE." },
    msg("user", "x".repeat(3000)),
  ] });
session(path.join(sdir, "--proj--", "b.jsonl"), {
  id: "0190bbbb-0000-7000-8000-00000000bbbb", cwd: proj, ts: "2026-11-03T10:00:00.000Z", entries: [msg("user", "unrelated task")] });
session(path.join(sdir, "--proj--", "current.jsonl"), {
  id: "0190cccc-0000-7000-8000-00000000cccc", cwd: proj, ts: "2026-11-05T10:00:00.000Z", entries: [msg("user", "what was the FROSTBITE flag?")] });
session(path.join(sdir, "--other--", "c.jsonl"), {
  id: "0190dddd-0000-7000-8000-00000000dddd", cwd: other, ts: "2026-11-02T10:00:00.000Z", entries: [msg("user", "FROSTBITE in another project")] });

const run = (...args) => execFileSync("python3", ["-I", SCRIPT, ...args], {
  cwd: path.join(root, "proj"), encoding: "utf8",
  env: { ...process.env, PI_CODING_AGENT_SESSION_DIR: sdir, PI_SESSION_ID: "0190cccc-0000-7000-8000-00000000cccc" } });

test("list: this project only, newest first, current session skipped, name and summary marker", () => {
  const out = run("list");
  assert.ok(out.indexOf("s:0000bbbb") < out.indexOf("s:0000aaaa"), out);
  assert.match(out, /s:0000aaaa "cache work"\s+3 user msgs\s+\[summary\]/);
  assert.doesNotMatch(out, /s:0000cccc|s:0000dddd/);
  assert.match(run("list", "--all"), /s:0000dddd/);
});

test("search: user/assistant/summary text only - never tool output or thinking; tags quoted", () => {
  const out = run("search", "frostbite");
  assert.match(out, /s:0000aaaa user: let's name the cache flag FROSTBITE/);
  assert.match(out, /s:0000aaaa assistant: Named it FROSTBITE in config\.py\./);
  assert.match(out, /s:0000aaaa summary: Goal: cache flag/);
  assert.doesNotMatch(out, /tool output|secret thinking|another project|what was the FROSTBITE/);
  assert.match(run("search", "harness"), /\[quoted-harness:ab12\]/);
  assert.match(run("search", "nothing-like-this"), /no matches for nothing-like-this in 2 earlier sessions of this project/);
  assert.match(run("search", "--all", "FROSTBITE"), /another project/);
});

test("show: by id fragment, summary first, entries capped; --around keeps matches + neighbours", () => {
  const out = run("show", "s:0000aaaa");
  const lines = out.split("\n");
  assert.match(lines[1], /^summary: Goal: cache flag/);
  assert.match(out, /chars cut\]/);
  assert.ok(out.length < 10200);
  const ar = run("show", "aaaa", "--around", "harness");
  assert.match(ar, /quoted-harness/);
  assert.doesNotMatch(ar, /x{100}/, "far entries left out");
  assert.match(run("show", "0000"), /sessions match 0000; use a longer id/);
  assert.match(run("show", "zzzz"), /no earlier session matching zzzz/);
});
