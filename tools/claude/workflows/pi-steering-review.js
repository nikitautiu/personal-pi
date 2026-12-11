export const meta = {
  name: 'pi-steering-review',
  description: 'Re-evaluate the Claude Code steering brainstorm from 5 blind angles, merge scores, resolve contested items, write a tiered pi backlog',
  whenToUse: 'Re-run when more pi sessions exist: pass a new evidenceFile (and outFile); Normalize and lenses L2-L5 come from cache on resume.',
  phases: [
    { title: 'Normalize', detail: 'brainstorm + open backlog items -> one candidate list' },
    { title: 'Lenses', detail: '5 blind lenses score every candidate' },
    { title: 'Resolve', detail: 'resolver on contested/top items + completeness critic' },
    { title: 'Backlog', detail: 'tiered backlog document' },
  ],
}

// args: { piConfig, clone, plans, brainstorm, overview, dossier, backlog, evidenceFile, outFile }
const A = args
const PI = A.piConfig

const SETUP = `OUR SETUP (what any idea must fit):
- pi coding agent 1.5 driving a LOCAL Qwen3.8-27B via TabbyAPI on one RTX 3090 that all sessions share.
- 128K context window, compaction around 100K; spawned child agents get a 64K window and start cold (expensive locally).
- Prefix cache: requests must only APPEND; any change to the system prompt, tool list or earlier messages re-processes
  everything after it. Per-request dynamic system-prompt text is costly; notes appended to the newest tool result are cheap.
- Always-on context today: pi's system prompt (~1.7K tokens) + our rules file (~1.5K tokens) + tool schemas.
- What we already built: ${PI}/README.md (overview of every tweak and extension) and ${PI}/config/AGENTS.md (the rules the
  model sees); extension code under ${PI}/extensions/, skills under ${PI}/skills/.
- Small model: long prose gets ignored under pressure; short concrete cues, good tool design and well-timed reminders work
  better. Skills (loaded on demand) are preferred over always-on text.`

const PRIORS = `OUR PRIORS (build on them; don't re-propose what was rejected without a new reason):
- ${A.backlog}: every tweak so far with status (applied, proposed, dropped and why, user decisions).
- Earlier research in ${A.plans}/: harness-*.md, multi-agent-2026-11-04.md (subagent decisions), claude-prompt-distilled.md.
- User preferences: skills and short hints over harness code; deterministic guardrails only for loops, limits and safety;
  local subagents are expensive; no heuristic patches in vendored code (the user rejected pi-guard patches that guessed
  approval prefixes - they edit patterns themselves); context efficiency and prefix-cache stability first; experience over
  exhaustive testing; negligibly cheap things can simply be done without ceremony.`

const COST = `COST MODEL: a turn takes a few seconds; a cache break deep in a ~90K context is a cold re-read of tens of seconds; a
spawned child starts cold with a 64K window on the shared GPU; always-on text costs context and attention on every request.
Sum of always-on additions should stay small (~300 tokens as a guide, flexible when clearly earned).`

const TRANSFER = `TRANSFER CAVEAT: Claude is trained on Claude Code's exact tools and phrasing; our Qwen was not (its agent habits come
from Qwen Code, a Gemini CLI fork). Mechanisms that work regardless of training (tool output shape, limits, when a hint
appears) transfer better than wording conventions.`

const CANDIDATES = {
  type: 'object',
  properties: {
    candidates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'B<n> for brainstorm idea n, K-<backlog id> for a tweaks-backlog item' },
          title: { type: 'string' },
          mechanism: { type: 'string', description: 'one line: what it is and how it would work in pi' },
          form: { type: 'string', enum: ['skill', 'rule-line', 'harness-note', 'guardrail', 'tool-change', 'config', 'process', 'other'] },
          builds_on: { type: 'string', description: 'dossier finding titles it rests on (short), or backlog source' },
          overview_verdict: { type: 'string', enum: ['do', 'try', 'later', 'no', 'none'], description: 'verdict in the first overview, none if not judged there' },
        },
        required: ['id', 'title', 'mechanism', 'form', 'builds_on', 'overview_verdict'],
      },
    },
    merges: { type: 'array', items: { type: 'string' }, description: 'which ideas were merged into which id' },
  },
  required: ['candidates', 'merges'],
}

