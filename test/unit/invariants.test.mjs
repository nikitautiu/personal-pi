// Cross-extension invariants for the whole stack (all manifest entries loaded together, manifest order).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, ROOT, MANIFEST, TAG } from "../harness.mjs";

test("every manifest entry exists and the whole stack loads", async () => {
  for (const e of MANIFEST) assert.ok(fs.existsSync(path.join(ROOT, e)), e);
  const h = await load();
  assert.ok(h.hs("tool_call").length >= 6);
  assert.ok(h.tools.zoom_image);
});

function convo(n) {
  const messages = [{ role: "system", content: "sys" }, { role: "user", content: "task" }];
  for (let i = 0; i < n; i++) {
    messages.push({ role: "assistant", content: "", tool_calls: [{ id: `c${i}`, type: "function", function: { name: "bash", arguments: `{"command":"ls ${i}"}` } }] });
    messages.push({ role: "tool", tool_call_id: `c${i}`, content: i === 1 ? "[Blocked by pi-guard: Security policy]" : `out ${i}` });
  }
  messages.push({ role: "user", content: "loop-guard: you have called the same tool" });
  return { model: "q", messages };
}

test("payload rewrite is deterministic and append-only (prefix cache): request n+1 starts with request n", async () => {
  const h = await load();
  const a = await h.payload(convo(4));
  assert.deepEqual(await h.payload(convo(4)), a, "same input -> same output");
  const b = await h.payload(convo(5));
  // convo(5) = convo(4) minus its trailing user message + one more call; compare the shared part
  const shared = a.messages.length - 1;
  assert.deepEqual(b.messages.slice(0, shared), a.messages.slice(0, shared));
  assert.ok(a.messages.some((m) => typeof m.content === "string" && m.content.startsWith(TAG)), "third-party notes tagged");
});

// third-party extensions shipped here with local fixes (their own README/LOCAL-PATCH.md), not harness extensions
const THIRD_PARTY = new Set(["pi-plan"]);

