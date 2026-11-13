// hooks-harness, the submit trigger: one submit-check call per user message, read by suggest-delegate,
// suggest-skill and lookup-first; what the model then did is logged at the run's end; lookup-skipped ties the
// submit verdict to the run's end. (This call was skills-harness's router until 2026-11-10.)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, ROOT, TAG, tmpdir } from "../harness.mjs";

const SKILLS = [
  { name: "web-research", description: "Researching on the web", filePath: "/p/skills/web-research/SKILL.md" },
  { name: "recall", description: "Earlier sessions", filePath: "/p/skills/recall/SKILL.md" },
];
const answer = (o) => JSON.stringify({ skills: [], delegate: "none", lookup: { needed: false, what: "" }, reading: { typo: "", meant: "", sure: true }, ...o });
const reply = (content, usage = { prompt_tokens: 900, completion_tokens: 8, prompt_tokens_details: { cached_tokens: 0 } }) =>
  async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }], usage }) });
async function withFetch(fn, impl) {
  const saved = globalThis.fetch; globalThis.fetch = impl;
  try { return await fn(); } finally { globalThis.fetch = saved; }
}
const userStart = (h, prompt, skills = SKILLS) => h.emit("before_agent_start", { messageType: "user", prompt, systemPromptOptions: { skills } });
const ask = (h, prompt, o) => withFetch(() => userStart(h, prompt), reply(answer(o)));
const modes = (m) => ({ env: { HOOKS_MODE: Object.entries(m).map(([k, v]) => `${k}=${v}`).join(",") } });
const of = (h, id) => h.logsOf("hooks-harness", id);
const did = (h) => of(h, "did").map((l) => `${l.hook}: ${[].concat(l.said).join("+") || "-"} -> ${l.did}`);
async function settle(h, text) {
  h.entries.push({ type: "message", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text }] } });
  let entries = [], cont = false;
  for (const f of h.hs("agent_before_settle")) { const r = await f({ type: "agent_before_settle", entries }, h.ctx()); if (r?.entries) entries = r.entries; if (r?.continue) cont = true; }
  return { note: entries.at(-1)?.content ?? "", continue: cont };
}