const LENS_OUT = {
  type: 'object',
  properties: {
    scores: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          value: { type: 'integer', minimum: 0, maximum: 3, description: '0 none/harmful, 1 marginal, 2 useful, 3 high - through THIS lens' },
          confidence: { type: 'string', enum: ['low', 'med', 'high'] },
          form: { type: 'string', description: 'best form through this lens' },
          always_on_tokens: { type: 'integer', description: 'tokens added to every request (0 for skills/hooks/config)' },
          blocker: { type: 'boolean', description: 'true only for a concrete reason it should not be done' },
          blocker_reason: { type: 'string' },
          note: { type: 'string', description: 'at most 25 words' },
        },
        required: ['id', 'value', 'confidence', 'form', 'always_on_tokens', 'blocker', 'blocker_reason', 'note'],
      },
    },
    new_candidates: {
      type: 'array', maxItems: 5,
      items: {
        type: 'object',
        properties: { title: { type: 'string' }, mechanism: { type: 'string' }, form: { type: 'string' }, why: { type: 'string' } },
        required: ['title', 'mechanism', 'form', 'why'],
      },
    },
    lens_summary: { type: 'string', description: 'see the lens instructions' },
  },
  required: ['scores', 'new_candidates', 'lens_summary'],
}

const RESOLVE_OUT = {
  type: 'object',
  properties: {
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          verdict: { type: 'string', enum: ['do', 'try', 'wait', 'no'] },
          form: { type: 'string' },
          reason: { type: 'string' },
          spot_check: { type: 'string', description: 'what you checked in the clone / pi-config and the result, or "not checked"' },
          promote_when: { type: 'string', description: 'for wait: the session signal that would promote it' },
        },
        required: ['id', 'verdict', 'form', 'reason', 'spot_check', 'promote_when'],
      },
    },
  },
  required: ['decisions'],
}

// ---------------------------------------------------------------- Normalize
phase('Normalize')
const norm = await agent(`Build ONE candidate list for a later multi-angle evaluation.
Inputs:
- ${A.brainstorm}: numbered ideas (read it all).
- ${A.backlog}: take only items whose status is still open (PROPOSED, TRIAL ONLY, ONLY IF ..., ALTERNATIVE); skip APPLIED,
  DROPPED, NO CHANGE and NOTE.
- ${A.overview}: ONLY to fill overview_verdict for each candidate (do/try/later/no, or none if it does not appear there).
Rules: one candidate per brainstorm idea (id B<n>) and per open backlog item (id K-<its id>, e.g. K-B7). Merge exact
duplicates (keep the brainstorm id, record the merge); do not merge ideas that merely touch the same topic. Keep each
mechanism to one concrete line. Do not judge anything.`, { label: 'normalize', phase: 'Normalize', schema: CANDIDATES, effort: 'low' })

const cands = norm.candidates
const blind = cands.map(c => ({ id: c.id, title: c.title, mechanism: c.mechanism, form: c.form, builds_on: c.builds_on }))
const LIST = JSON.stringify(blind)
log(`${cands.length} candidates (${norm.merges.length} merges)`)

// ---------------------------------------------------------------- Lenses
const COMMON = `${SETUP}

${PRIORS}

${COST}

You score EVERY candidate below through ONE lens only (other agents cover the other angles; do not try to be balanced).
Context sources when you need detail: the brainstorm ${A.brainstorm} (by idea number), the research dossier ${A.dossier}
(290 KB: grep it for a finding title, never read it whole), the Claude Code prompt clone ${A.clone}/system-prompts/, and
pi-config. Be concrete and short. value is through YOUR lens; set blocker only for a concrete reason it should not be done.
You may add up to 5 new candidates your lens reveals that the list misses.

CANDIDATES (JSON):
${LIST}`

