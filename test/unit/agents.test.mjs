// Agent types (config/agents/*.md): generated files in sync, launcher flags per type.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { ROOT } from "../harness.mjs";

const py = (args, env = {}) => execFileSync("python3", ["-I", ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, ...env } });
const argv = (...a) => JSON.parse(py([path.join(ROOT, "tools/pi-agent"), ...a, "--print-argv"], { PI_BIN: "/x/pi", PI_SESSION_MODEL: "" }));
const TABBY = ["--provider", "tabby", "--model", "qwen3.8-27b"];
const OR = (provider, id) => JSON.stringify({ provider, id, baseUrl: "https://openrouter.ai/api/v1" });
const DS = "deepseek/deepseek-v4.1-flash-1017", GLM = "z-ai/glm-5.3";

test("generated files are in sync with config/agents (run tools/gen-agents.py)", () => {
  assert.match(py([path.join(ROOT, "tools/gen-agents.py"), "--check"]), /up to date/);
});

test("worker: effort medium, one skill, role prompt in the system addendum, spawned env", () => {
  const { exec, env } = argv("worker", "--spawned", "fix the parser");
  assert.equal(exec[0], "/x/pi");
  assert.deepEqual(exec.slice(1, 5), TABBY, "local preset = the tabby model");
  assert.deepEqual(exec.slice(5, 7), ["--thinking", "medium"]);
  assert.ok(exec.includes("--no-skills") && exec.some((x) => x.endsWith("skills/wait-and-watch")));
  assert.match(exec[exec.indexOf("--append-system-prompt") + 1], /^You are a worker/);
  assert.equal(exec.at(-1), "fix the parser");
  assert.deepEqual(env, { PI_AGENT_TYPE: "worker", PI_OFFLINE: "1", PI_TELEMETRY: "0", PI_SPAWNED: "1", PI_GUARD_NO_ASK: "1", PI_AGENT_LOCATION: "local" });
});

test("scout: read-only tool allowlist, effort medium", () => {
  const { exec } = argv("scout", "find X");
  assert.equal(exec[exec.indexOf("--tools") + 1].split(",").includes("edit"), false);
  assert.deepEqual(exec.slice(5, 7), ["--thinking", "medium"]);
});

test("general: fresh = role prompt in the system addendum, no thinking/budget/tool/skill flags", () => {
  const { exec, env } = argv("general", "--spawned", "think about Y");
  assert.deepEqual(exec.slice(1, 6), [...TABBY, "--append-system-prompt"]);
  assert.equal(exec.at(-1), "think about Y");
  assert.equal(env.PI_THINK_BUDGET, undefined);
});

test("fork: no prompt-changing flags for any type; the card goes into the brief", () => {
  for (const t of ["scout", "worker", "general"]) {
    const { exec, env } = argv(t, "--spawned", "--fork", "/s/p.jsonl", "check X");
    assert.deepEqual(exec.slice(1, -1), [...TABBY, "--fork", "/s/p.jsonl"], `${t}: prefix untouched (only the model)`);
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
  assert.deepEqual(exec.slice(5, 7), ["--thinking", "off"]);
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
    { encoding: "utf8", env: { ...process.env, PI_BIN: "/x/pi", T: execFileSync("mktemp", ["-d"], { encoding: "utf8" }).trim() } }));
  assert.equal(out.env.PI_AGENT_TYPE, "worker");
  assert.equal(out.env.PI_SPAWNED, "1");
});

const rargv = (env, ...a) => JSON.parse(py([path.join(ROOT, "tools/pi-agent"), ...a, "--print-argv"],
  { PI_BIN: "/x/pi", PI_SESSION_MODEL: "", ...env }));
const model = (d) => [d.exec[2], d.exec[4]];

