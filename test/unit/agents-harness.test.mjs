import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, TAG, tmpdir } from "../harness.mjs";

// fake runtime dir for the pid files of spawned children
function runtime() {
  const d = tmpdir("rt-");
  return { XDG_RUNTIME_DIR: d, dir: (loc) => { const p = path.join(d, "pi-spawned", loc); fs.mkdirSync(p, { recursive: true }); return p; } };
}
const spawn = (agent, extra = {}) => ({ spawn: { ...(agent ? { agent } : {}), prompt: "brief", ...extra }, mode: "dispatch", background: true });

test("non-pi interactive_shell commands are not its business", async () => {
  const h = await load(["agents-harness"]);
  assert.equal((await h.toolCall("interactive_shell", { command: "htop" })).block, undefined);
  assert.equal((await h.toolCall("interactive_shell", { command: "pip install x" })).block, undefined);
});

test("only the agent type names: worker/scout pass, unknown names and raw pi (not pi-child) are blocked", async () => {
  const rt = runtime();
  const h = await load(["agents-harness"], { env: { XDG_RUNTIME_DIR: rt.XDG_RUNTIME_DIR } });
  process.env.XDG_RUNTIME_DIR = rt.XDG_RUNTIME_DIR;
  for (const input of [spawn("worker"), spawn("scout"), spawn(undefined), { command: "pi-child 'brief'" }]) {
    assert.equal((await h.toolCall("interactive_shell", input)).block, undefined, JSON.stringify(input));
  }
  for (const input of [spawn("claude"), spawn("codex"), spawn("pi"), { command: "pi --provider local-256k 'x'" }, { command: "pi-agent worker x" }]) {
    const r = await h.toolCall("interactive_shell", input);
    assert.equal(r.block, true, JSON.stringify(input));
    assert.ok(r.reason.startsWith(TAG));
  }
  assert.match((await h.toolCall("interactive_shell", spawn("claude"))).reason, /Only these: .*worker/);
});

test("general: nudge once per session, then passes (pi-guard asks next)", async () => {
  const h = await load(["agents-harness"]);
  const first = await h.toolCall("interactive_shell", spawn("general"));
  assert.equal(first.block, true);
  assert.match(first.reason, /full model.*Do you really need it/);
  assert.equal((await h.toolCall("interactive_shell", spawn("general"))).block, undefined);
  assert.equal(h.logsOf("agents-harness", "nudge").length, 1);
});

test("fork: one strong STOP note per session with the context size, no second nudge for the same call", async () => {
  const h = await load(["agents-harness"]);
  h.usage = 95000;
  const r = await h.toolCall("interactive_shell", spawn("general", { mode: "fork" }));
  assert.equal(r.block, true);
  assert.match(r.reason, /STOP: a fork copies your whole ~95K-token conversation.*Spawn a fresh agent with a brief/);
  assert.equal((await h.toolCall("interactive_shell", spawn("general", { mode: "fork" }))).block, undefined);
  assert.equal((await h.toolCall("interactive_shell", spawn("scout", { mode: "fork" }))).block, undefined, "any type may fork; once per session");
});