test("shipped config: delegate and lookup hints go out, the skill verdict is only logged; one call feeds all three", async () => {
  const h = await load(["hooks-harness"]);
  let calls = 0, sent;
  const r = await withFetch(() => userStart(h, "who voices Zazu in the 2019 film?"), async (_u, o) => { calls++; sent = JSON.parse(o.body);
    return reply(answer({ skills: ["web-research"], lookup: { needed: true, what: "who voices Zazu in the 2019 film" } }))(); });
  assert.equal(calls, 1);
  assert.equal(r.message.content, `${TAG} Look up "who voices Zazu in the 2019 film" before answering (search, read or run something): your memory is not a source for it. If it can't be found, say so.`);
  assert.deepEqual(sent.json_schema.properties.skills.items.enum, ["web-research", "recall", "none"], "constrained to real skills");
  assert.deepEqual(sent.json_schema.properties.delegate.enum, ["scout", "answer", "none"]);
  assert.match(sent.messages[0].content, /You are now a reviewer of the user's newest message/);
  assert.match(sent.messages[1].content, /Skills:\n- web-research: Researching on the web/);
  assert.deepEqual([of(h, "suggest-delegate")[0].mode, of(h, "suggest-skill")[0].mode, of(h, "lookup-first")[0].mode], ["quiet", "shadow", "note"]);
  assert.equal(h.logsOf("side-call", "call")[0].card, "submit-check");
});

test("suggest-delegate: scout/answer -> 'strongly consider'; the skill hint yields to it; none sends nothing", async () => {
  const h = await load(["hooks-harness"], modes({ "suggest-skill": "note" }));
  const r1 = await ask(h, "how many episodes per season, compare sources", { skills: ["web-research"], delegate: "scout" });
  assert.equal(r1.message.content, `${TAG} Router: this looks like reading across several pages or files. Strongly consider delegate ` +
    `with a scout, so the reading stays out of your context; lookups that look like 1-2 calls often grow.`);
  assert.equal(of(h, "suggest-skill").at(-1).mode, "yielded");
  assert.match((await ask(h, "what does docs/a.md say about x", { delegate: "answer" })).message.content, /Strongly consider delegate with an answer agent/);
  const r3 = await ask(h, "compare three web sources", { skills: ["web-research"] });
  assert.equal(r3.message.content, `${TAG} The skill "web-research" likely applies to this request: read /p/skills/web-research/SKILL.md before acting.`);
  const r4 = await ask(h, "x", { skills: ["web-research", "recall"] });
  assert.match(r4.message.content, /These skills likely apply to this request: read \/p\/skills\/web-research\/SKILL.md and \/p\/skills\/recall\/SKILL.md/);
  assert.equal(await ask(h, "fix it", {}), undefined);
  const s = await load(["hooks-harness"], { env: { ROUTER_DELEGATE_MODE: "shadow" } });
  assert.equal(await ask(s, "where is x", { delegate: "scout" }), undefined, "the old switch still works");
  assert.equal(of(s, "suggest-delegate")[0].mode, "shadow");
  delete process.env.ROUTER_DELEGATE_MODE;
});

test("no call for helpers, empty prompts or with every submit hook off; a failed call is logged as error", async () => {
  let calls = 0;
  const count = async () => { calls++; return reply(answer({ delegate: "scout" }))(); };
  const child = await load(["hooks-harness"], { env: { PI_SPAWNED: "1" } });
  await withFetch(() => userStart(child, "q"), count);
  delete process.env.PI_SPAWNED;
  const off = await load(["hooks-harness"], modes({ "suggest-skill": "off", "suggest-delegate": "off", "lookup-first": "off", "unsure-reading": "off" }));
  await withFetch(() => userStart(off, "q"), count);
  const h = await load(["hooks-harness"]);
  await withFetch(() => userStart(h, "   "), count);
  await withFetch(() => userStart(h, '<skill name="recall">x</skill>'), count);
  assert.equal(calls, 0);
  assert.equal(await withFetch(() => userStart(h, "hi"), async () => { throw new Error("down"); }), undefined);
  assert.deepEqual(of(h, "suggest-delegate").map((l) => l.mode), ["error"]);
  // the failed call leaves "error" where a hook expects its answer: did() at the run's end must not throw on it
  await h.emit("agent_end", { messages: [] });
  assert.ok(did(h).includes("suggest-skill: error -> none"), did(h).join("; "));
});

test("no delegate hint in plan mode (spawning is blocked there); back after plan mode off", async () => {
  const h = await load(["hooks-harness"]);
  h.entries.push({ type: "custom", customType: "harness-log", data: { ext: "pi-plan", kind: "mode-on" } });
  assert.equal(await ask(h, "where is x handled", { delegate: "scout" }), undefined);
  h.entries.push({ type: "custom", customType: "harness-log", data: { ext: "pi-plan", kind: "mode-off" } });
  assert.match((await ask(h, "where is x handled", { delegate: "scout" })).message.content, /Strongly consider delegate with a scout/);
});

test("said -> did at the run's end: helpers started, skills read, lookups made", async () => {
  const h = await load(["hooks-harness"], modes({ "suggest-delegate": "shadow" }));
  await ask(h, "where is retry handled across the code?", { delegate: "scout", skills: ["recall"] });
  await h.toolCall("interactive_shell", { spawn: { agent: "scout", prompt: "Goal: ..." }, mode: "dispatch" });
  await h.toolCall("delegate", { agent: "worker", mode: "fork", brief: "x" });
  await h.emit("agent_end", { messages: [] });
  await ask(h, "what did we decide?", { skills: ["recall"], lookup: { needed: true, what: "the decision" } });
  await h.toolCall("read", { path: "/p/skills/recall/SKILL.md" });
  await h.toolResult("read", { path: "/p/skills/recall/SKILL.md" }, "how to recall");
  await h.emit("agent_end", { messages: [] });
  await ask(h, "compare sources", { skills: ["web-research"], delegate: "general" });
  await h.emit("agent_end", { messages: [] });
  assert.deepEqual(did(h), [
    "suggest-delegate: scout -> scout,fork:worker", "suggest-skill: recall -> delegated", "lookup-first: no -> none",
    "suggest-delegate: none -> none", "suggest-skill: recall -> followed", "lookup-first: the decision -> looked",
    "suggest-delegate: invalid:general -> none", "suggest-skill: web-research -> missed", "lookup-first: no -> none"]);
  let sent;
  await withFetch(() => userStart(h, "x"), async (_u, o) => { sent = JSON.parse(o.body); return reply(answer({}))(); });
  assert.match(sent.messages[1].content, /Already loaded: recall/, "a loaded skill is not offered again");
});

test("lookup-skipped: lookup-first was said and the run looked nothing up -> one continuation, no call; not after a lookup", async () => {
  const h = await load(["hooks-harness"]);
  await ask(h, "who voices Zazu?", { lookup: { needed: true, what: "who voices Zazu" } });
  let calls = 0;
  const r = await withFetch(() => settle(h, "Zazu is voiced by Beyoncé in the 2019 film."), async () => { calls++; return reply("{}")(); });
  assert.equal(r.continue, true);
  assert.equal(r.note, `${TAG} you answered without looking anything up ("who voices Zazu"). Check it now (search, read or run something), or mark it in your answer as "(from memory, unverified)".`);
  assert.equal(calls, 0, "mechanical: no judge call, and unsourced-answer stays out of it");
  assert.equal(of(h, "unsourced-answer").length, 0);
  assert.equal((await settle(h, "Still Beyoncé.")).continue, false, "once per run");
  const g = await load(["hooks-harness"]);
  await ask(g, "who voices Zazu?", { lookup: { needed: true, what: "who voices Zazu" } });
  await g.toolResult("web_search", { query: "zazu 2019 voice" }, "John Oliver voices Zazu.");
  globalThis[Symbol.for("pi-config.side-call.last-payload")] = { session: g.sessionId, payload: { model: "q", messages: [{ role: "user", content: "t" }] } };
  const r2 = await withFetch(() => settle(g, "John Oliver voices Zazu."), reply(JSON.stringify({ ok: true, claims: [] })));
  delete globalThis[Symbol.for("pi-config.side-call.last-payload")];
  assert.equal(r2.continue, false);
  assert.equal(of(g, "lookup-skipped").length, 0);
});

test("grounding note is written from the call's structured answer: what has no source, what a source contradicts", async () => {
  const h = await load(["hooks-harness"]);
  await h.toolResult("fetch_content", { url: "https://x.example/lion-king" }, "Cast: Seth Rogen as Pumbaa, John Oliver as Zazu.");
  globalThis[Symbol.for("pi-config.side-call.last-payload")] = { session: h.sessionId, payload: { model: "q", messages: [{ role: "user", content: "t" }] } };
  const verdict = { ok: false, claims: [{ text: "Seth Rogen voices Zazu", kind: "contradicted" }, { text: "Rowan Atkinson in 1994", kind: "unsupported" }, { text: "released 1993", kind: "unsupported" }] };
  const r = await withFetch(() => settle(h, "Seth Rogen voices Zazu; Rowan Atkinson did in 1994 (released 1993)."), reply(JSON.stringify(verdict)));
  delete globalThis[Symbol.for("pi-config.side-call.last-payload")];
  assert.equal(r.note, `${TAG} a tool result in this session says otherwise for: Seth Rogen voices Zazu. Correct it. ` +
    `no tool result in this session supports: Rowan Atkinson in 1994; released 1993. Leave them out unless the question needs them; if it does, look them up or say you don't know.`);
  assert.equal(of(h, "ungrounded-claim")[0].reason, "Seth Rogen voices Zazu; Rowan Atkinson in 1994; released 1993");
});

test("the config holds only modes, one per hook in the table; every verifying call and submit source exists", async () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "config/hooks.json"), "utf8"));
  const { makeHooks } = await import(path.join(ROOT, "extensions/hooks-harness/hooks.ts"));
  const { CALLS } = await import(path.join(ROOT, "extensions/hooks-harness/calls.ts"));
  const hooks = makeHooks({ main: true, planMode: false, skills: [], loaded: new Set(), spawns: new Set(), said: {}, noted: new Set() });
  assert.deepEqual(Object.keys(cfg.hooks).sort(), hooks.map((h) => h.id).sort());
  for (const h of hooks) {
    if (h.verify) assert.ok(CALLS[h.verify.call], `${h.id}: call ${h.verify.call}`);
    if (h.from) assert.ok(CALLS[h.from]?.when && CALLS[h.from].input, `${h.id}: submit call ${h.from}`);
    assert.equal(typeof h.text, "function");
  }
  for (const c of Object.values(CALLS)) assert.ok(fs.existsSync(path.join(ROOT, "config/agents", `${c.card}.md`)), c.card);
});

