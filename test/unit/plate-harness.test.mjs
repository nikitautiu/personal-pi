import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { load, MANIFEST, TAG } from "../harness.mjs";

const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();

async function start() {
  const h = await load(["plate-harness"]);
  await h.emit("session_start", { reason: "startup" });
  return h;
}

/** What pi does: hand the handler writable options and keep what it wrote. */
async function run(h, ctx = h.ctx()) {
  const ev = { systemPromptOptions: { sections: {} } };
  const r = await h.emit("before_agent_start", ev, ctx);
  return { sections: ev.systemPromptOptions.sections, message: r?.message };
}

test("plate-harness loads after memory-harness (today exists before the env section), before tags-harness", () => {
  const i = (n) => MANIFEST.findIndex((e) => e.includes(`/${n}/`));
  assert.ok(i("plate-harness") > i("memory-harness"));
  assert.ok(i("plate-harness") < i("tags-harness"));
});

test("static env section: tagged, states platform/shell/timezone, identical on every run", async () => {
  const h = await start();
  const a = await run(h);
  assert.match(a.sections.env, new RegExp(`^${TAG.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} Environment: `));
  assert.match(a.sections.env, /Each bash call starts a new \S+ in /);
  assert.match(a.sections.env, new RegExp(`in ${h.cwd.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")};`));
  assert.match(a.sections.env, /Timezone: \S+ \(UTC[+-]\d\d:\d\d\)/);
  assert.match(a.sections.env, /Python: /);
  const b = await run(h);
  assert.equal(b.sections.env, a.sections.env, "byte-identical across runs (prefix cache)");
  assert.equal(a.message, undefined, "not a repo: no git note");
});

test("git note rides a hidden message, once, and again only after the repo changes", async () => {
  const h = await start();
  const cwd = h.cwd;
  git(cwd, "init", "-q", "-b", "main");
  git(cwd, "-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "one");
  await h.emit("session_start", { reason: "startup" });

  const a = await run(h);
  assert.match(a.message.content, new RegExp(`^${TAG.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} Git: branch main, at [0-9a-f]{8}, clean`));
  assert.equal(a.message.display, false, "model sees it, the TUI does not");
  assert.equal((await run(h)).message, undefined, "unchanged repo: not restated");

  fs.writeFileSync(path.join(cwd, "a.txt"), "x\n");
  const b = await run(h);
  assert.match(b.message.content, /Git: branch main, at [0-9a-f]{8}, 1 uncommitted change$/);
  assert.equal((await run(h)).message, undefined);
});

test("a repo root above cwd is restated; a subdirectory's note carries it", async () => {
  const h = await start();
  const root = h.cwd;
  git(root, "init", "-q", "-b", "main");
  git(root, "-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "one");
  const sub = path.join(root, "pkg", "src");
  fs.mkdirSync(sub, { recursive: true });
  const ctx = h.ctx({ cwd: sub });
  await h.emit("session_start", { reason: "startup" }, ctx);
  const { message } = await run(h, ctx);
  assert.match(message.content, new RegExp(`Repo root: ${root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
});

test("lean prompt (no sections): nothing is injected and nothing is returned", async () => {
  const h = await start();
  const ev = { systemPromptOptions: {} };
  assert.equal(await h.emit("before_agent_start", ev), undefined);
  assert.deepEqual(ev.systemPromptOptions, {});
});
