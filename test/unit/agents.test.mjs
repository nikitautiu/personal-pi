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
  assert.equal(check("model: local\nremoteModel: deepseek\nmaxTurns: 30\nremoteMaxTurns: 50"), "ok");
  assert.equal(check("remoteModel: inherit"), "ok");
  assert.match(check("remoteModel: local"), /remoteModel must be inherit or a remote preset/);
  assert.match(check("remoteModel: deepseek\nremote: false"), /remoteModel on a type with remote: false/);
  assert.match(check("remoteMaxTurns: many"), /remoteMaxTurns must be a whole number/);
});

test("pi-child alias = worker, spawned", () => {
  const out = JSON.parse(execFileSync("bash", ["-c", `ln -sfn "${ROOT}/tools/pi-agent" "$T/pi-child" && "$T/pi-child" brief --print-argv`],
    { encoding: "utf8", env: { ...process.env, PI_AGENT_LAUNCHER: "/x/pi-local", T: execFileSync("mktemp", ["-d"], { encoding: "utf8" }).trim() } }));
  assert.equal(out.env.PI_AGENT_TYPE, "worker");
  assert.equal(out.env.PI_SPAWNED, "1");
});

const rargv = (env, ...a) => JSON.parse(py([path.join(ROOT, "tools/pi-agent"), ...a, "--print-argv"],
  { PI_AGENT_LAUNCHER: "/x/pi-local", PI_AGENT_REMOTE_LAUNCHER: "/x/pi-remote", PI_SESSION_PRESET: "", ...env }));

