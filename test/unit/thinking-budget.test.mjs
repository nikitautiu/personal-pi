import { test } from "node:test";
import assert from "node:assert/strict";
import { load, TAG } from "../harness.mjs";

const P = (last) => ({ model: "x", messages: [{ role: "system", content: "s" }, last] });

test("first request after a user message gets FIRST, tool follow-ups FOLLOW, failures FIRST again", async () => {
  const h = await load(["thinking-budget"]);
  assert.equal((await h.payload(P({ role: "user", content: "hi" }))).reasoning_budget_tokens, 8192);
  assert.equal((await h.payload(P({ role: "tool", content: "ok" }))).reasoning_budget_tokens, 4096);
  assert.equal((await h.payload(P({ role: "tool", content: "Traceback (most recent call last)" }))).reasoning_budget_tokens, 8192);
  assert.ok((await h.payload(P({ role: "user", content: "hi" }))).reasoning_budget_message.startsWith(TAG));
});

test("an agent type's PI_THINK_BUDGET replaces the pair (failure bump to its first); non-local untouched", async () => {
  const h = await load(["thinking-budget"], { env: { PI_THINK_BUDGET: "6144/3072" } });
  assert.equal((await h.payload(P({ role: "user", content: "brief" }))).reasoning_budget_tokens, 6144);
  assert.equal((await h.payload(P({ role: "tool", content: "ok" }))).reasoning_budget_tokens, 3072);
  assert.equal((await h.payload(P({ role: "tool", content: "FAILED test_a" }))).reasoning_budget_tokens, 6144);
  const cloud = h.ctx({ model: { provider: "anthropic" } });
  assert.equal((await h.payload(P({ role: "user", content: "hi" }), cloud)).reasoning_budget_tokens, undefined);
});

test("a budget hit (message in the thinking) is logged", async () => {
  const h = await load(["thinking-budget"]);
  await h.payload(P({ role: "user", content: "hi" }));
  await h.emit("message_end", { message: { role: "assistant", content: [{ type: "thinking", thinking: "x Thinking budget reached. Act on what you have now: make the next tool call or answer." }] } });
  assert.equal(h.logsOf("thinking-budget", "hit").length, 1);
});
