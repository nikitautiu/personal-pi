import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, TAG } from "../harness.mjs";

const PLAN = `Goal: fix the parser.
Evidence checked: src/parser.py
Plan name: fix-parser-off-by-one
Plan:
1. Read the tokenizer loop - src/parser.py - unit test
2. Fix the off-by-one in next_token - src/parser.py - pytest -q
3. Add a regression test - tests/test_parser.py - pytest -q
Done when: pytest -q passes
6) Risks and rollback: revert the commit.
Ready to execute when approved.`;

const assistant = (text) => ({ role: "assistant", content: [{ type: "text", text }] });

function uiCtx(h, action = "approve") {
  return h.ctx({
    hasUI: true,
    ui: {
      notify: (t) => h.notes.push(t), setStatus() {}, setWidget() {},
      theme: { fg: (_c, s) => s, strikethrough: (s) => s },
      custom: async () => ({ action }),
    },
  });
}

async function start(h, ctx = h.ctx()) {
  return h.emit("before_agent_start", { systemPrompt: "BASE", messageType: "user", prompt: "x" }, ctx);
}

test("system prompt is the same in every mode; mode changes arrive as tagged messages", async () => {
  const h = await load(["pi-plan"]);
  const normal = await start(h);
  assert.equal(normal.message, undefined, "no announcement in normal mode");
  assert.match(normal.systemPrompt, /Plan mode \(\/plan\): OFF unless/, "the constant text says it is off by default");
  await h.commands.plan.handler("on", h.ctx());
  const plan = await start(h);
  assert.equal(plan.systemPrompt, normal.systemPrompt);
  assert.ok(plan.message.content.startsWith(`${TAG} plan mode on`));
  const again = await start(h);
  assert.equal(again.message, undefined, "announced once");
  await h.commands.plan.handler("off", h.ctx());
  const off = await start(h);
  assert.equal(off.systemPrompt, normal.systemPrompt);
  assert.ok(off.message.content.startsWith(`${TAG} plan mode off`));
  assert.deepEqual(h.logsOf("pi-plan").map((l) => l.kind), ["mode-on", "mode-off"]);
});

