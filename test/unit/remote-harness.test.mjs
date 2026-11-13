import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "../harness.mjs";

const OR = { provider: "remote-256k", id: "deepseek/deepseek-v4.1-flash-1017", contextWindow: 262144, baseUrl: "https://openrouter.ai/api/v1" };
const P = (extra = {}) => ({ model: "x", messages: [{ role: "system", content: "s" }, { role: "user", content: "hi" }], ...extra });

test("openrouter-bound requests always carry ZDR routing, overriding a weaker block", async () => {
  const h = await load(["remote-harness"]);
  const ctx = h.ctx({ model: OR });
  const out = await h.payload(P({ provider: { zdr: false, data_collection: "allow", order: ["x"] } }), ctx);
  assert.equal(out.provider.zdr, true);
  assert.equal(out.provider.data_collection, "deny");
  assert.deepEqual(out.provider.quantizations, ["fp8", "bf16", "fp16", "fp32"]);
  assert.deepEqual(out.provider.order, ["x"], "other preferences kept");
  assert.equal(h.logsOf("remote-harness", "foreign-provider").length, 0);
});

test("a request without its own order gets the pinned upstream providers (one provider per session = its prompt cache kept)", async () => {
  const h = await load(["remote-harness"]);
  const out = await h.payload(P({ provider: { zdr: true } }), h.ctx({ model: OR }));
  assert.deepEqual(out.provider.order, ["DeepInfra", "InferenceNet", "Novita", "Morph"]);
  assert.equal(out.provider.allow_fallbacks, true, "another ZDR provider if all of them are down");
  assert.equal(out.provider._order, undefined, "the note in models.json is not sent");
});

test("local requests are untouched", async () => {
  const h = await load(["remote-harness"]);
  const out = await h.payload(P());
  assert.equal(out.provider, undefined);
});

test("built-in openrouter provider (not remote-*): routing forced, logged once, user notified", async () => {
  const h = await load(["remote-harness"]);
  const ctx = h.ctx({ model: { provider: "openrouter", id: "z-ai/glm-5.3", baseUrl: "https://openrouter.ai/api/v1" } });
  assert.equal((await h.payload(P(), ctx)).provider.zdr, true);
  await h.payload(P(), ctx);
  assert.equal(h.logsOf("remote-harness", "foreign-provider").length, 1);
  assert.equal(h.notes.length, 1);
});

test("every remote reply is logged with tokens and billed cost", async () => {
  const h = await load(["remote-harness"]);
  const usage = { input: 1200, output: 80, cacheRead: 50000, cost: { total: 0.0012, totalFromProvider: true } };
  await h.emit("message_end", { message: { role: "assistant", content: [], usage } }, h.ctx({ model: OR }));
  await h.emit("message_end", { message: { role: "assistant", content: [], usage } });   // local: no entry
  const l = h.logsOf("remote-harness", "call");
  assert.equal(l.length, 1);
  assert.equal(l[0].cost, 0.0012);
  assert.equal(l[0].fromProvider, true);
  assert.equal(l[0].cacheRead, 50000);
});
