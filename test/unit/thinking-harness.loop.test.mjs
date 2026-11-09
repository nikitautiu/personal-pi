import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "../harness.mjs";

const delta = (t) => ({ assistantMessageEvent: { type: "thinking_delta", delta: t } });

test("a passage repeated 3x in thinking aborts the reply and is logged", async () => {
  const h = await load(["thinking-harness/loop"]);
  const ctx = h.ctx();
  await h.emit("message_start", {}, ctx);
  await h.emit("message_update", delta("x".repeat(1500) + "\n"), ctx);
  const s = "Wait, I need to check the median function again because the sorting might be wrong here. ";
  for (let i = 0; i < 3; i++) await h.emit("message_update", delta(s + "\n"), ctx);
  assert.equal(h.aborted, true);
  assert.equal(h.logsOf("thinking-harness", "abort").length, 1);
});

test("varied thinking is not aborted", async () => {
  const h = await load(["thinking-harness/loop"]);
  const ctx = h.ctx();
  await h.emit("message_start", {}, ctx);
  for (let i = 0; i < 40; i++) await h.emit("message_update", delta(`Step ${i}: looking at a different part of the code, file number ${i}, which is long enough.\n`), ctx);
  assert.equal(h.aborted, undefined);
});
