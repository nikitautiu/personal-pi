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

test("after its own abort the run gets one tagged continuation per user prompt; a user's abort gets none", async () => {
  const h = await load(["thinking-harness/loop"]);
  let aborts = 0;
  const ctx = h.ctx({ abort: () => { aborts++; }, ui: { notify() {} } });
  const loopOnce = async () => {
    for (const f of h.hs("message_start")) await f({ type: "message_start" }, ctx);
    const line = "The test expects 4 but the spec says 5, so one of them must be wrong and I need to decide which one to follow here. ";
    for (let i = 0; i < 30 && !aborts; i++) for (const f of h.hs("message_update")) await f({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta: line + "\n" } }, ctx);
  };
  const settled = async (aborted) => { for (const f of h.hs("agent_settled")) await f({ type: "agent_settled", aborted }, ctx); };
  await h.emit("before_agent_start", { messageType: "user", prompt: "fix it" });
  await settled(true);
  assert.equal(h.sent.length, 0, "an abort that was not ours");
  await loopOnce();
  assert.equal(aborts, 1);
  await settled(true);
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].m.content, /^\[harness:t3st\] your thinking repeated the same passage and the reply was stopped\. Don't think it through again\./);
  assert.deepEqual(h.sent[0].o, { triggerTurn: true });
  aborts = 0; await loopOnce(); await settled(true);
  assert.equal(h.sent.length, 1, "a second abort in the same prompt stays an abort");
  await h.emit("before_agent_start", { messageType: "user", prompt: "next" });
  aborts = 0; await loopOnce(); await settled(true);
  assert.equal(h.sent.length, 2, "a new prompt gets its own try");
  assert.equal(h.logsOf("thinking-harness", "continue").length, 2);
});
