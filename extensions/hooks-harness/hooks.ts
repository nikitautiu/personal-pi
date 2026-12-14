// hooks-harness/hooks: the table. A hook is a predicate on one trigger plus the text the model gets when it fires:
//   on(call, hist)      every tool result (and the run's history)          [Claude Code hook: PostToolUse]
//   end(run)            the run is about to end: the final answer          [Stop]
//   brief(d)            a delegate call is about to go out                 [PreToolUse]
//   submit(answer, run) the user's message, as a submit-time call judged it [UserPromptSubmit]; `from` names the call
// verify = a side call (calls.ts) that looks at the hook's `evidence` after the predicate fired: gate = the note
// goes out only when the call confirms it; otherwise the verdict is only logged next to the mechanical decision.
// text(values) writes the note from the predicate's values and the call's structured answer, so it can say what to
// fix; it falls back to a general sentence when the call gave no detail. did(run) = what the model then did, for
// hooks that predict (logged at the run's end as `did {hook, said, did}`).
// Only the mode of each hook lives in config/hooks.json (note / shadow / off / retract); everything else is here.
// text() gets `retracted: true` in its values when the answer was withdrawn first, to word the note for that.
// Hooks keep their own counters; makeHooks() is called again at every run start, so all of them count per run.
// Where each comes from:
//   checkpoint  N turns without an edit/write (Qwen Code's exploration budget). Turns, not calls. Bash never resets
//               it: guessing which commands modify counted curl/grep pipelines as edits (a 168-call loop, no note).
//               Off in helpers whose card has neither write nor edit (scouts got it in 25 of 29 runs, 2026-11-29).
//   delegate-reads  N distinct files/pages read in the main context with no helper this run: hand the next chunk to
//               a scout. Deterministic (no call); the submit hint missed 128 of 139 messages (0edbfe60, 2026-12-14).
//   plan-first   the first edit/write of a run that read several files but wrote no `.agent/plan-*.md`: write the
//               steps and done-when first, or say it is one step. Deterministic; the AGENTS.md rule alone was skipped.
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
//   suggest-delegate  submit-check says the work is reading across files or pages: recommend a helper (after the JoJo
//                     session: the router said scout, the model researched page by page in the main context)
//   suggest-skill     submit-check names skills whose description fits; not when the delegate hint went out (the
//                     helper has its own skills)
//   lookup-first      submit-check says the message asks for a specific fact (a name, number, date, something
//                     recent): look it up before answering (seen: "2019=Beyoncé" from memory, no tool call)
//   unsure-reading    submit-check sees a probable typo and is not sure what was meant: name the word, don't guess
//   lookup-skipped    lookup-first was said and the run looked nothing up: one continuation, no judge call
//   grounding-recheck the answer given after a grounding note is judged again (shadow: for the log)
//   unverified-label  the answer labels a claim as unverified or from memory: one push to look it up first
//   brief-check       a judge compares a helper's brief with the user's words and with what is established
//                     (seen: obelisks briefed as ostriches; a guess briefed as fact and reported back as consensus)
// Env: NUDGE_EXPLORE_TURNS (6), NUDGE_GIT (8).
import type { Call } from "./history.ts";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const READS_BEFORE_DELEGATE = 5;   // distinct files/pages read in the main context before the delegation note
const READS_BEFORE_PLAN = 3;       // ... before a plan note on the first edit/write

/** A plan file the model wrote itself in this session (AGENTS.md says one per task: an older file is another task). */
function hasPlanFile(cwd: string, since: number): boolean {
	if (!cwd) return false;
	try {
		return readdirSync(join(cwd, ".agent")).some((f) => /^plan-.+\.md$/.test(f) && statSync(join(cwd, ".agent", f)).mtimeMs >= since);
	} catch {
		return false;
	}
}

