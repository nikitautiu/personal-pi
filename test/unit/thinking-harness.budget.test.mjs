import { test } from "node:test";
import assert from "node:assert/strict";
import { load, TAG } from "../harness.mjs";

const P = (last) => ({ model: "x", messages: [{ role: "system", content: "s" }, last] });

test("first request after a user message gets FIRST, tool follow-ups FOLLOW, failures FIRST again", async () => {
  const h = await load(["thinking-harness/budget"]);
  assert.equal((await h.payload(P({ role: "user", content: "hi" }))).reasoning_budget_tokens, 8192);
  assert.equal((await h.payload(P({ role: "tool", content: "ok" }))).reasoning_budget_tokens, 4096);
  assert.equal((await h.payload(P({ role: "tool", content: "Traceback (most recent call last)" }))).reasoning_budget_tokens, 8192);
  assert.ok((await h.payload(P({ role: "user", content: "hi" }))).reasoning_budget_message.startsWith(TAG));
});

test("non-local providers are untouched", async () => {
  const h = await load(["thinking-harness/budget"]);
  const cloud = h.ctx({ model: { provider: "openrouter", id: "x" } });
  assert.equal((await h.payload(P({ role: "user", content: "hi" }), cloud)).reasoning_budget_tokens, undefined);
});

test("a budget hit (message in the thinking) is logged", async () => {
  const h = await load(["thinking-harness/budget"]);
  await h.payload(P({ role: "user", content: "hi" }));
  await h.emit("message_end", { message: { role: "assistant", content: [{ type: "thinking", thinking: "x Thinking budget reached. Act on what you have now: make the next tool call or answer." }] } });
  assert.equal(h.logsOf("thinking-harness", "hit").length, 1);
});

test("/think-cap off lifts the cap for the session, /think-cap on restores it", async () => {
  const h = await load(["thinking-harness/budget"]);
  await h.commands["think-cap"].handler("off", h.ctx());
  assert.equal((await h.payload(P({ role: "user", content: "hi" }))).reasoning_budget_tokens, undefined);
  await h.commands["think-cap"].handler("on", h.ctx());
  assert.equal((await h.payload(P({ role: "user", content: "hi" }))).reasoning_budget_tokens, 8192);
  assert.deepEqual(h.logsOf("thinking-harness", "cap").map((l) => l.on), [false, true]);
});
