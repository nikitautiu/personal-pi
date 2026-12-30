// agents-harness: guard on pi-subagents launches (`subagent` tool) against config/agents cards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "../harness.mjs";

const launch = (agent, extra = {}) => ({ agent, task: "do the thing", ...extra });
const RMODEL = { provider: "remote-zdr", id: "deepseek/deepseek-v4.1-flash-1214", contextWindow: 409600, baseUrl: "https://openrouter.ai/api/v1" };

test("unknown agent is blocked; wait/status actions pass", async () => {
  const h = await load(["agents-harness"]);
  const r = await h.toolCall("subagent", launch("nope"));
  assert.equal(r.block, true);
  assert.match(r.reason, /unknown agent type "nope"/);
  assert.equal((await h.toolCall("subagent", { action: "status" })).block, undefined);
  assert.equal((await h.toolCall("bash", { command: "ls" })).block, undefined);
});

test("modes: answer is fresh only; fork on answer is blocked; fork worktree is blocked", async () => {
  const h = await load(["agents-harness"]);
  const r = await h.toolCall("subagent", launch("answer", { options: { context: "fork" } }));
  assert.match(r.reason, /mode|fresh|fork/i);
  const w = await h.toolCall("subagent", launch("scout", { options: { context: "fork" }, worktree: true }));
  assert.match(w.reason, /worktree/i);
});

test("first fork is nudged once per session, the repeat passes", async () => {
  const h = await load(["agents-harness"]);
  const r = await h.toolCall("subagent", launch("scout", { options: { context: "fork" } }));
  assert.equal(r.block, true);
  assert.match(r.reason, /fork/i);
  assert.equal((await h.toolCall("subagent", launch("scout", { options: { context: "fork" } }))).block, undefined);
});

test("first spawn of a nudge type is noted once, the repeat passes", async () => {
  const h = await load(["agents-harness"]);
  const r = await h.toolCall("subagent", launch("general"));
  assert.equal(r.block, true);
  assert.equal(h.logsOf("agents-harness", "nudge").length, 1);
});

test("after the nudge, general spawn passes (pi-guard owns the approval)", async () => {
  const h = await load(["agents-harness"]);
  await h.toolCall("subagent", launch("general"));   // pass the nudge
  assert.equal((await h.toolCall("subagent", launch("general"))).block, undefined);
});

test("remote model override: unknown model and remote:false are blocked; known remote passes here (pi-guard asks)", async () => {
  const h = await load(["agents-harness"]);
  const bad = await h.toolCall("subagent", launch("scout", { model: "gpt" }));
  assert.match(bad.reason, /can't run on model "gpt"/);
  const ans = await h.toolCall("subagent", launch("answer", { model: "deepseek" }));
  assert.match(ans.reason, /"answer" can't run on model "deepseek"/);
  const preset = await h.toolCall("subagent", launch("scout", { model: "deepseek" }));
  assert.match(preset.reason, /preset name.*deepseek\/deepseek-v4\.1-flash-1214/);
  assert.equal((await h.toolCall("subagent", launch("scout", { model: "deepseek/deepseek-v4.1-flash-1214" }))).block, undefined);
});

test("in a child (PI_SUBAGENT_CHILD=1) spawning is blocked", async () => {
  const h = await load(["agents-harness"], { env: { PI_SUBAGENT_CHILD: "1" } });
  const r = await h.toolCall("subagent", launch("worker"));
  assert.equal(r.block, true);
  assert.match(r.reason, /spawned helper/);
});