export type Values = Record<string, unknown>;
export interface RunEnd { answer: string; user: string; seen?: string }   // seen: everything the session was shown
export interface Brief { agent: string; brief: string; user: string }
export interface SkillInfo { name: string; description: string; filePath: string }
/** What the engine knows about the run; hooks read it across triggers (what a submit hook said, what was loaded). */
export interface Run {
  main: boolean;                      // not a spawned helper
  canWrite: boolean;                  // false: a helper whose card has neither write nor edit (scout)
  planMode: boolean;
  skills: SkillInfo[];                // advertised in this session
  loaded: Set<string>;                // skills read so far in the session
  spawns: Set<string>;                // helpers started in this run
  cwd: string;                        // the session's working directory (plan files are looked up there)
  since: number;                      // session start (ms): an older `.agent/plan-*.md` belongs to another task
  said: Record<string, unknown>;      // per submit hook: what it said for this run
  noted: Set<string>;                 // hooks whose note the model got in this run
}
export interface Hook {
  id: string;
  cap?: number;                       // notes per run (default 2); after that the hook is only logged
  from?: string;                      // submit hooks: the call whose answer they read
  after?: string;                     // no note when that hook's note went out in this run (logged as "yielded")
  verify?: { call: string; gate: boolean };
  on?(c: Call, hist: Call[]): Values | null;
  end?(run: RunEnd): Values | null;
  brief?(d: Brief): Values | null;
  submit?(answer: any, run: Run): { said: unknown; values: Values | null };
  did?(run: Run): string;
  text(v: Values, run: Run): string;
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
// Pumbaa), so "all found" is not "all supported": the judge still runs (sessionstats "Verbatim pre-check" counts
// what skipping it would save and lose).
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
  ({ evidence: `The final answer:\n${quote(run.answer, 8000)}`, ...(run.seen === undefined ? {} : { missing: notSeen(run.answer, run.seen),
    // a claim whose every name and number the session has shown (and that has some): "unsupported" can't be right for it
    shown: (claim: string) => specifics(claim).length > 0 && notSeen(claim, run.seen!).length === 0 }) });
const pattern = (hist: Call[], n: number) => hist.slice(-n).map((x) => `- ${x.short}`).join("\n");
// A lookup: a read/search tool, or a bash command that only lists, searches or prints files. pi has no grep/find/ls
// tool active and tells the model to use bash for them, so a third of all bash calls are lookups (2026-11-10).
const BASH_LOOKUP = /^(cd [^;&|]+(&&|;)\s*)?(rg|grep|egrep|ls|find|cat|head|tail|wc|tree|stat)\b/;
const isLookup = (c: Call) => LOOKUP.has(c.tool) ||
  (c.tool === "bash" && BASH_LOOKUP.test(c.cmd) && !/(^|[^0-9&])>{1,2}\s*[^&\s]/.test(c.cmd.replace(/2>\s*\/dev\/null|2>&1/g, "")));
const isEdit = (c: Call) => c.tool === "edit" || c.tool === "write";
const gitInspect = (c: Call) => c.tool === "bash" && /^git (status|diff|log|show)\b/.test(c.cmd);
const isCheck = (c: Call) => c.tool === "bash" && CHECK.test(c.cmd);

const list = (v: unknown, max = 3) => (Array.isArray(v) ? v : []).map((x) => String(x).replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, max);
// What to do with a claim nothing in the session shows. No "or mark it as unverified": that exit was taken for
// facts one search away, and the label then stood next to a wrong fact (2026-11-10, 2 of 5 corrections).
const UNSOURCED = "Leave them out unless the question needs them; if it does, look them up or say you don't know.";
/** The grounding note: what has no source, what a source contradicts; the call's plain reason or a general line otherwise. */
function groundingText(v: Values, where: string): string {
  const claims = Array.isArray(v.claims) ? (v.claims as any[]) : [];
  const of = (kind: string) => list(claims.filter((c) => c?.kind === kind).map((c) => c?.text)).join("; ");
  const missing = of("unsupported"), wrong = of("contradicted");
  const parts = [];
  if (wrong) parts.push(`a tool result in this session says otherwise for: ${wrong}. Correct it.`);
  if (missing) parts.push(`${where}: ${missing}. ${UNSOURCED}`);
  if (!parts.length && v.reason) parts.push(`${where}: ${v.reason}. ${UNSOURCED}`);
  if (!parts.length) parts.push(`parts of your answer have no source in this session. ${UNSOURCED}`);
  return parts.join(" ");
}
const DELEGATE_TEXT: Record<string, string> = {
  scout: "Router: this looks like reading across several pages or files. Strongly consider delegate with a scout, so " +
    "the reading stays out of your context; lookups that look like 1-2 calls often grow.",
  answer: "Router: this looks like one question about named files. Strongly consider delegate with an answer agent, " +
    "so the files stay out of your context.",
};
const STUCK = { call: "stuck-check", gate: false }, GROUNDING = { call: "grounding-check", gate: true };

export function makeHooks(run: Run): Hook[] {
  let quiet = 0, noted = false;                       // checkpoint
  const readSeen = new Set<string>();                // delegate-reads / plan-first: distinct files and pages this run
  let delegateNoted = false, planNoted = false;      // delegate-reads / plan-first: once per run
  let gitStreak = 0;                                  // git-streak
  let edits = 0; const passed = new Map<string, number>();   // verified: check command -> edit count when it passed
  const cycles = new Set<string>();                   // cycle: patterns already reported
  const turns: { n: number; lookup: boolean }[] = []; // batch: calls per turn
  let lastPass = ""; const editedSince = new Set<string>();  // unchecked-edit
  let sources = 0;                                    // ungrounded-claim: results that carry facts
  let skipped = false;                                // lookup-skipped fired for this answer
  let looked = 0;                                     // lookup-skipped: lookups of any kind, and helpers started
  return [
    { id: "checkpoint", on(c) {
      if (isEdit(c)) { quiet = 0; noted = false; return null; }
      if (!run.canWrite) return null;                   // "write it down" can't be followed by a read-only helper
      if (c.first) quiet++;
      if (quiet < EXPLORE || noted) return null;
      noted = true;
      return { n: quiet };
    }, text: (v, r) => `${v.n} turns of reading with nothing written down. Put what you have established so far in your plan or a notes file under \`.agent/tmp/\` (facts with their source, what is ruled out), then continue.` +
      (r.main ? " If the rest is more reading across files or pages, delegate it to a scout with what you found and ruled out." : "") },
    // deterministic, no call: the submit hint fired on 11 of 139 messages in 0edbfe60, so reading volume counts.
    { id: "delegate-reads", cap: 1, on(c) {
      if (!run.main) return null;
      if (c.tool === "delegate") { readSeen.clear(); return null; }
      if (c.tool === "read" && c.path) readSeen.add(c.path);
      else if ((c.tool === "fetch_content" || c.tool === "get_search_content") && c.key) readSeen.add(c.key);
      if (delegateNoted || readSeen.size < READS_BEFORE_DELEGATE || run.spawns.size > 0) return null;
      delegateNoted = true;
      return { n: readSeen.size };
    }, text: (v) => `${v.n} distinct files or pages read in the main context and no helper. If the rest is still reading across them, hand it to a scout with the goal, what is ruled out, where to look and the done-when, and keep only its report; a known target (1-3 calls) you finish yourself.` },
    { id: "plan-first", cap: 1, on(c) {
      if (!run.main || !run.canWrite || planNoted) return null;
      if (c.tool !== "edit" && c.tool !== "write") return null;
      if (readSeen.size < READS_BEFORE_PLAN || hasPlanFile(run.cwd, run.since)) return null;
      planNoted = true;
      return { n: readSeen.size, path: c.path };
    }, text: (v) => `${v.n} files read and no \`.agent/plan-*.md\` for this task yet. If this change is more than one step, write 3-6 \`- [ ]\` steps and a done-when first (the harness ticks them from \`[DONE:n]\`); if \`${v.path}\` is the whole change, ignore this and say so.` },
    { id: "git-streak", on(c) {
      if (gitInspect(c)) return ++gitStreak === GIT ? { n: gitStreak } : null;
      if (c.tool === "bash" || isEdit(c)) gitStreak = 0;
      return null;
    }, text: (v) => `${v.n} git inspection calls in a row; their output won't change until you edit. Use what you have.` },
    { id: "no-tests", cap: 10, on: (c) => (isCheck(c) && NO_TESTS.test(c.out) ? {} : null),
      text: () => "no tests ran (the selector matched nothing): this is not a pass. Check the test path or filter." },
    { id: "verified", on(c) {
      if (isEdit(c) || (c.tool === "bash" && !isCheck(c) && !gitInspect(c))) { edits++; return null; }
      if (!isCheck(c)) return null;
      const ok = !c.isError && !FAILED.test(c.out) && !NO_TESTS.test(c.out);
      const key = c.cmd.replace(/\s+/g, " ");
      const again = ok && passed.get(key) === edits;
      if (ok) passed.set(key, edits); else passed.delete(key);
      return again ? {} : null;
    }, text: () => "this check already passed and nothing was edited since. It is verified; report now." },
    { id: "cycle", verify: STUCK, on(_c, hist) {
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
    }, text: (v) => `your last ${v.n} calls are the same ${v.len} calls three times over, with the same results. Another round won't change them: act on what you have, or take a different step.` },
    { id: "repeat", verify: STUCK, on(c, hist) {
      if (isEdit(c) || hist.at(-2)?.sig === c.sig) return null;
      const n = hist.filter((x) => x.sig === c.sig).length;
      return n === 4 ? { n, evidence: `This call for the ${n}th time with the same result:\n- ${c.short}\nRecent calls:\n${pattern(hist, 8)}` } : null;
    }, text: (v) => `you made this exact call ${v.n} times in this task and the result has not changed. Use the result you have.` },
    { id: "same-error", verify: STUCK, on(c, hist) {
      if (!c.errKey) return null;
      const same = hist.filter((x) => x.errKey === c.errKey);
      return same.length === 3 && new Set(same.map((x) => x.key)).size === 3
        ? { n: 3, error: c.error, evidence: `Three calls ending in the same error:\n${same.map((x) => `- ${x.short}`).join("\n")}` } : null;
    }, text: (v) => `${v.n} different calls ended in the same error: "${v.error}". Rewording the command won't change it: deal with what the error says, or tell the user what blocks you.` },
    { id: "batch", cap: 1, on(c) {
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
    }, text: (v) => `${v.n} turns in a row with one lookup each. Lookups that don't depend on each other go in the same turn.` },
    { id: "unchecked-edit", cap: 1,
      on(c) {
        if (isEdit(c) && c.path && !/(^|\/)\.agent\//.test(c.path)) { if (lastPass) editedSince.add(c.path); return null; }
        if (isCheck(c) && !c.isError && !FAILED.test(c.out) && !NO_TESTS.test(c.out)) { lastPass = c.cmd.replace(/\s+/g, " "); editedSince.clear(); }
        return null;
      },
      end: () => (lastPass && editedSince.size ? { files: [...editedSince].slice(0, 3).join(", "), cmd: lastPass.slice(0, 80) } : null),
      text: (v) => `you edited ${v.files} after your last passing check (\`${v.cmd}\`). Run it again, or say in your answer that the change is unchecked.`,
    },
    // submit hooks, in this order: the delegate hint first (the skill hint yields to it)
    { id: "suggest-delegate", from: "submit-check",
      submit(a, r) {
        const said = ["scout", "answer", "none"].includes(String(a?.delegate)) ? String(a.delegate) : `invalid:${a?.delegate}`;
        return { said, values: said in DELEGATE_TEXT && !r.planMode ? { kind: said } : null };   // spawning is blocked in plan mode
      },
      did: (r) => [...r.spawns].join(",") || "none",
      text: (v) => DELEGATE_TEXT[String(v.kind)] },
    { id: "suggest-skill", from: "submit-check", after: "suggest-delegate",
      submit(a, r) {
        const names = list(a?.skills ?? (a?.skill && a.skill !== "none" ? [a.skill] : []), 2);
        const open = r.skills.filter((s) => names.includes(s.name) && !r.loaded.has(s.name));
        return { said: open.map((s) => s.name), values: open.length ? { skills: open } : null };
      },
      did(r) {
        // a failed or answered-without-values call leaves a string ("error", "none") here, not the skill list
        const said = Array.isArray(r.said["suggest-skill"]) ? r.said["suggest-skill"] as string[] : [];
        if (!said.length) return "none";
        return said.some((n) => r.loaded.has(n)) ? "followed" : r.noted.has("suggest-delegate") || r.spawns.size ? "delegated" : "missed";
      },
      text(v) {
        const sk = v.skills as SkillInfo[];
        return sk.length === 1 ? `The skill "${sk[0].name}" likely applies to this request: read ${sk[0].filePath} before acting.`
          : `These skills likely apply to this request: read ${sk.map((s) => s.filePath).join(" and ")} before acting.`;
      } },
    { id: "lookup-first", from: "submit-check",
      submit(a) {
        // the call's own wording of the fact, unless it saw a typo: then its wording carries its guess (seen: "Kion
        // king" asked, "who voices Zazu in The Lion Guard" in the hint), and the hint stays general
        const what = a?.lookup?.needed && !String(a?.reading?.typo ?? "").trim() ? String(a.lookup.what ?? "").replace(/\s+/g, " ").trim().slice(0, 100) : "";
        return { said: a?.lookup?.needed ? what || "yes" : "no", values: a?.lookup?.needed ? { what } : null };
      },
      did: () => (looked > 0 ? "looked" : "none"),
      text: (v) => `Look up ${v.what ? `"${v.what}"` : "what this asks for"} before answering (search, read or run something): your memory is not a source for it. If it can't be found, say so.` },
    // a word submit-check takes for a typo but can't resolve. It recovers easy typos (12 of 12) and so does the model;
    // on the hard ones seen ("Kion king", "obslisks") its guess was wrong but it said it was unsure, 4 of 4: that
    // is the signal. The note names the word, never the guess (the guess is the nearest-known-thing error itself).
    { id: "unsure-reading", from: "submit-check",
      submit(a) {
        const typo = String(a?.reading?.typo ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
        const unsure = !!typo && a?.reading?.sure === false;
        return { said: !typo ? "none" : unsure ? `unsure: ${typo}` : `sure: ${typo}`, values: unsure ? { typo } : null };
      },
      text: (v) => `"${v.typo}" in the user's message may be a typo, and what it stands for is not certain. Don't swap in the nearest thing you know: say how you read it in one clause, search with the user's spelling too, and ask if two readings would lead to different work.` },
    { id: "lookup-skipped", cap: 1,
      on(c) { if ((isLookup(c) && !c.isError) || c.tool === "delegate" || c.tool === "interactive_shell") looked++; return null; },
      end() {
        const said = run.said["lookup-first"];
        if (!said || said === "no" || looked > 0) return null;
        skipped = true;
        return { what: said === "yes" ? "" : String(said) };
      },
      text: (v) => v.retracted
        ? `you were about to answer without looking anything up${v.what ? ` ("${v.what}")` : ""}. Look it up now (search, read or run something), then give your answer; if it can't be found, say so.`
        : `you answered without looking anything up${v.what ? ` ("${v.what}")` : ""}. Check it now (search, read or run something), or mark it in your answer as "(from memory, unverified)".` },
    // a label instead of a lookup (seen: one search for the 1994 film, then "2019: Billy Eichner (from memory,
    // unverified)", which was wrong and one more search away). Once per run; not on top of another run-end note.
    { id: "unverified-label", cap: 1,
      end(r) {
        if (skipped || run.noted.has("ungrounded-claim") || run.noted.has("unsourced-answer")) return null;
        // not inside code or an identifier (seen 2026-11-13: an answer listing the hook `unverified-label` got the note):
        // matched on a copy with code blanked out (same length), quoted from the answer itself
        const m = /[^.\n]*(?<![\w-])(from memory|unverified|not verified|could ?n[o']t verify|unconfirmed)(?![\w-])[^.\n]*/i
          .exec(r.answer.replace(/```[\s\S]*?```|`[^`\n]*`/g, (c) => c.replace(/[^\n]/g, "_")));
        if (m) m[0] = r.answer.slice(m.index, m.index + m[0].length);
        return m ? { claim: m[0].replace(/[*_`]/g, "").replace(/\s+/g, " ").trim().slice(0, 160) } : null;
      },
      text: (v) => `you marked this as unverified: "${v.claim}". If you have not searched for it yet, do that now (one search or read) and answer from what you find; if you did and found nothing, keep the label.` },
    // the answer that follows a grounding note of this run, judged again (seen: the correction kept the wrong name
    // as a "newer dub", or only relabelled it). Shadow = how often that happens, for the log; note = a second push.
    // Listed before the two hooks it follows: in the pass that sends their note it has not seen that note yet.
    { id: "grounding-recheck", cap: 1, verify: GROUNDING,
      end: (r) => ((run.noted.has("ungrounded-claim") || run.noted.has("unsourced-answer")) && SPECIFIC.test(r.answer) ? grounding(r) : null),
      text: (v) => groundingText(v, "still no tool result in this session supports"),
    },
    { id: "ungrounded-claim", cap: 1, verify: GROUNDING,
      on(c) { if (SOURCE.has(c.tool) && !c.isError) sources++; return null; },
      end: (r) => (sources > 0 && SPECIFIC.test(r.answer) ? grounding(r) : null),
      text: (v) => groundingText(v, "no tool result in this session supports"),
    },
    // the same question for an answer given without reading anything in this run (the judge still sees what
    // earlier runs read): its own id, so it can stay in shadow until its flag rate on ordinary chat is known
    // (not when lookup-skipped just fired for this answer: that note already says it)
    { id: "unsourced-answer", cap: 1, verify: GROUNDING,
      end: (r) => (sources === 0 && !skipped && SPECIFIC.test(r.answer) ? grounding(r) : null),
      text: (v) => groundingText(v, "nothing read in this session supports"),
    },
    { id: "brief-check", cap: 1, verify: { call: "brief-check", gate: true },
      text(v) {
        const s = v.subject as any, guesses = list(v.guesses, 2);
        const parts = [];
        if (s?.brief && s?.user && String(s.brief).toLowerCase() !== String(s.user).toLowerCase()) parts.push(`it is about "${s.brief}", but the user's message says "${s.user}": use the user's own words for the subject`);
        if (guesses.length) parts.push(`it states as known: ${guesses.join("; ")}: mark that as an unverified guess or leave it out`);
        if (!parts.length) return `before this brief goes out: ${v.reason}. Use the user's own words for the subject and mark guesses as unverified, then call delegate again.`;
        return `before this brief goes out: ${parts.join("; ")}. Then call delegate again.`;
      },
      brief: (d) => ({ evidence: `The user's message:\n${quote(d.user, 1200)}\nThe brief for the ${d.agent} helper:\n${quote(d.brief, 2000)}` }),
    },
  ];
}
