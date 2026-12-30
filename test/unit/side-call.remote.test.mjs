// _lib/side-call.ts, where a call runs: the session's own model (Tabby, or OpenRouter in an OpenRouter session); a card
// that names a remote preset asks once in a local session. Remote bodies: ZDR routing, thinking off, response_format.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Harness, NM, ROOT, tmpdir } from "../harness.mjs";
const { createJiti } = await import(path.join(NM, "jiti/lib/jiti.mjs"));

const jiti = createJiti(import.meta.url, { moduleCache: false, fsCache: false });
const SC = await jiti.import(path.join(ROOT, "extensions/_lib/side-call.ts"));

const DEEPSEEK = { provider: "remote-zdr", id: "deepseek/deepseek-v4.1-flash-1214", baseUrl: "https://openrouter.ai/api/v1" };
const GLM = { provider: "remote-zdr", id: "z-ai/glm-5.4", baseUrl: "https://openrouter.ai/api/v1" };
const registry = (key = "sk-test") => ({
  find: (p, id) => [DEEPSEEK, GLM].find((m) => m.id === id && (m.provider === p || true)),
  getApiKeyAndHeaders: async () => (key ? { ok: true, apiKey: key } : { ok: false, error: "no key" }),
});
const SCHEMA = { type: "object", properties: { a: { type: "number" } } };
/** A fetch that records requests and answers from a list of [status, body]. */
function net(...answers) {
  const seen = [];
  const impl = async (url, init) => {
    seen.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const [status, body] = answers[Math.min(seen.length - 1, answers.length - 1)];
    return { ok: status < 400, status, json: async () => body };
  };
  return { seen, impl };
}
const OK = [200, { choices: [{ message: { content: '{"a": 1}' } }], usage: { prompt_tokens: 900, completion_tokens: 8, cost: 0.00012, prompt_tokens_details: { cached_tokens: 850 } } }];
const remember = (h, payload) => { globalThis[Symbol.for("pi-config.side-call.last-payload")] = { session: h.sessionId, payload }; };
const forget = () => {
  for (const s of ["last-payload", "remote-allowed", "reasoning-mandatory"]) delete globalThis[Symbol.for(`pi-config.side-call.${s}`)];
};
/** A card dir with the real models.json and one extra side card on a remote preset. */
function withRemoteCard(fn) {
  const dir = path.join(tmpdir("agents-"), "agents");
  fs.cpSync(path.join(ROOT, "config/agents"), dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "far-check.md"), "---\nname: far-check\ndescription: x\nmodel: deepseek\nmodes: side\nsystemPrompt: replace\nmaxTokens: 40\n---\nAnswer JSON.");
  const saved = process.env.PI_AGENTS_DIR; process.env.PI_AGENTS_DIR = dir;
  return fn().finally(() => { if (saved === undefined) delete process.env.PI_AGENTS_DIR; else process.env.PI_AGENTS_DIR = saved; });
}

test("toRemote: local-only fields out, ZDR routing on top of a weaker block, thinking off, schema as response_format", () => {
  const b = SC.toRemote({ model: "x", max_tokens: 120, chat_template_kwargs: { enable_thinking: false }, json_schema: {}, max_completion_tokens: 9,
    provider: { zdr: false, order: ["A"] }, messages: [{ role: "user", content: "q" }] }, "deepseek/x", SCHEMA);
  assert.equal(b.model, "deepseek/x");
  assert.equal(b.chat_template_kwargs, undefined); assert.equal(b.json_schema, undefined); assert.equal(b.max_completion_tokens, undefined);
  assert.equal(b.provider.zdr, true); assert.equal(b.provider.data_collection, "deny"); assert.deepEqual(b.provider.order, ["A"]);
  assert.deepEqual(b.reasoning, { effort: "none" }); assert.equal(b.max_tokens, 120);
  assert.deepEqual(b.response_format, { type: "json_schema", json_schema: { name: "answer", strict: true, schema: SCHEMA } });
  const m = SC.toRemote({ max_tokens: 120, messages: [] }, "z-ai/glm", undefined, "minimal");
  assert.deepEqual(m.reasoning, { effort: "minimal" }); assert.equal(m.max_tokens, 1120); assert.equal(m.response_format, undefined);
});