const LENSES = [
  { key: 'L2-transfer', text: `LENS: SMALL-MODEL TRANSFER.
${TRANSFER}
Ask per candidate: would a 27B Qwen that never saw Claude Code follow this, under pressure, deep in a long context? What does
Opus get from training versus from the harness for this behaviour? Prefer mechanisms over wording. Also check how pi exposes
skills (pi docs / ${PI}/skills and the pi package docs under the node_modules of pi) and judge whether a skill will actually
be loaded by Qwen when it matters (trigger reliability); say which skill candidates need a harness note that names the skill.
lens_summary: ~150 words on what transfers and what does not, and on skill trigger reliability.` },
  { key: 'L3-context', text: `LENS: CONTEXT AND CACHE COST.
Ask per candidate: always-on tokens; per-call note frequency x size; does it change anything before the newest message
(prefix-cache break)? Does it make output smaller or larger over a long session? Count real tokens where text is proposed
(~4 chars/token). Also look at what we have today (${PI}/config/AGENTS.md, notes the extensions emit) for things to delete
or shorten.
lens_summary: ~150 words: the always-on budget picture, and a list of deletions/shortenings in the current setup.` },
  { key: 'L4-anatomy', text: `LENS: MECHANISM ANATOMY - why Claude Code works as a SYSTEM.
Look past single prompts: memory (auto-memory files, index, recall), plan mode and todos, background tasks and monitors,
hooks, permission modes, compaction and summaries, event-triggered reminders, tool descriptions, subagents. Ask per
candidate: is it part of a mechanism pi lacks or has, and what is the smallest pi-native form (an existing pi package, a
skill, a tiny extension, config)? Value = how much the mechanism matters to agent quality, not how clever it is.
New candidates: mechanisms none of the list covers (e.g. a memory scheme sized for a small model) - smallest form only.
lens_summary: ~300 words "Why Claude Code gets Opus to behave well": the system-level design, split into what is training,
what is harness mechanism, what is wording; and which 3-5 mechanisms matter most for pi.` },
  { key: 'L5-risk', text: `LENS: RISK / RED TEAM.
Ask per candidate how it could HURT: false positives of any detector; the model obeying a note too literally (e.g. a
"context is long" note acting as an exit cue - this happened); notes that invite circumvention ("try another way"); the
model gaming a check; distraction; maintenance burden in vendored code or patches; conflicts with user decisions in the
priors; fragile heuristics ("epicycles"). value = how SAFE and robust it is (3 = no realistic downside).
lens_summary: ~150 words: the main risk patterns across the list.` },
  { key: 'L1-evidence', text: `LENS: EVIDENCE FROM REAL SESSIONS.
Evidence file: ${A.evidenceFile} (session stats + reviewed failures; harness mechanics only). Raw sessions are in
~/.pi/agent/sessions/ if you need a count (read only harness mechanics; never quote session content).
Ask per candidate: would it have prevented or shortened a failure we actually saw, and how often did that failure occur?
No evidence either way = value 1 with confidence low (not 0). Note the evidence is thin; say so where it matters.
lens_summary: ~150 words: which observed failures are covered by which candidates, which are not covered at all, and a
short list of things to LOG now (via the existing harness LOG / sessionstats) so the next run has evidence.` },
]
// L1 (evidence) runs last so a re-run with a new evidence file reuses the cached Normalize + L2-L5 results.

phase('Lenses')
const lensRes = await parallel(LENSES.map(l => () =>
  agent(`${l.text}\n\n${COMMON}`, { label: l.key, phase: 'Lenses', schema: LENS_OUT })))
