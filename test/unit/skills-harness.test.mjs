// skills-harness (skill-load counter, payload capture, router: shadow/hint skill verdict + shadow delegate verdict) and _lib/side-call.ts (body, parsing, logging).
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { load, NM, ROOT, TAG } from "../harness.mjs";
const { createJiti } = await import(path.join(NM, "jiti/lib/jiti.mjs"));

const jiti = createJiti(import.meta.url, { moduleCache: false, fsCache: false });
const SC = await jiti.import(path.join(ROOT, "extensions/_lib/side-call.ts"));

const SKILLS = [
  { name: "web-research", description: "Researching on the web", filePath: "/p/skills/web-research/SKILL.md" },
  { name: "recall", description: "Earlier sessions", filePath: "/p/skills/recall/SKILL.md" },
];
const reply = (content, usage = { prompt_tokens: 900, completion_tokens: 8, prompt_tokens_details: { cached_tokens: 0 } }) =>
  async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }], usage }) });
async function withFetch(fn, impl) {
  const saved = globalThis.fetch; globalThis.fetch = impl;
  try { return await fn(); } finally { globalThis.fetch = saved; }
}
const userStart = (h, prompt) => h.emit("before_agent_start", { messageType: "user", prompt, systemPromptOptions: { skills: SKILLS } });

test("side-call buildBody: lean = card prompt + input; parent = byte-identical prefix + one question, thinking off", () => {
  const card = { body: "Answer JSON.", systemPrompt: "replace", maxTokens: 30 };
  const lean = SC.buildBody(card, "Q", { model: { id: "m" } }, undefined);
  assert.deepEqual(lean.messages, [{ role: "system", content: "Answer JSON." }, { role: "user", content: "Q" }]);
  assert.equal(lean.max_tokens, 30);
  assert.equal(lean.chat_template_kwargs.enable_thinking, false);
  const parent = { model: "m", stream: true, stream_options: {}, tools: [{ x: 1 }], reasoning_budget_tokens: 8192,
    chat_template_kwargs: { enable_thinking: true, reasoning_effort: "high" }, messages: [{ role: "system", content: "S" }, { role: "user", content: "U" }] };
  const b = SC.buildBody({ ...card, systemPrompt: "append" }, "Q", {}, parent);
  assert.deepEqual(b.messages.slice(0, 2), parent.messages, "prefix unchanged");
  assert.deepEqual(b.messages[2], { role: "user", content: "Answer JSON.\n\nQ" });
  assert.deepEqual(b.tools, parent.tools, "same tool list (part of the prefix)");
  assert.deepEqual(b.chat_template_kwargs, { enable_thinking: false, reasoning_effort: "high" });
  assert.equal(b.stream, false); assert.equal(b.stream_options, undefined); assert.equal(b.reasoning_budget_tokens, undefined);
  assert.equal(parent.messages.length, 2, "parent payload not mutated");
});

test("side-call parseJson: think blocks and fences stripped; garbage -> undefined", () => {
  assert.deepEqual(SC.parseJson('<think>hm {"a":0}</think>```json\n{"skill": "recall"}\n```'), { skill: "recall" });
  assert.equal(SC.parseJson("no json here"), undefined);
});

test("skill loads are counted: model read/bash, user /skill:; other SKILL.md files ignored once skills are known", async () => {
  const h = await load(["skills-harness"], { env: { SKILL_JUDGE_MODE: "off" } });
  await userStart(h, "hi");
  await h.toolCall("read", { path: "/p/skills/web-research/SKILL.md" });
  await h.toolCall("bash", { command: "cat /p/skills/recall/SKILL.md" });
  await h.toolCall("read", { path: "/elsewhere/other/SKILL.md" });
  await h.emit("input", { text: "/skill:recall now" });
  assert.deepEqual(h.logsOf("skills-harness", "load").map((l) => `${l.skill}:${l.how}`),
    ["web-research:model read", "recall:model bash", "recall:user /skill:"]);
  assert.equal(h.logsOf("skills-harness", "verdict").length, 0, "judge off");
});

