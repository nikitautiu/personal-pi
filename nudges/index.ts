// nudges: short "[harness:xxxx]" notes appended to the NEWEST tool result (keeps the prefix cache).
// 1) exploration checkpoint: N read-only calls in a row without an edit/write (Qwen Code's exploration budget)
// 2) already verified: the same passing check re-run with no edit since
// 3) git inspection streak: git status/diff/log/show x8 in a row (Qwen Code loop protection)
// Env: NUDGE_EXPLORE (12), NUDGE_GIT (8), NUDGES_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const EXPLORE = Number(process.env.NUDGE_EXPLORE ?? 12);
const GIT = Number(process.env.NUDGE_GIT ?? 8);
const READONLY_BASH = /^\s*(cat|head|tail|less|grep|rg|ag|find|fd|ls|tree|wc|file|stat|sed -n|awk|git (status|diff|log|show|grep|ls-files|blame))\b/;
const CHECK = /\b(pytest|run_tests|unittest|npm (run )?test|yarn test|pnpm test|cargo (test|check|build)|go (test|vet|build)|make( \w+)?|tsc|ruff|mypy|eslint|python3? -m (pytest|unittest|py_compile)|node --check|bash -n)\b/;
const FAILED = /\b(FAIL|FAILED|Error|Traceback|AssertionError|error:)\b/;

// [harness:xxxx] tag: stable per session, so ours can be told apart from "[harness" text inside tool output
// (harness-guard neutralises the latter). Same function in every extension (no shared module).
const HT = (ctx: any): string => {
  const id = String(ctx?.sessionManager?.getSessionId?.() ?? "x"); let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return `[harness:${(h >>> 0).toString(36).slice(-4)}]`;
};

// harness-log: one session entry per firing (pi.appendEntry: saved in the session file, never sent to the model).
const LOG = (pi: any, ext: string, kind: string, data: Record<string, unknown> = {}) => {
  try { pi.appendEntry("harness-log", { ext, kind, ...data, at: new Date().toISOString() }); } catch {}
};

export default function (pi: ExtensionAPI) {
  if (process.env.NUDGES_DISABLE === "1") return;
  let readOnly = 0, explored = false, gitStreak = 0, edits = 0;
  const passed = new Map<string, number>(); // check command -> edit counter when it passed
  pi.on("session_start", async () => { readOnly = 0; explored = false; gitStreak = 0; edits = 0; passed.clear(); });
  pi.on("tool_result", async (event: any, ctx: any) => {
    const t = event.toolName, cmd = String(event.input?.command ?? "").trim();
    const notes: string[] = [];
    if (t === "edit" || t === "write") { edits++; readOnly = 0; explored = false; gitStreak = 0; return; }
    const isRead = t === "read" || t === "grep" || t === "find" || t === "ls" || (t === "bash" && READONLY_BASH.test(cmd));
    if (isRead) {
      readOnly++;
      if (readOnly >= EXPLORE && !explored) {
        explored = true;
        notes.push(`${HT(ctx)} ${readOnly} read-only calls without an edit. State your current hypothesis and the one ` +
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
