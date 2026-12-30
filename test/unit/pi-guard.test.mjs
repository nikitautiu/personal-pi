// pi-guard behaviour with the shipped guard-config.json (+ a "shred": deny rule), using the case files in
// extensions/pi-guard/local/test (*.json: {input, want, tool?, ui?, edit?, trusted?, cwd?, dialogs?}).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { load, ROOT, TMP } from "../harness.mjs";

const CASES = path.join(ROOT, "extensions/pi-guard/local/test");
function fakeHome() {
  const S = fs.mkdtempSync(path.join(TMP, "pi-guard-test-")) + "/";
  fs.mkdirSync(S + "home/.pi/agent", { recursive: true });
  fs.mkdirSync(S + "proj/src", { recursive: true });
  fs.mkdirSync(S + "proj/.git", { recursive: true });
  const g = JSON.parse(fs.readFileSync(path.join(ROOT, "extensions/pi-guard/local/guard-config.json"), "utf8"));
  g.rules.bash.shred = "deny";
  fs.writeFileSync(S + "home/.pi/agent/settings.json", JSON.stringify({ theme: "x", guard: g }));
  return S;
}
async function run(file, env = {}, setup = () => {}) {
  const S = fakeHome();
  setup(S);
  const cases = JSON.parse(fs.readFileSync(path.join(CASES, file), "utf8").replaceAll("@S@", S));
  const h = await load(["pi-guard"], { env: { HOME: S + "home", ...env } });
  const vars = { HOME: S + "home", ...env };   // read again at call time (saveConfig, ~, PI_GUARD_NO_ASK)
  const prev = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try {
    for (const c of cases) {
      let dialogs = 0;
      const ctx = h.ctx({ cwd: c.cwd ?? S + "proj", hasUI: !!c.ui, isProjectTrusted: () => !!c.trusted,
        ui: { custom: async () => { dialogs++; return c.ui; }, editor: async (_t, pre) => c.edit ?? pre, confirm: async () => false, notify() {} } });
      const r = await h.toolCall(c.tool ?? "bash", c.input, ctx);
      const got = r.block ? r.reason.replace(/^\[Blocked by pi-guard: |\]$/g, "") : "ALLOW";
      assert.equal(got, c.want, `${c.tool ?? "bash"} ${JSON.stringify(c.input)}`);
      if (c.dialogs !== undefined) assert.equal(dialogs, c.dialogs, `dialogs for ${JSON.stringify(c.input)}`);
    }
  } finally { for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
  return { h, S };
}

test("base rules", async () => { await run("base.json"); });
test("repo .pi/settings.json counts only when trusted; global denies always win", async () => {
  await run("proj.json", {}, (S) => { fs.mkdirSync(S + "proj/.pi"); fs.writeFileSync(S + "proj/.pi/settings.json", '{"guard":{"rules":"allow"}}'); });
});
test("PI_GUARD blanket allow keeps the denies", async () => { await run("envallow.json", { PI_GUARD: '"allow"' }); });
test("PI_GUARD_NO_ASK blocks instead of asking", async () => { await run("noask.json", { PI_GUARD_NO_ASK: "1" }); });
test("interactive choices: session / project / everywhere saved to the global settings", async () => {
  const { h, S } = await run("inter.json");
  const g = JSON.parse(fs.readFileSync(S + "home/.pi/agent/settings.json", "utf8"));
  assert.equal(g.theme, "x", "other settings kept");
  assert.deepEqual(g.guard.projects[S + "proj"], { bash: { "rm -rf build": "allow" } });
  assert.equal(g.guard.rules.bash.mv, "allow");
  assert.ok(h.logsOf("pi-guard", "decision").length >= 3);
});

test("patch 0022: rules saved by another session are kept when this session saves an approval", async () => {
  const S = fakeHome();
  const h = await load(["pi-guard"], { env: { HOME: S + "home" } });
  const prev = process.env.HOME; process.env.HOME = S + "home";
  try {
    const file = S + "home/.pi/agent/settings.json";
    // another session saves a project rule while this one is running
    const g = JSON.parse(fs.readFileSync(file, "utf8"));
    g.guard.projects = { [S + "proj"]: { bash: { "rm -rf other": "allow" } } };
    fs.writeFileSync(file, JSON.stringify(g));
    const ctx = h.ctx({ cwd: S + "proj", hasUI: true, ui: { custom: async () => "Always allow rm in this project", editor: async (_t, pre) => pre, notify() {} } });
    const r = await h.toolCall("bash", { command: "rm -rf build" }, ctx);
    assert.equal(r.block, undefined, "allowed once the user approves");
    const out = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(out.guard.projects[S + "proj"].bash["rm -rf other"], "allow", "the other session's rule kept");
    assert.equal(out.guard.projects[S + "proj"].bash["rm -rf build"], "allow");
  } finally { process.env.HOME = prev; }
});

test("regression: in a background agent (PI_GUARD_NO_ASK) typed !commands and /guard changes are refused", async () => {
  const S = fakeHome();
  const h = await load(["pi-guard"], { env: { HOME: S + "home", PI_GUARD_NO_ASK: "1" } });
  const prev = { HOME: process.env.HOME, NO: process.env.PI_GUARD_NO_ASK };
  process.env.HOME = S + "home"; process.env.PI_GUARD_NO_ASK = "1";
  try {
    const r = await h.emit("user_bash", { command: "rm -rf ~", excludeFromContext: false, cwd: S + "proj" });
    assert.equal(r?.result?.exitCode, 1);
    const notes = [];
    await h.commands.guard.handler("disable", h.ctx({ ui: { notify: (m) => notes.push(m) } }));
    assert.match(notes[0], /background agent/);
    const g = JSON.parse(fs.readFileSync(S + "home/.pi/agent/settings.json", "utf8"));
    assert.notEqual(g.guard.enabled, false);
  } finally { process.env.HOME = prev.HOME; if (prev.NO === undefined) delete process.env.PI_GUARD_NO_ASK; else process.env.PI_GUARD_NO_ASK = prev.NO; }
});

test("regression (patch 0013): settings that list only extra matchers keep the built-in ones (state after any saved approval)", async () => {
  const S = fakeHome();
  const file = S + "home/.pi/agent/settings.json";
  const g = JSON.parse(fs.readFileSync(file, "utf8"));
  g.guard.matchers = { bash: g.guard.matchers.bash };   // what saveConfig writes
  fs.writeFileSync(file, JSON.stringify(g));
  const h = await load(["pi-guard"], { env: { HOME: S + "home" } });
  const prev = process.env.HOME; process.env.HOME = S + "home";
  try {
    const ctx = h.ctx({ cwd: S + "proj", hasUI: false });
    const got = async (tool, input) => { const r = await h.toolCall(tool, input, ctx); return r.block ? r.reason.replace(/^\[Blocked by pi-guard: |\]$/g, "") : "ALLOW"; };
    assert.equal(await got("bash", { command: "ls -la" }), "ALLOW");
    assert.equal(await got("bash", { command: "shred x" }), "Security policy");
    assert.equal(await got("bash", { command: "rm -rf build" }), "No interactive session available");
    assert.equal(await got("read", { path: ".env" }), "Security policy");
    assert.equal(await got("write", { path: "src/a.py", content: "x" }), "ALLOW");
    assert.equal(await got("write", { path: "/etc/hosts", content: "x" }), "No interactive session available");
  } finally { process.env.HOME = prev; }
});

// LOCAL PATCH 0015: prompts to a remote model need an approval (pseudo-tool remote_model, default ask, not "*")
test("remote model: asked before the run (input), saved per project; stopped without a UI; local and children pass", async () => {
  const S = fakeHome();
  const REMOTE = { provider: "remote-zdr", id: "deepseek/deepseek-v4.1-flash-1214", baseUrl: "https://openrouter.ai/api/v1" };
  const FEATHERLESS = { provider: "featherless", id: "huihui-ai/Huihui-Qwen3.5-4B-abliterated", baseUrl: "https://api.featherless.ai/v1" };
  const LOCAL = { provider: "tabby", id: "qwen3.8-27b" };
  const vars = { HOME: S + "home" }, prev = { HOME: process.env.HOME };
  Object.assign(process.env, vars);
  try {
    const h = await load(["pi-guard"], { env: vars });
    let dialogs = 0;
    const ctx = (model, ui) => h.ctx({ cwd: S + "proj", model, hasUI: !!ui, isProjectTrusted: () => false,
      ui: { custom: async () => { dialogs++; return ui; }, confirm: async () => false, notify() {} } });
    const input = (c) => h.emit("input", { text: "hi", source: "interactive" }, c);
    assert.equal(await input(ctx(LOCAL)), undefined, "local model: nothing to check");
    assert.deepEqual(await input(ctx(FEATHERLESS)), { action: "handled" }, "Featherless also needs remote_model approval before sending");
    assert.deepEqual(await input(ctx(REMOTE)), { action: "handled" }, "no UI, no rule: stopped although \"*\" is allow");
    assert.deepEqual(await input(ctx(REMOTE, "Reject")), { action: "handled" });
    assert.equal(await input(ctx(REMOTE, "Always allow remote_model in this project")), undefined);
    const g = JSON.parse(fs.readFileSync(S + "home/.pi/agent/settings.json", "utf8"));
    assert.equal(g.guard.projects[S + "proj"].remote_model, "allow", "saved for the project");
    dialogs = 0;
    assert.equal(await input(ctx(REMOTE)), undefined, "approved project: no dialog, also without a UI");
    assert.equal(dialogs, 0);
    assert.ok(h.logsOf("pi-guard", "block").some((l) => l.tool === "remote_model"), "a stop is logged");
    const other = h.ctx({ cwd: S + "home", model: REMOTE, hasUI: false });
    assert.deepEqual(await h.emit("input", { text: "hi" }, other), { action: "handled" }, "another folder is not approved");
  } finally { process.env.HOME = prev.HOME; }
  const child = await load(["pi-guard"], { env: { HOME: S + "home", PI_GUARD_NO_ASK: "1" } });
  process.env.PI_GUARD_NO_ASK = "1";
  try {
    assert.equal(await child.emit("input", { text: "brief" }, child.ctx({ cwd: S + "home", model: REMOTE, hasUI: false })), undefined, "children are not asked");
  } finally { delete process.env.PI_GUARD_NO_ASK; }
  const sub = await load(["pi-guard"], { env: { HOME: S + "home", PI_SUBAGENT_CHILD: "1" } });
  process.env.PI_SUBAGENT_CHILD = "1";
  try {
    assert.equal(await sub.emit("input", { text: "brief" }, sub.ctx({ cwd: S + "home", model: REMOTE, hasUI: true,
      ui: { custom: async () => { throw new Error("dialog opened in a pi-subagents child"); }, confirm: async () => false, notify() {} } })),
      undefined, "pi-subagents children skip remote_model approval");
  } finally { delete process.env.PI_SUBAGENT_CHILD; }
});


test("subagent launches: default rules, scoped approvals, and remote switches", async () => {
  const prev = { HOME: process.env.HOME };
  const DEEPSEEK = { provider: "remote-zdr", id: "deepseek/deepseek-v4.1-flash-1214", baseUrl: "https://openrouter.ai/api/v1" };
  const LOCAL = { provider: "tabby", id: "qwen3.8-27b", baseUrl: "http://localhost:8080/v1" };
  const launch = (agent, extra = {}) => ({ agent, task: "do the thing", ...extra });
  const mk = async () => {
    const S = fakeHome();
    process.env.HOME = S + "home";
    const h = await load(["pi-guard"], { env: { HOME: S + "home" } });
    const ctxFor = (model, choices = []) => {
      let dialogs = 0;
      return {
        dialogs: () => dialogs,
        ctx: h.ctx({ cwd: S + "proj", model, hasUI: true, ui: {
          custom: async (_t, _d, opts) => { dialogs++; return choices.shift(); },
          confirm: async () => false, notify() {},
        } }),
      };
    };
    return { S, h, ctxFor };
  };
  try {
    // defaults + session scope
    {
      const { h, ctxFor } = await mk();
      const c1 = ctxFor(LOCAL);
      assert.equal((await h.toolCall("subagent", launch("scout"), c1.ctx)).block, undefined);
      assert.equal(c1.dialogs(), 0);
      const c2 = ctxFor(LOCAL, ["Temporarily allow spawn:general (this session only)"]);
      assert.equal((await h.toolCall("subagent", launch("general"), c2.ctx)).block, undefined);
      assert.equal(c2.dialogs(), 1);
      assert.equal((await h.toolCall("subagent", launch("general"), c2.ctx)).block, undefined);
      assert.equal(c2.dialogs(), 1);
    }
    // project scope
    {
      const { S, h, ctxFor } = await mk();
      const c = ctxFor(LOCAL, ["Always allow spawn:general in this project"]);
      assert.equal((await h.toolCall("subagent", launch("general"), c.ctx)).block, undefined);
      const g = JSON.parse(fs.readFileSync(S + "home/.pi/agent/settings.json", "utf8"));
      assert.equal(g.guard.projects[S + "proj"]["spawn:general"], "allow");
    }
    // remote switches + global scope + no-UI block
    {
      const { S, h, ctxFor } = await mk();
      const c4 = ctxFor(LOCAL, ["Allow"]);
      assert.equal((await h.toolCall("subagent", launch("scout", { model: "deepseek" }), c4.ctx)).block, undefined);
      assert.equal(c4.dialogs(), 1);
      const c5 = ctxFor(DEEPSEEK);
      assert.equal((await h.toolCall("subagent", launch("scout", { model: "deepseek" }), c5.ctx)).block, undefined);
      assert.equal(c5.dialogs(), 0);
      const c6 = ctxFor(DEEPSEEK, ["Permanently allow spawn:scout.glm everywhere (save to settings.json)"]);
      assert.equal((await h.toolCall("subagent", launch("scout", { model: "glm" }), c6.ctx)).block, undefined);
      const g = JSON.parse(fs.readFileSync(S + "home/.pi/agent/settings.json", "utf8"));
      assert.equal(g.guard.rules["spawn:scout.glm"], "allow");
      const c7 = h.ctx({ cwd: S + "proj", model: LOCAL, hasUI: false });
      const r = await h.toolCall("subagent", launch("worker", { model: "deepseek" }), c7);
      assert.equal(r.block, true);
      assert.match(r.reason, /No interactive session/);
    }
  } finally { process.env.HOME = prev.HOME; }
});
