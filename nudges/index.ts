// nudges: short "[harness:xxxx]" notes appended to the NEWEST tool result (keeps the prefix cache).
// 1) exploration checkpoint: N read-only TURNS in a row without an edit/write (Qwen Code's exploration budget).
//    Turns, not calls: pi runs a turn's tool calls in parallel and the rules encourage batching reads.
// 2) already verified: the same passing check re-run with no edit since
// 3) git inspection streak: git status/diff/log/show x8 in a row (Qwen Code loop protection)
// Any bash command that is neither read-only nor a check counts as an edit (sed -i, scripts, git stash ...).
// Env: NUDGE_EXPLORE_TURNS (6), NUDGE_GIT (8), NUDGES_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CONTEXT_LOST, HT, LOG } from "../_lib/harness.ts";

const EXPLORE = Number(process.env.NUDGE_EXPLORE_TURNS ?? 6);
const GIT = Number(process.env.NUDGE_GIT ?? 8);
const READONLY_BASH = /^\s*(cat|head|tail|less|grep|rg|ag|find|fd|ls|tree|wc|file|stat|sed -n|awk|git (status|diff|log|show|grep|ls-files|blame))\b/;
const CHECK = /\b(pytest|run_tests|unittest|npm (run )?test|yarn test|pnpm test|cargo (test|check|build)|go (test|vet|build)|make( \w+)?|tsc|ruff|mypy|eslint|python3? -m (pytest|unittest|py_compile)|node --check|bash -n)\b/;
const FAILED = /\b(FAIL|FAILED|Error|Traceback|AssertionError|error:)\b/;

export default function (pi: ExtensionAPI) {
  if (process.env.NUDGES_DISABLE === "1") return;
  let readOnly = 0, explored = false, gitStreak = 0, edits = 0, turn = 0, countedTurn = -1;
  const passed = new Map<string, number>(); // check command -> edit counter when it passed
  pi.on("session_start", async () => { readOnly = 0; explored = false; gitStreak = 0; edits = 0; passed.clear(); });
  pi.on("turn_start", async () => { turn++; });
  // after a compaction re-reading is expected: the exploration count starts over
  pi.events.on(CONTEXT_LOST, (d: any) => { if (d?.paths === "all") { readOnly = 0; explored = false; gitStreak = 0; } });
  pi.on("tool_result", async (event: any, ctx: any) => {
    const t = event.toolName, cmd = String(event.input?.command ?? "").trim();
    const notes: string[] = [];
    const isRead = t === "read" || t === "grep" || t === "find" || t === "ls" || (t === "bash" && READONLY_BASH.test(cmd));
    const modifies = t === "edit" || t === "write" || (t === "bash" && !isRead && !CHECK.test(cmd) && !/^\s*git (status|diff|log|show)\b/.test(cmd));
    if (modifies) { edits++; readOnly = 0; explored = false; gitStreak = 0; countedTurn = turn; return; }
    if (isRead && countedTurn !== turn) {
      countedTurn = turn;
      readOnly++;
      if (readOnly >= EXPLORE && !explored) {
        explored = true;
        notes.push(`${HT(ctx)} ${readOnly} read-only turns without an edit. State your current hypothesis and the one ` +
          `check that would confirm it - or, if you already know enough, act or report now.`);
      }
    }
    if (t === "bash" && /^\s*git (status|diff|log|show)\b/.test(cmd)) {
      if (++gitStreak === GIT) notes.push(`${HT(ctx)} ${gitStreak} git inspection calls in a row; their output won't change until you edit. Use what you have.`);
    } else if (t === "bash") gitStreak = 0;
    if (t === "bash" && CHECK.test(cmd)) {
      const out = (event.content ?? []).map((c: any) => c.text ?? "").join("\n");
      const ok = !event.isError && !FAILED.test(out);
      const key = cmd.replace(/\s+/g, " ");
      if (ok && passed.get(key) === edits) {
        notes.push(`${HT(ctx)} this check already passed and nothing was edited since. It is verified; report now.`);
      }
      if (ok) passed.set(key, edits); else passed.delete(key);
    }
    if (!notes.length) return;
    LOG(pi, "nudges", "note", { notes: notes.map((t: string) => t.slice(t.indexOf("]") + 2, t.indexOf("]") + 50)) });
    return { content: [...(event.content ?? []), { type: "text", text: notes.join("\n") }] };
  });
}
