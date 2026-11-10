// nudges-harness/rules: the table. A rule looks at an event and returns the values for its note, or null:
//   on(call, hist)   every tool result (and the run's history)          [Claude Code hook: PostToolUse]
//   end(run)         the run is about to end: the final answer          [Stop]
//   brief(d)         a delegate call is about to go out                 [PreToolUse]
// A value named `evidence` is what a judge gets to look at (config: "judge"); the rest fills the note's text.
// Rules keep their own counters; makeRules() is called again at every run start, so all of them count per run.
// Texts, modes, caps and judges: config/nudges.json. Where each comes from:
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
//   unchecked-edit    the run ends with files edited after its last passing check (Claude Code's Stop hooks; the
//                     benchmark's deploy task: a rewritten script reported as a success). .agent/ files don't count.
//   ungrounded-claim  the run read sources and its answer has specifics: a judge looks for claims no tool result
//                     supports (the Zazu answer: a voice actor added from memory next to a page naming another)
//   unsourced-answer  the same check for an answer given from memory, with no source read in the run (seen: two
//                     confident explanations of a stuck spinner that the model had no way to know)
//   brief-check       a judge compares a helper's brief with the user's words and with what is established
//                     (seen: obelisks briefed as ostriches; a guess briefed as fact and reported back as consensus)
// Env: NUDGE_EXPLORE_TURNS (6), NUDGE_GIT (8).
import type { Call } from "./history.ts";

export type Values = Record<string, unknown>;
export interface RunEnd { answer: string; user: string; seen?: string }   // seen: everything the session was shown
export interface Brief { agent: string; brief: string; user: string }
export interface Rule {
  id: string;
  on?(c: Call, hist: Call[]): Values | null;
  end?(run: RunEnd): Values | null;
  brief?(d: Brief): Values | null;
}

const EXPLORE = Number(process.env.NUDGE_EXPLORE_TURNS ?? 6);
const GIT = Number(process.env.NUDGE_GIT ?? 8);
const CHECK = /\b(pytest|run_tests|unittest|npm (run )?test|yarn test|pnpm test|cargo (test|check|build)|go (test|vet|build)|make( \w+)?|tsc|ruff|mypy|eslint|python3? -m (pytest|unittest|py_compile)|node --check|bash -n)\b/;
const FAILED = /\b(FAIL|FAILED|Error|Traceback|AssertionError|error:)\b/;
const NO_TESTS = /\bno tests ran\b|\bcollected 0 items\b|\brunning 0 tests\b|\bRan 0 tests\b|\b0 passed\b|\bno tests to run\b|\bno test files\b|\bNo tests found\b/i;
const LOOKUP = new Set(["read", "grep", "find", "ls", "web_search", "fetch_content", "get_search_content"]);
const SOURCE = new Set(["read", "web_search", "fetch_content", "get_search_content"]);
const SPECIFIC = /\d|[A-Z][a-z]+ [A-Z][a-z]+/;      // a number, or something shaped like a name
// Verbatim pre-check (before the grounding judge): the numbers and names of an answer that appear as plain strings
// in what the session has seen need no judgement about where they came from; the ones that don't are what the
// judge should look at first. It cannot tell a right token in a wrong relation (Seth Rogen was on the page, as
// Pumbaa), so "all found" is not "all supported": config decides whether that skips the judge (judge.precheck).
const LEAD = new Set(["The", "A", "An", "In", "On", "At", "For", "From", "This", "That", "These", "It", "Its", "No", "Yes", "But", "And", "Or", "So", "If", "As", "By", "To", "Of", "With", "Not", "Now", "Then", "Here", "There", "Both", "Only", "Also", "Why", "What", "How", "When", "Where", "Who", "Which", "I", "You", "We", "They", "He", "She", "Is", "Are", "Was", "Were", "Use", "Try", "See", "Note", "Check", "Source", "Sources"]);
const flat = (t: string) => t.replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(/[*_`]/g, "").replace(/[’‘]/g, "'").replace(/\s+/g, " ").toLowerCase();
/** Numbers and capitalised multi-word names of an answer, in order, each once. URLs and list numbering are left out. */
export function specifics(answer: string): string[] {
  const text = answer.replace(/https?:\/\/\S+/g, " ").replace(/^\s*(#+|\d+[.)])\s/gm, "").replace(/[*_`]/g, "")
    .replace(/\b(\d{4})-\d{2}-(\d{2})\b/g, "$1 $2");   // an ISO date: year and day (its source may spell the month)
  const out = new Set<string>();
  // numbers one by one (a date or "9/17/48" is its parts; a decimal or a version stays whole), names as 2+ capitalised words
  for (const m of text.matchAll(/\d+(?:[.,]\d+)*|[A-Z][\w-]*(?:['’]s)?(?: [A-Z][\w-]*(?:['’]s)?)+/g)) {
    let item = m[0];
    if (/^\d/.test(item)) item = item.replace(/,(?=\d{3}(?!\d))/g, "").replace(/^0+(?=\d)/, "");
    else {
      const words = item.replace(/['’]s\b/g, "").split(" ");
      while (words.length && LEAD.has(words[0])) words.shift();
      if (words.length < 2) continue;
      item = words.join(" ");
    }
    out.add(item);
  }
  return [...out];
}
/** The specifics of `answer` that are nowhere in `seen` (tool results, user messages, helper reports). */
export function notSeen(answer: string, seen: string): string[] {
  const hay = flat(seen);
  return specifics(answer).filter((item) => {
    const needle = flat(item);
    if (!/^\d/.test(needle)) return !hay.includes(needle);
    for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
      let j = i - 1;
      while (hay[j] === "0") j--;                                                    // 9 is in "09"
      if (!/\d/.test(hay[j] ?? "") && !/\d/.test(hay[i + needle.length] ?? "")) return false;   // 35 is not in 335
    }
    return true;
  });
}
const quote = (t: string, max: number) => `"""\n${t.length > max ? `${t.slice(0, max)}\n[shortened here by the harness: the text continues]` : t}\n"""`;
// what the grounding judge gets; `missing` (only when the caller passed what the session has seen) drives the pre-check
const grounding = (run: RunEnd): Values =>
  ({ evidence: `The final answer:\n${quote(run.answer, 8000)}`, ...(run.seen === undefined ? {} : { missing: notSeen(run.answer, run.seen) }) });
