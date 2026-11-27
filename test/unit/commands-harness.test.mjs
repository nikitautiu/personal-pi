import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { load, TAG, TMP } from "../harness.mjs";

function repo() {
  const d = fs.mkdtempSync(path.join(TMP, "coding-"));
  const g = (...a) => execFileSync("git", a, { cwd: d, encoding: "utf8" });
  g("init", "-q"); g("config", "user.email", "t@t"); g("config", "user.name", "t");
  fs.writeFileSync(path.join(d, "a.py"), "def f(x):\n    return x + 1\n");
  g("add", "a.py"); g("commit", "-qm", "feat: a");
  return d;
}
const user = (h) => h.sent.filter((s) => s.user).map((s) => s.m);

test("/review: one user message with the diff, untracked files and the strict format; nothing when clean", async () => {
  const h = await load(["commands-harness"]);
  const d = repo();
  await h.commands.review.handler("", h.ctx({ cwd: d }));
  assert.equal(user(h).length, 0, "clean tree: nothing sent");
  assert.match(h.notes.at(-1), /no uncommitted changes/);
  fs.writeFileSync(path.join(d, "a.py"), "def f(x):\n    return x - 1\n");
  fs.writeFileSync(path.join(d, "new.py"), "print(1)\n");
  await h.commands.review.handler("off-by-one", h.ctx({ cwd: d }));
  const m = user(h)[0];
  assert.match(m, /Do not edit anything/);
  assert.match(m, /reply exactly: \(none\)/);
  assert.match(m, /Focus: off-by-one/);
  assert.match(m, /Untracked \(new\) files, read them too: new\.py/);
  assert.match(m, /-    return x \+ 1\n\+    return x - 1/);
  assert.equal(h.logsOf("commands-harness", "review").length, 1);
});