const lenses = LENSES.map((l, i) => ({ key: l.key, r: lensRes[i] })).filter(x => x.r)
if (lenses.length < LENSES.length) log(`WARNING: ${LENSES.length - lenses.length} lens(es) returned nothing`)

// ---------------------------------------------------------------- Merge (code)
const OV = { do: 3, try: 2, later: 1, no: 0 }
const median = xs => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0 }
const rows = cands.map(c => {
  const per = {}
  for (const l of lenses) { const s = l.r.scores.find(x => x.id === c.id); if (s) per[l.key] = s }
  const vals = Object.values(per).map(s => s.value)
  const blockers = Object.entries(per).filter(([, s]) => s.blocker).map(([k, s]) => `${k}: ${s.blocker_reason}`)
  const ov = OV[c.overview_verdict]
  const sum = vals.reduce((a, b) => a + b, 0)
  const tokens = median(Object.values(per).map(s => s.always_on_tokens))
  const spread = vals.length ? Math.max(...vals) - Math.min(...vals) : 0
  return {
    id: c.id, title: c.title, mechanism: c.mechanism, form: c.form,
    lens_values: Object.fromEntries(Object.entries(per).map(([k, s]) => [k, s.value])),
    overview_vote: ov === undefined ? null : ov,
    score: sum + (ov === undefined ? 0 : ov), scored_by: vals.length,
    always_on_tokens: tokens, spread, blockers,
    contested: spread >= 2 || blockers.length > 0,
    cheap_consensus: vals.length >= 4 && Math.min(...vals) >= 2 && blockers.length === 0 && tokens <= 30,
    notes: Object.fromEntries(Object.entries(per).map(([k, s]) => [k, `${s.form}; ${s.note}`])),
  }
}).sort((a, b) => b.score - a.score)
const unscored = rows.filter(r => r.scored_by < lenses.length).map(r => r.id)
if (unscored.length) log(`not scored by every lens: ${unscored.join(', ')}`)
const newCands = lenses.flatMap(l => l.r.new_candidates.map((n, i) => ({ id: `N-${l.key.split('-')[0]}-${i + 1}`, from: l.key, ...n })))
const top = rows.filter(r => !r.cheap_consensus).slice(0, 15)
const toResolve = [...new Map([...top, ...rows.filter(r => r.contested && r.score >= 8)].map(r => [r.id, r])).values()]
log(`${rows.filter(r => r.cheap_consensus).length} cheap-consensus, ${rows.filter(r => r.contested).length} contested, ` +
  `${toResolve.length} to resolve, ${newCands.length} new candidates`)
const skippedContested = rows.filter(r => r.contested && !toResolve.includes(r)).length
if (skippedContested) log(`${skippedContested} contested low-score items not sent to the resolver (they stay in the table)`)
const summaries = lenses.map(l => `## ${l.key}\n${l.r.lens_summary}`).join('\n\n')