test("every extension in the manifest writes harness-log entries (audit trail)", () => {
  for (const e of MANIFEST.filter((x) => !THIRD_PARTY.has(x.split("/")[2]))) {
    // merged extensions (index.ts + parts): any .ts in the extension's folder counts
    const dir = path.dirname(path.join(ROOT, e));
    const src = fs.readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
    assert.ok(/\bLOG\(/.test(src) || src.includes('"harness-log"'), `${e} never logs`);
  }
});

test("every extension in the manifest has a row in the README overview", () => {
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  for (const e of MANIFEST) {
    const name = e.split("/")[2];   // ./extensions/<name>/...
    assert.ok(readme.includes(`| \`${name}\` |`), `README.md has no row for ${name}`);
  }
});

test("every skill has a SKILL.md whose name matches its dir and a short description", () => {
  const dir = path.join(ROOT, "skills");
  for (const name of fs.readdirSync(dir)) {
    const md = fs.readFileSync(path.join(dir, name, "SKILL.md"), "utf8");
    const fm = /^---\n([\s\S]*?)\n---\n/.exec(md);
    assert.ok(fm, `${name}: frontmatter`);
    assert.match(fm[1], new RegExp(`^name: ${name}$`, "m"));
    const desc = /^description: (.+)$/m.exec(fm[1])?.[1] ?? "";
    assert.ok(desc.length > 20 && desc.length < 400, `${name}: description length ${desc.length}`);
  }
});

// Off-switches: <SUBJECT>[_<FEATURE>]_DISABLE, plus every pre-2026-11-09 name as an alias (extensions renamed to
// <subject>-harness). Each switch must remove all handlers, tools and commands of what it covers.
const SWITCHES = [
  // [load name, env names that turn it off]
  ["bash-harness", ["BASH"]], ["bash-harness/cap", ["BASH_CAP"]], ["bash-harness/hints", ["BASH_HINT", "BASH_HINTS"]],
  ["read-harness", ["READ"]], ["read-harness/guard", ["READ_GUARD", "CONTEXT_GUARD"]],
  ["read-harness/missing", ["READ_MISSING", "EDIT_HINT"]],
  ["edit-harness", ["EDIT"]], ["edit-harness/path", ["EDIT_PATH", "PATH_GUARD"]],
  ["edit-harness/write", ["EDIT_WRITE", "WRITE_GUARD"]], ["edit-harness/hint", ["EDIT_HINT"]],
  ["edit-harness/syntax", ["EDIT_SYNTAX", "SYNTAX_CHECK"]],
  ["thinking-harness", ["THINKING"]], ["thinking-harness/budget", ["THINKING_BUDGET", "THINK_BUDGET"]],
  ["thinking-harness/loop", ["THINKING_LOOP", "LOOP_BREAKER"]],
  ["web-harness", ["WEB", "WEB_SAVE"]], ["tags-harness", ["TAGS", "HARNESS_GUARD"]], ["hooks-harness", ["NUDGES"]],
  ["toolcall-harness", ["TOOLCALL", "DROPPED_CALL"]], ["images-harness", ["IMAGES", "IMAGE_ZOOM"]],
  ["agents-harness", ["AGENTS", "SPAWN_GUARD"]], ["remote-harness", ["REMOTE", "REMOTE_GUARD"]],
  ["compaction-harness", ["COMPACTION", "COMPACT_MANAGER"]], ["perf-harness", ["PERF"]],
  ["perf-harness/cache", ["PERF_CACHE", "CACHE", "PREFIX_AUDIT"]], ["perf-harness/turns", ["PERF_TURNS"]],
  ["memory-harness", ["MEMORY"]], ["plate-harness", ["PLATE"]], ["skills-harness", ["SKILLS", "SKILL_JUDGE"]],
  ["commands-harness", ["COMMANDS", "CODING"]], ["shell-archive-harness", ["SHELL_ARCHIVE"]],
  ["recap-harness", ["RECAP"]],
];
const registered = (h) => [...h.handlers.values()].reduce((n, a) => n + a.length, 0) + Object.keys(h.tools).length + Object.keys(h.commands).length;

test("every off-switch (current name and old alias) turns its extension or part off", async () => {
  for (const [name, envs] of SWITCHES) {
    assert.ok(registered(await load([name])) > 0, `${name} registers nothing when on`);
    for (const env of envs) assert.equal(registered(await load([name], { env: { [`${env}_DISABLE`]: "1" } })), 0, `${env}_DISABLE: ${name}`);
  }
});

test("the switch table covers every harness extension in the manifest", () => {
  const names = new Set(SWITCHES.map(([n]) => n.split("/")[0]));
  for (const e of MANIFEST) { const n = e.split("/")[2]; if (n.endsWith("-harness")) assert.ok(names.has(n), n); }
});

test("reproducible installs: every npm package, the pi version and every container image is pinned", () => {
  const s = JSON.parse(fs.readFileSync(path.join(ROOT, "config/settings.json"), "utf8"));
  for (const p of s.packages.filter((p) => typeof p === "string" && p.startsWith("npm:")))
    assert.match(p, /^npm:(@[^/]+\/)?[^@]+@\d+\.\d+\.\d+$/, `${p}: pin it as npm:name@x.y.z`);
  assert.match(fs.readFileSync(path.join(ROOT, "config/pi-version"), "utf8"), /^\d+\.\d+\.\d+\n$/);
  for (const f of fs.readdirSync(path.join(ROOT, "hosts/web")).filter((f) => f.endsWith(".container"))) {
    const img = fs.readFileSync(path.join(ROOT, "hosts/web", f), "utf8").match(/^Image=(.*)$/m)?.[1] ?? "";
    assert.match(img, /@sha256:[0-9a-f]{64}$/, `${f}: image by digest`);
  }
});

test("machine profiles: each names a hostname, valid roles and no secrets", () => {
  const dir = path.join(ROOT, "machines");
  const profiles = fs.readdirSync(dir).filter((f) => f.endsWith(".env"));
  assert.ok(profiles.length >= 2);
  for (const f of profiles) {
    const t = fs.readFileSync(path.join(dir, f), "utf8");
    assert.match(t, /^MACHINE_HOSTNAME=\S+/m, `${f}: MACHINE_HOSTNAME`);
    const roles = t.match(/^ROLES="([^"]*)"/m)?.[1].split(/\s+/) ?? [];
    assert.ok(roles.includes("pi"), `${f}: role pi`);
    for (const r of roles) assert.ok(["pi", "llm-host", "web-host"].includes(r), `${f}: unknown role ${r}`);
    assert.doesNotMatch(t, /(sk-or-|api_key\s*[:=]\s*\S{12,}|TOKEN=\S{12,})/i, `${f}: no secrets in profiles`);
  }
});
