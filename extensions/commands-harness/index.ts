// coding: user commands for the coding loop. Zero always-on tokens: nothing exists for the model until you type one.
// - /review [focus]: one user message with the uncommitted diff (stat + capped diff + untracked files) and a strict
//   report format (file:line - what breaks and the triggering input, or exactly "(none)"). Read-only.
//   /review --fresh [focus]: the same review by a scout that never saw this session (it reads the diff itself, so the
//   diff is not loaded here); the session then checks each finding against the code before passing it on.
// - /commit [hint]: status, diff, recent log pre-loaded + a 3-step recipe (stage named files, Conventional Commit in
//   the log's style, never push / --no-verify / amend unless asked).
// - /done-when <cmd> | off: a check that must pass before the agent stops (Claude Code's Stop-hook idea). Runs on
//   agent_before_settle in the cwd (120 s); a failure sends the model back with the output's last 30 lines; at most
//   3 rounds per prompt, then you are told. Stored in the session (survives restarts).
// - /memory-init: asks the model for <= 10 checked one-line facts in .agent/memory.md (build/test/run commands,
//   layout, gotchas), loaded into every later session by the memory extension.
// Env: CODING_DIFF_CHARS (12000), CODING_DONE_ROUNDS (3), CODING_DONE_TIMEOUT (120), COMMANDS_DISABLE=1 (alias CODING_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execFile, execFileSync } from "node:child_process";
import { ensureAgentDir, HT, LOG, disabled } from "../_lib/harness.ts";

const DIFF_CHARS = Number(process.env.CODING_DIFF_CHARS ?? 12000);
const ROUNDS = Number(process.env.CODING_DONE_ROUNDS ?? 3);
const DONE_TIMEOUT = Number(process.env.CODING_DONE_TIMEOUT ?? 120);

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", timeout: 10000, maxBuffer: 32 << 20,
    env: { ...process.env, GIT_PAGER: "cat", NO_COLOR: "1" } }).trimEnd();
}
const isRepo = (cwd: string) => { try { return git(cwd, ["rev-parse", "--is-inside-work-tree"]) === "true"; } catch { return false; } };
const hasHead = (cwd: string) => { try { git(cwd, ["rev-parse", "--verify", "-q", "HEAD"]); return true; } catch { return false; } };
function capped(diff: string): string {
  if (diff.length <= DIFF_CHARS) return diff;
  return `${diff.slice(0, DIFF_CHARS)}\n... [diff cut at ${DIFF_CHARS} of ${diff.length} chars: see the rest with git diff HEAD -- <file>]`;
}
/** status / stat / diff / untracked of the working tree against HEAD (or the empty tree before the first commit). */
function changes(cwd: string) {
  const base = hasHead(cwd) ? "HEAD" : "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
  const status = git(cwd, ["status", "--short"]);
  const stat = git(cwd, ["diff", "--stat", base]);
  const diff = git(cwd, ["diff", base]);
  const untracked = status.split("\n").filter((l) => l.startsWith("?? ")).map((l) => l.slice(3));
  return { status, stat, diff, untracked };
}
const FORMAT = "Report each finding as one line: `file:line - what breaks, and the input or state that triggers it`, quoting the " +
  "line. Only real defects you can point to; no style notes. If there are none, reply exactly: (none)";
const fence = (cmd: string, out: string) => `$ ${cmd}\n${out || "(empty)"}`;

/** /harness: what the harness did in this session, from its own log entries (never sent to the model). */
export function harnessSummary(entries: any[]): string {
  const logs = entries.filter((e) => e?.type === "custom" && e.customType === "harness-log").map((e) => e.data ?? {});
  const of = (ext: string, kind?: string | RegExp) => logs.filter((d) => d.ext === ext && (!kind || (typeof kind === "string" ? d.kind === kind : kind.test(String(d.kind)))));
  const tally = (items: string[]) => { const c = new Map<string, number>(); for (const x of items) c.set(x, (c.get(x) ?? 0) + 1); return [...c].map(([k, n]) => (n > 1 ? `${k} x${n}` : k)).join(", ") || "none"; };
  const turns = of("perf-harness", "turn");
  const out = turns.reduce((n, d) => n + (d.out ?? 0), 0), think = turns.reduce((n, d) => n + (d.think ?? 0), 0);
  const nudges = of("hooks-harness");
  const judged = nudges.filter((d) => d.judge);
  const flags = judged.filter((d) => d.judge === "flag").map((d) => `${d.kind}: ${String(d.reason ?? "").slice(0, 70)}`);
  const stubs = of("compaction-harness", "stub");
  const lines = [
    `turns: ${turns.length}, model time ${Math.round(turns.reduce((n, d) => n + (d.ms ?? 0), 0) / 1000)} s, thinking ${out ? Math.round((100 * think) / out) : 0}% of ${out} output tokens`,
    `notes sent to the model: ${tally(nudges.filter((d) => d.mode === "note").map((d) => String(d.kind)))}`,
    `logged only (shadow or over the cap): ${tally(nudges.filter((d) => d.mode !== "note").map((d) => String(d.kind)))}`,
    `judge verdicts: ${tally(judged.map((d) => String(d.judge)))}${flags.length ? `\n  flagged: ${flags.slice(-3).join("\n  flagged: ")}` : ""}`,
    `helpers: started ${tally(of("agents-harness", "delegate-started").map((d) => String(d.agent)))}; finished ${of("agents-harness", "delegate-finished").length}; reports delivered ${tally(of("agents-harness", "delegate-report-sent").map((d) => String(d.via)))}`,
    `context: ${stubs.length} stub batch(es), ~${Math.round(stubs.reduce((n, d) => n + (d.freed ?? 0), 0) / 1000)}K freed; ${entries.filter((e) => e?.type === "compaction").length} summaries; prefix breaks not caused by those: ${of("perf-harness", "cache-break").filter((d) => !d.expected).length}`,
    `tool calls: resent ${tally(of("toolcall-harness", "resend").map((d) => String(d.cause)))}; blocked by guards ${of("pi-guard", "block").length + of("edit-harness", /block$/).length + of("agents-harness", /blocked$|-nudge$|^nudge$/).length}`,
  ];
  return `harness, this session\n${lines.join("\n")}`;
}

