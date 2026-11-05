import { test } from "node:test";
import assert from "node:assert/strict";
import { load, TAG } from "../harness.mjs";

const turn = (content, stopReason = "stop") => ({ message: { role: "assistant", content, stopReason }, outcome: "completed", toolResults: [], entries: [] });

test("empty tool call (stopReason toolUse, no call) -> tagged resend note + continue, max 2 per prompt", async () => {
  const h = await load(["dropped-call"]);
  await h.emit("agent_start");
  for (let i = 1; i <= 3; i++) {
    const r = await h.turnEnd(turn([{ type: "text", text: "" }], "toolUse"));
    if (i <= 2) {
      assert.equal(r.continue, true);
      assert.ok(r.entries.at(-1).content.startsWith(TAG));
    } else assert.equal(r.continue, false);
  }
  assert.equal(h.logsOf("dropped-call", "resend").length, 2);
  assert.equal(h.logsOf("dropped-call", "gave-up").length, 1);
});

test("a call written as text is caught, a fenced example is not", async () => {
  const h = await load(["dropped-call"]);
  const leaked = "I'll do it.\n<function=read>\n<parameter=path>a</parameter>\n</function>";
  assert.equal((await h.turnEnd(turn([{ type: "text", text: leaked }]))).continue, true);
  const fenced = "Format:\n```\n<function=read>\n</function>\n```";
  assert.equal((await h.turnEnd(turn([{ type: "text", text: fenced }]))).continue, false);
});

test("normal answers are untouched", async () => {
  const h = await load(["dropped-call"]);
  assert.equal((await h.turnEnd(turn([{ type: "text", text: "Done." }]))).continue, false);
});
