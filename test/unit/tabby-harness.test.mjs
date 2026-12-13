// tabby-harness: the tabby model's window follows the server's model card; unreachable = a status line, no waiting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "../harness.mjs";

function serve(card, calls = []) {
  return async (url, opts) => { calls.push({ url, auth: opts?.headers?.Authorization }); if (!card) throw new Error("ECONNREFUSED");
    return { ok: true, json: async () => card }; };
}
async function session(card, model) {
  const h = await load(["tabby-harness"]);
  const calls = [], status = {}, real = globalThis.fetch;
  globalThis.fetch = serve(card, calls);
  try {
    const ctx = h.ctx({ hasUI: true, model, ui: { setStatus: (k, v) => { status[k] = v; }, notify() {} } });
    await h.emit("session_start", {}, ctx);
    return { h, calls, status };
  } finally { globalThis.fetch = real; }
}
const TABBY = { provider: "tabby", id: "qwen3.8-27b", contextWindow: 131072, maxTokens: 16384, baseUrl: "http://10.0.0.5:8183/v1" };

test("the server's max_seq_len becomes the model's window (and 32K maxTokens from 192K up), asked with pi's key", async () => {
  const { h, calls } = await session({ id: "qwen", parameters: { max_seq_len: 262144 } }, TABBY);
  assert.deepEqual(calls, [{ url: "http://10.0.0.5:8183/v1/model", auth: "Bearer test-key" }]);
  const m = h.providers.at(-1);
  assert.equal(m.name, "tabby");
  assert.deepEqual([m.config.models[0].contextWindow, m.config.models[0].maxTokens], [262144, 32768]);
  assert.equal(h.logsOf("tabby-harness", "window")[0].window, 262144);
});

test("same window as configured: nothing re-registered", async () => {
  const { h } = await session({ parameters: { max_seq_len: 131072 } }, TABBY);
  assert.equal(h.providers, undefined);
});

test("unreachable server: a status line naming the URL, logged, nothing re-registered", async () => {
  const { h, status } = await session(null, TABBY);
  assert.equal(status.tabby, "Tabby not reachable at http://10.0.0.5:8183/v1");
  assert.equal(h.providers, undefined);
  assert.equal(h.logsOf("tabby-harness", "unreachable").length, 1);
});

test("an OpenRouter session never asks Tabby", async () => {
  const { calls } = await session({ parameters: { max_seq_len: 262144 } },
    { provider: "remote-400k", id: "deepseek/x", baseUrl: "https://openrouter.ai/api/v1" });
  assert.deepEqual(calls, []);
});
