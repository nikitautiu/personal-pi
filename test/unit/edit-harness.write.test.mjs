import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, TAG } from "../harness.mjs";

test("write over an existing unread file is blocked once; after a read it passes", async () => {
  const h = await load(["edit-harness/write"]);
  fs.writeFileSync(path.join(h.cwd, "a.txt"), "old");
  const b = await h.toolCall("write", { path: "a.txt", content: "new" });
  assert.equal(b.block, true);
  assert.ok(b.reason.startsWith(TAG));
  assert.equal(h.logsOf("edit-harness", "write-block").length, 1);
  assert.equal((await h.toolCall("write", { path: "a.txt", content: "new" })).block, undefined, "repeat passes");
  fs.writeFileSync(path.join(h.cwd, "b.txt"), "old");
  await h.toolResult("read", { path: "b.txt" }, "old");
  assert.equal((await h.toolCall("write", { path: "b.txt", content: "new" })).block, undefined);
});

test("new files are never blocked", async () => {
  const h = await load(["edit-harness/write"]);
  assert.equal((await h.toolCall("write", { path: "new.txt", content: "x" })).block, undefined);
});

test("regression: after the read output is lost (stub/compaction) a full write is checked again", async () => {
  const h = await load(["edit-harness/write"]);
  fs.writeFileSync(path.join(h.cwd, "a.txt"), "old");
  await h.toolResult("read", { path: "a.txt" }, "old");
  h.bus.emit("harness:context-lost", { paths: ["a.txt"], cwd: h.cwd });
  assert.equal((await h.toolCall("write", { path: "a.txt", content: "new" })).block, true);
  await h.toolResult("read", { path: "a.txt" }, "old");
  h.bus.emit("harness:context-lost", { paths: "all", cwd: h.cwd });
  assert.equal((await h.toolCall("write", { path: "a.txt", content: "new" })).block, undefined, "already warned once for this path");
});

test("a write over an existing file of more than 200 lines is blocked once even after a read; one block per path", async () => {
  const h = await load(["edit-harness/write"]);
  fs.writeFileSync(path.join(h.cwd, "big.py"), "x = 1\n".repeat(250));
  await h.toolResult("read", { path: "big.py" }, "x = 1");
  const b = await h.toolCall("write", { path: "big.py", content: "new" });
  assert.equal(b.block, true);
  assert.match(b.reason, /big\.py has 251 lines; write would replace all of it\. Use edit for the parts that change/);
  assert.equal((await h.toolCall("write", { path: "big.py", content: "new" })).block, undefined, "repeat passes");
  // unread AND big: one combined block, then the repeat passes
  fs.writeFileSync(path.join(h.cwd, "big2.py"), "y\n".repeat(300));
  const c = await h.toolCall("write", { path: "big2.py", content: "z" });
  assert.match(c.reason, /already exists \(301 lines\) and you haven't read it this session/);
  assert.equal((await h.toolCall("write", { path: "big2.py", content: "z" })).block, undefined);
  // small read file: no block
  fs.writeFileSync(path.join(h.cwd, "small.py"), "a\n");
  await h.toolResult("read", { path: "small.py" }, "a");
  assert.equal((await h.toolCall("write", { path: "small.py", content: "b" })).block, undefined);
});
