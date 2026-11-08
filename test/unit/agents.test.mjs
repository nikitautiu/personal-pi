// Agent types (config/agents/*.md): generated files in sync, launcher flags per type.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { ROOT } from "../harness.mjs";

const py = (args, env = {}) => execFileSync("python3", ["-I", ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, ...env } });
const argv = (...a) => JSON.parse(py([path.join(ROOT, "tools/pi-agent"), ...a, "--print-argv"], { PI_AGENT_LAUNCHER: "/x/pi-local" }));

test("generated files are in sync with config/agents (run tools/gen-agents.py)", () => {
  assert.match(py([path.join(ROOT, "tools/gen-agents.py"), "--check"]), /up to date/);
});

test("worker: medium thinking, budget, one skill, role prompt in the system addendum, spawned env", () => {
  const { exec, env } = argv("worker", "--spawned", "fix the parser");
  assert.equal(exec[0], "/x/pi-local");
  assert.deepEqual(exec.slice(1, 3), ["--thinking", "medium"]);
  assert.ok(exec.includes("--no-skills") && exec.some((x) => x.endsWith("skills/wait-and-watch")));
  assert.match(exec[exec.indexOf("--append-system-prompt") + 1], /^You are a worker/);
  assert.equal(exec.at(-1), "fix the parser");
  assert.deepEqual(env, { PI_AGENT_TYPE: "worker", PI_THINK_BUDGET: "6144/3072", PI_SPAWNED: "1", PI_GUARD_NO_ASK: "1", PI_AGENT_LOCATION: "local" });
});

test("scout: read-only tool allowlist, low thinking", () => {
  const { exec } = argv("scout", "find X");
  assert.equal(exec[exec.indexOf("--tools") + 1].split(",").includes("edit"), false);
  assert.deepEqual(exec.slice(1, 3), ["--thinking", "low"]);
});

test("general (key pi): no prompt flags, helper lines prefixed to the brief, also after --fork", () => {
  for (const extra of [[], ["--fork", "/s/p.jsonl"]]) {
    const { exec, env } = argv("pi", "--spawned", ...extra, "think about Y");
    assert.deepEqual(exec.slice(1, -1), extra, "system prompt untouched (fork reuses the parent's cache)");
    assert.match(exec.at(-1), /^You are a spawned helper \(general\)[\s\S]*\n\nthink about Y$/);
    assert.equal(env.PI_THINK_BUDGET, undefined);
  }
});

test("pi-child alias = worker, spawned", () => {
  const out = JSON.parse(execFileSync("bash", ["-c", `ln -sfn "${ROOT}/tools/pi-agent" "$T/pi-child" && "$T/pi-child" brief --print-argv`],
    { encoding: "utf8", env: { ...process.env, PI_AGENT_LAUNCHER: "/x/pi-local", T: execFileSync("mktemp", ["-d"], { encoding: "utf8" }).trim() } }));
  assert.equal(out.env.PI_AGENT_TYPE, "worker");
  assert.equal(out.env.PI_SPAWNED, "1");
});
