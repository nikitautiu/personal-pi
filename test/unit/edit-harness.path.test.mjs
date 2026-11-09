import { test } from "node:test";
import assert from "node:assert/strict";
import { load, TAG } from "../harness.mjs";

test("write inside the project and /tmp passes", async () => {
  const h = await load(["edit-harness/path"]);
  assert.equal((await h.toolCall("write", { path: "src/a.py", content: "x" })).block, undefined);
  assert.equal((await h.toolCall("write", { path: "/tmp/x.txt", content: "x" })).block, undefined);
});

test("first write outside is blocked with a tagged hint, the identical repeat passes", async () => {
  const h = await load(["edit-harness/path"]);
  const a = await h.toolCall("write", { path: "/etc/x.conf", content: "x" });
  assert.equal(a.block, true);
  assert.ok(a.reason.startsWith(TAG), a.reason);
  assert.match(a.reason, /may still need the user's approval/, "consistent with pi-guard asking next");
  assert.equal(h.logsOf("edit-harness", "path-block").length, 1);
  assert.equal((await h.toolCall("write", { path: "/etc/x.conf", content: "x" })).block, undefined);
});