// ---------------------------------------------------------------- Resolve + critic
phase('Resolve')
const [resolved, critique] = await parallel([
  () => agent(`You resolve the contested and top-ranked candidates of a multi-lens evaluation, and score the new candidates
the lenses proposed. Persona: in the spirit of pi - minimal, KISS, no bullshit. Squeeze real performance out of a local
model, refuse epicycles and rain-dance heuristics; a heuristic earns its place only when justified by how failures actually
look (like a loop monitor on repeated identical calls). Prefer deleting or simplifying over adding.

${SETUP}

${PRIORS}

${COST}

${TRANSFER}

For each item: read the lens notes, decide do / try / wait / no and the form. "wait" = plausible but needs session evidence;
give promote_when as a concrete, countable session signal. Spot-check the claim an item rests on against the Claude Code
clone (${A.clone}/system-prompts/; dossier ${A.dossier}, grep it) or the pi-config code where it matters; say what you
checked. Give new candidates ids exactly as given (N-...).

ITEMS TO RESOLVE (scores per lens: L1 evidence, L2 transfer, L3 context, L4 anatomy, L5 risk/safety; overview_vote = an
earlier single judge's verdict, 3 do .. 0 no):
${JSON.stringify(toResolve)}

NEW CANDIDATES (unscored):
${JSON.stringify(newCands)}

LENS SUMMARIES:
${summaries}`, { label: 'resolver', phase: 'Resolve', schema: RESOLVE_OUT }),
  () => agent(`You are the completeness critic of a multi-lens evaluation of Claude Code steering ideas for our local pi setup.
Do not re-judge items. Find what is MISSING: an angle no lens took; candidates nobody scored; claims nobody verified; a
mechanism in the dossier (${A.dossier}, grep its ### headings) with no candidate; places where the lenses contradict our
priors (${A.backlog}) or each other; anything a small local model would need that the whole list ignores.

${SETUP}

MERGED TABLE (sorted by score; lens values 0-3; overview_vote = earlier single judge):
${JSON.stringify(rows.map(r => ({ id: r.id, title: r.title, form: r.form, v: r.lens_values, ov: r.overview_vote, score: r.score, tok: r.always_on_tokens, blockers: r.blockers })))}

NEW CANDIDATES: ${JSON.stringify(newCands.map(n => ({ id: n.id, title: n.title })))}

LENS SUMMARIES:
${summaries}

Output: a short markdown list (at most ~25 bullets), most important first, each with what to do about it.`,
    { label: 'completeness', phase: 'Resolve' }),
])

// ---------------------------------------------------------------- Backlog
phase('Backlog')
const doc = await agent(`Write the prioritized backlog document for our local pi setup and save it with the Write tool to
${A.outFile}. Then return only a 10-line summary.

${SETUP}

Inputs (all below): the merged score table of every candidate (5 blind lenses: L1 evidence, L2 small-model transfer,
L3 context/cache, L4 mechanism anatomy, L5 risk/safety, each 0-3; overview_vote = an earlier single judge), the resolver's
decisions for contested/top items and new candidates, the completeness critic's notes, and the lens summaries.

Document structure ("# pi steering backlog (multi-lens review)"):
1. How to read it: 3 lines (lenses, scores, tiers) + the evidence caveat (thin session evidence so far).
2. Do now: cheap_consensus items + resolver "do" items. Per item one block: id, title, form, always-on tokens, lens votes
   (e.g. L1 2 / L2 3 / L3 3 / L4 2 / L5 3, ov 3), one-line reason, how to check it (a sessionstats count, an exttest case,
   or "none needed" when negligible).
3. Next (try, then measure): resolver "try" items, same fields plus the measurement.
4. Wait for evidence: resolver "wait" items and remaining mid-score items; each with promote_when (a countable session
   signal).
5. No / dead ends: one line each with the reason (include low-score items and resolver "no").
6. Deletions and simplifications in the current setup (from the lenses and resolver).
7. Why Claude Code gets Opus to behave well (from the L4 summary, tightened; keep the training / harness / wording split).
8. What to log now so the next run has evidence (from L1).
9. Completeness gaps and open questions for the user (from the critic; at most 8).
Every candidate id must appear exactly once in sections 2-5. Keep it scannable: no prose padding.

MERGED TABLE:
${JSON.stringify(rows.map(r => ({ id: r.id, title: r.title, mechanism: r.mechanism, v: r.lens_values, ov: r.overview_vote, score: r.score, tok: r.always_on_tokens, cheap: r.cheap_consensus, contested: r.contested, blockers: r.blockers, notes: r.notes })))}

RESOLVER DECISIONS:
${JSON.stringify(resolved ? resolved.decisions : [])}

NEW CANDIDATES: ${JSON.stringify(newCands)}

COMPLETENESS CRITIC:
${critique || '(none)'}

LENS SUMMARIES:
${summaries}`, { label: 'backlog-writer', phase: 'Backlog' })

return { summary: doc, rows, newCands, resolved, critique, summaries, merges: norm.merges }