test("retract: the unchecked answer becomes a thinking block at message_end; the note says so and the run continues", async () => {
  const h = await load(["hooks-harness"], modes({ "lookup-skipped": "retract" }));
  await ask(h, "who voices Zazu?", { lookup: { needed: true, what: "who voices Zazu" } });
  const msg = { role: "assistant", stopReason: "stop", content: [{ type: "thinking", thinking: "easy" }, { type: "text", text: "Zazu is voiced by Beyoncé." }] };
  let out;
  for (const f of h.hs("message_end")) out = (await f({ type: "message_end", message: msg }, h.ctx())) ?? out;
  assert.deepEqual(out.message.content, [{ type: "thinking", thinking: "easy" },
    { type: "thinking", thinking: "[draft answer, withdrawn by the harness before it was given]\nZazu is voiced by Beyoncé." }]);
  h.entries.push({ type: "message", message: out.message });
  let entries = [], cont = false;
  for (const f of h.hs("agent_before_settle")) { const r = await f({ type: "agent_before_settle", entries }, h.ctx()); if (r?.entries) entries = r.entries; if (r?.continue) cont = true; }
  assert.equal(cont, true);
  assert.equal(entries.at(-1).content, `${TAG} Previous message retracted: you were about to answer without looking anything up ("who voices Zazu"). ` +
    `Look it up now (search, read or run something), then give your answer; if it can't be found, say so.`);
  assert.equal(of(h, "lookup-skipped")[0].mode, "retract");
  // not retracted: a turn with a tool call, an answer after a lookup, note mode, a second time in the run
  for (const f of h.hs("message_end")) assert.equal(await f({ type: "message_end", message: msg }, h.ctx()), undefined, "once per run");
  const g = await load(["hooks-harness"], modes({ "lookup-skipped": "retract" }));
  await ask(g, "who voices Zazu?", { lookup: { needed: true, what: "who voices Zazu" } });
  const calling = { role: "assistant", stopReason: "toolUse", content: [{ type: "text", text: "Searching." }, { type: "toolCall", name: "web_search" }] };
  for (const f of g.hs("message_end")) assert.equal(await f({ type: "message_end", message: calling }, g.ctx()), undefined);
  await g.toolResult("web_search", { query: "zazu" }, "John Oliver voices Zazu.");
  for (const f of g.hs("message_end")) assert.equal(await f({ type: "message_end", message: msg }, g.ctx()), undefined, "it looked something up");
  const n = await load(["hooks-harness"]);
  await ask(n, "who voices Zazu?", { lookup: { needed: true, what: "who voices Zazu" } });
  for (const f of n.hs("message_end")) assert.equal(await f({ type: "message_end", message: msg }, n.ctx()), undefined, "note mode leaves the answer alone");
});

