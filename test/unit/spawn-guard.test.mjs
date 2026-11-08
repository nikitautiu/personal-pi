import { test } from "node:test";
import assert from "node:assert/strict";
import { load, TAG } from "../harness.mjs";

test("fork with a big parent context is blocked with a tagged reason", async () => {
  const h = await load(["spawn-guard"]);
  h.usage = 90000;
  const r = await h.toolCall("interactive_shell", { spawn: { agent: "pi", mode: "fork" } });
  assert.equal(r.block, true);
  assert.ok(r.reason.startsWith(TAG));
  assert.equal(h.logsOf("spawn-guard", "fork-blocked").length, 1);
});

test("non-pi interactive_shell commands are not its business", async () => {
  const h = await load(["spawn-guard"]);
  assert.equal((await h.toolCall("interactive_shell", { command: "htop" })).block, undefined);
});

test("only pi agents: other structured agents and raw pi (not pi-child) are blocked", async () => {
  const h = await load(["spawn-guard"]);
  for (const input of [{ spawn: { agent: "claude", prompt: "x" } }, { spawn: { agent: "codex" } }, { command: "pi --provider local-256k 'do x'" }, { command: "cd src && pi-local 'x'" }]) {
    const r = await h.toolCall("interactive_shell", input);
    assert.equal(r.block, true, JSON.stringify(input));
    assert.ok(r.reason.startsWith(TAG));
  }
  for (const input of [{ command: "pi-child 'brief'" }, { command: "pip install x" }, { command: "./scripts/pi.sh" }]) {
    // pi-child passes the agent checks (the running-children count may still apply); pip/pi.sh are not pi
    const r = await h.toolCall("interactive_shell", input);
    assert.ok(!r.block || /already running/.test(r.reason), JSON.stringify(input));
  }
  assert.deepEqual(h.logsOf("spawn-guard").map((l) => l.kind), ["agent-blocked", "agent-blocked", "raw-pi-blocked", "raw-pi-blocked"]);
});
