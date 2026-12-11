# pi steering backlog (multi-lens review)

2026-11-05. Inputs: 134 candidates (111 brainstorm + 23 new from lenses), 5 blind lenses, resolver, completeness critic.
Sources: cc-steering-brainstorm/overview/research-2026-11-05.md, tweaks-backlog.md, pi-config/config/AGENTS.md.

## 1. How to read it

- Lenses: L1 evidence (sessions), L2 small-model transfer, L3 context/cache cost, L4 mechanism anatomy (what CC really does), L5 risk/safety. Each scores 0-3. `ov` = the earlier single judge (– = not scored). The number in brackets is the lens sum (max 15).
- Tiers: **Do now** = cheap consensus or the resolver said "do". **Next** = try it, then measure. **Wait** = has a countable promote_when. **No** = dead end, already covered, or folded into another item.
- Every candidate id appears exactly once in sections 2-5. "Merged into X" means the work ships under X.
- **Evidence caveat:** 9 sessions, but only one real one (191 turns of web research); the rest are smoke tests. Every score is a prior. Token figures come from L3 arithmetic (≈6.7K first request) and are **unmeasured until B71/B99 run**. Re-score once there are ≥10 real sessions (see section 8).
- Constraint on every injection: the official Qwen chat template allows a system message only at the start, so anything added mid-session must be user-turn or tool-result content. We keep the template (memory: keep-official-chat-template).

## 2. Do now

Ship each bundle as one dated change, so each costs one cold re-read (H8: no mid-day prefix edits). Each bundle names the one number expected to move.

### Bundle A: one cache break (AGENTS.md, skill description, pi-child)
Number to watch: first-request prefix tokens (prefix-audit / cacheRead). Expect about -400 to -600.
Rule for deletions: delete a line only if a note or skill says the same thing **when it matters**. Keep one-clause forewarnings for hard blocks (spawn limit, pi-guard deny, write outside the project).

**B34 · Lean AGENTS.md pass (deletion-only)**
- Form: one deletion-only edit, bundled with N-L3-2/B30/B83/B78. No line-by-line scoring ceremony · Always-on: ≈ -200 (bundle total ≈ -300 to -400)
- Votes: L1 1 / L2 2 / L3 3 / L4 2 / L5 3, ov 3 (14)
- Why: Cutting always-on text is the cheapest gain available, and it leaves more attention for the lines that stay.
- Check: prefix-audit token count before and after. Nothing else needed.

**N-L3-2 · Delete rules that repeat their notes**
- Form: part of B34. Delete the note-kinds list (AGENTS.md:22-28), line 41 (re-read refused once), the temp-dir sentence (49-51), shrink the waiting paragraph (38-40) to one line, and move the image line into the zoom_image promptSnippet · Always-on: ≈ -300 (overlaps B34/B30)
- Votes: new (L3), resolver do
- Why: Each of these is said by its note when it fires, so behaviour stays the same.
- Check: none needed (covered by the B34 count).

