// Agent types (config/agents/*.md): generated files in sync, launcher flags per type.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { ROOT } from "../harness.mjs";

const py = (args, env = {}) => execFileSync("python3", ["-I", ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, ...env } });
const argv = (...a) => JSON.parse(py([path.join(ROOT, "tools/pi-agent"), ...a, "--print-argv"], { PI_AGENT_LAUNCHER: "/x/pi-local" }));

test("generated files are in sync with config/agents (run tools/gen-agents.py)", () => {
  assert.match(py([path.join(ROOT, "tools/gen-agents.py"), "--check"]), /up to date/);
});

test("worker: effort medium, one skill, role prompt in the system addendum, spawned env", () => {
  const { exec, env } = argv("worker", "--spawned", "fix the parser");
  assert.equal(exec[0], "/x/pi-local");
  assert.deepEqual(exec.slice(1, 3), ["--thinking", "medium"]);
  assert.ok(exec.includes("--no-skills") && exec.some((x) => x.endsWith("skills/wait-and-watch")));
  assert.match(exec[exec.indexOf("--append-system-prompt") + 1], /^You are a worker/);
  assert.equal(exec.at(-1), "fix the parser");
  assert.deepEqual(env, { PI_AGENT_TYPE: "worker", PI_SPAWNED: "1", PI_GUARD_NO_ASK: "1", PI_AGENT_LOCATION: "local" });
});

test("scout: read-only tool allowlist, effort medium", () => {
  const { exec } = argv("scout", "find X");
  assert.equal(exec[exec.indexOf("--tools") + 1].split(",").includes("edit"), false);
  assert.deepEqual(exec.slice(1, 3), ["--thinking", "medium"]);
});

test("general: fresh = role prompt in the system addendum, no thinking/budget/tool/skill flags", () => {
  const { exec, env } = argv("general", "--spawned", "think about Y");
  assert.deepEqual(exec.slice(1, 2), ["--append-system-prompt"]);
  assert.equal(exec.at(-1), "think about Y");
  assert.equal(env.PI_THINK_BUDGET, undefined);
});

test("fork: no prompt-changing flags for any type; the card goes into the brief", () => {
  for (const t of ["scout", "worker", "general"]) {
    const { exec, env } = argv(t, "--spawned", "--fork", "/s/p.jsonl", "check X");
    assert.deepEqual(exec.slice(1, -1), ["--fork", "/s/p.jsonl"], `${t}: prefix untouched`);
    const msg = exec.at(-1);
    assert.match(msg, new RegExp(`^\\[fork: ${t}\\] You are a fork of this session`));
    assert.match(msg, /\n\nTask: check X$/);
    assert.equal(env.PI_FORKED, "1");
  }
  const scout = argv("scout", "--fork", "/s/p.jsonl", "x").exec.at(-1);
  assert.match(scout, /Reasoning effort is set to medium\./);
  assert.match(scout, /Tools: read, bash, .* only \(others are blocked\)/);
  assert.match(scout, /Skills: recall, web-research, code-search only\./);
  assert.match(scout, /You are a scout/);
  const general = argv("general", "--fork", "/s/p.jsonl", "x").exec.at(-1);
  assert.doesNotMatch(general, /Reasoning effort|Tools:|Skills:/, "inherit = nothing to say");
});

test("answer (lean): replaced system prompt, no AGENTS.md, no skills, thinking off, PI_AGENT_LEAN", () => {
  const { exec, env } = argv("answer", "--spawned", "Q");
  assert.deepEqual(exec.slice(1, 3), ["--thinking", "off"]);
  assert.ok(exec.includes("--no-context-files") && exec.includes("--no-skills"));
  assert.ok(!exec.includes("--append-system-prompt"));
  assert.match(exec[exec.indexOf("--system-prompt") + 1], /^You answer one question from the files/);
  assert.equal(env.PI_AGENT_LEAN, "1");
  assert.equal(argv("scout", "Q").env.PI_AGENT_LEAN, undefined);
});

test("card validation: unknown field, unknown preset, worktree + fork", () => {
  const dir = execFileSync("mktemp", ["-d"], { encoding: "utf8" }).trim();
  fs.copyFileSync(path.join(ROOT, "config/agents/models.json"), path.join(dir, "models.json"));
  const check = (front) => {
    fs.writeFileSync(path.join(dir, "x.md"), `---\nname: x\ndescription: test type\n${front}\n---\nbody\n`);
    try { py(["-c", "import sys; sys.path.insert(0, sys.argv[1]); import agents; agents.load_all()", path.join(ROOT, "tools")], { PI_AGENTS_DIR: dir }); return "ok"; }
    catch (e) { return String(e.stderr); }
  };
  assert.equal(check("model: local"), "ok");
  assert.match(check("key: x"), /unknown field 'key'/);
  assert.match(check("model: local-huge"), /not a preset/);
  assert.match(check("isolation: worktree"), /can't be combined with fork/);
  assert.equal(check("isolation: worktree\nmodes: spawn"), "ok");
  assert.match(check("systemPrompt: replace"), /lean type .* can't fork/);
  assert.match(check("agentsMd: false"), /lean type .* can't fork/);
  assert.equal(check("agentsMd: false\nsystemPrompt: replace\nmodes: spawn\neffort: off"), "ok");
  assert.match(check("effort: max"), /effort must be one of/);
});

test("pi-child alias = worker, spawned", () => {
  const out = JSON.parse(execFileSync("bash", ["-c", `ln -sfn "${ROOT}/tools/pi-agent" "$T/pi-child" && "$T/pi-child" brief --print-argv`],
    { encoding: "utf8", env: { ...process.env, PI_AGENT_LAUNCHER: "/x/pi-local", T: execFileSync("mktemp", ["-d"], { encoding: "utf8" }).trim() } }));
  assert.equal(out.env.PI_AGENT_TYPE, "worker");
  assert.equal(out.env.PI_SPAWNED, "1");
});
