// nudges-harness/rules: the table. A rule looks at the newest call (and the run's history) and returns the values
// for its note, or null. Rules keep their own counters; makeRules() is called again at every run start, so all of
// them count per run. Texts, modes and caps: config/nudges.json. Where each comes from:
//   checkpoint  N turns without an edit/write (Qwen Code's exploration budget). Turns, not calls. Bash never resets
//               it: guessing which commands modify counted curl/grep pipelines as edits (a 168-call loop, no note).
//   git-streak  git status/diff/log/show N times in a row (Qwen Code)
//   no-tests    a test command that ran nothing is not a pass
//   verified    the same passing check re-run with nothing edited since; here any bash that is neither a check nor
//               git inspection counts as a possible edit (a false "verified" is worse than a missing one)
//   cycle       the same 2-5 calls with the same results, three times over (Gemini CLI / Qwen Code / OpenHands
//               ping-pong). One call repeated is pi-death-loop-guard's case, not this one.
//   repeat      the same call + result 4 times in the run, not back to back (Qwen Code: same tool+args anywhere)
//   same-error  3 different calls end in the same error (OpenHands: same error repeated; the note quotes it)
//   batch       3 turns in a row with a single lookup each, and a 4th starts with one (ours: 18% of turns with
//               calls batch)
// Env: NUDGE_EXPLORE_TURNS (6), NUDGE_GIT (8).
import type { Call } from "./history.ts";

export interface Rule { id: string; on(c: Call, hist: Call[]): Record<string, unknown> | null }

const EXPLORE = Number(process.env.NUDGE_EXPLORE_TURNS ?? 6);
const GIT = Number(process.env.NUDGE_GIT ?? 8);
const CHECK = /\b(pytest|run_tests|unittest|npm (run )?test|yarn test|pnpm test|cargo (test|check|build)|go (test|vet|build)|make( \w+)?|tsc|ruff|mypy|eslint|python3? -m (pytest|unittest|py_compile)|node --check|bash -n)\b/;
const FAILED = /\b(FAIL|FAILED|Error|Traceback|AssertionError|error:)\b/;
const NO_TESTS = /\bno tests ran\b|\bcollected 0 items\b|\brunning 0 tests\b|\bRan 0 tests\b|\b0 passed\b|\bno tests to run\b|\bno test files\b|\bNo tests found\b/i;
const LOOKUP = new Set(["read", "grep", "find", "ls", "web_search", "fetch_content", "get_search_content"]);
const isEdit = (c: Call) => c.tool === "edit" || c.tool === "write";
const gitInspect = (c: Call) => c.tool === "bash" && /^git (status|diff|log|show)\b/.test(c.cmd);
const isCheck = (c: Call) => c.tool === "bash" && CHECK.test(c.cmd);

export function makeRules(): Rule[] {
  let quiet = 0, noted = false;                       // checkpoint
  let gitStreak = 0;                                  // git-streak
  let edits = 0; const passed = new Map<string, number>();   // verified: check command -> edit count when it passed
  const cycles = new Set<string>();                   // cycle: patterns already reported
  const turns: { n: number; lookup: boolean }[] = []; // batch: calls per turn
  return [
    { id: "checkpoint", on(c) {
      if (isEdit(c)) { quiet = 0; noted = false; return null; }
      if (c.first) quiet++;
      if (quiet < EXPLORE || noted) return null;
      noted = true;
      return { n: quiet };
    } },
    { id: "git-streak", on(c) {
      if (gitInspect(c)) return ++gitStreak === GIT ? { n: gitStreak } : null;
      if (c.tool === "bash" || isEdit(c)) gitStreak = 0;
      return null;
    } },
    { id: "no-tests", on: (c) => (isCheck(c) && NO_TESTS.test(c.out) ? {} : null) },
    { id: "verified", on(c) {
      if (isEdit(c) || (c.tool === "bash" && !isCheck(c) && !gitInspect(c))) { edits++; return null; }
      if (!isCheck(c)) return null;
      const ok = !c.isError && !FAILED.test(c.out) && !NO_TESTS.test(c.out);
      const key = c.cmd.replace(/\s+/g, " ");
      const again = ok && passed.get(key) === edits;
      if (ok) passed.set(key, edits); else passed.delete(key);
      return again ? {} : null;
    } },
    { id: "cycle", on(_c, hist) {
      for (let len = 2; len <= 5 && 3 * len <= hist.length; len++) {
        const tail = hist.slice(-3 * len).map((x) => x.sig);
        const block = tail.slice(0, len);
        if (new Set(block).size < 2 || !tail.every((s, i) => s === block[i % len])) continue;
        const id = [...block].sort().join();
        if (cycles.has(id)) return null;
        cycles.add(id);
        return { len, n: 3 * len };
      }
      return null;
    } },
    { id: "repeat", on(c, hist) {
      if (isEdit(c) || hist.at(-2)?.sig === c.sig) return null;
      const n = hist.filter((x) => x.sig === c.sig).length;
      return n === 4 ? { n } : null;
    } },
    { id: "same-error", on(c, hist) {
      if (!c.errKey) return null;
      const same = hist.filter((x) => x.errKey === c.errKey);
      return same.length === 3 && new Set(same.map((x) => x.key)).size === 3 ? { n: 3, error: c.error } : null;
    } },
    { id: "batch", on(c) {
      let fire = false;
      if (c.first) {
        // only on a further lookup: a note about lookups on a write's result comes too late (seen live 2026-11-10)
        fire = LOOKUP.has(c.tool) && turns.length >= 3 && turns.slice(-3).every((t) => t.n === 1 && t.lookup);
        if (fire) turns.length = 0;
        turns.push({ n: 0, lookup: true });
      }
      const cur = turns.at(-1);
      if (cur) { cur.n++; cur.lookup &&= LOOKUP.has(c.tool); }
      return fire ? { n: 3 } : null;
    } },
  ];
}