const withPayload = async (h, fn) => {
  globalThis[Symbol.for("pi-config.side-call.last-payload")] = { session: h.sessionId, payload: { model: "q", messages: [{ role: "user", content: "t" }] } };
  try { return await fn(); } finally { delete globalThis[Symbol.for("pi-config.side-call.last-payload")]; }
};

test("precheck filter: an 'unsupported' claim whose names and numbers the session has shown is dropped; 'contradicted' stays", async () => {
  const page = "Behind The Voice Actors: Jeff Bennett, Rowan Atkinson are the voices of Zazu in The Lion King (1994). John Oliver in 2019.";
  const h = await load(["hooks-harness"]);
  await h.toolResult("web_search", { query: "zazu" }, page);
  const only = { ok: false, claims: [{ text: "Rowan Atkinson voices Zazu in the original 1994 The Lion King", kind: "unsupported" }] };
  const r = await withPayload(h, () => withFetch(() => settle(h, "Rowan Atkinson voices Zazu in the 1994 film; John Oliver in 2019."), reply(JSON.stringify(only))));
  assert.equal(r.continue, false, "the only claim was shown: no note");
  const l = of(h, "ungrounded-claim")[0];
  assert.deepEqual([l.mode, l.judge, l.dropped], ["judged-ok", "ok", 1]);
  const g = await load(["hooks-harness"]);
  await g.toolResult("web_search", { query: "zazu" }, page);
  const mixed = { ok: false, claims: [{ text: "Rowan Atkinson in 1994", kind: "unsupported" }, { text: "Jeff Bennett voices Zazu in 2019", kind: "contradicted" }, { text: "Ron Perlman", kind: "unsupported" }] };
  const r2 = await withPayload(g, () => withFetch(() => settle(g, "Rowan Atkinson in 1994; Jeff Bennett voices Zazu in 2019; Ron Perlman too."), reply(JSON.stringify(mixed))));
  assert.equal(r2.note, `${TAG} a tool result in this session says otherwise for: Jeff Bennett voices Zazu in 2019. Correct it. ` +
    `no tool result in this session supports: Ron Perlman. Leave them out unless the question needs them; if it does, look them up or say you don't know.`);
  assert.equal(of(g, "ungrounded-claim")[0].dropped, 1);
});