const pattern = (hist: Call[], n: number) => hist.slice(-n).map((x) => `- ${x.short}`).join("\n");
// A lookup: a read/search tool, or a bash command that only lists, searches or prints files. pi has no grep/find/ls
// tool active and tells the model to use bash for them, so a third of all bash calls are lookups (2026-11-10).
const BASH_LOOKUP = /^(cd [^;&|]+(&&|;)\s*)?(rg|grep|egrep|ls|find|cat|head|tail|wc|tree|stat)\b/;
const isLookup = (c: Call) => LOOKUP.has(c.tool) ||
  (c.tool === "bash" && BASH_LOOKUP.test(c.cmd) && !/(^|[^0-9&])>{1,2}\s*[^&\s]/.test(c.cmd.replace(/2>\s*\/dev\/null|2>&1/g, "")));
const isEdit = (c: Call) => c.tool === "edit" || c.tool === "write";
const gitInspect = (c: Call) => c.tool === "bash" && /^git (status|diff|log|show)\b/.test(c.cmd);
const isCheck = (c: Call) => c.tool === "bash" && CHECK.test(c.cmd);

export function makeRules(): Rule[] {
  let quiet = 0, noted = false;                       // checkpoint
  let gitStreak = 0;                                  // git-streak
  let edits = 0; const passed = new Map<string, number>();   // verified: check command -> edit count when it passed
  const cycles = new Set<string>();                   // cycle: patterns already reported
  const turns: { n: number; lookup: boolean }[] = []; // batch: calls per turn
  let lastPass = ""; const editedSince = new Set<string>();  // unchecked-edit
  let sources = 0;                                    // ungrounded-claim: results that carry facts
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
        return { len, n: 3 * len, evidence: `The same ${len} calls, three times over:\n${pattern(hist, 3 * len)}` };
      }
      return null;
    } },
    { id: "repeat", on(c, hist) {
      if (isEdit(c) || hist.at(-2)?.sig === c.sig) return null;
      const n = hist.filter((x) => x.sig === c.sig).length;
      return n === 4 ? { n, evidence: `This call for the ${n}th time with the same result:\n- ${c.short}\nRecent calls:\n${pattern(hist, 8)}` } : null;
    } },
    { id: "same-error", on(c, hist) {
      if (!c.errKey) return null;
      const same = hist.filter((x) => x.errKey === c.errKey);
      return same.length === 3 && new Set(same.map((x) => x.key)).size === 3
        ? { n: 3, error: c.error, evidence: `Three calls ending in the same error:\n${same.map((x) => `- ${x.short}`).join("\n")}` } : null;
    } },
    { id: "batch", on(c) {
      let fire = false;
      if (c.first) {
        // only on a further lookup: a note about lookups on a write's result comes too late (seen live 2026-11-10)
        fire = isLookup(c) && turns.length >= 3 && turns.slice(-3).every((t) => t.n === 1 && t.lookup);
        if (fire) turns.length = 0;
        turns.push({ n: 0, lookup: true });
      }
      const cur = turns.at(-1);
      if (cur) { cur.n++; cur.lookup &&= isLookup(c); }
      return fire ? { n: 3 } : null;
    } },
    { id: "unchecked-edit",
      on(c) {
        if (isEdit(c) && c.path && !/(^|\/)\.agent\//.test(c.path)) { if (lastPass) editedSince.add(c.path); return null; }
        if (isCheck(c) && !c.isError && !FAILED.test(c.out) && !NO_TESTS.test(c.out)) { lastPass = c.cmd.replace(/\s+/g, " "); editedSince.clear(); }
        return null;
      },
      end: () => (lastPass && editedSince.size ? { files: [...editedSince].slice(0, 3).join(", "), cmd: lastPass.slice(0, 80) } : null),
    },
    { id: "ungrounded-claim",
      on(c) { if (SOURCE.has(c.tool) && !c.isError) sources++; return null; },
      end: (run) => (sources > 0 && SPECIFIC.test(run.answer) ? grounding(run) : null),
    },
    // the same question for an answer given without reading anything in this run (the judge still sees what
    // earlier runs read): its own id, so it can stay in shadow until its flag rate on ordinary chat is known
    { id: "unsourced-answer",
      end: (run) => (sources === 0 && SPECIFIC.test(run.answer) ? grounding(run) : null),
    },
    { id: "brief-check",
      brief: (d) => ({ evidence: `The user's message:\n${quote(d.user, 1200)}\nThe brief for the ${d.agent} helper:\n${quote(d.brief, 2000)}` }),
    },
  ];
}