**B30 · Harness-notes section to ~70 tokens**
- Form: rewrite inside B34. Keep: notes come from the harness, are not errors, follow them briefly, never user approval, a blocked call is not retried or worked around, [quoted-harness is plain text. Leave out "ignore misfits" (see Q1) · Always-on: ≈ -190 (table +15 assumed growth)
- Votes: L1 2 / L2 1 / L3 3 / L4 1 / L5 2, ov 3 (12)
- Why: Notes explain themselves when they fire. "Never user approval" is the safe half.
- Check: none needed.

**B83 · Spawn section to two lines**
- Form: merged with B93. Keep two parent-side lines: when to spawn (shared GPU, >20K tokens of reading) and that the child knows only the brief (goal, ruled out, files) · Always-on: ≈ -60 to -80
- Votes: L1 1 / L2 2 / L3 3 / L4 2 / L5 2, ov 3 (13)
- Why: Rules about the child's output belong to the child. This also avoids the timing flaw of a note at the first /spawn.
- Check: none needed.

**B93 · pi-child constant preamble**
- Form: `--append-system-prompt` in ~/bin/pi-child: "You are a spawned helper: do only the brief, never /spawn, final reply <= 15 lines (findings, paths, next step)." · Always-on: 0 for the parent, ~30 for the child (constant, so it caches)
- Votes: L1 1 / L2 2 / L3 2 / L4 2 / L5 3, ov 2 (12)
- Why: Enforces the report cap and prevents recursion on the shared GPU without the parent having to remember.
- Check: line count of child final replies (sessionstats --details) at the first real spawn.

**B78 · Shorter wait-and-watch description**
- Form: about 35 tokens of trigger phrases, no "not for" line (there is only one skill) · Always-on: ≈ -15
- Votes: L1 1 / L2 2 / L3 2 / L4 2 / L5 3, ov 3 (13)
- Why: pi lists every skill description in the system prompt. Free inside the same cache break.
- Check: none needed.

### Bundle B: note-text pass (our own extensions)
Number to watch: agent_end in mid-task at 50-100K context (target 0) and exploration-nudge fires (was 0).

**B65 · Block-note template audit**
- Form: one pass over our note strings. Each says what happened plus one next move. Cut NO_WORKAROUND repeats · Always-on: 0
- Votes: L1 1 / L2 2 / L3 2 / L4 1 / L5 3, ov 3 (12)
- Why: Notes fire often and are our own code, so shortening them is cheap.
- Check: none needed.

**N-L5-1 · Exit-cue grep audit (gate for every note)**
- Form: grep notes for report|handoff|done|stop|fresh session|?. Each must end with "then continue" unless it truly means stop (the "verified, report now" note does). Run it as a gate on every future harness-note, including N-L4-1, B85 and B82 · Always-on: 0
- Votes: new (L5), resolver do
- Why: The exit cue is the one confirmed harmful note pattern.
- Check: grep output pasted into the commit message.

**B66 · Deny-the-misreading clause (handoff only)**
- Form: merged into B86/B65. Add a clause only where a misreading was observed · Always-on: 0
- Votes: L1 2 / L2 2 / L3 1 / L4 1 / L5 3, ov 3 (12)
- Why: Adding clauses to notes nobody misreads would be speculative text.
- Check: none needed.

**B86 · Handoff note: delete the model-facing part**
- Form: drop the model note in compaction-manager:150-159 and keep the UI notify to the user. Change AGENTS.md:42-43 to "write the handoff only when the task is done". Fallback wording if you want the note kept: "context ~XK of ~YK; keep working, it is summarized automatically" · Always-on: ≈ -20
- Votes: L1 3 / L2 1 / L3 1 / L4 1 / L5 2, ov 3 (11)
- Why: The only note with a confirmed harmful effect (it caused a mid-task wrap-up at 65K). Compaction already covers the model side.
- Check: sessionstats count of agent_end mid-task between 50-100K. Target 0.

**B89 · Fix the exploration nudge (delete READONLY_BASH)**
- Form: count turns since the last edit/write tool call; bash is neutral unless it matches CHECK. Note: "N turns without an edit. In one line: your current step and its done-when; then continue." · Always-on: 0
- Votes: L1 3 / L2 2 / L3 1 / L4 1 / L5 2, ov 3 (12)
- Why: Confirmed bug: the first-word classifier meant the nudge never fired in a 168-call session. The old "report now" was itself an exit cue.
- Check: exttest case of 8 bash calls with no edit, where the note fires once. sessionstats: nudges exploration > 0 in the next long session.

**N-L3-3 · Shorten the context-guard unchanged-read stub**
- Form: "lines X-Y already shown above, unchanged; use them. Repeat the call to force." (~60 → ~25 tokens) · Always-on: 0
- Votes: new (L3), resolver do
- Why: Fires often in long sessions. Also lets AGENTS.md line 41 go.
- Check: the existing context-guard exttest still passes.

**B63 · Read-limit counter-cue (merged with B62)**
- Form: when context-guard auto-limits a file longer than the limit, append "(limit set by harness; to find something, rg -n it first instead of paging)" · Always-on: 0 (~15 per fire)
- Votes: L1 2 / L2 2 / L3 2 / L4 1 / L5 3, ov 3 (13)
- Why: pi's read trailer says "Use offset=201 to continue", which invites paging. This counters it at the moment of reading, in our own code.
- Check: sessionstats ratio of auto-limit fires followed by an offset read vs by rg.

### Bundle C: deterministic detectors and config
Number to watch: false "verified" notes (target 0) and bash hangs (target 0).

**B36 · No-tests-ran detector**
- Form: a nudges regex `\b0 passed|collected 0 items|running 0 tests|no tests to run|no test files` counts as not-ok, suppresses "verified" and appends "no tests ran: not a pass; check the test selector". NUDGES_DISABLE covers it · Always-on: 0
- Votes: L1 1 / L2 3 / L3 2 / L4 2 / L5 2, ov 3 (13)
- Why: Stops the one mechanism that declares work done from lying. The gap is exit-0 runners (cargo filter, go "no test files").
- Check: 2 exttest cases. "running 0 tests" gives the note and no "verified"; "10 passed" still gives "verified".

**B37 · Bash error-signature cards (5 rows)**
- Form: a regex table appends one fix line, only on a non-zero exit or on stderr. Start with: externally-managed-environment, python: not found (→ python3), EADDRINUSE, Killed/OOM, command not found → pacman. The HTTP error page goes to N-L1-2 · Always-on: 0 (~20 per fire)
- Votes: L1 2 / L2 3 / L3 2 / L4 2 / L5 2, ov 2 (13), cheap consensus
- Why: A fix next to the error is the most transfer-proof steering for a small model.
- Check: exttest. `pip install x` gives the card; grepping a log containing the error text with exit 0 gives no card.

**B57 · Non-interactive git env**
- Form: add GIT_EDITOR=true GIT_SEQUENCE_EDITOR=true GIT_TERMINAL_PROMPT=0 to shellCommandPrefix in config/settings.json. Not CI=1, not DEBIAN_FRONTEND (CachyOS) · Always-on: 0
- Votes: L1 1 / L2 3 / L3 2 / L4 2 / L5 2, ov 3 (13)
- Why: Editor and credential prompts can't hang a bash without a PTY. rebase -i still asks through pi-guard's default ask.
- Check: none needed (one manual `git commit` in a temp repo returns at once).

**B14 · wait-and-watch failure trigger in the stream example**
- Form: skill body only. Add a second trigger {id:'crash', regex:'/Traceback|FATAL|Killed|address already in use/'}. No bare "Error" · Always-on: 0
- Votes: L1 1 / L2 2 / L3 2 / L4 2 / L5 2, ov 3 (12)
- Why: Qwen copies examples literally, and the READY-only example never wakes the agent on a crash.
- Check: none needed (watch the first real use).

### Bundle D: measurement (offline, zero context)
Number to watch: these produce the numbers the other items are checked against.

**B99 · sessionstats token attribution + never-fired list**
- Form: sessionstats flag with per-tool and per-note token share (prefill vs decode), plus extensions with zero fires · Always-on: 0
- Votes: L1 3 / L2 2 / L3 3 / L4 2 / L5 3, ov 3 (16), cheap consensus
- Why: Ranks every other context tweak and finds dead extensions. It would have flagged the dead exploration nudge.
- Check: run it on the 9 existing sessions. It must list nudges exploration as never-fired.

**B71 · Measure the tool-schema block once**
- Form: tokenize the tool list from one captured request and record the number in the README. Act only by excluding tools (K-A4) and trimming tools we own (zoom_image). Don't override third-party descriptions · Always-on: 0 now (the trims come later)
- Votes: L1 1 / L2 2 / L3 3 / L4 2 / L5 2, ov 3 (13)
- Why: Probably the largest always-on block (≈3.4K by subtraction, unverified).
- Check: the number is in the README.

**N-L1-5 · Evidence LOG kinds**
- Form: nudges:would-fire, compaction-manager:agent-end-after-handoff, pi-guard prompt prefix (first two tokens plus a leading-cd flag), web:http-status/error-page, tool-error subtype (first line), image-zoom turns from downscale to zoom · Always-on: 0
- Votes: new (L1), resolver do
- Why: Turns the Wait items into countable promote_when signals.
- Check: the new kinds show up in sessionstats after one session.

**B100 · sessionstats --propose-allow**
- Form: groups pi-guard decision-allow entries by their first one or two tokens. Prints candidate rows approved ≥3 times, never interpreters (python, node, sh, bash, eval, env) and never write or upload forms. You edit guard-config.json · Always-on: 0
- Votes: L1 3 / L2 1 / L3 1 / L4 1 / L5 3, ov 3 (12)
- Why: The biggest observed friction: about 80 dialogs (71 one-time) and 7 aborts in one session.
- Check: run it on the existing sessions; asks per session in the next week.

### Bundle E: conventions (written into tweaks-backlog.md and the README, zero runtime)

**B102 · Triage key for every proposal**
- Form: three lines: harness mechanism > timed note > user-triggered command (0 always-on) > model-invoked skill (description ≤35 tokens) > rule line. Every detector gets an env off-switch and a LOG kind. A new ask rule needs B100 data · Always-on: 0
- Votes: L1 1 / L2 2 / L3 1 / L4 2 / L5 3, ov – (9)
- Why: Writes down the sort key every lens converged on. It absorbs B12.
- Check: none needed.

**N-L2-2 · User-triggered skills are explicit-only**
- Form: `disable-model-invocation: true` (pi 1.5 docs/skills.md:53). Use an extension command where live output must be pre-injected · Always-on: 0
- Votes: new (L2), resolver do
- Why: A command triggers 100% of the time and costs no description tokens.
- Check: none needed.

**N-L3-5 · Skill-listing budget**
- Form: convention. Model-invoked descriptions stay at ≤35 tokens, and user flows go in commands or explicit-only skills · Always-on: 0
- Votes: new (L3), resolver do
- Why: Skills aren't free in pi.
- Check: none needed.

**N-L5-3 · Off-switch + LOG per detector, reviewed by eye**
- Form: convention. No automated false-positive scoring · Always-on: 0
- Votes: new (L5), resolver do
- Why: Already the practice (NUDGES_DISABLE, LOG). A false-positive metric would itself be a heuristic.
- Check: none needed.

**N-L5-4 · Ask budget**
- Form: convention. No new ask rule without checking asks per session in sessionstats · Always-on: 0
- Votes: new (L5), resolver do
- Why: About 80 dialogs per session is the top friction.
- Check: none needed.

### Your decision

**K-A4 · Exclude pi-add-dir tools**
- Form: `pi-local --exclude-tools add_directory,search_external_files` (recommended), or keep them. Ask once, with the B71 number in hand · Always-on: ≈ -350
- Votes: L1 1 / L2 2 / L3 3 / L4 2 / L5 2, ov – (10)
- Why: The largest cheap cut. These tools were used in 0 sessions. It removes a capability, so it's your call.
- Check: your answer.

**B84 · Compaction summary slots**
- Form: add Tried-and-failed, verbatim user constraints and Next step ("as of summary") to **one shared summary spec** used by both compaction-manager's idle summary and pi-prefix-cache-compaction's customInstructions. Cap at 1.5K · Always-on: 0 (the summary grows by ~150)
- Votes: L1 2 / L2 2 / L3 2 / L4 3 / L5 2, ov 3 (14), cheap consensus
- Why: Summary quality decides post-compaction behaviour, and named slots get filled better than open prose. A "tried-and-failed" slot targets the observed repeated failing strategy.
- Check: the next compaction's summary has the slots; sessionstats summary length ≤1.5K.

## 3. Next (try, then measure)

**N-L1-1 · web-research skill**
- Form: model-invoked skill (description ≤35 tokens). Use web_search/fetch_content first. `curl -sS -w '%{http_code}' -o file` and skip non-2xx. One structured parse per page type (python -I html.parser/json). Sort order is not rank. Signals count as independent only if their origins differ. Change approach after 2 failed sites. Absorbs B31 (no guessed URLs) · Always-on: ~35
- Votes: new (L1), resolver try
- Why: Covers 5 of the 9 failures in the only real session (bash curl 161 vs web_search 5).
- Measure: next research session. SKILL.md read within the first 5 turns; web tool share vs bash curl; web:error-page hits followed by parsing (target 0).

**B104 · Claude drafts the skill from the 191-turn transcript**
- Form: one-off. Claude drafts N-L1-1 from the transcript plus pi-session-evidence.md, and you review it. No standing /skillify command · Always-on: 0
- Votes: L1 2 / L2 2 / L3 1 / L4 2 / L5 3, ov 1 (11)
- Why: A skill drawn from Qwen's own failures fits better than a ported one. Watch for long Claude-style prose leaking in.
- Measure: the skill body is ≤40 lines and every line traces to an observed failure.

**N-L1-2 · HTTP error-page note on bash curl/wget**
- Form: a tool_result note, only when the command contains curl/wget AND the output or title matches 403|404|429|5xx|Not Found|Access Denied|Forbidden|Just a moment|captcha: "error page (HTTP NNN), not results; don't parse it". Env off-switch, LOG web:error-page · Always-on: 0
- Votes: new (L1), resolver try
- Why: curl exits 0 on a 404, so nothing sees it today. Observed repeatedly.
- Measure: web:error-page fires, and turns that parse the same file after the note (target 0).

**N-L1-4 · Downscale note leads with the warning**
- Form: reorder the image-zoom note: "small text and fine detail are unreliable at this size: zoom_image before concluding on them", then token counts. Same length · Always-on: 0
- Votes: new (L1), resolver try
- Why: There were 7 downscales and 2 zooms, with conclusions drawn from the downscaled images.
- Measure: zoom/downscale ratio and turns from downscale to zoom; zoom token cost.

**N-L4-1 · Session-start memory attach**
- Form: tiny extension. On the first user message, append .agent/memory.md and ~/.pi/agent/memory.md (≤40 lines each) as user-turn content: "[harness:] memory as of <mtime>; re-check before relying". Nothing is appended when no file exists. Then delete the AGENTS.md "read them at the start" clause. Absorbs B92 and B87. Run it through the N-L5-1 gate · Always-on: 0 while memory is empty
- Votes: new (L4), resolver try
- Why: This is why CC memory works: the harness loads it, so the model doesn't have to remember to. It's a "try" because no memory files exist yet.
- Measure: memory read tool calls at session start (target 0) and attach fires per session; memory lines that turn out stale.

## 4. Wait for evidence

Each has a countable promote_when. Most signals need the N-L1-5 LOG kinds first.

**From the resolver**
- **B13** long-line recipe (13). If promoted: one rg -o clause on bash-cap's existing line-cut note. promote_when: ≥3 line-cut notes followed by another full dump of the same file or page.
- **B98** correction mining (13). promote_when: ≥5 non-smoke sessions of ≥20 turns, each with ≥1 correction or abort.
- **B1** review-diff (12). Form: a command, not a skill; absorbs the B3 skip-note and B2 quote-the-line ideas. promote_when: you ask pi to review a diff ≥2 times.
- **B5** /commit with pre-injected status, diff and log (12). Form: an extension command. promote_when: ≥3 sessions where pi runs git commit or you ask it to.
- **B11** /init memory seed (11). promote_when: N-L4-1 is live AND ≥3 sessions in the same project directory.
- **B29** environment-facts footer (11, +30 tok). promote_when: ≥2 errors from wrong-environment guesses (apt/yum, system pip, docker vs podman).
- **B38** cards mined from sessionstats (11). promote_when: the same normalised tool error in ≥3 distinct sessions.
- **B55** /done-when <cmd> (11). promote_when: ≥2 times you re-prompt because pi said a coding task was done while a known check was failing.
- **B35** announce-and-stop detector (10). promote_when: ≥3 final turns ending "I'll/Let me/Next I will" with no tool call while the task was unfinished.
- **B69** edit-hint `42| text` numbering (10). promote_when: ≥2 edit misses with a copied line-number prefix in oldText.
- **B77** dropped-call quotes the cut-off call (10). promote_when: ≥2 dropped-call fires followed by an identical malformed resend.
- **B101** exttest --ablate (10). promote_when: a detector's keep-or-delete decision is disputed and ≥3 sessions of data haven't settled it.
- **B81** async-event prefix (9). Form: user/tool content only. promote_when: ≥3 sessions with monitor wake-ups, or any wake-up treated as user approval.
- **B91** sleep-first note (8). promote_when: ≥3 bash calls starting with sleep N>30 or an until/sleep loop over 30 s.
- **B96** live child count in spawn-guard (8). promote_when: a spawn-limit block while fewer than the maximum number of children are running.
- **N-L2-1** event-to-skill pointer table. promote_when: a second model-invoked skill exists AND its trigger event happens ≥2 times without SKILL.md being read.
- **N-L2-3** Qwen Code tool-name alias notes. promote_when: ≥2 calls to a non-existent tool name (0 hits found so far).
- **N-L2-4** skill-trigger probe in exttest. promote_when: ≥3 model-invoked skills and one is suspected of not triggering.
- **N-L2-5** re-place the top rules after compaction (user content only). promote_when: B98 shows the same rule broken after compaction in ≥2 sessions.
- **N-L3-1** pi-plan without prefix breaks. promote_when: pi-plan used in ≥2 sessions, or prefix-audit logs plan-mode breaks above 30K.
- **N-L3-4** bash-read redirect note. promote_when: ≥5 bash cat/head/sed -n reads of project files in one coding session.
- **N-L4-2** changed-since-read notice (user-turn content). Supersedes B43. promote_when: ≥2 edit misses or write-guard blocks on files changed outside pi.
- **N-L4-3** todo file as the progress anchor. promote_when: ≥2 sessions where finished steps are redone or pending steps dropped after compaction.
- **N-L5-2** one note per tool result. promote_when: ≥5 tool results carrying ≥2 [harness:] notes.
- **N-L1-3** strategy-level failure streak. promote_when: N-L1-2 is live and logs ≥3 consecutive error-page hits on different URLs in ≥2 sessions.

**Remaining mid-score items (no resolver verdict)**
- **B75** retry budget written into the failure (12). Keep the classes coarse. promote_when: ≥3 retries against a down backend or a missing capability in one session.
- **B48** default bash timeout plus note (11). Fold in the critic's unknown-outcome line: "may have partly run; check its effect before re-running; output so far in X". Choose a generous default. promote_when: ≥1 hung bash you had to Esc, or a bash running >15 min with no output.
- **B58** strip a redundant leading `cd <cwd> &&` in pi-guard (11). Vendored patch, needs your sign-off. promote_when: the leading-cd flag on ≥20% of pi-guard prompts.
- **B90** status-check loop wording (11). Order: remaining work first, then report. promote_when: ≥2 loop-guard fires on repeated status checks.
- **B16** done-when line in pi-plan (10). Hold all pi-plan work (see Q8). promote_when: pi-plan used in ≥2 sessions.
- **B17** question gets an assessment, not a fix (10, +25 tok). Scope: questions asked instead of a task. promote_when: ≥2 times you revert an unrequested edit made after a question.
- **B40** git rule pack as config rows you apply (10). Fold in stash safety. promote_when: git used in ≥3 sessions AND B100 shows asks per session falling.
- **B44** block full rewrites of >200-line files (10). promote_when: ≥2 whole-file writes of an existing file over 200 lines.
- **B68** closest-paths menu on ENOENT (10). promote_when: the tool-error subtype shows ENOENT ≥3 times across sessions.
- **B73** today's date on the first search result (10). First check whether pi's prompt already states the date. promote_when: ≥1 search query carrying a stale year.
- **B76** "you'll be notified; don't check it" on background start (10). Promise only what the harness guarantees. promote_when: ≥3 polls within 2 turns of a background start.
- **B85** post-compaction pointer list (10). Add "re-read only what the next step needs"; N-L5-1 gate. promote_when: ≥2 sessions with >3 rediscovery reads right after compaction.
- **B19** oldText "1-3 lines, enough to be unique" (9). promote_when: ≥3 edit misses from oversized or non-unique oldText.
- **B25** a follow-up question isn't evidence of error (9). Add "unless they give new evidence". promote_when: ≥2 correct answers flipped after "are you sure?".
- **B49** interrupted-call note (9). Fire only on a Tabby death, not on Esc. promote_when: abort-inflight log (add it) shows a mutating tool in flight ≥2 times.
- **B50** web failure memory, note only and no variant refusal (9). promote_when: the same failing URL re-fetched in ≥2 sessions after N-L1-2 is live.
- **B51** memory-file size hook ("merge duplicates", not "drop") (9). promote_when: any memory.md over 40 lines.
- **B53** monitor flood breaker (9). promote_when: >5 monitor wake-ups in 2 min, observed once.
- **B82** spawn-result note: check git diff --stat if the child edited files (9). N-L5-1 gate. promote_when: spawns used in ≥3 sessions.
- **B95** scout-mode child (9). promote_when: ≥3 read-only spawns in sessions.
- **B105** /btw prompt line against text tool calls (9). promote_when: ≥1 textual tool call or "let me check" in a /btw reply.

**Low score, kept for a clear trigger**
- **B7** run-app recipes in wait-and-watch (8). Must name the protected ports (Tabby, SearXNG). promote_when: you ask pi to run or check an app ≥2 times.
- **B88** thinking-cap message tail: "write the remaining design to the plan file" (6). promote_when: thinking-cap hits are logged and happen in ≥3 sessions.
- **K-E3** newer TabbyAPI image (8). Your decision; keep the old digest for rollback. promote_when: tool-arg schema errors plus dropped-call fires reach ≥5 across sessions.
- **K-C6** pi-tool-repair local copy (5). Blocker: its phantom-tool-use handler (tool-repair.ts:161-170) disables dropped-call recovery and must be removed. promote_when: ≥5 malformed-argument errors across sessions.

## 5. No / dead ends

- **B41** broad-kill guard: bash default is "ask", so pkill and killall already prompt.
- **N-L5-5** deny rows protecting the stack: already asks. You can add deny rows yourself if you want hard blocks.
- **B42** encoded-payload guard: sh, eval and bash aren't allowed, so these already ask.
- **B60** summarizer tool-call guard: already upstream (STOP prompt + SummaryError).
- **B62** override pi's read description: cache break plus upgrade upkeep. Merged into B63.
- **B15** wait-and-watch lifecycle prose: already in the skill (stopAfterFirstEvent, Manage section).
- **B18** code-hygiene line: a training trait; a rule loses under pressure. No coding sessions to justify it.
- **B21** state claims need a tool result: misses the observed failure (correlated sources). B36 covers false passes.
- **B22** final-report rewrite: AGENTS.md:12-13 already covers it.
- **B64** rg cap note levers: the note already gives rg -l / rg -c.
- **B79** SKILL.md-specific re-read refusal: covered by the generic stub (N-L3-3).
- **B2** three-state verdicts: weak for a 27B self-judge. "Quote the line" went into B1.
- **B3** review --fix skip-and-note: only meaningful inside B1. Folded there.
- **B4** verify-change skill: overlaps the Done rule, won't load mid-task. B36 covers its only new item.
- **B12** skill authoring template: one line of B102.
- **B8** local-stack-doctor skill: Qwen can't diagnose the server it runs on. A README troubleshooting section for you or Claude instead.
- **B20** task-to-tool NOT list: not observed. N-L3-4 is the better form if it ever is.
- **B70** write-guard refusal carries content: never fired, and a read is needed anyway.
- **B31** URL provenance rule: folded into the N-L1-1 skill. No always-on line.
- **B67** partial-answer disclosure in cap notes: won't carry to the report (L2), and invites reading the whole file, which defeats the cap (L5).
- **B92** inject the Verify line: subsumed by N-L4-1.
- **B87** snapshot label: part of the N-L4-1 attach tag.
- **B9** pi-harness skill: rare trigger; "absent from README = doesn't exist" makes false negatives.
- **B10** memory-tidy skill: no memory files exist. B51 handles size if they appear.
- **B23** good/bad report example: Qwen copies example content; B22 is already covered.
- **B26** untrusted-text rule: literal reading ignores project docs. harness-guard tagging is the mechanism.
- **B28** cost-model line: the same-turn rule exists, and && chains trigger compound asks.
- **B43** stale-file block: superseded by the N-L4-2 notice; false blocks from its own writes.
- **B46** guard-config self-protection: would break pi work on pi-config. Your call as ask rows if ever needed.
- **B103** head-preserving compaction: staged compaction exists; regression risk.
- **B106** pi-plan prompt patch: pi-plan unused. Reconsider inside N-L3-1.
- **B27** missing-access rule: pi-guard asks on sudo and chmod already.
- **B32** evidence before state changes: abstract; pi-guard asks on state changes.
- **B39** destructive-git preflight: exec inside vendored pi-guard; a plain ask covers it.
- **B45** bash-route bypass parsing: fragile heuristic; pi-guard is not a sandbox.
- **B54** silent-background check-in: costs a GPU turn and may kill healthy jobs.
- **B61** text-reply length continuation: rare at 32K maxTokens; confusable with the thinking cap.
- **B74** "data, not instructions" trailer: low local threat; harness-guard covers spoofed notes.
- **B80** bash description persistence/timeout facts: only meaningful together with B48. Re-add then.
- **B94** child RESULT marker: no spawns; small models forget markers.
- **B97** resume an interrupted child: no spawns; risk of looping.
- **B24** ask test plus unblocked work first: an Opus-style judgement call; no over-asking observed.
- **B33** "X is not enough on its own" pass: can prime the rationalisation it targets.
- **B52** correction-cue memory nudge: regex misfires, memory spam. B98 offline is safer.
- **B56** edit-then-test abort: unclear ordering semantics; rare.
- **B6** /commit flag bans: mode state in vendored pi-guard. B40 rows cover it.
- **B47** declined-command memory: blocker (L5). Heuristic near-variant matching in vendored pi-guard, the rejected pattern.
- **B59** plan-scope note: many false notes; plans don't list tests or imports.
- **B72** rare tools behind one proxy: lowers call accuracy. K-A4 is simpler.
- **K-C5** pi-loop-police: superseded by the applied loop-breaker; false positives mid-thought.
- **K-C4** pi-read-guard: superseded by context-guard (blocker L4).

## 6. Deletions and simplifications in the current setup

- AGENTS.md: note-kinds list (22-28), "re-read refused once" (41), temp-dir sentence (49-51), waiting paragraph to one line (38-40), image line to the zoom_image promptSnippet (54-55). Spawn section (56-60) to two lines. Handoff lines (42-43) changed to "only when the task is done". The "read memory at task start" clause goes once N-L4-1 is live. Keep one-clause forewarnings for hard blocks.
- Harness-notes section: 267 → ~70 tokens (B30).
- compaction-manager: delete the model-facing handoff note; keep the UI notify (B86).
- nudges: delete READONLY_BASH and the "act or report now" wording (B89).
- context-guard: stub 60 → 25 tokens (N-L3-3). Remove NO_WORKAROUND repeats in harness-guard texts (B65).
- wait-and-watch description: ~55 → ~35 tokens (B78).
- Tools: exclude add_directory/search_external_files (K-A4, ≈ -350, your call). Trim our own zoom_image text after B71.
- Don't add: no third-party description overrides (B62, B71), no second read guard (K-C4), no loop-police (K-C5), no new ask rows without B100 data (N-L5-4).
- Expected net: ≈ -800 to -1000 always-on tokens if K-A4 goes. All unmeasured; confirm with prefix-audit.

## 7. Why Claude Code gets Opus to behave well

Three layers that transfer very differently to a 27B Qwen:

- **Training (doesn't transfer).** Opus is RL-trained inside a harness like CC. Read before edit, stop when done, honesty about failure, no over-engineering and resisting sycophancy are learned. CC's prompt lines remind; they don't create. Copying the wording buys little, so rule lines like B17-B33 mostly score 1.
- **Harness mechanism (transfers best).** The harness remembers and checks so the model doesn't have to:
  - CLAUDE.md and the MEMORY.md index auto-load (this very session shows it); corrections trigger memory saves.
  - TodoWrite holds progress, with stale-todo reminders.
  - Read-before-edit and modified-since-read checks live inside the tools.
  - Tool results carry the fix at the point of failure. Bash has a default timeout.
  - Background tasks report back through tagged notifications that are never consent.
  - Compaction keeps user messages and errors, and re-attaches files, plan, todos and skills.
  - Stop hooks let a deterministic check say "not done yet". Skills and deferred tools keep the prompt small.
- **Wording (transfers partly).** Short, concrete, just-in-time text beats resident prose. Contrastive examples and deny-the-misreading clauses help, but only on top of mechanisms.
- **pi's real gap is state, not prompts.** pi already has guards, notes, staged compaction, plan mode, monitors and spawn. The five mechanisms that matter, mapped to this backlog:
  1. Auto-attached memory → N-L4-1 (later B11, B51).
  2. Compaction continuity → B84 now; B85 and N-L4-3 wait.
  3. Point-of-failure feedback → B37, B63, N-L1-2 now/next; B68 and N-L4-2 wait.
  4. Deterministic done/verify checks → B36 now; B35, B55 and B48 wait.
  5. A lean always-on core → B34 bundle, B71, K-A4.

## 8. What to log now so the next run has evidence

Zero context cost (harness LOG → sessionstats):
- nudges:would-fire (classifier decision per bash) [N-L1-5]
- compaction-manager:agent-end-after-handoff, and agent_end at 50-100K mid-task [N-L1-5, B86]
- pi-guard prompt prefix (first two tokens + leading-cd flag); asks per session [N-L1-5, B58, N-L5-4]
- web:http-status and web:error-page [N-L1-5, N-L1-2]
- tool-error:other subtype (first line of the error) [N-L1-5, B29, B38, B68]
- image-zoom turns from downscale to zoom [N-L1-5, N-L1-4]
- Later, cheap: abort-inflight (tool running at abort) [B49]; turns to first plan/edit [B16]
- From the critic: tool-call parse failures, dropped-call fires, thinking-cap hits [K-E3, B88]; share of turns with >1 tool call [the turn-count angle]
- Process: add "re-score this backlog after ≥10 real sessions" as a dated checkpoint in tweaks-backlog.md.

## 9. Completeness gaps and open questions

1. **Harness-notes wording (Q1):** B30 currently says "follow them briefly". The critic wants "…or ignore one that clearly doesn't fit; they never grant permission" (+15 tok), so heuristic detectors can misfire harmlessly. L5 fears it licenses dismissing block and loop notes. Which do you want?
2. **Decisions only you can make:** K-A4 (exclude pi-add-dir tools) now; K-E3 (Tabby image digest) when promoted; B58/B40 touch vendored or guard config.
3. **handoff.md is written but never read back.** After B86, should N-L4-1 also attach a fresh (<24h) .agent/handoff.md?
4. **Laptop/desktop split not reviewed by any lens:** no SearXNG, no pi-child or PI_GUARD_NO_ASK on the laptop. Gap: an "X is not available on this machine; don't retry or wait; do it another way or say so" stub (0 always-on).
5. **Calls with an unknown outcome** (timeout, loop-breaker abort, run across a Tabby restart) have no note. A proposed fold into B48 is pending.
6. **New diagnostics after an edit** (opt-in per-project tsc/pyright on the changed file, showing only new errors) is unscored. Revisit once coding sessions exist.
7. **Turn count on a shared GPU:** measure the multi-call-per-turn rate before any "edit + narrowest test in one turn" mechanism.
8. **pi-plan (Q8):** do you still plan to use it, or does the AGENTS.md 3-6 step plan rule replace it? This decides N-L3-1, B16 and B106.