test("remote session: a `model: local` card runs on the session's model, on its prefix, nothing asked; cost logged", async () => {
  const h = new Harness(); let asked = 0;
  const parent = { model: DEEPSEEK.id, stream: true, provider: { zdr: true }, reasoning: { effort: "medium" }, tools: [{ t: 1 }],
    messages: [{ role: "system", content: "S" }, { role: "user", content: "U" }] };
  remember(h, parent);
  const n = net(OK);
  try {
    const ctx = h.ctx({ model: DEEPSEEK, modelRegistry: registry(), hasUI: true, ui: { confirm: async () => { asked++; return true; } } });
    const r = await SC.sideCall(h.pi, ctx, "submit-check", "the message", { fetchImpl: n.impl, schema: SCHEMA, widget: true });
    assert.equal(r.ok, true); assert.deepEqual(r.json, { a: 1 }); assert.equal(asked, 0);
    const q = n.seen[0];
    assert.equal(q.url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(q.headers.Authorization, "Bearer sk-test");
    assert.deepEqual(q.body.messages.slice(0, 2), parent.messages, "the session's prefix");
    assert.deepEqual(q.body.tools, parent.tools);
    assert.equal(q.body.model, DEEPSEEK.id); assert.equal(q.body.stream, false);
    assert.deepEqual(q.body.reasoning, { effort: "none" }, "thinking off: the checks keep their own prompt cache");
    assert.equal(q.body.tool_choice, undefined, "tool_choice none would drop the tool list and the cache behind it");
    assert.equal(q.body.provider.zdr, true); assert.equal(q.body.provider.data_collection, "deny");
    assert.equal(q.body.response_format.type, "json_schema"); assert.equal(q.body.json_schema, undefined);
    const log = h.logsOf("side-call", "call")[0];
    assert.equal(log.where, "remote"); assert.equal(log.model, DEEPSEEK.id); assert.equal(log.cost, 0.00012); assert.equal(log.cached, 850);
  } finally { forget(); }
});

test("remote session, no key: the call fails with the reason, nothing sent", async () => {
  const h = new Harness(); const n = net(OK);
  try {
    const r = await SC.sideCall(h.pi, h.ctx({ model: DEEPSEEK, modelRegistry: registry("") }), "submit-check", "m", { fetchImpl: n.impl, fallbackLean: true });
    assert.equal(r.ok, false); assert.match(r.error, /no key for remote-zdr/); assert.equal(n.seen.length, 0);
  } finally { forget(); }
});

test("a model that refuses thinking off (GLM: 400 'Reasoning is mandatory') is retried once with minimal, remembered after", async () => {
  const h = new Harness();
  const n = net([400, { error: { message: "Reasoning is mandatory for this endpoint and cannot be disabled." } }], OK);
  try {
    const ctx = h.ctx({ model: GLM, modelRegistry: registry() });
    const r = await SC.sideCall(h.pi, ctx, "submit-check", "m", { fetchImpl: n.impl, fallbackLean: true });
    assert.equal(r.ok, true);
    assert.deepEqual(n.seen.map((q) => q.body.reasoning.effort), ["none", "minimal"]);
    assert.equal(n.seen[1].body.max_tokens, n.seen[0].body.max_tokens + 1000);
    await SC.sideCall(h.pi, ctx, "submit-check", "m", { fetchImpl: n.impl, fallbackLean: true });
    assert.equal(n.seen.length, 3); assert.equal(n.seen[2].body.reasoning.effort, "minimal");
  } finally { forget(); }
});

test("local session: local cards stay local (Tabby body, no routing); a session on another provider is refused", async () => {
  const h = new Harness(); const n = net(OK);
  try {
    const r = await SC.sideCall(h.pi, h.ctx(), "submit-check", "m", { fetchImpl: n.impl, fallbackLean: true, schema: SCHEMA });
    assert.equal(r.ok, true);
    assert.equal(n.seen[0].url, "http://127.0.0.1:1/v1/chat/completions");
    assert.deepEqual(n.seen[0].body.json_schema, SCHEMA); assert.equal(n.seen[0].body.provider, undefined); assert.equal(n.seen[0].body.reasoning, undefined);
    assert.equal(h.logsOf("side-call", "call")[0].where, undefined);
    const o = await SC.sideCall(h.pi, h.ctx({ model: { provider: "anthropic", id: "c", baseUrl: "https://api.anthropic.com" } }), "submit-check", "m", { fetchImpl: n.impl, fallbackLean: true });
    assert.match(o.error, /unsupported provider \(anthropic\)/); assert.equal(n.seen.length, 1);
  } finally { forget(); }
});

test("local session + a card on a remote preset: asked once per session; no = refused, nothing sent; no UI = refused", () => withRemoteCard(async () => {
  const h = new Harness(); const n = net(OK); const asked = [];
  try {
    const ui = { confirm: async (title, text) => { asked.push(text); return false; } };
    const ctx = h.ctx({ hasUI: true, ui, modelRegistry: registry() });
    for (let i = 0; i < 2; i++) {
      const r = await SC.sideCall(h.pi, ctx, "far-check", "q", { fetchImpl: n.impl });
      assert.equal(r.error, "remote side call not allowed in this local session");
    }
    assert.equal(asked.length, 1); assert.match(asked[0], /far-check.*deepseek-v4\.1.*its question/s); assert.equal(n.seen.length, 0);
    forget();
    const quiet = await SC.sideCall(h.pi, h.ctx({ modelRegistry: registry() }), "far-check", "q", { fetchImpl: n.impl });
    assert.equal(quiet.error, "remote side call not allowed in this local session"); assert.equal(n.seen.length, 0);
  } finally { forget(); }
}));

test("toGoRemote: model set, no OpenRouter routing or local-only fields, schema as response_format", () => {
  const b = SC.toGoRemote({ model: "x", provider: { zdr: true }, max_tokens: 120, chat_template_kwargs: { enable_thinking: false },
    json_schema: {}, max_completion_tokens: 9, reasoning: { effort: "none" }, reasoning_effort: "low" }, "deepseek-v4.1-flash", SCHEMA, "none");
  assert.equal(b.model, "deepseek-v4.1-flash");
  assert.equal(b.max_tokens, 120);
  for (const k of ["provider", "chat_template_kwargs", "json_schema", "max_completion_tokens", "reasoning", "reasoning_effort"]) assert.equal(b[k], undefined, k);
  assert.equal(b.response_format.type, "json_schema");
  assert.equal(SC.toGoRemote({ max_tokens: 40 }, "m", SCHEMA, "minimal").max_tokens, 1040);
});

test("opencode-go session: a model-local side card runs on the session model with no OpenRouter routing", async () => {
  const h = new Harness(); const n = net(OK);
  const model = { provider: "opencode-go", id: "deepseek-v4.1-flash", baseUrl: "https://opencode.ai/inference/go/v1", contextWindow: 409600 };
  const reg = { find: () => model, getApiKeyAndHeaders: async () => ({ ok: true, apiKey: "k", baseUrl: model.baseUrl }) };
  const ctx = h.ctx({ model, modelRegistry: reg });
  const r = await SC.sideCall(h.pi, ctx, "recap", "q", { fetchImpl: n.impl, fallbackLean: true });
  assert.equal(r.ok, true);
  assert.equal(n.seen[0].url, "https://opencode.ai/inference/go/v1/chat/completions");
  assert.equal(n.seen[0].body.model, "deepseek-v4.1-flash");
  assert.equal(n.seen[0].body.provider, undefined);
  assert.equal(n.seen[0].headers.Authorization, "Bearer k");
  assert.equal(n.seen[0].headers["x-opencode-session"], h.sessionId);
  assert.equal(n.seen[0].headers["x-opencode-client"], "pi");
});

test("local session + a card on a remote preset, allowed: goes to OpenRouter with the preset's model, asked once", () => withRemoteCard(async () => {
  const h = new Harness(); const n = net(OK); let asked = 0;
  try {
    const ctx = h.ctx({ hasUI: true, ui: { confirm: async () => { asked++; return true; } }, modelRegistry: registry() });
    for (let i = 0; i < 2; i++) assert.equal((await SC.sideCall(h.pi, ctx, "far-check", "q", { fetchImpl: n.impl })).ok, true);
    assert.equal(asked, 1); assert.equal(n.seen.length, 2);
    assert.equal(n.seen[0].url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(n.seen[0].body.model, DEEPSEEK.id); assert.equal(n.seen[0].body.provider.zdr, true);
    assert.equal(n.seen[0].body.chat_template_kwargs, undefined);
    assert.equal(h.logsOf("side-call", "call")[0].where, "remote");
  } finally { forget(); }
}));
