import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, TAG } from "../harness.mjs";

test("read without limit gets limit 200 (logged)", async () => {
  const h = await load(["context-guard"]);
  const r = await h.toolCall("read", { path: "a.py" });
  assert.equal(r.input.limit, 200);
  assert.equal(h.logsOf("context-guard", "auto-limit").length, 1);
});

test("re-read of an unchanged range is refused with a tagged stub; a changed file is let through", async () => {
  const h = await load(["context-guard"]);
  const f = path.join(h.cwd, "a.py");
  fs.writeFileSync(f, "x = 1\n");
  await h.call("read", { path: "a.py" }, "x = 1");
  const r = await h.toolCall("read", { path: "a.py" });
  assert.equal(r.block, true);
  assert.ok(r.reason.startsWith(TAG), r.reason);
  fs.writeFileSync(f, "x = 2\n");
  fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
  assert.equal((await h.toolCall("read", { path: "a.py" })).block, undefined);
});

test("cache cleared on the clear-cache event and before compaction", async () => {
  const h = await load(["context-guard"]);
  fs.writeFileSync(path.join(h.cwd, "a.py"), "x\n");
  await h.call("read", { path: "a.py" }, "x");
  h.bus.emit("context-guard:clear-cache", {});
  assert.equal((await h.toolCall("read", { path: "a.py" })).block, undefined);
  await h.call("read", { path: "a.py" }, "x");
  await h.emit("session_before_compact");
  assert.equal((await h.toolCall("read", { path: "a.py" })).block, undefined);
});

test("lock/generated files need an explicit offset", async () => {
  const h = await load(["context-guard"]);
  const r = await h.toolCall("read", { path: "package-lock.json" });
  assert.equal(r.block, true);
  assert.ok(r.reason.startsWith(TAG));
  assert.equal((await h.toolCall("read", { path: "package-lock.json", offset: 1 })).block, undefined);
});

test("plain rg gets | head -60 and a tagged note when the output hit the limit", async () => {
  const h = await load(["context-guard"]);
  const out = Array.from({ length: 60 }, (_, i) => `f.py:${i}: x`).join("\n");
  const r = await h.call("bash", { command: "rg -n foo src" }, out, { toolCallId: "rg1" });
  assert.equal(r.input.command, "rg -n foo src | head -60");
  assert.ok(r.result.content.at(-1).text.startsWith(`${TAG} rg output limited`));
});

test("regression: a read truncated by pi records the lines shown, so the follow-up offset read is allowed", async () => {
  const h = await load(["context-guard"]);
  fs.writeFileSync(path.join(h.cwd, "long.txt"), "x\n".repeat(1000));
  await h.call("read", { path: "long.txt", limit: 500 }, "x\n...\n\n[Showing lines 1-300 of 1001 (50KB limit). Use offset=301 to continue.]",
    { details: { truncation: { truncated: true, truncatedBy: "bytes", outputLines: 300 } } });
  assert.equal((await h.toolCall("read", { path: "long.txt", offset: 301, limit: 200 })).block, undefined);
  assert.equal((await h.toolCall("read", { path: "long.txt", offset: 1, limit: 300 })).block, true, "what was shown is still deduped");
});

test("regression: an identical refused re-read goes through on the second try (escape hatch)", async () => {
  const h = await load(["context-guard"]);
  fs.writeFileSync(path.join(h.cwd, "a.py"), "x\n");
  await h.call("read", { path: "a.py" }, "x");
  assert.equal((await h.toolCall("read", { path: "a.py" })).block, true);
  assert.equal((await h.toolCall("read", { path: "a.py" })).block, undefined);
});

test("regression: | head is only added to a single plain rg command", async () => {
  const h = await load(["context-guard"]);
  for (const cmd of ["cat > s.sh <<'EOF'\nrg -n foo src\nEOF", "git commit -m 'fix rg handling'", "rg a src; rg b src",
                     "cd sub && rg -n x", "rg -n x src > out.txt", "echo $(rg -l x)"]) {
    assert.equal((await h.toolCall("bash", { command: cmd })).input.command, cmd, cmd);
  }
  assert.equal((await h.toolCall("bash", { command: "rg -n 'a|b' src/" })).input.command, "rg -n 'a|b' src/ | head -60");
});

test("regression: context-lost for one path re-allows only that file", async () => {
  const h = await load(["context-guard"]);
  for (const f of ["a.py", "b.py"]) { fs.writeFileSync(path.join(h.cwd, f), "x\n"); await h.call("read", { path: f }, "x"); }
  h.bus.emit("harness:context-lost", { paths: ["a.py"], cwd: h.cwd });
  assert.equal((await h.toolCall("read", { path: "a.py" })).block, undefined);
  assert.equal((await h.toolCall("read", { path: "b.py" })).block, true);
});