test("modes, worktree and isolation from the card (test cards in PI_AGENTS_DIR)", async () => {
  const dir = tmpdir("agents-");
  fs.copyFileSync(path.join(import.meta.dirname, "../../config/agents/models.json"), path.join(dir, "models.json"));
  const card = (name, front) => fs.writeFileSync(path.join(dir, `${name}.md`), `---\nname: ${name}\ndescription: t\n${front}\n---\nbody\n`);
  card("worker", "modes: spawn");
  card("iso", "modes: spawn\nisolation: worktree");
  card("onlyfork", "modes: fork");
  process.env.PI_AGENTS_DIR = dir;
  try {
    const h = await load(["agents-harness"]);
    assert.match((await h.toolCall("interactive_shell", spawn("worker", { mode: "fork" }))).reason, /can't be started with mode "fork" \(allowed: spawn\)/);
    assert.match((await h.toolCall("interactive_shell", spawn("onlyfork"))).reason, /mode "fresh" \(allowed: fork\)/);
    assert.match((await h.toolCall("interactive_shell", spawn("onlyfork", { mode: "fork", worktree: true }))).reason, /can't run in a worktree/);
    assert.match((await h.toolCall("interactive_shell", spawn("iso"))).reason, /call again with worktree: true/);
    assert.equal((await h.toolCall("interactive_shell", spawn("iso", { worktree: true }))).block, undefined);
  } finally { delete process.env.PI_AGENTS_DIR; }
});

test("in a fork: tools outside the card are blocked (the tool list is the parent's), others pass", async () => {
  const h = await load(["agents-harness"], { env: { PI_SPAWNED: "1", PI_FORKED: "1", PI_AGENT_TYPE: "scout" } });
  process.env.PI_SPAWNED = "1"; process.env.PI_FORKED = "1"; process.env.PI_AGENT_TYPE = "scout";
  try {
    const r = await h.toolCall("edit", { path: "a", oldText: "x", newText: "y" });
    assert.equal(r.block, true);
    assert.match(r.reason, /edit is not available to you as scout/);
    assert.equal((await h.toolCall("read", { path: "a" })).block, undefined);
  } finally { delete process.env.PI_FORKED; delete process.env.PI_AGENT_TYPE; delete process.env.PI_SPAWNED; }
});

test("limits per location from live pid files; dead pids are cleaned up", async () => {
  const rt = runtime();
  const h = await load(["agents-harness"]);
  process.env.XDG_RUNTIME_DIR = rt.XDG_RUNTIME_DIR;
  const d = rt.dir("local");
  fs.writeFileSync(path.join(d, String(process.pid)), "worker\n");   // alive
  fs.writeFileSync(path.join(d, "999999999"), "worker\n");          // dead
  assert.equal((await h.toolCall("interactive_shell", spawn("worker"))).block, undefined, "1 live < 3");
  assert.equal(fs.existsSync(path.join(d, "999999999")), false, "dead pid removed");
  fs.writeFileSync(path.join(d, String(process.ppid)), "worker\n");  // second live one
  assert.equal((await h.toolCall("interactive_shell", spawn("scout"))).block, undefined, "2 live < 3");
  fs.writeFileSync(path.join(d, "1"), "worker\n");                  // third live one (init)
  const r = await h.toolCall("interactive_shell", spawn("scout"));
  assert.equal(r.block, true);
  assert.match(r.reason, /3 spawned local agents are already running \(max 3\)/);
});

test("over the cap: a UI session is asked; yes starts it (logged), no keeps the block; no UI never asks", async () => {
  const rt = runtime();
  const h = await load(["agents-harness"]);
  process.env.XDG_RUNTIME_DIR = rt.XDG_RUNTIME_DIR;
  const d = rt.dir("local");
  for (const pid of [process.pid, process.ppid, 1]) fs.writeFileSync(path.join(d, String(pid)), "worker\n");
  let asked = 0;
  const ui = (yes) => h.ctx({ hasUI: true, ui: { ...h.ctx().ui, confirm: async (_t, body) => { asked++; assert.match(body, /3 local helpers are already running \(max 3\). Start "worker" anyway\?/); return yes; } } });
  assert.equal((await h.toolCall("interactive_shell", spawn("worker"), ui(false))).block, true);
  assert.equal((await h.toolCall("interactive_shell", spawn("worker"), ui(true))).block, undefined, "the user allowed one more");
  assert.deepEqual(h.logsOf("agents-harness", "max-approved").map((l) => [l.agent, l.running]), [["worker", 3]]);
  assert.equal(asked, 2, "one question per call");
  assert.equal((await h.toolCall("interactive_shell", spawn("worker"))).block, true, "no UI: still blocked");
  assert.equal(asked, 2, "no question without a UI");
});

test("in a spawned child: no spawning, but monitors and command dispatch still work", async () => {
  const h = await load(["agents-harness"], { env: { PI_SPAWNED: "1" } });
  assert.match((await h.toolCall("interactive_shell", spawn("worker"))).reason, /spawned helper: don't spawn agents/);
  assert.equal((await h.toolCall("interactive_shell", { command: "pi-child x" })).block, true);
  assert.equal((await h.toolCall("interactive_shell", { command: "tail -F app.log", mode: "monitor" })).block, undefined);
  assert.equal((await h.toolCall("interactive_shell", { command: "npm test", mode: "dispatch" })).block, undefined);
});

test("in a spawned child: the first run's final answer becomes .agent/reports/<session>.md, then shutdown", async () => {
  const h = await load(["agents-harness"], { env: { PI_SPAWNED: "1" } });
  let shut = 0;
  const ctx = h.ctx({ shutdown: () => { shut++; } });
  h.entries.push({ type: "message", message: { role: "assistant", content: [{ type: "text", text: "Changed: a.py\nChecked: pytest ok\nOpen: none" }] } });
  await h.emit("before_agent_start", { messageType: "user", prompt: "brief" }, ctx);
  await h.emit("message_end", { message: { role: "assistant", usage: { input: 900, cacheRead: 5000 } } }, ctx);
  await h.emit("agent_settled", {}, ctx);
  const file = path.join(h.cwd, ".agent/reports", `${h.sessionId}.md`);
  assert.equal(fs.readFileSync(file, "utf8"), "Changed: a.py\nChecked: pytest ok\nOpen: none\n");
  assert.equal(shut, 1);
  assert.deepEqual(h.logsOf("agents-harness").map((l) => l.kind), ["first-request", "report"]);
  assert.equal(h.logsOf("agents-harness", "first-request")[0].cacheRead, 5000);
});

test("in a spawned child: after the user typed into it (second run), no auto-exit", async () => {
  const h = await load(["agents-harness"], { env: { PI_SPAWNED: "1" } });
  let shut = 0;
  const ctx = h.ctx({ shutdown: () => { shut++; } });
  await h.emit("before_agent_start", { messageType: "user" }, ctx);
  await h.emit("before_agent_start", { messageType: "user" }, ctx);
  await h.emit("agent_settled", {}, ctx);
  assert.equal(shut, 0);
});

test("command + spawn together: blocked with a fix hint before pi-guard would ask about the command", async () => {
  const h = await load(["agents-harness"]);
  const r = await h.toolCall("interactive_shell", { command: "Describe the folder", ...spawn("scout") });
  assert.equal(r.block, true);
  assert.match(r.reason, /use spawn alone: put the brief in spawn.prompt/);
});

const RMODEL = { provider: "remote-1m", id: "deepseek/deepseek-v4.1-flash-1017", contextWindow: 1048576, baseUrl: "https://openrouter.ai/api/v1" };

test("the session's model sets PI_SESSION_PRESET/PI_REMOTE_CTX for children; a local model clears them", async () => {
  const h = await load(["agents-harness"]);
  await h.emit("session_start", {}, h.ctx({ model: RMODEL }));
  assert.equal(process.env.PI_SESSION_PRESET, "deepseek");
  assert.equal(process.env.PI_REMOTE_CTX, "1m");
  await h.emit("model_select", { model: { provider: "local-128k", id: "qwen3.8-27b" } });
  assert.equal(process.env.PI_SESSION_PRESET, undefined);
  await h.emit("model_select", { model: { ...RMODEL, provider: "remote-256k" } });
  assert.equal(process.env.PI_REMOTE_CTX, "256k");
  await h.emit("model_select", { model: { ...RMODEL, provider: "remote-400k" } });
  assert.equal(process.env.PI_REMOTE_CTX, "400k");
  await h.emit("model_select", { model: { provider: "openrouter", id: "deepseek/deepseek-v4.1-flash-1017" } });
  assert.equal(process.env.PI_SESSION_PRESET, undefined, "only our remote-* providers count");
});

test("a type on a remote model and inherit-types under a remote parent count against the remote limit", async () => {
  const rt = runtime();
  const h = await load(["agents-harness"]);
  process.env.XDG_RUNTIME_DIR = rt.XDG_RUNTIME_DIR;
  const d = rt.dir("remote");
  fs.writeFileSync(path.join(d, String(process.pid)), "remote\n");
  fs.writeFileSync(path.join(d, String(process.ppid)), "remote\n");
  assert.equal((await h.toolCall("interactive_shell", spawn("worker.deepseek"))).block, undefined, "2 live < 3");
  fs.writeFileSync(path.join(d, "1"), "remote\n");
  const r = await h.toolCall("interactive_shell", spawn("worker.deepseek"));
  assert.match(r.reason, /3 spawned remote agents are already running/);
  assert.equal((await h.toolCall("interactive_shell", spawn("worker"))).block, undefined, "the same type locally: its own limit");
  delete process.env.PI_SESSION_PRESET;
  await h.toolCall("interactive_shell", spawn("general"));                       // nudge
  assert.equal((await h.toolCall("interactive_shell", spawn("general"))).block, undefined, "local parent: general is local");
  process.env.PI_SESSION_PRESET = "deepseek";
  assert.match((await h.toolCall("interactive_shell", spawn("general"))).reason, /remote agents are already running/);
  const f = await h.toolCall("interactive_shell", spawn("general", { mode: "fork" }));
  assert.match(f.reason, /to deepseek \(remote\)/, "remote fork note names the preset");
  delete process.env.PI_SESSION_PRESET;
});

test("a start key with a model: unknown presets and remote: false types are blocked; fork gets the remote note", async () => {
  const rt = runtime();
  const h = await load(["agents-harness"]);
  process.env.XDG_RUNTIME_DIR = rt.XDG_RUNTIME_DIR;
  delete process.env.PI_SESSION_PRESET;
  const bad = await h.toolCall("interactive_shell", spawn("scout.gpt"));
  assert.match(bad.reason, /"scout" can't run on model "gpt"\. Remote models: deepseek, glm; types that take one: general, scout, worker\./);
  assert.match((await h.toolCall("interactive_shell", spawn("scout.local"))).reason, /can't run on model "local"/);
  assert.match((await h.toolCall("interactive_shell", spawn("answer.deepseek"))).reason, /"answer" can't run on model "deepseek"/);
  assert.equal(h.logsOf("agents-harness", "model-blocked").length, 3);
  assert.match((await h.toolCall("interactive_shell", spawn("nope.deepseek"))).reason, /unknown agent type "nope\.deepseek"/);
  assert.equal((await h.toolCall("interactive_shell", spawn("scout.deepseek"))).block, undefined);
  const f = await h.toolCall("interactive_shell", spawn("scout.deepseek", { mode: "fork" }));
  assert.match(f.reason, /to deepseek \(remote\)/, "a fork to a remote model gets the remote fork note");
  const n = await h.toolCall("interactive_shell", spawn("general.glm"));
  assert.match(n.reason, /"general" is the full model/, "the type's own nudge still applies");
});

test("maxTurns: card value parsed, default from models.json, 0 = no cap", async () => {
  const { parseAgent, maxTurnsOf } = await import("../../extensions/_lib/agents.ts");
  const card = (front) => parseAgent(`---\nname: t\ndescription: t\n${front}\n---\nbody\n`);
  assert.equal(maxTurnsOf(card("maxTurns: 12")), 12);
  assert.equal(maxTurnsOf(card("")), 100);
  assert.equal(maxTurnsOf(card("maxTurns: 0")), 0);
  assert.equal(maxTurnsOf(card("maxTurns: lots")), 100, "junk falls back to the default");
});

test("remote caps and models: remoteMaxTurns where the helper runs remote; helperPreset = the launcher's rule", async () => {
  const { parseAgent, maxTurnsOf, helperPreset } = await import("../../extensions/_lib/agents.ts");
  const presets = { local: { location: "local" }, deepseek: { location: "remote" }, glm: { location: "remote" } };
  const card = (front) => parseAgent(`---\nname: t\ndescription: t\n${front}\n---\nbody\n`, presets);
  const s = card("model: local\nremoteModel: deepseek\nmaxTurns: 30\nremoteMaxTurns: 50");
  assert.equal(maxTurnsOf(s, {}, "local"), 30); assert.equal(maxTurnsOf(s, {}, "remote"), 50);
  assert.equal(maxTurnsOf(card("maxTurns: 30"), {}, "remote"), 30, "no remoteMaxTurns: maxTurns");
  assert.equal(maxTurnsOf(card(""), { turns: { default: 100, remote_default: 70 } }, "remote"), 70);
  const cfg = { models: presets };
  assert.equal(helperPreset(s, "", "", cfg), "", "local parent: the card's model (local)");
  assert.equal(helperPreset(s, "", "glm", cfg), "deepseek", "remote parent: remoteModel");
  assert.equal(helperPreset(s, "glm", "", cfg), "glm", "an explicit preset wins");
  const g = card("model: inherit\nremoteModel: inherit");
  assert.equal(helperPreset(g, "", "glm", cfg), "glm"); assert.equal(helperPreset(g, "", "", cfg), "");
  assert.equal(helperPreset(card("model: local"), "", "deepseek", cfg), "", "no remoteModel: model (local) under a remote parent");
});

test("in a spawned child: warn at max - min(5, max/3), tools blocked from max on, abort after grace; report says so", async () => {
  const dir = tmpdir("agents-");
  fs.copyFileSync(path.join(import.meta.dirname, "../../config/agents/models.json"), path.join(dir, "models.json"));
  fs.writeFileSync(path.join(dir, "capped.md"), "---\nname: capped\ndescription: t\nmaxTurns: 8\n---\nbody\n");
  process.env.PI_AGENTS_DIR = dir;
  try {
    const h = await load(["agents-harness"], { env: { PI_SPAWNED: "1", PI_AGENT_TYPE: "capped" } });
    let aborted = 0, shut = 0;
    const ctx = h.ctx({ abort: () => { aborted++; }, shutdown: () => { shut++; } });
    await h.emit("before_agent_start", { messageType: "user" }, ctx);
    const turn = () => h.turnEnd({ message: { role: "assistant", content: [] }, toolResults: [{}], outcome: "completed" }, ctx);
    for (let i = 1; i <= 5; i++) assert.equal((await turn()).entries.length, 0);
    const w = await turn();                                         // turn 6 = 8 - min(5, floor(8 / 3))
    assert.match(w.entries[0].content, /2 turns left of your 8/);
    assert.equal(w.continue, false, "the note rides on the natural continuation");
    assert.equal((await h.toolCall("read", { path: "a" }, ctx)).block, undefined);
    for (let i = 7; i <= 8; i++) await turn();
    const b = await h.toolCall("read", { path: "a" }, ctx);
    assert.equal(b.block, true);
    assert.match(b.reason, /Turn limit reached \(8\).*Write your report now/);
    await turn(); assert.equal(aborted, 0, "turn 9: still within grace");
    await turn(); assert.equal(aborted, 1, "turn 10 = 8 + grace 2: aborted");
    h.entries.push({ type: "message", message: { role: "assistant", content: [{ type: "text", text: "Done: a\nOpen: b" }] } });
    await h.emit("agent_settled", { aborted: true }, ctx);
    const report = fs.readFileSync(path.join(h.cwd, ".agent/reports", `${h.sessionId}.md`), "utf8");
    assert.match(report, /^\(stopped at the turn limit of 8;.*\n\nDone: a\nOpen: b\n$/);
    assert.equal(shut, 1);
    assert.deepEqual(h.logsOf("agents-harness").map((l) => l.kind).filter((k) => k.startsWith("max-turns")),
      ["max-turns-warn", "max-turns-stop", "max-turns-abort"]);
  } finally { delete process.env.PI_AGENTS_DIR; delete process.env.PI_SPAWNED; delete process.env.PI_AGENT_TYPE; }
});

test("in a spawned child: no turn cap after a user takeover (second run), and a normal abort writes no report", async () => {
  const h = await load(["agents-harness"], { env: { PI_SPAWNED: "1", PI_AGENT_TYPE: "answer" } });
  let shut = 0;
  const ctx = h.ctx({ shutdown: () => { shut++; } });
  await h.emit("before_agent_start", { messageType: "user" }, ctx);
  await h.emit("agent_settled", { aborted: true }, ctx);
  assert.equal(shut, 0, "aborted by the user: no report, no exit");
  await h.emit("before_agent_start", { messageType: "user" }, ctx);
  for (let i = 0; i < 20; i++) await h.turnEnd({ message: { role: "assistant", content: [] }, toolResults: [{}], outcome: "completed" }, ctx);
  assert.equal((await h.toolCall("read", { path: "a" }, ctx)).block, undefined);
  delete process.env.PI_SPAWNED; delete process.env.PI_AGENT_TYPE;
});