test("a model read of a skill outside the prompt list is load-unlisted (hidden or not given); never blocked", async () => {
  const h = await load(["skills-harness"], { env: { SKILL_JUDGE_MODE: "off" } });
  await h.emit("before_agent_start", { messageType: "user", prompt: "hi", systemPromptOptions: { skills: [
    ...SKILLS, { name: "page-render", description: "x", filePath: "/p/skills/page-render/SKILL.md", disableModelInvocation: true }] } });
  assert.equal((await h.toolCall("read", { path: "/p/skills/page-render/SKILL.md" })).block, undefined);
  await h.toolCall("bash", { command: "cat ~/x/skills/wait-and-watch/SKILL.md" });   // package skill, not loaded here
  await h.emit("input", { text: "/skill:page-render" });                              // the user's own call: a load
  assert.deepEqual(h.logsOf("skills-harness", "load-unlisted").map((l) => `${l.skill}:${l.how}`),
    ["page-render:model read", "wait-and-watch:model bash"]);
  assert.deepEqual(h.logsOf("skills-harness", "load").map((l) => l.skill), ["page-render"]);
});

test("shadow: verdict logged, no message; side call logged with tokens; missed vs followed at the run's end", async () => {
  const h = await load(["skills-harness"]);
  const r = await withFetch(() => userStart(h, "compare three web sources on X"), reply('{"skill": "web-research"}'));
  assert.equal(r, undefined, "shadow sends nothing");
  assert.deepEqual(h.logsOf("skills-harness", "verdict").map((l) => l.skill), ["web-research"]);
  const call = h.logsOf("side-call", "call")[0];
  assert.equal(call.card, "router"); assert.equal(call.mode, "lean"); assert.equal(call.ok, true);
  assert.equal(call.prompt, 900); assert.equal(call.cached, 0); assert.equal(call.completion, 8);
  await h.emit("agent_end", { messages: [] });
  assert.equal(h.logsOf("skills-harness", "verdict-missed").length, 1);
  await withFetch(() => userStart(h, "again"), reply('{"skill": "web-research"}'));
  await h.toolCall("read", { path: "/p/skills/web-research/SKILL.md" });
  await h.emit("agent_end", { messages: [] });
  assert.equal(h.logsOf("skills-harness", "verdict-followed").length, 1);
});

test("hint mode: tagged message with the file path; none/invalid/errors send nothing; loaded skills not offered", async () => {
  const h = await load(["skills-harness"], { env: { SKILL_JUDGE_MODE: "hint" } });
  const r = await withFetch(() => userStart(h, "what did we decide last time?"), reply('{"skill":"recall"}'));
  assert.equal(r.message.content, `${TAG} The skill "recall" likely applies to this request: read /p/skills/recall/SKILL.md before acting.`);
  assert.equal(await withFetch(() => userStart(h, "hi"), reply('{"skill":"none"}')), undefined);
  assert.equal(await withFetch(() => userStart(h, "hi"), reply('{"skill":"bogus"}')), undefined);
  assert.equal(await withFetch(() => userStart(h, "hi"), async () => { throw new Error("down"); }), undefined);
  assert.deepEqual(h.logsOf("skills-harness", "verdict").map((l) => l.skill), ["recall", "none", "invalid:bogus", "error"]);
  await h.toolCall("read", { path: "/p/skills/recall/SKILL.md" });
  let sent;
  await withFetch(() => userStart(h, "x"), async (_u, o) => { sent = JSON.parse(o.body); return reply('{"skill":"none"}')(); });
  assert.match(sent.messages[1].content, /Already loaded: recall/);
});

test("judge skipped: spawned children, remote sessions log an error, all skills loaded", async () => {
  const h = await load(["skills-harness"], { env: { PI_SPAWNED: "1" } });
  let calls = 0;
  await withFetch(() => userStart(h, "q"), async () => { calls++; return reply('{"skill":"recall"}')(); });
  assert.equal(calls, 0);
  delete process.env.PI_SPAWNED;
  const h2 = await load(["skills-harness"]);
  await h2.emit("before_agent_start", { messageType: "user", prompt: "q", systemPromptOptions: { skills: SKILLS } },
    h2.ctx({ model: { provider: "remote-256k", id: "x" } }));
  assert.match(h2.logsOf("side-call", "call")[0].error, /local provider/);
});

