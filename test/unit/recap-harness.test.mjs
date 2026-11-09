// recap-harness: "while you were away" line after idle, from a parent-mode side call; UI only; Claude Code's skips.
import { test } from "node:test";
import assert from "node:assert/strict";
import { load, tmpdir } from "../harness.mjs";

// its own runtime dir for the whole file (read when the timer fires, after load() restored the env): the real one
// lists helpers of a pi session that may be running on this machine. node --test runs each file in its own process.
process.env.XDG_RUNTIME_DIR = tmpdir("recap-run-");
const ENV = { RECAP_IDLE_MS: "20" };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const userMsg = (t) => ({ type: "message", message: { role: "user", content: [{ type: "text", text: t }] } });
async function withFetch(fn, impl) {
  const saved = globalThis.fetch; globalThis.fetch = impl;
  try { return await fn(); } finally { globalThis.fetch = saved; }
}
const recapReply = (text) => async () => ({ ok: true, status: 200,
  json: async () => ({ choices: [{ message: { content: JSON.stringify({ recap: text }) } }], usage: { prompt_tokens: 9000, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 8960 } } }) });

function setup(h, users, { idle = true, draft = "" } = {}) {
  for (let i = 0; i < users; i++) h.entries.push(userMsg(`m${i}`));
  const widgets = [];
  const ui = { setWidget: (k, v) => widgets.push([k, v]), getEditorText: () => draft, theme: { fg: (_c, s) => s } };
  const ctx = h.ctx({ ui, isIdle: () => idle, model: { provider: "local-128k", id: "m", baseUrl: "http://x/v1" } });
  globalThis[Symbol.for("pi-config.side-call.last-payload")] = { session: h.sessionId, payload: { model: "m", messages: [{ role: "system", content: "S" }] } };
  return { ctx, widgets };
}

test("after the idle time: one parent-mode side call, recap shown as a widget (UI only), logged; hidden on the next run", async () => {
  const h = await load(["recap-harness"], { env: ENV });
  const { ctx, widgets } = setup(h, 3);
  let body;
  await withFetch(async () => {
    await h.emit("agent_settled", {}, ctx);
    for (let i = 0; i < 100 && !h.logsOf("recap-harness", "recap").length; i++) await sleep(20);   // timer + side call
  }, async (_u, o) => { body = JSON.parse(o.body); return recapReply("Goal: count JoJo episodes; the scout reported 190 + 8. Next: confirm the Steel Ball Run count.")(); });
  assert.equal(body.messages[0].content, "S", "parent prefix");
  assert.match(body.messages.at(-1).content, /stepped away/);
  assert.ok(body.json_schema.properties.recap);
  const shown = widgets.filter(([k]) => k === "recap");
  assert.deepEqual(shown.at(-1), ["recap", ["↩ Goal: count JoJo episodes; the scout reported 190 + 8. Next: confirm the Steel Ball Run count."]]);
  assert.doesNotMatch(shown.at(-1)[1][0], /disable/i, "no how-to-disable note");
  assert.equal(h.logsOf("recap-harness", "recap")[0].users, 3);
  await h.emit("before_agent_start", { messageType: "user", prompt: "x" }, ctx);
  assert.deepEqual(widgets.filter(([k]) => k === "recap").at(-1), ["recap", undefined]);
});

test("skips: short chat, nothing new since the last recap, a draft, busy, cancelled run; a new message cancels the timer", async () => {
  const run = async (users, opts, before) => {
    const h = await load(["recap-harness"], { env: ENV });
    const { ctx } = setup(h, users, opts);
    if (before) before(h);
    let calls = 0;
    await withFetch(async () => {
      await h.emit("agent_settled", opts?.aborted ? { aborted: true } : {}, ctx);
      if (opts?.typeAfter) await h.emit("input", { text: "next" }, ctx);
      await sleep(80);
    }, async () => { calls++; return recapReply("r")(); });
    return { h, calls };
  };
  assert.equal((await run(2)).calls, 0, "fewer than 3 user messages");
  const since = await run(3, {}, (h) => { h.entries.push({ type: "custom", customType: "harness-log", data: { ext: "recap-harness", kind: "recap" } }); h.entries.push(userMsg("after")); });
  assert.equal(since.calls, 0, "only 1 message since the last recap");
  const draft = await run(3, { draft: "half-typed" });
  assert.equal(draft.calls, 0); assert.equal(draft.h.logsOf("recap-harness", "skip")[0].why, "draft");
  const busy = await run(3, { idle: false });
  assert.equal(busy.calls, 0); assert.equal(busy.h.logsOf("recap-harness", "skip")[0].why, "busy");
  assert.equal((await run(3, { aborted: true })).calls, 0, "cancelled run");
  assert.equal((await run(3, { typeAfter: true })).calls, 0, "a new message cancels the timer");
});

test("spawned children never recap", async () => {
  const h = await load(["recap-harness"], { env: { PI_SPAWNED: "1" } });
  assert.equal([...h.handlers.values()].reduce((n, a) => n + a.length, 0), 0);
  delete process.env.PI_SPAWNED;
});