export default function (pi: ExtensionAPI) {
  if (disabled("COMMANDS", "CODING")) return;
  let doneWhen: string | null = null, rounds = 0, gaveUp = false;

  pi.on("session_start", async (_e: any, ctx: any) => {
    doneWhen = null; rounds = 0; gaveUp = false;
    for (const e of ctx.sessionManager?.getEntries?.() ?? []) {
      if (e.type === "custom" && e.customType === "coding" && "doneWhen" in (e.data ?? {})) doneWhen = e.data.doneWhen;
    }
  });
  pi.on("before_agent_start", async () => { rounds = 0; gaveUp = false; });   // a new prompt from the user

  pi.registerCommand("review", {
    description: "Review the uncommitted changes for bugs (read-only): /review [--fresh] [what to focus on] (--fresh: by a helper that has not seen this session)",
    handler: async (args: string, ctx: any) => {
      const cwd = ctx.cwd ?? process.cwd();
      if (!isRepo(cwd)) { ctx.ui?.notify?.("/review: not a git repository", "warning"); return; }
      const c = changes(cwd);
      if (!c.status) { ctx.ui?.notify?.("/review: no uncommitted changes", "info"); return; }
      const fresh = /^--fresh(\s|$)/.test(String(args ?? "").trim());
      if (fresh) args = String(args).trim().slice("--fresh".length);
      LOG(pi, "commands-harness", "review", { chars: c.diff.length, untracked: c.untracked.length, ...(fresh ? { fresh: true } : {}) });
      if (fresh) {
        const brief = [
          `Review the uncommitted changes in ${cwd} for correctness bugs. You did not write them and know nothing about ` +
          "why they were made: judge only what the code does.",
          "Run `git status --short` and `git diff HEAD`, and read the changed files where you need more context." +
          (c.untracked.length ? ` Untracked (new) files, read them too: ${c.untracked.join(", ")}.` : ""),
          args?.trim() ? `Focus: ${args.trim()}` : "",
          FORMAT + " Do not edit anything.",
        ].filter(Boolean).join("\n");
        pi.sendUserMessage([
          "Get a review of the uncommitted changes from a helper that has not seen this session. Call " +
          '`delegate({agent: "scout", brief: <the brief below, copied as is>})` (not fork: it must not inherit this ' +
          "conversation; add nothing about what the change is for), then end your turn.",
          "When its report arrives: check each finding against the code (read the quoted line). Then list the findings " +
          "in the same one-line format, each marked `confirmed` or `not a defect: <why>`. Do not edit anything; I decide " +
          "what gets fixed.",
          `Brief:\n${brief}`,
        ].join("\n\n"));
        return;
      }
      pi.sendUserMessage([
        "Review the uncommitted changes below for correctness bugs. Read the changed files where you need more context. " +
        "Do not edit anything.",
        FORMAT,
        args?.trim() ? `Focus: ${args.trim()}` : "",
        c.untracked.length ? `Untracked (new) files, read them too: ${c.untracked.join(", ")}` : "",
        fence("git diff --stat HEAD", c.stat), fence("git diff HEAD", capped(c.diff)),
      ].filter(Boolean).join("\n\n"));
    },
  });

  pi.registerCommand("commit", {
    description: "Commit the current changes with a Conventional Commit message: /commit [hint]",
    handler: async (args: string, ctx: any) => {
      const cwd = ctx.cwd ?? process.cwd();
      if (!isRepo(cwd)) { ctx.ui?.notify?.("/commit: not a git repository", "warning"); return; }
      const c = changes(cwd);
      if (!c.status) { ctx.ui?.notify?.("/commit: nothing to commit", "info"); return; }
      let log = "";
      try { log = hasHead(cwd) ? git(cwd, ["log", "-5", "--oneline"]) : "(no commits yet)"; } catch {}
      LOG(pi, "commands-harness", "commit", { files: c.status.split("\n").length });
      pi.sendUserMessage([
        "Commit the current changes:",
        "1. Stage only the files that belong to this change, by name (no `git add -A` / `git add .`); leave unrelated " +
        "files alone and mention them.",
        "2. Write a Conventional Commit message (`type(scope): summary`, <= 72 chars, a short body if it helps) in the " +
        "style of the recent log.",
        "3. Commit with `git commit -F - <<'EOF' ... EOF`. Never push, never --no-verify, never amend unless asked. If a " +
        "hook fails, fix the cause and commit again.",
        args?.trim() ? `Hint: ${args.trim()}` : "",
        fence("git status --short", c.status), fence("git diff --stat HEAD", c.stat),
        fence("git diff HEAD", capped(c.diff)), fence("git log -5 --oneline", log),
      ].filter(Boolean).join("\n\n"));
    },
  });

  pi.registerCommand("done-when", {
    description: "Check that must pass before the agent stops, e.g. /done-when npm test (off: remove it)",
    handler: async (args: string, ctx: any) => {
      const a = String(args ?? "").trim();
      if (!a) { ctx.ui?.notify?.(doneWhen ? `done-when: ${doneWhen}` : "done-when: not set (/done-when <cmd>)", "info"); return; }
      doneWhen = a === "off" ? null : a;
      pi.appendEntry("coding", { doneWhen });
      LOG(pi, "commands-harness", doneWhen ? "done-when-set" : "done-when-off", {});
      ctx.ui?.notify?.(doneWhen ? `done-when: \`${doneWhen}\` must pass before the agent stops (max ${ROUNDS} rounds per prompt)` : "done-when: off", "info");
    },
  });

  pi.on("agent_before_settle", async (event: any, ctx: any) => {
    if (!doneWhen || gaveUp) return;
    const cmd = doneWhen;
    const r = await new Promise<{ code: number; out: string }>((res) => {
      execFile("bash", ["-c", cmd], { cwd: ctx.cwd ?? process.cwd(), timeout: DONE_TIMEOUT * 1000, maxBuffer: 16 << 20 },
        (err: any, stdout, stderr) => res({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, out: `${stdout}${stderr}` }));
    });
    if (r.code === 0) { LOG(pi, "commands-harness", "done-when-pass", { rounds }); return; }
    if (rounds >= ROUNDS) {
      gaveUp = true;
      LOG(pi, "commands-harness", "done-when-gave-up", { rounds });
      try { ctx.ui?.notify?.(`done-when: \`${cmd}\` still fails after ${ROUNDS} rounds; over to you`, "warning"); } catch {}
      return;
    }
    rounds++;
    LOG(pi, "commands-harness", "done-when-fail", { round: rounds, code: r.code });
    const tail = r.out.trimEnd().split("\n").slice(-30).join("\n").slice(-3000);
    return {
      entries: [...(event.entries ?? []), { type: "custom_message", customType: "coding", display: true,
        content: `${HT(ctx)} done-when check failed (\`${cmd}\`, exit ${r.code}), round ${rounds} of ${ROUNDS}:\n${tail}\n` +
          `Fix the cause, then continue.` }],
      continue: true,
    };
  });

  pi.registerCommand("harness", {
    description: "What the harness did in this session: notes sent, shadow rules, judge verdicts, helpers, stubs, resent tool calls",
    handler: async (_args: string, ctx: any) => {
      try { ctx.ui?.notify?.(harnessSummary(ctx.sessionManager?.getEntries?.() ?? []), "info"); } catch {}
    },
  });

  pi.registerCommand("memory-init", {
    description: "Have the agent write a short project memory (.agent/memory.md): build/test commands, layout, gotchas",
    handler: async (_args: string, ctx: any) => {
      ensureAgentDir(ctx.cwd ?? process.cwd());
      LOG(pi, "commands-harness", "memory-init", {});
      pi.sendUserMessage(
        "Write the project memory file .agent/memory.md: at most 10 one-line facts that a future session needs and can't " +
        "get quickly from the code - the exact commands to build, test and run it, where the main code lives, and " +
        "non-obvious gotchas. Read the files that state this first (README, package.json / pyproject.toml / Makefile, CI " +
        "config); write only facts you checked. End each line with today's date. If the file exists, merge into it " +
        "instead of duplicating lines. It is loaded into every later session, so keep it short.");
    },
  });
}
