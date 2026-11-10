// skills-harness (skill-load counter, payload capture) and _lib/side-call.ts (body, parsing, logging). The submit-time call that was the router: hooks-harness.submit.test.mjs.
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
  const h = await load(["skills-harness"]);
  await userStart(h, "hi");
  await h.toolCall("read", { path: "/p/skills/web-research/SKILL.md" });
  await h.toolCall("bash", { command: "cat /p/skills/recall/SKILL.md" });
  await h.toolCall("read", { path: "/elsewhere/other/SKILL.md" });
  await h.emit("input", { text: "/skill:recall now" });
  assert.deepEqual(h.logsOf("skills-harness", "load").map((l) => `${l.skill}:${l.how}`),
    ["web-research:model read", "recall:model bash", "recall:user /skill:"]);
});

test("a model read of a skill outside the prompt list is load-unlisted (hidden or not given); never blocked", async () => {
  const h = await load(["skills-harness"]);
  await h.emit("before_agent_start", { messageType: "user", prompt: "hi", systemPromptOptions: { skills: [
    ...SKILLS, { name: "page-render", description: "x", filePath: "/p/skills/page-render/SKILL.md", disableModelInvocation: true }] } });
  assert.equal((await h.toolCall("read", { path: "/p/skills/page-render/SKILL.md" })).block, undefined);
  await h.toolCall("bash", { command: "cat ~/x/skills/wait-and-watch/SKILL.md" });   // package skill, not loaded here
  await h.emit("input", { text: "/skill:page-render" });                              // the user's own call: a load
  assert.deepEqual(h.logsOf("skills-harness", "load-unlisted").map((l) => `${l.skill}:${l.how}`),
    ["page-render:model read", "wait-and-watch:model bash"]);
  assert.deepEqual(h.logsOf("skills-harness", "load").map((l) => l.skill), ["page-render"]);
});

test("payload capture: the last request per session is kept for parent-mode side calls", async () => {
  const h = await load(["skills-harness"]);
  await h.emit("before_provider_request", { payload: { messages: [{ role: "user", content: "a" }] } });
  assert.deepEqual(SC.lastPayload(h.ctx()).messages[0].content, "a");
  assert.equal(SC.lastPayload(h.ctx({ sessionManager: { getSessionId: () => "other" } })), undefined);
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
