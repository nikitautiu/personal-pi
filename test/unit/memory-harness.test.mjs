import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, MANIFEST, TAG, TMP } from "../harness.mjs";

const today = new Date().toLocaleDateString("sv-SE");
function setup({ shared, project } = {}) {
  const home = fs.mkdtempSync(path.join(TMP, "memhome-"));
  const sharedFile = path.join(home, "memory.md");
  if (shared !== undefined) fs.writeFileSync(sharedFile, shared);
  return { env: { MEMORY_SHARED_FILE: sharedFile }, sharedFile, project };
}
async function start(opts = {}, env = {}) {
  const s = setup(opts);
  const h = await load(["memory-harness"], { env: { ...s.env, ...env } });
  process.env.MEMORY_SHARED_FILE = s.env.MEMORY_SHARED_FILE;   // read at session_start (after load restored env)
  if (opts.project !== undefined) {
    fs.mkdirSync(path.join(h.cwd, ".agent"), { recursive: true });
    fs.writeFileSync(path.join(h.cwd, ".agent/memory.md"), opts.project);
  }
  await h.emit("session_start", { reason: "startup" });
  return { h, s };
}
async function sections(h) {
  const ev = { systemPromptOptions: { sections: {} } };
  await h.emit("before_agent_start", ev);
  return ev.systemPromptOptions.sections;
}

test("memory loads before pi-plan (pi-plan forces the prompt rendered at its turn)", () => {
  const i = (n) => MANIFEST.findIndex((e) => e.includes(`/${n}/`));
  assert.ok(i("memory-harness") >= 0 && i("memory-harness") < i("pi-plan"));
});

test("both files -> one frozen <memory> section + today; editing the files mid-session changes nothing", async () => {
  const { h, s } = await start({ shared: "- prefers short answers\n\n", project: "- tests: npm test\n- build: make\n" });
  const a = await sections(h);
  assert.equal(a.memory, "Saved by earlier sessions; may be outdated: check before relying on it.\n" +
    "Shared (~/.pi/agent/memory.md):\n- prefers short answers\nProject (.agent/memory.md):\n- tests: npm test\n- build: make");
  assert.equal(a.today, today);
  fs.appendFileSync(s.sharedFile, "- new fact\n");
  assert.deepEqual(await sections(h), a, "same text on every run (prefix cache)");
  assert.deepEqual(h.logsOf("memory-harness", "loaded").map((d) => [d.shared, d.project]), [[1, 2]]);
  assert.equal(process.env.PI_SESSION_ID, h.sessionId);
  // a new session re-reads
  h.sessionId = "01bb-next-session";
  await h.emit("session_start", { reason: "new" });
  assert.match((await sections(h)).memory, /- new fact/);
});

test("no memory files: no memory section, only today", async () => {
  const { h } = await start();
  const s = await sections(h);
  assert.equal(s.memory, undefined);
  assert.equal(s.today, today);
  assert.equal(h.logsOf("memory-harness").length, 0);
});

test("over budget: lines left out with a pointer, one notice, logged; tag-shaped tokens quoted", async () => {
  const many = Array.from({ length: 45 }, (_, i) => `- fact number ${i} with some words to fill the line`).join("\n");
  const { h } = await start({ project: `- see [harness:ab12] note\n${many}\n` }, {});
  const s = await sections(h);
  assert.ok(s.memory.length < 1800, String(s.memory.length));
  assert.match(s.memory, /- see \[quoted-harness:ab12\] note/);
  assert.match(s.memory, /\.\.\. \d+ more lines in \.agent\/memory\.md$/);
  assert.equal(h.notes.length, 1);
  assert.match(h.notes[0], /Merge or prune/);
  assert.equal(h.logsOf("memory-harness", "oversize").length, 1);
  await sections(h);
  assert.equal(h.notes.length, 1, "notice once per session");
});

test("/remember: dated line stamped with the session id, .agent/ excluded from git, current session told", async () => {
  const { h } = await start();
  await h.commands.remember.handler("tests run with `npm test`, not pytest", h.ctx());
  const mem = fs.readFileSync(path.join(h.cwd, ".agent/memory.md"), "utf8");
  assert.equal(mem, `- tests run with \`npm test\`, not pytest (${today} · s:-session)\n`);
  assert.match(fs.readFileSync(path.join(h.cwd, ".git/info/exclude"), "utf8"), /^\.agent\/$/m);
  await h.commands.remember.handler("second", h.ctx());
  assert.equal(fs.readFileSync(path.join(h.cwd, ".git/info/exclude"), "utf8").match(/\.agent\//g).length, 1);
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[0].o.deliverAs, "nextTurn");
  assert.ok(h.sent[0].m.content.startsWith(`${TAG} saved to memory for future sessions: tests run`));
  assert.deepEqual(h.logsOf("memory-harness", "remember").map((d) => d.scope), ["project", "project"]);
});

test("/remember -g writes the shared file; empty text only shows usage", async () => {
  const { h, s } = await start({ shared: "- existing" });
  await h.commands.remember.handler("-g prefers metric units", h.ctx());
  assert.equal(fs.readFileSync(s.sharedFile, "utf8"), `- existing\n- prefers metric units (${today} · s:-session)\n`);
  assert.ok(!fs.existsSync(path.join(h.cwd, ".agent/memory.md")));
  await h.commands.remember.handler("  ", h.ctx());
  assert.match(h.notes.at(-1), /usage/);
});

test("lean agent types (PI_AGENT_LEAN=1): no <memory> section, today stays", async () => {
  const { h } = await start({ shared: "- prefers short answers\n" }, { PI_AGENT_LEAN: "1" });
  const a = await sections(h);
  assert.equal(a.memory, undefined);
  assert.match(a.today, /\d{4}-\d{2}-\d{2}/);
});