test("plan mode blocks by tool call (tool list untouched): edits, non-plan tools, mutating bash", async () => {
  const h = await load(["pi-plan"]);
  assert.equal((await h.toolCall("edit", { path: "a" })).block, undefined, "normal mode: nothing blocked");
  await h.commands.plan.handler("on", h.ctx());
  for (const [tool, input] of [["edit", { path: "a" }], ["write", { path: "a" }], ["interactive_shell", { command: "x" }], ["bash", { command: "rm -rf build" }]]) {
    const r = await h.toolCall(tool, input);
    assert.equal(r.block, true, tool);
    assert.match(r.reason, /plan mode is read-only.*Don't retry/);
  }
  for (const [tool, input] of [["read", { path: "a" }], ["bash", { command: "ls -la" }], ["zoom_image", {}]]) {
    assert.equal((await h.toolCall(tool, input)).block, undefined, tool);
  }
});

test("approve: plan saved to .agent/plan-<name>.md, follow-up says plan mode off, [DONE:n] ticks the file", async () => {
  const h = await load(["pi-plan"]);
  const ctx = uiCtx(h);
  await h.commands.plan.handler("on", ctx);
  await start(h, ctx);
  await h.emit("agent_end", { messages: [assistant(PLAN)] }, ctx);
  const rel = ".agent/plan-fix-parser-off-by-one.md";
  const file = path.join(h.cwd, rel);
  assert.equal(fs.readFileSync(file, "utf8"),
    "# fix-parser-off-by-one\n\n- [ ] Read the tokenizer loop - src/parser.py - unit test\n" +
    "- [ ] Fix the off-by-one in next_token - src/parser.py - pytest -q\n" +
    "- [ ] Add a regression test - tests/test_parser.py - pytest -q\n\nDone when: pytest -q passes\n");
  assert.deepEqual(h.entries.find((e) => e.customType === "pi-plan").data, { planFile: rel });
  const follow = h.sent.at(-1);
  assert.equal(follow.o.deliverAs, "followUp");
  assert.match(follow.m, /Plan mode off: edits allowed\..*\.agent\/plan-fix-parser-off-by-one\.md.*Start with step 1/);
  // edits allowed now, and the next run does not announce "off" again (the follow-up said it)
  assert.equal((await h.toolCall("edit", { path: "a" })).block, undefined);
  assert.equal((await start(h, ctx)).message, undefined);
  await h.emit("turn_end", { message: assistant("Done. [DONE:1]") }, ctx);
  assert.match(fs.readFileSync(file, "utf8"), /- \[x\] Read the tokenizer loop.*\n- \[ \] Fix/);
});

test("a second plan with the same name gets -2; no name falls back to the first step", async () => {
  const h = await load(["pi-plan"]);
  const ctx = uiCtx(h);
  for (let i = 0; i < 2; i++) {
    await h.commands.plan.handler("on", ctx);
    await h.emit("agent_end", { messages: [assistant(PLAN)] }, ctx);
  }
  assert.ok(fs.existsSync(path.join(h.cwd, ".agent/plan-fix-parser-off-by-one-2.md")));
  await h.commands.plan.handler("on", ctx);
  await h.emit("agent_end", { messages: [assistant(PLAN.replace(/Plan name:.*\n/, ""))] }, ctx);
  assert.ok(fs.existsSync(path.join(h.cwd, ".agent/plan-read-the-tokenizer-loop-src-parser-py.md")));
});

test("steps stop at the next section (Done when / Risks are not steps)", async () => {
  const h = await load(["pi-plan"]);
  const ctx = uiCtx(h);
  await h.commands.plan.handler("on", ctx);
  await h.emit("agent_end", { messages: [assistant(PLAN)] }, ctx);
  const body = fs.readFileSync(path.join(h.cwd, ".agent/plan-fix-parser-off-by-one.md"), "utf8");
  assert.equal(body.match(/- \[ \]/g).length, 3);
  assert.doesNotMatch(body, /Risks/);
});

test("resumed session: an unanswered 'plan mode on' is followed by 'plan mode off' on the next run", async () => {
  const h = await load(["pi-plan"]);
  h.entries.push({ type: "custom_message", customType: "pi-plan-mode", content: `${TAG} plan mode on: read-only.` });
  await h.emit("session_start", {}, h.ctx());
  const r = await start(h);
  assert.match(r.message.content, /plan mode off/);
});

test("before_agent_start refreshes the model in systemPromptOptions before forcing the prompt", async () => {
  const h = await load(["pi-plan"]);
  const opts = { model: { id: "qwen3.8-27b", name: "Qwen3.8 27B on Tabby", provider: "tabby" }, sections: {} };
  const ev = {
    messageType: "user", prompt: "x", systemPromptOptions: opts,
    get systemPrompt() { return `<model>${opts.model.name}</model>`; },
  };
  const ctx = h.ctx({ model: { provider: "remote-400k", id: "deepseek/deepseek-v4.1-flash-1214", name: "DeepSeek V4.1 Flash 1214" } });
  // call the handler directly: h.emit spreads the event, which would evaluate the systemPrompt getter too early
  const r = await h.hs("before_agent_start")[0]({ type: "before_agent_start", ...ev, get systemPrompt() { return `<model>${opts.model.name}</model>`; } }, ctx);
  assert.match(r.systemPrompt, /DeepSeek V4\.1 Flash 1214/);
  assert.doesNotMatch(r.systemPrompt, /Qwen/);
});

test("lean agent types (PI_AGENT_LEAN=1): nothing added to the system prompt", async () => {
  const h = await load(["pi-plan"], { env: { PI_AGENT_LEAN: "1" } });
  assert.equal(await start(h), undefined);
});

test("a hand-written .agent/plan-*.md ticks from [DONE:n] with no /plan and no edit", async () => {
  const h = await load(["pi-plan"]);
  const rel = ".agent/plan-my-task.md";
  fs.mkdirSync(path.join(h.cwd, ".agent"), { recursive: true });
  fs.writeFileSync(path.join(h.cwd, rel), "# my-task\n\n- [ ] 1. read x\n- [ ] 2. edit y\n- [ ] 3. test z\n");
  await h.emit("turn_end", { message: assistant("done with step two [DONE:2]") }, h.ctx());
  const body = fs.readFileSync(path.join(h.cwd, rel), "utf8");
  assert.match(body, /- \[ \] 1\. read x/);
  assert.match(body, /- \[x\] 2\. edit y/);
  assert.match(body, /- \[ \] 3\. test z/, "only the named step");
});