test("unverified-label: a label instead of a lookup gets one push to search; not on top of another run-end note", async () => {
  const h = await load(["hooks-harness"], modes({ "ungrounded-claim": "off" }));
  await h.toolResult("web_search", { query: "zazu 1994" }, "Rowan Atkinson voices Zazu (1994).");
  const r = await settle(h, "In 1994 it was Rowan Atkinson (IMDb). In the 2019 remake, Billy Eichner voiced him (from memory, unverified).");
  assert.equal(r.continue, true);
  assert.equal(r.note, `${TAG} you marked this as unverified: "In the 2019 remake, Billy Eichner voiced him (from memory, unverified)". If you have not searched ` +
    `for it yet, do that now (one search or read) and answer from what you find; if you did and found nothing, keep the label.`);
  assert.equal((await settle(h, "Searched: nothing found, so 2019 stays unverified.")).continue, false, "once per run: then the label stands");
  const g = await load(["hooks-harness"]);
  await g.toolResult("web_search", { query: "zazu" }, "Rowan Atkinson voices Zazu (1994).");
  const flag = { ok: false, claims: [{ text: "Ron Perlman", kind: "unsupported" }] };
  await withPayload(g, () => withFetch(() => settle(g, "Rowan Atkinson; earlier Ron Perlman."), reply(JSON.stringify(flag))));
  const r2 = await withPayload(g, () => withFetch(() => settle(g, "Ron Perlman is unverified."), reply(JSON.stringify({ ok: true, claims: [] }))));
  assert.equal(r2.continue, false, "the grounding note asked for that label");
});