test("/review --fresh: a delegate instruction with a self-contained brief, no diff loaded here", async () => {
  const h = await load(["commands-harness"]);
  const d = repo();
  fs.writeFileSync(path.join(d, "a.py"), "def f(x):\n    return x - 1\n");
  fs.writeFileSync(path.join(d, "new.py"), "print(1)\n");
  await h.commands.review.handler("--fresh off-by-one", h.ctx({ cwd: d }));
  const m = user(h)[0];
  assert.match(m, /delegate\(\{agent: "scout"/);
  assert.match(m, /not fork/);
  const brief = m.slice(m.indexOf("Brief:\n"));
  assert.ok(brief.includes(d), "the brief names the directory");
  assert.match(brief, /git diff HEAD/);
  assert.match(brief, /Focus: off-by-one/);
  assert.doesNotMatch(brief, /--fresh/);
  assert.match(brief, /read them too: new\.py/);
  assert.match(brief, /reply exactly: \(none\)/);
  assert.doesNotMatch(m, /return x - 1/, "the diff itself stays out of this session");
  assert.equal(h.logsOf("commands-harness", "review")[0].fresh, true);
  await h.commands.review.handler("--freshness of the cache", h.ctx({ cwd: d }));
  assert.match(user(h)[1], /Focus: --freshness of the cache/, "only the exact flag switches");
});

test("/review caps a huge diff with a pointer to the rest; not a repo -> notice only", async () => {
  const h = await load(["commands-harness"], { env: { CODING_DIFF_CHARS: "500" } });
  const d = repo();
  fs.writeFileSync(path.join(d, "a.py"), "x = 1\n".repeat(2000));
  await h.commands.review.handler("", h.ctx({ cwd: d }));
  assert.match(user(h)[0], /diff cut at 500 of \d+ chars: see the rest with git diff HEAD -- <file>/);
  const h2 = await load(["commands-harness"]);
  await h2.commands.review.handler("", h2.ctx({ cwd: fs.mkdtempSync(path.join(TMP, "norepo-")) }));
  assert.equal(user(h2).length, 0);
  assert.match(h2.notes[0], /not a git repository/);
});

test("/commit: status, diff, log and the recipe (named files, conventional, never push/--no-verify)", async () => {
  const h = await load(["commands-harness"]);
  const d = repo();
  fs.writeFileSync(path.join(d, "a.py"), "def f(x):\n    return x * 2\n");
  await h.commands.commit.handler("doubling", h.ctx({ cwd: d }));
  const m = user(h)[0];
  assert.match(m, /no `git add -A`/);
  assert.match(m, /Never push, never --no-verify/);
  assert.match(m, /\$ git status --short\n M a\.py/);
  assert.match(m, /\$ git log -5 --oneline\n[0-9a-f]+ feat: a/);
  assert.match(m, /Hint: doubling/);
});

test("/done-when: failing check sends the model back (tagged, tail of output), max rounds, then the user is told", async () => {
  const h = await load(["commands-harness"], { env: { CODING_DONE_ROUNDS: "2" } });
  const d = repo();
  const ctx = h.ctx({ cwd: d });
  await h.commands["done-when"].handler("test -f done.txt || { echo 'missing done.txt'; exit 3; }", ctx);
  await h.emit("before_agent_start", {}, ctx);
  for (let i = 1; i <= 2; i++) {
    const r = await h.emit("agent_before_settle", { entries: [] }, ctx);
    assert.equal(r.continue, true);
    const c = r.entries[0];
    assert.equal(c.type, "custom_message");
    assert.ok(c.content.startsWith(`${TAG} done-when check failed (`), c.content);
    assert.match(c.content, new RegExp(`exit 3\\), round ${i} of 2:\\nmissing done\\.txt\\nFix the cause, then continue\\.`));
  }
  assert.equal(await h.emit("agent_before_settle", { entries: [] }, ctx), undefined, "gave up");
  assert.match(h.notes.at(-1), /still fails after 2 rounds; over to you/);
  // next prompt: rounds reset; passing check: nothing
  await h.emit("before_agent_start", {}, ctx);
  fs.writeFileSync(path.join(d, "done.txt"), "");
  assert.equal(await h.emit("agent_before_settle", { entries: [] }, ctx), undefined);
  assert.equal(h.logsOf("commands-harness", "done-when-pass").length, 1);
  assert.equal(h.logsOf("commands-harness", "done-when-fail").length, 2);
});

test("/done-when survives a restart (session entry); off clears it", async () => {
  const h = await load(["commands-harness"]);
  const d = repo();
  await h.commands["done-when"].handler("false", h.ctx({ cwd: d }));
  const h2 = await load(["commands-harness"]);
  h2.entries.push(...h.entries);
  await h2.emit("session_start", {}, h2.ctx({ cwd: d }));
  assert.equal((await h2.emit("agent_before_settle", { entries: [] }, h2.ctx({ cwd: d }))).continue, true);
  await h2.commands["done-when"].handler("off", h2.ctx({ cwd: d }));
  assert.equal(await h2.emit("agent_before_settle", { entries: [] }, h2.ctx({ cwd: d })), undefined);
});

test("/memory-init: .agent/ created and git-excluded, one user message", async () => {
  const h = await load(["commands-harness"]);
  const d = repo();
  await h.commands["memory-init"].handler("", h.ctx({ cwd: d }));
  assert.ok(fs.existsSync(path.join(d, ".agent")));
  assert.match(fs.readFileSync(path.join(d, ".git/info/exclude"), "utf8"), /^\.agent\/$/m);
  assert.match(user(h)[0], /at most 10 one-line facts/);
});

test("/harness: one screen of what the harness did this session, from its log entries", async () => {
  const h = await load(["commands-harness"]);
  const log = (ext, kind, extra = {}) => h.entries.push({ type: "custom", customType: "harness-log", data: { ext, kind, ...extra } });
  log("perf-harness", "turn", { out: 600, think: 300, ms: 9000 }); log("perf-harness", "turn", { out: 400, think: 100, ms: 3000 });
  log("hooks-harness", "checkpoint", { mode: "note" }); log("hooks-harness", "checkpoint", { mode: "note" });
  log("hooks-harness", "ungrounded-claim", { mode: "shadow", judge: "flag", reason: "DIU=39 not shown in any tool result" });
  log("hooks-harness", "brief-check", { mode: "shadow", judge: "ok" });
  log("agents-harness", "delegate-started", { agent: "scout" }); log("agents-harness", "delegate-finished", {}); log("agents-harness", "delegate-report-sent", { via: "run" });
  log("compaction-harness", "stub", { freed: 12400 }); log("toolcall-harness", "resend", { cause: "cut-at-limit" }); log("perf-harness", "cache-break", { expected: true });
  await h.commands.harness.handler("", h.ctx());
  assert.equal(h.notes.at(-1), [
    "harness, this session",
    "turns: 2, model time 12 s, thinking 40% of 1000 output tokens",
    "notes sent to the model: checkpoint x2",
    "logged only (shadow or over the cap): ungrounded-claim, brief-check",
    "judge verdicts: flag, ok",
    "  flagged: ungrounded-claim: DIU=39 not shown in any tool result",
    "helpers: started scout; finished 1; reports delivered run",
    "context: 1 stub batch(es), ~12K freed; 0 summaries; prefix breaks not caused by those: 0",
    "tool calls: resent cut-at-limit; blocked by guards 0",
  ].join("\n"));
});
