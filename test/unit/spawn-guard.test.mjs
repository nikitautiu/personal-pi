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
