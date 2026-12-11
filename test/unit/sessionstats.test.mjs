// tools/sessionstats.py on a synthetic session: how runs end, length stops, --cache misses and their causes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { ROOT, tmpdir } from "../harness.mjs";

let n = 0;
const T0 = Date.parse("2026-11-09T10:00:00Z");
function session(entries) {
  const dir = tmpdir("stats-");
  let parent = null;
  const lines = [{ type: "session", id: "s", timestamp: new Date(T0).toISOString(), cwd: "/tmp/proj" }];
  for (const e of entries) {
    const id = `e${++n}`;
    lines.push({ id, parentId: parent, timestamp: new Date(T0 + n * 60_000 + (e.gap ?? 0)).toISOString(), ...e.entry });
    parent = id;
  }
  fs.writeFileSync(path.join(dir, "a.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return dir;
}
const user = () => ({ entry: { type: "message", message: { role: "user", content: "do it" } } });
const reply = (input, cacheRead, output, stopReason = "stop", { calls = false, provider = "local-128k", gap } = {}) => ({
  gap, entry: { type: "message", message: { role: "assistant", provider, stopReason, durationMs: 1000,
    usage: { input, cacheRead, output }, content: calls ? [{ type: "toolCall", name: "read" }] : [{ type: "text", text: "ok" }] } } });
const tool = () => ({ entry: { type: "message", message: { role: "toolResult", toolName: "read", content: [{ type: "text", text: "x" }] } } });
const log = (ext, kind, extra = {}) => ({ entry: { type: "custom", customType: "harness-log", data: { ext, kind, ...extra } } });
const run = (dir, ...flags) => execFileSync("python3", ["-I", path.join(ROOT, "tools/sessionstats.py"), ...flags, dir], { encoding: "utf8" });

test("how runs end: completed, cut-off, dropped-call, unfinished, turn-limit; length stops and recovery", () => {
  const dir = session([
    user(), reply(5000, 0, 100, "toolUse", { calls: true }), tool(), reply(500, 5000, 100),        // completed
    user(), reply(500, 5200, 100, "length"),                                                       // cut-off, not recovered
    user(), reply(500, 5700, 100, "length"), { entry: { type: "compaction" } }, reply(3000, 0, 100), // length recovered, completed
    user(), reply(500, 3000, 100, "toolUse"),                                                       // dropped-call
    user(), reply(500, 3500, 100, "toolUse", { calls: true }), tool(),                             // unfinished
    user(), log("spawn-guard", "max-turns-stop"), reply(500, 4000, 100),                           // turn-limit
  ]);
  const out = run(dir);
  assert.match(out, /## How runs end \(6 runs\)/);
  for (const [k, v] of [["completed", 2], ["cut-off", 1], ["dropped-call", 1], ["unfinished", 1], ["turn-limit", 1]]) {
    assert.match(out, new RegExp(`\\| ${k} \\| ${v} \\|`), k);
  }
  assert.match(out, /length stops: 2 \(1 not recovered by a compaction\)/);
  assert.match(out, /\| 2\/6 \|/, "runs ok column");
});

test("--cache: expected reuse from the previous request; causes; small and reply-sized misses", () => {
  const dir = session([
    user(), reply(5000, 0, 2000, "toolUse", { calls: true }), tool(),
    reply(2500, 5000, 100, "toolUse", { calls: true }), tool(),             // miss 2000 <= previous output: normal
    reply(300, 7400, 100, "toolUse", { calls: true }), tool(),              // full reuse: no miss
    log("compaction-manager", "stub"), reply(7000, 1024, 100, "toolUse", { calls: true }), tool(),   // stub batch
    log("prefix-audit", "cache-break", { expected: false }), reply(8000, 0, 100, "toolUse", { calls: true }), tool(),
    reply(9000, 0, 100, "stop", { gap: 20 * 60_000 }),                      // 20 min later: idle gap
    user(), reply(9000, 0, 100, "stop", { provider: "remote-256k" }),       // switched provider: model change
    user(), reply(9500, 0, 100, "stop", { provider: "remote-256k" }),          // remote, no break: provider side
  ]);
  const out = run(dir, "--cache");
  assert.match(out, /session starts: 1, 5,000 tokens/);
  assert.match(out, /\| previous reply re-read \(normal\) \| 1 \| 2,000 \|/);
  assert.match(out, /\| stub batch \| 1 \| 6,776 \|/);
  assert.match(out, /\| prefix break UNEXPECTED \| 1 \| 8,000 \|/);
  assert.match(out, /\| idle gap > 10 min \(evicted\?\) \| 1 \| 8,100 \|/);
  assert.match(out, /## Prefix cache, remote: 2 requests/);
  assert.match(out, /\| model change \| 1 \| 9,000 \|/);
  assert.match(out, /\| provider-side miss \(our prefix unchanged\) \| 1 \| 9,100 \|/);
  assert.doesNotMatch(out, /\| unexplained \|/);
});

test("skills loaded: model read of SKILL.md, bash cat, user /skill: expansion", () => {
  const call = (name, args) => ({ entry: { type: "message", message: { role: "assistant", provider: "local-128k", stopReason: "toolUse",
    usage: { input: 10, cacheRead: 0, output: 1 }, content: [{ type: "toolCall", name, arguments: args }] } } });
  const dir = session([
    user(), call("read", { path: "/home/u/pi-config/skills/web-research/SKILL.md" }), tool(),
    call("bash", { command: "cat /x/skills/recall/SKILL.md" }), tool(),
    { entry: { type: "message", message: { role: "user", content: [{ type: "text", text: '<skill name="code-search" location="/s/code-search/SKILL.md">body</skill>' }] } } },
    reply(10, 0, 1),
  ]);
  const out = run(dir);
  assert.match(out, /\| web-research \| model read \| 1 \| 1 \|/);
  assert.match(out, /\| recall \| model bash \| 1 \| 1 \|/);
  assert.match(out, /\| code-search \| user \/skill: \| 1 \| 1 \|/);
});

test("side calls: per card, tokens and cached tokens", () => {
  const dir = session([user(), log("side-call", "call", { card: "skill-judge", ok: true, ms: 400, prompt: 900, cached: 0, completion: 8 }),
    log("side-call", "call", { card: "skill-judge", ok: false, ms: 200, prompt: 900, cached: 800, completion: 2 }), reply(10, 0, 1)]);
  assert.match(run(dir), /\| skill-judge \| 2 \| 1 \| 300 \| 1,800 \| 800 \| 10 \| - \|/);
});

test("side calls of a remote session: how many ran remote and what they cost", () => {
  const dir = session([user(), log("side-call", "call", { card: "submit-check", ok: true, ms: 500, prompt: 9000, cached: 8900, completion: 20, where: "remote", model: "deepseek/x", cost: 0.0004 }),
    log("side-call", "call", { card: "submit-check", ok: true, ms: 700, prompt: 9100, cached: 9000, completion: 20, where: "remote", model: "deepseek/x", cost: 0.0006 }), reply(10, 0, 1)]);
  assert.match(run(dir), /\| submit-check \| 2 \| 2 \| 600 \| 18,100 \| 17,900 \| 40 \| 2 \(\$0\.0010\) \|/);
});

test("delegation: spawn runs by type (fork:, old key pi = general), reading tokens per run with/without edits; router said -> did", () => {
  const call = (name, args) => ({ entry: { type: "message", message: { role: "assistant", stopReason: "toolUse",
    usage: { input: 10, cacheRead: 0, output: 1 }, content: [{ type: "toolCall", name, arguments: args }] } } });
  const res = (name, chars) => ({ entry: { type: "message", message: { role: "toolResult", toolName: name, content: [{ type: "text", text: "x".repeat(chars) }] } } });
  const dir = session([
    user(), call("interactive_shell", { spawn: { agent: "scout", prompt: "b" } }), res("interactive_shell", 50), reply(10, 0, 1),
    log("skills-harness", "route", { said: "scout", did: "scout" }),
    user(), call("interactive_shell", { spawn: { agent: "pi", mode: "fork", prompt: "b" } }), reply(10, 0, 1),
    user(), call("read", { path: "a" }), res("read", 33000), call("grep", {}), res("grep", 66000), reply(10, 0, 1),   // 30K, read only
    log("skills-harness", "route", { said: "scout", did: "none" }),
    user(), call("read", { path: "a" }), res("read", 3300), call("edit", { path: "a" }), res("edit", 99000), reply(10, 0, 1), // edit output isn't reading
  ]);
  const out = run(dir);
  assert.match(out, /## Delegation \(main sessions, 4 runs\)/);
  assert.match(out, /runs that started a spawn: 2 \(scout 1, fork:general 1\)/);
  assert.match(out, /\| reading only \(no edit\) \| 1 \| 30,000 \| 30,000 \| 30,000 \| 30,000 \| 1 \|/);
  assert.match(out, /\| with edits \| 1 \| 1,000 \| 1,000 \| 1,000 \| 1,000 \| 0 \|/);
  assert.match(out, /\| scout \| scout \| 1 \|/);
  assert.match(out, /\| scout \| none \| 1 \|/);
});

test("delegation: spawned children (agents-harness first-request) are not counted as main sessions", () => {
  const dir = session([user(), log("agents-harness", "first-request", { input: 5 }), reply(10, 0, 1)]);
  assert.doesNotMatch(run(dir), /## Delegation/);
});

test("--perf: time split from turn logs, batching share, output-limit hits, slow turns by cause", () => {
  const big = (out, extra = {}) => ({ entry: { type: "message", message: { role: "assistant", provider: "local-160k", stopReason: "toolUse",
    durationMs: extra.ms ?? 1000, usage: { input: extra.input ?? 500, cacheRead: 4000, output: out },
    content: extra.calls === 0 ? [{ type: "thinking", thinking: "x".repeat(3300) }] : Array.from({ length: extra.calls ?? 1 }, () => ({ type: "toolCall", name: "read", arguments: {} })) } } });
  const dir = session([
    user(), big(400, { calls: 2 }), log("perf-harness", "turn", { first: 400, toolMs: 50, maxArg: 2 }), tool(),
    big(400), log("cache-harness", "turn", { first: 90000, toolMs: 10 }), tool(),          // old ext name still attaches
    big(16384, { calls: 0, ms: 300000 }),                                                    // cut at the limit, call lost
    big(300, { input: 30000, ms: 70000 }), tool(),
  ]);
  const out = run(dir, "--perf");
  assert.match(out, /## Time, local: 4 turns/);
  assert.match(out, /2 turns with first-token timing/);
  assert.match(out, /2\+: 1 \(33% of turns with calls batch\)/);
  assert.match(out, /replies at the output limit: 1 \(1 lost their tool call\)/);
  assert.match(out, /thinking 1,000/);
  assert.match(out, /\| long generation \| 1 \|/);
  assert.match(out, /\| large uncached input \| 1 \|/);
  assert.doesNotMatch(out, /perf-harness:turn/);                                             // not in "what fired"
});

test("judged rules and the delegate tool get their own lines", () => {
  const dir = session([
    user(), reply(500, 4000, 100, "toolUse", { calls: true }), tool(),
    log("hooks-harness", "cycle", { mode: "note", judge: "flag", ms: 800 }), log("hooks-harness", "cycle", { mode: "note", judge: "ok", ms: 400 }),
    log("hooks-harness", "brief-check", { mode: "shadow", judge: "none" }),
    log("agents-harness", "delegate-started", { lane: "shell" }), log("agents-harness", "delegate-finished", { lane: "shell", report: true }),
    log("agents-harness", "delegate-report-sent", { via: "fallback" }), reply(500, 4500, 100),
  ]);
  const out = run(dir);
  assert.match(out, /\| cycle \| note \| flag \| 1 \| 600 \|/);
  assert.match(out, /\| cycle \| note \| ok \| 1 \| 600 \|/);
  assert.match(out, /\| brief-check \| shadow \| none \| 1 \| 0 \|/);
  assert.match(out, /## delegate tool: finished:shell 1, report-sent:fallback 1, started:shell 1/);
});

test("verbatim pre-check table; --since leaves an older session out of every table, side calls included", () => {
  const dir = session([
    user(), reply(500, 4000, 100, "toolUse", { calls: true }), tool(),
    log("hooks-harness", "ungrounded-claim", { mode: "shadow", judge: "flag", verbatim: "ok" }),
    log("hooks-harness", "ungrounded-claim", { mode: "judged-ok", judge: "ok", verbatim: "ok" }),
    log("hooks-harness", "ungrounded-claim", { mode: "verbatim-ok", verbatim: "ok" }),
    log("hooks-harness", "ungrounded-claim", { mode: "note", judge: "flag", missing: 2 }),
    log("side-call", "call", { card: "router", ok: true, ms: 300 }), reply(500, 4500, 100),
  ]);
  const out = run(dir);
  assert.match(out, /\| ungrounded-claim \| 4 \| 3 \| 1 \/ 1 \/ 1 \| 1 \| 1 \/ 0 \|/);
  assert.match(out, /\| router \| 1 \| 1 \|/);
  const later = run(dir, "--since", "2026-11-10");
  assert.match(later, /^0 sessions/);
  assert.doesNotMatch(later, /router|pre-check/);
});

test("submit hooks: said -> did per hook, from the new logs and from the router's old ones; old extension name still counted", () => {
  const dir = session([
    user(), reply(500, 4000, 100),
    log("hooks-harness", "did", { hook: "suggest-delegate", said: "scout", did: "scout" }),
    log("hooks-harness", "did", { hook: "suggest-skill", said: ["web-research"], did: "missed" }),
    log("hooks-harness", "did", { hook: "lookup-first", said: "who voices Zazu", did: "looked" }),
    log("hooks-harness", "did", { hook: "lookup-first", said: "no", did: "none" }),
    log("skills-harness", "route", { said: "scout", did: "none" }),
    log("nudges-harness", "checkpoint", { mode: "note" }),
  ]);
  const out = run(dir);
  assert.match(out, /\| suggest-delegate \| scout \| scout \| 1 \|/);
  assert.match(out, /\| suggest-delegate \| scout \| none \| 1 \|/);
  assert.match(out, /\| suggest-skill \| web-research \| missed \| 1 \|/);
  assert.match(out, /\| lookup-first \| yes \| looked \| 1 \|/);
  assert.match(out, /\| lookup-first \| no \| none \| 1 \|/);
  assert.match(out, /\| hooks-harness:checkpoint \| 1 \|/);
});

test("hooks by model: firings counted under the hooks.json `models` profile in use when they fired", () => {
  const dir = session([
    user(), log("hooks-harness", "checkpoint", { mode: "note" }),                          // before any profile: global
    log("hooks-harness", "profile", { preset: "deepseek" }), reply(500, 0, 50),
    user(), log("hooks-harness", "checkpoint", { mode: "shadow" }), log("hooks-harness", "did", { said: "x" }),
    log("hooks-harness", "profile", { preset: "local" }), log("hooks-harness", "checkpoint", { mode: "note" }), reply(500, 0, 50),
  ]);
  const out = run(dir);
  assert.match(out, /## Hooks by model/);
  for (const row of ["| global | checkpoint | note | 1 |", "| deepseek | checkpoint | shadow | 1 |", "| local | checkpoint | note | 1 |"])
    assert.ok(out.includes(row), row);
  const section = out.split("## Hooks by model")[1].split("\n\n")[0];
  assert.doesNotMatch(section, /\| did \|/, "a submit prediction is not a firing");
});