test("<type>.<preset> starts the same card on that preset's OpenRouter model", () => {
  const { exec, env } = rargv({}, "worker.deepseek", "--spawned", "fix it");
  assert.deepEqual(exec.slice(0, 7), ["/x/pi", "--provider", "remote-400k", "--model", DS, "--thinking", "medium"]);
  assert.equal(env.PI_AGENT_LOCATION, "remote");
  assert.equal(env.PI_AGENT_TYPE, "worker", "the card (turn cap, fork tools) stays the type's");
  const local = argv("worker", "--spawned", "fix it").exec;
  assert.deepEqual(exec.slice(5), local.slice(5), "same card flags as worker");
  assert.deepEqual(model(rargv({}, "scout.glm", "x")), ["remote-400k", GLM]);
  const fork = rargv({}, "general.glm", "--spawned", "--fork", "/s/p.jsonl", "x").exec;
  assert.deepEqual(fork.slice(1, 7), ["--provider", "remote-400k", "--model", GLM, "--fork", "/s/p.jsonl"], "fork: only the model added");
  assert.deepEqual(model(rargv({ PI_SESSION_MODEL: OR("remote-1m", GLM) }, "general.deepseek", "x")), ["remote-1m", DS], "the named model beats the parent's, on the parent's larger window");
  assert.throws(() => rargv({}, "worker.gpt", "x"), /'gpt' is not a remote preset/);
  assert.throws(() => rargv({}, "worker.local", "x"), /'local' is not a remote preset/);
  assert.throws(() => rargv({}, "answer.deepseek", "x"), /answer can't run on a remote model/);
});

test("generated start keys: every type that may run remotely x every remote preset, all ask", () => {
  const shell = JSON.parse(fs.readFileSync(path.join(ROOT, "config/interactive-shell.json"), "utf8")).spawn;
  const rules = JSON.parse(fs.readFileSync(path.join(ROOT, "config/settings.json"), "utf8")).guard.rules.interactive_shell;
  for (const t of ["worker", "scout", "general"]) for (const p of ["deepseek", "glm", "glm-flash"]) {
    assert.deepEqual(shell.defaultArgs[`${t}.${p}`], [`${t}.${p}`, "--spawned"]);
    assert.equal(rules[`spawn:${t}.${p}`], "ask");
  }
  assert.equal(shell.commands["answer.deepseek"], undefined, "remote: false");
  assert.equal(rules["spawn:answer.deepseek"], undefined);
  assert.match(fs.readFileSync(path.join(ROOT, "config/AGENTS.md"), "utf8"), /`model: "deepseek"` \(DeepSeek V4\.1 Flash\) or `model: "glm"`/);
});

test("model: inherit follows a parent on OpenRouter (PI_SESSION_MODEL), Tabby otherwise", () => {
  const ds = { PI_SESSION_MODEL: OR("remote-400k", DS) };
  assert.deepEqual(model(rargv(ds, "general", "--spawned", "x")), ["remote-400k", DS]);
  assert.equal(rargv(ds, "general", "--spawned", "x").env.PI_AGENT_LOCATION, "remote");
  assert.deepEqual(model(rargv({}, "general", "x")), ["tabby", "qwen3.8-27b"]);
  assert.deepEqual(model(rargv({ PI_SESSION_MODEL: JSON.stringify({ provider: "tabby", id: "qwen3.8-27b", baseUrl: "http://10.0.0.5:8183/v1" }) }, "general", "x")),
    ["tabby", "qwen3.8-27b"], "a Tabby on another machine is not OpenRouter");
  assert.deepEqual(model(rargv({ PI_SESSION_MODEL: "not json" }, "general", "x")), ["tabby", "qwen3.8-27b"]);
  assert.deepEqual(model(rargv(ds, "answer", "x")), ["tabby", "qwen3.8-27b"], "model: local without remoteModel stays on Tabby");
});

test("remoteModel: an OpenRouter parent starts the card's remoteModel, any other its model; an explicit preset wins", () => {
  const glm = { PI_SESSION_MODEL: OR("remote-1m", GLM) }, ds = { PI_SESSION_MODEL: OR("remote-400k", DS) };
  assert.deepEqual(model(rargv({}, "scout", "x")), ["tabby", "qwen3.8-27b"]);
  assert.deepEqual(model(rargv(ds, "scout", "x")), ["remote-400k", DS]);
  assert.deepEqual(model(rargv(glm, "scout", "x")), ["remote-1m", DS], "scout: remoteModel deepseek, not the parent's glm, on the parent's window");
  assert.deepEqual(model(rargv(glm, "general", "x")), ["remote-1m", GLM], "general: remoteModel inherit");
  assert.deepEqual(model(rargv(ds, "scout.glm", "x")), ["remote-400k", GLM], "the start key's preset wins (on the parent's larger window)");
  assert.deepEqual(model(rargv({}, "worker.deepseek", "x")), ["remote-400k", DS]);
});

test("window: a child runs on its preset's default window, or the parent's when larger or on the same preset", () => {
  const w = (prov, id, key) => rargv({ PI_SESSION_MODEL: OR(prov, id) }, key, "x").exec[2];
  assert.equal(w("remote-1m", DS, "general"), "remote-1m", "child of a 1m session");
  assert.equal(w("remote-400k", DS, "general"), "remote-400k", "same preset: the parent's smaller window too");
  assert.equal(w("remote-400k", GLM, "scout"), "remote-400k", "deepseek child of a glm 400k session: its own default");
  assert.equal(w("remote-1m", DS, "scout.glm"), "remote-1m", "glm child of a 1m session");
  assert.equal(w("remote-400k", DS, "scout.glm"), "remote-400k", "glm child of a 400k session");
});

test("remote providers are in sync with the presets (run tools/gen-remote-providers.py)", () => {
  assert.match(py([path.join(ROOT, "tools/gen-remote-providers.py"), "--check"]), /up to date/);
  const t = JSON.parse(fs.readFileSync(path.join(ROOT, "config/models.json.template"), "utf8"));
  assert.equal(t.providers["remote-400k"].models[0].contextWindow, 409600);
  for (const p of ["remote-400k", "remote-1m"]) {
    assert.deepEqual(t.providers[p].compat.openRouterRouting.zdr, true);
    assert.equal(t.providers[p].compat.openRouterRouting.data_collection, "deny");
    assert.doesNotMatch(JSON.stringify(t.providers[p]), /sk-or-/, "no key in the repo");
  }
  assert.equal(t.providers["remote-256k"], undefined, "the 256K tier is gone");
});

test("an OpenRouter start key is a permission like any other: a synced allow/deny survives regeneration", () => {
  const out = JSON.parse(py(["-c", `
import importlib.util, json, sys
sys.path.insert(0, "tools")
spec = importlib.util.spec_from_file_location("ga", "tools/gen-agents.py"); ga = importlib.util.module_from_spec(spec); spec.loader.exec_module(ga)
import agents
defs = agents.spawnable(agents.load_all())
s = json.load(open("config/settings.json")); r = s["guard"]["rules"]["interactive_shell"]
r["spawn:scout.deepseek"] = "allow"; r["spawn:worker.glm"] = "deny"; r["spawn:scout"] = "deny"
print(json.dumps(json.loads(ga.settings_guard(defs, json.dumps(s)))["guard"]["rules"]["interactive_shell"]))`]));
  assert.equal(out["spawn:scout.deepseek"], "allow");
  assert.equal(out["spawn:worker.glm"], "deny");
  assert.equal(out["spawn:scout.glm"], "ask", "default");
  assert.equal(out["spawn:scout"], "allow", "plain types follow their card");
});