test("router delegate hint (default): scout/answer -> 'strongly consider' note, skill part left out; shadow sends nothing", async () => {
  const h = await load(["skills-harness"], { env: { SKILL_JUDGE_MODE: "hint" } });
  const r1 = await withFetch(() => userStart(h, "how many episodes per season, compare sources"), reply('{"skill":"web-research","delegate":"scout"}'));
  assert.equal(r1.message.content, `${TAG} Router: this looks like reading across several pages or files. Strongly consider delegate ` +
    `with a scout, so the reading stays out of your context; lookups that look like 1-2 calls often grow.`);
  const r2 = await withFetch(() => userStart(h, "what does docs/a.md say about x"), reply('{"skill":"none","delegate":"answer"}'));
  assert.match(r2.message.content, /Strongly consider delegate with an answer agent/);
  const r3 = await withFetch(() => userStart(h, "compare three web sources"), reply('{"skill":"web-research","delegate":"none"}'));
  assert.match(r3.message.content, /The skill "web-research" likely applies/, "skill hint as before when no delegation");
  assert.equal(await withFetch(() => userStart(h, "fix it"), reply('{"skill":"none","delegate":"none"}')), undefined);
  const s = await load(["skills-harness"], { env: { ROUTER_DELEGATE_MODE: "shadow" } });
  assert.equal(await withFetch(() => userStart(s, "where is x"), reply('{"skill":"none","delegate":"scout"}')), undefined);
  assert.equal(s.logsOf("skills-harness", "verdict")[0].delegateMode, "shadow");
  delete process.env.ROUTER_DELEGATE_MODE;
});

test("router: no delegate hint in plan mode (spawning is blocked there); back after plan mode off", async () => {
  const h = await load(["skills-harness"]);
  h.entries.push({ type: "custom", customType: "harness-log", data: { ext: "pi-plan", kind: "mode-on" } });
  assert.equal(await withFetch(() => userStart(h, "where is x handled"), reply('{"skill":"none","delegate":"scout"}')), undefined);
  await h.emit("agent_end", { messages: [] });
  assert.equal(h.logsOf("skills-harness", "route")[0].hinted, false);
  h.entries.push({ type: "custom", customType: "harness-log", data: { ext: "pi-plan", kind: "mode-off" } });
  const r = await withFetch(() => userStart(h, "where is x handled"), reply('{"skill":"none","delegate":"scout"}'));
  assert.match(r.message.content, /Strongly consider delegate with a scout/);
});

test("a run that got the delegate hint or spawned is verdict-delegated, not a skill miss", async () => {
  const h = await load(["skills-harness"]);
  await withFetch(() => userStart(h, "research x"), reply('{"skill":"web-research","delegate":"scout"}'));
  await h.emit("agent_end", { messages: [] });
  const s = await load(["skills-harness"], { env: { ROUTER_DELEGATE_MODE: "shadow" } });
  await withFetch(() => userStart(s, "research y"), reply('{"skill":"web-research","delegate":"none"}'));
  await s.toolCall("interactive_shell", { spawn: { agent: "scout", prompt: "b" } });
  await s.emit("agent_end", { messages: [] });
  delete process.env.ROUTER_DELEGATE_MODE;
  assert.equal(h.logsOf("skills-harness", "verdict-delegated").length, 1);
  assert.equal(s.logsOf("skills-harness", "verdict-delegated").length, 1);
  assert.equal(h.logsOf("skills-harness", "verdict-missed").length + s.logsOf("skills-harness", "verdict-missed").length, 0);
});

test("router: delegate verdicts logged; route {said, did} at the run's end", async () => {
  const h = await load(["skills-harness"], { env: { SKILL_JUDGE_MODE: "hint", ROUTER_DELEGATE_MODE: "shadow" } });
  const r = await withFetch(() => userStart(h, "where is retry handled across the code?"), reply('{"skill":"none","delegate":"scout"}'));
  assert.equal(r, undefined, "shadow: a delegate verdict alone sends nothing");
  await h.toolCall("interactive_shell", { spawn: { agent: "scout", prompt: "Goal: ..." }, mode: "dispatch" });
  await h.toolCall("interactive_shell", { spawn: { agent: "worker", mode: "fork", prompt: "x" } });
  await h.emit("agent_end", { messages: [] });
  await withFetch(() => userStart(h, "fix the typo in a.ts"), reply('{"skill":"none","delegate":"none"}'));
  await h.emit("agent_end", { messages: [] });
  await withFetch(() => userStart(h, "x"), reply('{"skill":"none","delegate":"general"}'));
  await h.emit("agent_end", { messages: [] });
  await withFetch(() => userStart(h, "y"), reply('{"skill":"none"}'));
  await h.emit("agent_end", { messages: [] });
  assert.deepEqual(h.logsOf("skills-harness", "verdict").map((l) => l.delegate), ["scout", "none", "invalid:general", "none"]);
  assert.deepEqual(h.logsOf("skills-harness", "route").map((l) => `${l.said}->${l.did}`),
    ["scout->scout,fork:worker", "none->none", "invalid:general->none", "none->none"]);
  delete process.env.ROUTER_DELEGATE_MODE;
});

