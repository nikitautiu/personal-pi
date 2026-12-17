import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, MANIFEST, TMP } from "../harness.mjs";

const DEEPSEEK = { provider: "openrouter", id: "deepseek/deepseek-v4.1-flash-1214", contextWindow: 409600, baseUrl: "https://openrouter.ai/api/v1" };
const DEEPSEEK_1017 = { ...DEEPSEEK, id: "deepseek/deepseek-v4.1-flash-1017" };
const GLM = { provider: "openrouter", id: "z-ai/glm-5.3", contextWindow: 409600, baseUrl: "https://openrouter.ai/api/v1" };
const LOCAL = { provider: "tabby", id: "qwen3.8-27b", contextWindow: 131072, baseUrl: "http://127.0.0.1:1/v1" };

function dirWith(files) {
  const dir = fs.mkdtempSync(path.join(TMP, "mp-"));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

async function start(dir, model) {
  const h = await load(["model-prompt-harness"]);
  const prev = process.env.MODEL_PROMPTS_DIR;
  process.env.MODEL_PROMPTS_DIR = dir;
  const ctx = h.ctx({ model });
  await h.emit("session_start", { reason: "startup" }, ctx);
  const restore = () => { if (prev === undefined) delete process.env.MODEL_PROMPTS_DIR; else process.env.MODEL_PROMPTS_DIR = prev; };
  return { h, ctx, restore };
}

async function sections(h, ctx) {
  const ev = { systemPromptOptions: { sections: {} } };
  await h.emit("before_agent_start", ev, ctx);
  return ev.systemPromptOptions.sections;
}

test("model-prompt-harness loads before pi-plan (pi-plan forces the prompt rendered at its turn)", () => {
  const i = (n) => MANIFEST.findIndex((e) => e.includes(`/${n}/`));
  assert.ok(i("model-prompt-harness") > i("plate-harness"));
  assert.ok(i("model-prompt-harness") < i("pi-plan"));
});

test("exact preset wins, then family prefix; no file = no section", async () => {
  const dir = dirWith({
    "local.md": "LOCAL RULES",
    "deepseek.md": "DEEPSEEK FAMILY",
    "deepseek-1017.md": "DEEPSEEK 1017",
  });
  const local = await start(dir, LOCAL);
  assert.equal((await sections(local.h, local.ctx))["model-prompt"], "LOCAL RULES");
  local.restore();

  const ds = await start(dir, DEEPSEEK);
  assert.equal((await sections(ds.h, ds.ctx))["model-prompt"], "DEEPSEEK FAMILY");
  ds.restore();

  const ds17 = await start(dir, DEEPSEEK_1017);
  assert.equal((await sections(ds17.h, ds17.ctx))["model-prompt"], "DEEPSEEK 1017");
  ds17.restore();

  const glm = await start(dir, GLM);
  assert.equal((await sections(glm.h, glm.ctx))["model-prompt"], undefined);
  assert.deepEqual(glm.h.logsOf("model-prompt-harness", "loaded").map((d) => d.preset), ["glm"]);
  glm.restore();
});

test("frozen for the session (editing the file mid-session changes nothing); new session reloads", async () => {
  const dir = dirWith({ "local.md": "ONE" });
  const { h, ctx, restore } = await start(dir, LOCAL);
  try {
    const a = await sections(h, ctx);
    assert.equal(a["model-prompt"], "ONE");
    fs.writeFileSync(path.join(dir, "local.md"), "TWO");
    assert.deepEqual(await sections(h, ctx), a, "same text on every run (prefix cache)");
    await h.emit("session_start", { reason: "new" }, ctx);
    assert.equal((await sections(h, ctx))["model-prompt"], "TWO");
  } finally {
    restore();
  }
});

test("model switch: model_select syncs, and a preset without a file removes the stale section", async () => {
  const dir = dirWith({ "local.md": "LOCAL RULES", "deepseek.md": "DEEPSEEK FAMILY" });
  const { h, ctx, restore } = await start(dir, LOCAL);
  try {
    assert.equal((await sections(h, ctx))["model-prompt"], "LOCAL RULES");
    const glmCtx = { ...ctx, model: GLM };
    await h.emit("model_select", { model: GLM }, glmCtx);
    const ev = { systemPromptOptions: { sections: { "model-prompt": "LOCAL RULES" } } };
    await h.emit("before_agent_start", ev, glmCtx);
    assert.equal(ev.systemPromptOptions.sections["model-prompt"], undefined, "stale local section removed for GLM");
    const dsCtx = { ...ctx, model: DEEPSEEK };
    await h.emit("model_select", { model: DEEPSEEK }, dsCtx);
    const ev2 = { systemPromptOptions: { sections: {} } };
    await h.emit("before_agent_start", ev2, dsCtx);
    assert.equal(ev2.systemPromptOptions.sections["model-prompt"], "DEEPSEEK FAMILY");
    assert.deepEqual(h.logsOf("model-prompt-harness", "loaded").map((d) => d.preset), ["local", "glm", "deepseek-1214"]);
  } finally {
    restore();
  }
});

test("empty or missing file injects nothing; lean prompt and missing sections are skipped", async () => {
  const dir = dirWith({ "local.md": "  \n" });
  const { h, ctx, restore } = await start(dir, LOCAL);
  try {
    assert.equal((await sections(h, ctx))["model-prompt"], undefined);
    fs.writeFileSync(path.join(dir, "local.md"), "LOCAL RULES");
    await h.emit("session_start", { reason: "new" }, ctx);
    process.env.PI_AGENT_LEAN = "1";
    try {
      assert.equal((await sections(h, ctx))["model-prompt"], undefined);
    } finally {
      delete process.env.PI_AGENT_LEAN;
    }
    const ev = { systemPromptOptions: {} };
    await h.emit("before_agent_start", ev, ctx);
    assert.deepEqual(ev.systemPromptOptions, {});
    assert.equal((await sections(h, ctx))["model-prompt"], "LOCAL RULES");
  } finally {
    restore();
  }
});