test("<type>.<preset> launches the same card through pi-remote on that preset", () => {
  const { exec, env } = rargv({}, "worker.deepseek", "--spawned", "fix it");
  assert.equal(exec[0], "/x/pi-remote");
  assert.deepEqual(exec.slice(1, 5), ["--preset", "deepseek", "--thinking", "medium"]);
  assert.equal(env.PI_AGENT_LOCATION, "remote");
  assert.equal(env.PI_AGENT_TYPE, "worker", "the card (turn cap, fork tools) stays the type's");
  const local = argv("worker", "--spawned", "fix it").exec;
  assert.deepEqual(exec.slice(3), local.slice(1), "same card flags as worker");
  assert.deepEqual(rargv({}, "scout.glm", "x").exec.slice(1, 3), ["--preset", "glm"]);
  const fork = rargv({}, "general.glm", "--spawned", "--fork", "/s/p.jsonl", "x").exec;
  assert.deepEqual(fork.slice(1, 5), ["--preset", "glm", "--fork", "/s/p.jsonl"], "fork: only the preset added");
  assert.equal(rargv({ PI_SESSION_PRESET: "glm" }, "general.deepseek", "x").exec[2], "deepseek", "the named model beats the parent's");
  assert.throws(() => rargv({}, "worker.gpt", "x"), /'gpt' is not a remote preset/);
  assert.throws(() => rargv({}, "worker.local", "x"), /'local' is not a remote preset/);
  assert.throws(() => rargv({}, "answer.deepseek", "x"), /answer can't run on a remote model/);
});

test("generated start keys: every type that may run remotely x every remote preset, all ask", () => {
  const shell = JSON.parse(fs.readFileSync(path.join(ROOT, "desktop/pi/interactive-shell.json"), "utf8")).spawn;
  const rules = JSON.parse(fs.readFileSync(path.join(ROOT, "config/settings.json"), "utf8")).guard.rules.interactive_shell;
  for (const t of ["worker", "scout", "general"]) for (const p of ["deepseek", "glm"]) {
    assert.deepEqual(shell.defaultArgs[`${t}.${p}`], [`${t}.${p}`, "--spawned"]);
    assert.equal(rules[`spawn:${t}.${p}`], "ask");
  }
  assert.equal(shell.commands["answer.deepseek"], undefined, "remote: false");
  assert.equal(rules["spawn:answer.deepseek"], undefined);
  assert.match(fs.readFileSync(path.join(ROOT, "config/AGENTS.md"), "utf8"), /`model: "deepseek"` \(DeepSeek V4\.1 Flash\) or `model: "glm"`/);
});

test("model: inherit follows a remote parent (PI_SESSION_PRESET), local otherwise", () => {
  assert.equal(rargv({ PI_SESSION_PRESET: "deepseek" }, "general", "--spawned", "x").exec[0], "/x/pi-remote");
  assert.equal(rargv({ PI_SESSION_PRESET: "deepseek" }, "general", "--spawned", "x").env.PI_AGENT_LOCATION, "remote");
  assert.equal(rargv({}, "general", "x").exec[0], "/x/pi-local");
  assert.equal(rargv({ PI_SESSION_PRESET: "nope" }, "general", "x").exec[0], "/x/pi-local");
  assert.equal(rargv({ PI_SESSION_PRESET: "deepseek" }, "answer", "x").exec[0], "/x/pi-local", "model: local without remoteModel stays local");
});

test("remoteModel: a remote parent starts the card's remoteModel, a local one its model; an explicit preset wins", () => {
  const preset = (env, key) => { const d = rargv(env, key, "--spawned", "x"); const i = d.exec.indexOf("--preset"); return [d.exec[0], i < 0 ? "" : d.exec[i + 1], d.env.PI_AGENT_LOCATION]; };
  assert.deepEqual(preset({}, "scout"), ["/x/pi-local", "", "local"]);
  assert.deepEqual(preset({ PI_SESSION_PRESET: "deepseek" }, "scout"), ["/x/pi-remote", "deepseek", "remote"]);
  assert.deepEqual(preset({ PI_SESSION_PRESET: "glm" }, "scout"), ["/x/pi-remote", "deepseek", "remote"], "scout: remoteModel deepseek, not the parent's glm");
  assert.deepEqual(preset({ PI_SESSION_PRESET: "glm" }, "general"), ["/x/pi-remote", "glm", "remote"], "general: remoteModel inherit");
  assert.deepEqual(preset({ PI_SESSION_PRESET: "deepseek" }, "scout.glm"), ["/x/pi-remote", "glm", "remote"], "the start key's preset wins");
  assert.deepEqual(preset({}, "worker.deepseek"), ["/x/pi-remote", "deepseek", "remote"]);
});

test("pi-remote: provider by window, preset model, env for children", () => {
  const r = (env, ...a) => JSON.parse(py([path.join(ROOT, "tools/pi-remote"), ...a, "--print-argv"],
    { PI_BIN: "/x/pi", PI_REMOTE_CTX: "", PI_REMOTE_PRESET: "", ...env }));
  const d = r({}, "-p", "hi");
  assert.deepEqual(d.exec, ["/x/pi", "--provider", "remote-400k", "--model", "deepseek/deepseek-v4.1-flash-1017", "-p", "hi"]);
  assert.equal(d.env.PI_SESSION_PRESET, "deepseek");
  assert.equal(d.env.PI_REMOTE_CTX, "400k", "default preset deepseek: 400k (preset provider)");
  assert.equal(d.env.THINK_BUDGET_DISABLE, undefined);
  const g = r({}, "--preset", "glm");
  assert.deepEqual(g.exec.slice(1, 5), ["--provider", "remote-256k", "--model", "z-ai/glm-5.3"], "glm: selectable, 256k by default");
  assert.equal(r({}, "--preset", "glm", "--1m").exec[2], "remote-1m");
  assert.equal(r({ PI_REMOTE_PRESET: "glm" }).env.PI_SESSION_PRESET, "glm", "env picks the default preset");
  assert.equal(r({ PI_REMOTE_CTX: "1m" }, "--preset", "glm").exec[2], "remote-1m", "children of a --1m session");
  assert.equal(r({}, "--no-think-cap").env.THINK_BUDGET_DISABLE, "1");
  const ds = r({}, "--preset", "deepseek");
  assert.equal(ds.exec[4], "deepseek/deepseek-v4.1-flash-1017");
  assert.equal(ds.exec[2], "remote-400k", "deepseek: 400k by default (preset provider)");
  assert.equal(ds.env.PI_REMOTE_CTX, "400k");
  assert.equal(r({}, "--preset", "deepseek", "--1m").exec[2], "remote-1m", "--1m: the full window");
  assert.equal(r({}, "--preset", "glm", "--400k").exec[2], "remote-400k");
  assert.equal(r({ PI_REMOTE_CTX: "400k", PI_SESSION_PRESET: "deepseek" }, "--preset", "glm").exec[2], "remote-400k", "glm child of a 400k session");
  assert.equal(r({ PI_REMOTE_CTX: "1m", PI_SESSION_PRESET: "deepseek" }, "--preset", "deepseek").exec[2], "remote-1m", "child of a --1m session");
  assert.equal(r({}, "--preset", "deepseek", "--256k").exec[2], "remote-256k", "explicit opt-out");
  assert.equal(r({ PI_REMOTE_CTX: "256k", PI_SESSION_PRESET: "deepseek" }, "--preset", "deepseek").exec[2], "remote-256k", "child of a --256k deepseek session");
  assert.equal(r({ PI_REMOTE_CTX: "256k", PI_SESSION_PRESET: "glm" }, "--preset", "deepseek").exec[2], "remote-400k", "deepseek child of a glm session: its own default");
  assert.equal(r({ PI_REMOTE_CTX: "1m", PI_SESSION_PRESET: "deepseek" }, "--preset", "glm").exec[2], "remote-1m", "glm child of a 1m session");
  assert.equal(r({ PI_REMOTE_CTX: "1m" }, "--256k").exec[2], "remote-256k", "flag beats the inherited window");
  assert.throws(() => r({ PI_REMOTE_CTX: "2m" }), /must be one of 256k, 400k, 1m/);
  assert.throws(() => r({}, "--preset", "gpt"), /unknown remote preset/);
});

test("remote providers are in sync with the presets (run tools/gen-remote-providers.py)", () => {
  assert.match(py([path.join(ROOT, "tools/gen-remote-providers.py"), "--check"]), /up to date/);
  const t = JSON.parse(fs.readFileSync(path.join(ROOT, "config/models.json.template"), "utf8"));
  assert.equal(t.providers["remote-400k"].models[0].contextWindow, 409600);
  for (const p of ["remote-256k", "remote-400k", "remote-1m"]) {
    assert.deepEqual(t.providers[p].compat.openRouterRouting.zdr, true);
    assert.equal(t.providers[p].compat.openRouterRouting.data_collection, "deny");
    assert.doesNotMatch(JSON.stringify(t.providers[p]), /sk-or-/, "no key in the repo");
  }
  assert.equal(t.providers["remote-256k"].models[0].contextWindow, 262144);
});