test("router runs with every skill loaded or none advertised (delegation is still judged)", async () => {
  const h = await load(["skills-harness"]);
  let sent;
  await withFetch(() => h.emit("before_agent_start", { messageType: "user", prompt: "q", systemPromptOptions: { skills: [] } }),
    async (_u, o) => { sent = JSON.parse(o.body); return reply('{"skill":"none","delegate":"none"}')(); });
  assert.match(sent.messages[1].content, /Skills:\n\(none\)/);
  assert.equal(h.logsOf("skills-harness", "verdict").length, 1);
});

test("payload capture: the last request per session is kept for parent-mode side calls", async () => {
  const h = await load(["skills-harness"]);
  await h.emit("before_provider_request", { payload: { messages: [{ role: "user", content: "a" }] } });
  assert.deepEqual(SC.lastPayload(h.ctx()).messages[0].content, "a");
  assert.equal(SC.lastPayload(h.ctx({ sessionManager: { getSessionId: () => "other" } })), undefined);
});

test("router runs in parent mode once a request exists (sees the conversation); lean on the first message", async () => {
  globalThis[Symbol.for("pi-config.side-call.last-payload")] = undefined;   // no request captured yet
  const h = await load(["skills-harness"]);
  const bodies = [];
  const f = async (_u, o) => { bodies.push(JSON.parse(o.body)); return reply('{"skill":"none","delegate":"none"}')(); };
  await withFetch(() => userStart(h, "first"), f);
  assert.equal(bodies[0].messages[0].role, "system", "lean: card prompt as system");
  assert.match(bodies[0].messages[0].content, /You are now the router/);
  await h.emit("before_provider_request", { payload: { model: "m", tools: [{ t: 1 }], messages: [{ role: "system", content: "S" }, { role: "user", content: "who is the pope?" }] } });
  await withFetch(() => userStart(h, "who was the pope again?"), f);
  const b = bodies[1];
  assert.deepEqual(b.messages.slice(0, 2), [{ role: "system", content: "S" }, { role: "user", content: "who is the pope?" }], "parent prefix kept");
  assert.match(b.messages[2].content, /^You are now the router[\s\S]*who was the pope again\?/);
  assert.deepEqual(b.tools, [{ t: 1 }]);
  assert.deepEqual(b.json_schema.properties.skill.enum, ["web-research", "recall", "none"], "constrained to real skills");
  assert.deepEqual(b.json_schema.properties.delegate.enum, ["scout", "answer", "none"]);
  assert.deepEqual(h.logsOf("side-call", "call").map((c) => c.mode), ["lean", "parent"]);
});

test("side-call indicator: a widget with spinner, label and preview while the call runs, removed after", async () => {
  const SC2 = SC;
  const calls = [];
  const ui = { setWidget: (k, v) => calls.push([k, v]) };
  const stop = SC2.indicator({ ui }, "Judging…", "See how many episodes jojo has per part (aired until now) and a lot more text after that");
  assert.equal(calls[0][0], "side-call");
  assert.match(calls[0][1][0], /^. Judging…  › See how many episodes jojo has per part/);
  assert.match(calls[0][1][0], /…$/, "long preview cut");
  stop();
  assert.deepEqual(calls.at(-1), ["side-call", undefined]);
  assert.equal(typeof SC2.indicator({}, "x")(), "undefined", "no UI: no-op");
});

test("side-call indicator in a run: pi's own working indicator with the label, default message restored after", () => {
  const calls = [];
  const ui = { setWorkingMessage: (m) => calls.push(["msg", m]), setWorkingVisible: (v) => calls.push(["vis", v]), setWidget: () => calls.push(["widget"]) };
  const stop = SC.indicator({ ui, isIdle: () => false }, "Judging…", "hello");
  assert.deepEqual(calls, [["msg", "Judging…  › hello"], ["vis", true]]);
  stop();
  assert.deepEqual(calls.at(-1), ["msg", undefined]);
  calls.length = 0;
  SC.indicator({ ui, isIdle: () => true }, "Recap…")();
  assert.equal(calls[0][0], "widget", "outside a run: the widget");
});
