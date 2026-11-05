// pi-guard behaviour with the shipped guard-config.json (+ a "shred": deny rule), using the case files in
// pi-guard/local/test (*.json: {input, want, tool?, ui?, edit?, trusted?, cwd?, dialogs?}).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { load, ROOT } from "../harness.mjs";

const CASES = path.join(ROOT, "pi-guard/local/test");
function fakeHome() {
  const S = fs.mkdtempSync(path.join(os.tmpdir(), "pi-guard-test-")) + "/";
  fs.mkdirSync(S + "home/.pi/agent", { recursive: true });
  fs.mkdirSync(S + "proj/src", { recursive: true });
  fs.mkdirSync(S + "proj/.git", { recursive: true });
  const g = JSON.parse(fs.readFileSync(path.join(ROOT, "pi-guard/local/guard-config.json"), "utf8"));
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
