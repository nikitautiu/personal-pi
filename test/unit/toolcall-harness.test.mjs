import { test } from "node:test";
import assert from "node:assert/strict";
import { load, TAG } from "../harness.mjs";

const turn = (content, stopReason = "stop") => ({ message: { role: "assistant", content, stopReason }, outcome: "completed", toolResults: [], entries: [] });

test("empty tool call (stopReason toolUse, no call) -> tagged resend note + continue, max 2 per prompt", async () => {
  const h = await load(["toolcall-harness"]);
  await h.emit("agent_start");
  for (let i = 1; i <= 3; i++) {
    const r = await h.turnEnd(turn([{ type: "text", text: "" }], "toolUse"));
    if (i <= 2) {
      assert.equal(r.continue, true);
      assert.ok(r.entries.at(-1).content.startsWith(TAG));
    } else assert.equal(r.continue, false);
  }
  assert.equal(h.logsOf("toolcall-harness", "resend").length, 2);
  assert.equal(h.logsOf("toolcall-harness", "gave-up").length, 1);
});

test("a call written as text is caught, a fenced example is not", async () => {
  const h = await load(["toolcall-harness"]);
  const leaked = "I'll do it.\n<function=read>\n<parameter=path>a</parameter>\n</function>";
  assert.equal((await h.turnEnd(turn([{ type: "text", text: leaked }]))).continue, true);
  const fenced = "Format:\n```\n<function=read>\n</function>\n```";
  assert.equal((await h.turnEnd(turn([{ type: "text", text: fenced }]))).continue, false);
});

test("normal answers are untouched", async () => {
  const h = await load(["toolcall-harness"]);
  assert.equal((await h.turnEnd(turn([{ type: "text", text: "Done." }]))).continue, false);
});

test("a call lost at the output limit gets its own note: parts, not the same call again", async () => {
  const h = await load(["toolcall-harness"]);
  await h.emit("agent_start");
  const ctx = h.ctx({ model: { provider: "local-160k", id: "q", maxTokens: 16384 } });
  const cutTurn = { ...turn([{ type: "thinking", thinking: "plan" }], "toolUse") };
  cutTurn.message.usage = { output: 16384 };
  const r = await h.turnEnd(cutTurn, ctx);
  assert.equal(r.continue, true);
  assert.match(r.entries.at(-1).content, /reached the output limit \(16384 tokens\).*write the file in parts/);
  assert.doesNotMatch(r.entries.at(-1).content, /Send it again/);
  assert.equal(h.logsOf("toolcall-harness", "resend")[0].cause, "cut-at-limit");
  const small = turn([{ type: "text", text: "" }], "toolUse"); small.message.usage = { output: 900 };
  assert.match((await h.turnEnd(small, ctx)).entries.at(-1).content, /Send it again as a complete tool call/);
  assert.equal(h.logsOf("toolcall-harness", "resend")[1].cause, "empty-call");
});
