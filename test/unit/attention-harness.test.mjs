// attention-harness: one BEL per extension UI prompt start, interactive TUI only; no prompt content logged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "../harness.mjs";

async function captureWrites(fn) {
  const writes = [];
  const orig = process.stdout.write;
  process.stdout.write = (chunk, ...rest) => { writes.push(String(chunk)); return true; };
  try { await fn(); } finally { process.stdout.write = orig; }
  return writes;
}

const tui = (h) => h.ctx({ mode: "tui", hasUI: true });

test("TUI ui_prompt_start emits one BEL and logs only the nonsecret event metadata", async () => {
  const h = await load(["attention-harness"]);
  const secretTitle = "Allow rm -rf /? token=sk-secret";
  const writes = await captureWrites(() =>
    h.emit("ui_prompt_start", { reason: "ui_prompt", kind: "confirm", title: secretTitle }, tui(h)));
  assert.deepEqual(writes, ["\x07"]);
  const logs = h.logsOf("attention-harness");
  assert.equal(logs.length, 1);
  assert.equal(logs[0].ext, "attention-harness");
  assert.equal(logs[0].kind, "bell");
  assert.doesNotMatch(JSON.stringify(logs[0]), /sk-secret|rm -rf|Allow/);
});

test("no bell outside interactive TUI (print, json, rpc, no UI, no mode)", async () => {
  const h = await load(["attention-harness"]);
  const contexts = [
    h.ctx({ mode: "print", hasUI: false }),
    h.ctx({ mode: "json", hasUI: false }),
    h.ctx({ mode: "rpc", hasUI: false }),
    h.ctx({ mode: "tui", hasUI: false }),
    h.ctx({ hasUI: true }),
  ];
  for (const ctx of contexts) {
    const writes = await captureWrites(() =>
      h.emit("ui_prompt_start", { reason: "ui_prompt", kind: "select", title: "pick one" }, ctx));
    assert.deepEqual(writes, [], `no bell for mode=${ctx.mode} hasUI=${ctx.hasUI}`);
  }
});

test("ATTENTION_DISABLE=1 registers nothing and emits no bell", async () => {
  const h = await load(["attention-harness"], { env: { ATTENTION_DISABLE: "1" } });
  assert.equal([...h.handlers.values()].reduce((n, a) => n + a.length, 0), 0);
  const writes = await captureWrites(() =>
    h.emit("ui_prompt_start", { reason: "ui_prompt", kind: "input", title: "x" }, tui(h)));
  assert.deepEqual(writes, []);
});

test("one BEL per prompt start, no dedup across repeated/distinct prompts; ui_prompt_end is silent", async () => {
  const h = await load(["attention-harness"]);
  const ctx = tui(h);
  const writes = await captureWrites(async () => {
    await h.emit("ui_prompt_start", { reason: "ui_prompt", kind: "confirm", title: "first" }, ctx);
    await h.emit("ui_prompt_start", { reason: "ui_prompt", kind: "confirm", title: "first" }, ctx);
    await h.emit("ui_prompt_start", { reason: "ui_prompt", kind: "select", title: "second" }, ctx);
    await h.emit("ui_prompt_end", { reason: "ui_prompt", kind: "select", title: "second" }, ctx);
  });
  assert.deepEqual(writes, ["\x07", "\x07", "\x07"]);
  assert.equal(h.logsOf("attention-harness", "bell").length, 3);
});
