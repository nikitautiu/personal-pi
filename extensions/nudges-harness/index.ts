// nudges: short "[harness:xxxx]" notes appended to the NEWEST tool result (keeps the prefix cache).
// 1) checkpoint: N TURNS in a row without an edit/write tool call (Qwen Code's exploration budget). Turns, not calls:
//    pi runs a turn's tool calls in parallel. Bash never resets it: guessing which commands "modify" from the first
//    word (the old READONLY_BASH) counted curl/grep pipelines as edits, so the note never fired in a 168-call loop.
//    The note asks for the current step and continues: no "report now" (that read as an exit cue). In the main
//    session it also points at a scout for reading that spreads over files/pages (2026-11-09, JoJo post-mortem:
//    a web lookup grew page by page in the main context); spawned children can't spawn, so not there.
// 2) already verified: the same passing check re-run with no edit since. Here any bash that is neither a check nor
//    git inspection counts as a possible edit (sed -i, scripts): a false "verified" is worse than a missing one.
//    "No tests ran" output (empty selector) is never a pass.
// 3) git inspection streak: git status/diff/log/show x8 in a row (Qwen Code loop protection)
// Env: NUDGE_EXPLORE_TURNS (6), NUDGE_GIT (8), NUDGES_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CONTEXT_LOST, HT, LOG, disabled } from "../_lib/harness.ts";

const EXPLORE = Number(process.env.NUDGE_EXPLORE_TURNS ?? 6);
const GIT = Number(process.env.NUDGE_GIT ?? 8);
const CHECK = /\b(pytest|run_tests|unittest|npm (run )?test|yarn test|pnpm test|cargo (test|check|build)|go (test|vet|build)|make( \w+)?|tsc|ruff|mypy|eslint|python3? -m (pytest|unittest|py_compile)|node --check|bash -n)\b/;
const FAILED = /\b(FAIL|FAILED|Error|Traceback|AssertionError|error:)\b/;
const NO_TESTS = /\bno tests ran\b|\bcollected 0 items\b|\brunning 0 tests\b|\bRan 0 tests\b|\b0 passed\b|\bno tests to run\b|\bno test files\b|\bNo tests found\b/i;

export default function (pi: ExtensionAPI) {
  if (disabled("NUDGES")) return;
  const SPAWNED = process.env.PI_SPAWNED === "1";
  let quiet = 0, noted = false, gitStreak = 0, edits = 0, turn = 0, countedTurn = -1;
  const passed = new Map<string, number>(); // check command -> edit counter when it passed
  pi.on("session_start", async () => { quiet = 0; noted = false; gitStreak = 0; edits = 0; passed.clear(); });
  pi.on("turn_start", async () => { turn++; });
  // after a compaction re-reading is expected: the count starts over
  pi.events.on(CONTEXT_LOST, (d: any) => { if (d?.paths === "all") { quiet = 0; noted = false; gitStreak = 0; } });
  pi.on("tool_result", async (event: any, ctx: any) => {
    const t = event.toolName, cmd = String(event.input?.command ?? "").trim();
    const notes: string[] = [];
    const gitInspect = t === "bash" && /^\s*git (status|diff|log|show)\b/.test(cmd);
    if (t === "edit" || t === "write") { edits++; quiet = 0; noted = false; gitStreak = 0; countedTurn = turn; return; }
    if (t === "bash" && !CHECK.test(cmd) && !gitInspect) edits++;   // possible edit: only for "already verified"
    if (countedTurn !== turn) {
      countedTurn = turn;
      quiet++;
      if (quiet >= EXPLORE && !noted) {
        noted = true;
        notes.push(`${HT(ctx)} ${quiet} turns without an edit. In one line: your current step and its done-when; ` +
          `then continue.` + (SPAWNED ? "" : ` If the rest is more reading across files or pages, hand it to a scout ` +
          `with what you found and ruled out.`));
      }
    }
    if (gitInspect) {
      if (++gitStreak === GIT) notes.push(`${HT(ctx)} ${gitStreak} git inspection calls in a row; their output won't change until you edit. Use what you have.`);
    } else if (t === "bash") gitStreak = 0;
    if (t === "bash" && CHECK.test(cmd)) {
      const out = (event.content ?? []).map((c: any) => c.text ?? "").join("\n");
      const none = NO_TESTS.test(out);
      const ok = !event.isError && !FAILED.test(out) && !none;
      const key = cmd.replace(/\s+/g, " ");
      if (none) notes.push(`${HT(ctx)} no tests ran (the selector matched nothing): this is not a pass. Check the test path or filter.`);
      else if (ok && passed.get(key) === edits) {
        notes.push(`${HT(ctx)} this check already passed and nothing was edited since. It is verified; report now.`);
      }
      if (ok) passed.set(key, edits); else passed.delete(key);
    }
    if (!notes.length) return;
    LOG(pi, "nudges-harness", "note", { notes: notes.map((t: string) => t.slice(t.indexOf("]") + 2, t.indexOf("]") + 50)) });
    return { content: [...(event.content ?? []), { type: "text", text: notes.join("\n") }] };
  });
}
