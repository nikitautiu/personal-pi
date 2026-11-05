import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, TAG } from "../harness.mjs";

test("write over an existing unread file is blocked once; after a read it passes", async () => {
  const h = await load(["write-guard"]);
  fs.writeFileSync(path.join(h.cwd, "a.txt"), "old");
  const b = await h.toolCall("write", { path: "a.txt", content: "new" });
  assert.equal(b.block, true);
  assert.ok(b.reason.startsWith(TAG));
  assert.equal(h.logsOf("write-guard", "block").length, 1);
  assert.equal((await h.toolCall("write", { path: "a.txt", content: "new" })).block, undefined, "repeat passes");
  fs.writeFileSync(path.join(h.cwd, "b.txt"), "old");
  await h.toolResult("read", { path: "b.txt" }, "old");
  assert.equal((await h.toolCall("write", { path: "b.txt", content: "new" })).block, undefined);
});

test("new files are never blocked", async () => {
  const h = await load(["write-guard"]);
  assert.equal((await h.toolCall("write", { path: "new.txt", content: "x" })).block, undefined);
});

test("regression: after the read output is lost (stub/compaction) a full write is checked again", async () => {
  const h = await load(["write-guard"]);
  fs.writeFileSync(path.join(h.cwd, "a.txt"), "old");
  await h.toolResult("read", { path: "a.txt" }, "old");
  h.bus.emit("harness:context-lost", { paths: ["a.txt"], cwd: h.cwd });
  assert.equal((await h.toolCall("write", { path: "a.txt", content: "new" })).block, true);
  await h.toolResult("read", { path: "a.txt" }, "old");
  h.bus.emit("harness:context-lost", { paths: "all", cwd: h.cwd });
  assert.equal((await h.toolCall("write", { path: "a.txt", content: "new" })).block, undefined, "already warned once for this path");
});