test("unverified-label: the word inside code or an identifier is not a label (2026-11-13: a list of hook names)", async () => {
  const h = await load(["hooks-harness"], modes({ "ungrounded-claim": "off" }));
  await h.toolResult("read", { path: "config/hooks.json" }, "{}");
  const listed = "- Live now (mode note): suggest-delegate, checkpoint, unchecked-edit, unverified-label, ungrounded-claim\n- `unverified` is one of the words it looks for\n```\nfrom memory\n```";
  assert.equal((await settle(h, listed)).continue, false);
  const r = await settle(h, "The hook `unverified-label` is live; the cap of 3 is unverified.");
  assert.match(r.note, /you marked this as unverified: "The hook unverified-label is live; the cap of 3 is unverified"/);
});

test("unsure-reading: a probable typo the call can't resolve is named to the model, without the call's guess; a sure one is only logged", async () => {
  const h = await load(["hooks-harness"]);
  const r = await ask(h, "Who voices Zazu in Kion king?", { reading: { typo: "Kion king", meant: "The Lion Guard", sure: false } });
  assert.equal(r.message.content, `${TAG} "Kion king" in the user's message may be a typo, and what it stands for is not certain. Don't swap in the nearest ` +
    `thing you know: say how you read it in one clause, search with the user's spelling too, and ask if two readings would lead to different work.`);
  assert.doesNotMatch(r.message.content, /Lion Guard/);
  assert.equal(await ask(h, "explain rust's borow checker", { reading: { typo: "borow", meant: "borrow", sure: true } }), undefined);
  const l = await ask(h, "Who voices Zazu in Kion king?", { lookup: { needed: true, what: "who voices Zazu in The Lion Guard" }, reading: { typo: "Kion", meant: "Lion", sure: true } });
  assert.equal(l.message.content, `${TAG} Look up what this asks for before answering (search, read or run something): your memory is not a source for it. If it can't be found, say so.`,
    "with a typo in the message the lookup hint does not repeat the call's wording");
  assert.equal(await ask(h, "what does kubectl do", {}), undefined);
  assert.deepEqual(of(h, "unsure-reading").map((l) => `${l.mode}/${l.said}`), ["note/unsure: Kion king", "quiet/sure: borow", "quiet/sure: Kion", "quiet/none"]);
});

test("brief-check writes its note from the call's answer: the subject that changed, the guess stated as fact", async () => {
  const h = await load(["hooks-harness"], modes({ "brief-check": "note" }));
  await h.emit("before_agent_start", { messageType: "user", prompt: "" });
  const flag = { ok: false, subject: { user: "obelisks", brief: "ostriches" }, guesses: ["Part 5 got a 2023 OVA"] };
  const r = await withPayload(h, () => withFetch(() => h.toolCall("delegate", { agent: "scout", brief: "Goal: 3 findings about ostriches. Known: Part 5 got a 2023 OVA." }), reply(JSON.stringify(flag))));
  assert.equal(r.block, true);
  assert.equal(r.reason, `${TAG} before this brief goes out: it is about "ostriches", but the user's message says "obelisks": use the user's own words for the subject; ` +
    `it states as known: Part 5 got a 2023 OVA: mark that as an unverified guess or leave it out. Then call delegate again.`);
  assert.equal(of(h, "brief-check")[0].reason, 'subject "ostriches" instead of "obelisks"; guess as fact: Part 5 got a 2023 OVA');
  await h.emit("before_agent_start", { messageType: "user", prompt: "" });
  const same = { ok: false, subject: { user: "JoJo", brief: "JoJo" }, guesses: ["Part 5 got a 2023 OVA"] };
  const r2 = await withPayload(h, () => withFetch(() => h.toolCall("delegate", { agent: "scout", brief: "Goal: JoJo. Known: Part 5 got a 2023 OVA." }), reply(JSON.stringify(same))));
  assert.equal(r2.reason, `${TAG} before this brief goes out: it states as known: Part 5 got a 2023 OVA: mark that as an unverified guess or leave it out. Then call delegate again.`,
    "the same term on both sides is not a changed subject");
});
