// Agent types (config/agents/*.md): generated pi-subagents files in sync + the AGENTS.md block.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { ROOT } from "../harness.mjs";

const py = (args) => execFileSync("python3", ["-I", ...args], { cwd: ROOT, encoding: "utf8" });
const agent = (name) => fs.readFileSync(path.join(ROOT, "subagents", `${name}.md`), "utf8");

test("generated files are in sync with config/agents (run tools/gen-agents.py)", () => {
  assert.match(py([path.join(ROOT, "tools/gen-agents.py"), "--check"]), /up to date/);
});

test("package.json registers the subagents dir and disables builtins", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.deepEqual(pkg.pi.subagents, { agents: ["./subagents"] });
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, "config/settings.json"), "utf8"));
  assert.equal(settings.subagents.disableBuiltins, true);
});

test("global helper overrides prefer qualified DeepSeek Flash; opencode-go cannot beat it", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, "config/settings.json"), "utf8"));
  const global = settings.subagents.agentOverrides;
  for (const n of ["scout", "worker", "answer"]) assert.equal(global[n].model, "remote-zdr/deepseek/deepseek-v4.1-flash-1214");
  const ov = settings.subagents.agentOverridesByProvider["remote-zdr"];
  for (const n of ["scout", "worker", "answer"]) assert.equal(ov[n].model, "remote-zdr/deepseek/deepseek-v4.1-flash-1214");
  assert.equal(ov.general.model, "inherit");
  const go = settings.subagents.agentOverridesByProvider["opencode-go"] ?? {};
  for (const n of ["scout", "worker", "answer"]) assert.equal(go[n], undefined, "provider override must not beat the global preference");
});

test("generated AGENTS.md block qualifies every hosted model id with its preset provider", () => {
  const md = fs.readFileSync(path.join(ROOT, "config/AGENTS.md"), "utf8");
  const block = md.slice(md.indexOf("<!-- agents:begin"), md.indexOf("<!-- agents:end"));
  const compact = block.replace(/\s+/g, "");
  const presets = JSON.parse(fs.readFileSync(path.join(ROOT, "config/agents/models.json"), "utf8")).models;
  for (const [name, p] of Object.entries(presets)) {
    if (p.location !== "remote") continue;
    const qualified = `${p.provider}/${p.model}`;
    if (!p.aliasOf) assert.ok(compact.includes(`model:"${qualified}"`), `${name}: remote model list uses ${qualified}`);
    for (const bare of [`"${p.model}"`, `\`${p.model}\``, `(${p.model} `]) {
      assert.ok(!compact.includes(bare), `${name}: bare hosted id ${bare} in generated block`);
    }
  }
  assert.match(block, /Prefer DeepSeek/);
  assert.ok(compact.includes("remote-zdr/deepseek/deepseek-v4.1-flash-1214"));
});

test("AGENTS.md static section states the global DeepSeek Flash delegation preference", () => {
  const md = fs.readFileSync(path.join(ROOT, "config/AGENTS.md"), "utf8");
  const staticPart = md.slice(0, md.indexOf("<!-- agents:begin"));
  assert.match(staticPart, /DeepSeek Flash/);
  assert.match(staticPart, /orchestrat/);
  assert.match(staticPart, /delegat/);
  assert.match(staticPart, /planning, synthesis/);
  assert.match(staticPart, /Pro\/full/);
});

test("worker: local model, medium effort, skills, append prompt, project+global context", () => {
  const w = agent("worker");
  assert.match(w, /^---\nname: worker\n/);
  assert.match(w, /\nmodel: tabby\/qwen3\.8-27b\n/);
  assert.match(w, /\nthinking: medium\n/);
  assert.match(w, /\nskills: wait-and-watch, verify\n/);
  assert.match(w, /\nsystemPromptMode: append\n/);
  assert.match(w, /\ninheritProjectContext: true\n/);
  assert.match(w, /\ninheritGlobalContext: true\n/);
  assert.match(w, /\n---\nYou are a worker/);
});

test("answer: read-only tools, thinking off, replace prompt, no context/skills", () => {
  const a = agent("answer");
  assert.match(a, /\nmodel: tabby\/qwen3\.8-27b\n/);
  assert.match(a, /\nthinking: off\n/);
  assert.match(a, /\ntools: read, grep, find, ls\n/);
  assert.match(a, /\nsystemPromptMode: replace\n/);
  assert.match(a, /\ninheritProjectContext: false\n/);
  assert.match(a, /\ninheritGlobalContext: false\n/);
  assert.match(a, /\ninheritSkills: false\n/);
  assert.match(a, /\ndefaultContext: fresh\n/);
});

test("general inherits the parent model and effort", () => {
  const g = agent("general");
  assert.match(g, /\nmodel: inherit\n/);
  assert.doesNotMatch(g, /\nthinking:/);
  assert.doesNotMatch(g, /\ntools:/);
});

test("scout: read-only allowlist, medium effort", () => {
  const s = agent("scout");
  assert.match(s, /\nthinking: medium\n/);
  assert.match(s, /\ntools: [^\n]*read/);
  assert.doesNotMatch(s.split("\n---\n")[0], /\bedit\b/);
});

test("AGENTS.md block names subagent and bg_wait, not delegate", () => {
  const md = fs.readFileSync(path.join(ROOT, "config/AGENTS.md"), "utf8");
  const block = md.slice(md.indexOf("<!-- agents:begin"), md.indexOf("<!-- agents:end"));
  assert.match(block, /subagent\(\{ agent: "<name>", task: "<brief>" \}\)/);
  assert.match(block, /bg_wait/);
  for (const n of ["worker", "answer", "general", "scout"]) assert.match(block, new RegExp("`" + n + "`"));
});
