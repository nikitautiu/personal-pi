# Backlog: done before 2026-11-13

Moved out of `BACKLOG.md` on 2026-12-13 (newest first; details in the commits). Not kept current.

- Grounded answers, after the post-mortem of the FMA session (2026-11-10, evening). Frame: a claim is observed this
  session, derived from that, recalled or guessed; a hallucination is a claim presented as better sourced than it is
  (catalog family in `docs/improvement-loop.md`). Tested by replaying two prompts ("Who voices the guy in FMA
  brootherhood…", "Who voices that guy in FMA?") with `pi -p`, 20 runs per arm on base Qwen (`qwen-160k`), which
  fails often enough to measure; counts by an automatic name check against a hand-made cast list (approximate).
  - web-harness: the line on every web result now says "build your answer from what these results show; what they
    don't show, look up or leave out" (was "check claims before relying on them"). **Unproven**: first answers wider
    than the question 15 -> 9 of 20 in its own arm, 14 of 20 in the next arm with the same line; Swift 1 -> 4 of 10.
  - hooks-harness: the grounding note says "leave them out unless the question needs them; if it does, look them up
    or say you don't know" (was "check these, or mark them as unverified"). Corrections still wrong 5 of 12 -> 2 of
    8; corrections with an "unverified" label 6 of 12 -> 1 of 8. The grounding-check card speaks of claims (names,
    numbers, dates are examples); 11 of 11 constructed cases.
  - `recheck: shadow` (config/hooks.json): the answer given after a capped run-end note is judged for the log only
    (mode `capped` + `judge`). First 9 uses: 1 flag, a correction that invented a new fact.
  - sessionstats: lookup-first `looked` split into `looked` / `looked, then flagged`.
  - Server: `temperature` in `~/.config/llm-serve/sampling-unsloth.yml` is no longer forced (default 1.0, a client
    value wins), so the side calls' temperature 0 is honoured: judges were sampling at 1.0 before. Claude Code
    through the bridge now runs at the temperature it sends.
  - Base Qwen vs Swift on the same replay (10 runs each, before the changes): a wrong first answer 4 of 10 vs 0 of
    10. Swift stays the daily model.
- After the first sessions on the hooks engine (2026-11-10, same day):
  - `retract` mode (user's idea; tried live in the TUI): an answer given without the lookup that was asked for
    becomes a thinking block and the note says "Previous message retracted". Shipped mode of `lookup-skipped`
    stays `note`; try with `HOOKS_MODE="lookup-first=shadow,lookup-skipped=retract"`.
  - `unverified-label`: a label instead of a lookup gets one push to search (the user's session: a wrong 2019 name
    marked "(from memory, unverified)" after a search for 1994 only).
  - `precheck: filter`: drops an "unsupported" claim whose names and numbers the session has shown (the user's
    session: "nothing supports Rowan Atkinson voices Zazu" with the search result naming him; one wasted turn).
  - submit-check: no lookup when the user asks for an answer from memory; `unsure-reading` + a rule line for typos
    ("Kion king" read as The Lion Guard, "obslisks" as ostriches). Spike: the call fixes easy typos and the model
    does too; on the hard ones it guesses wrong but says it is unsure, so the note names the word and never the
    guess. Live after the rule line: `Reading "Kion king" as "Lion King"`, right answer.
  - thinking-loop abort: one continuation per prompt after the aborted run has settled (the "Waiting" item; it
    killed 2 of 6 `multifile` runs). Unit-tested only: no live loop to try it on.
  - Lookup hint on vs off, hard tasks + web-zazu, 2 repeats: web-zazu 2/2 vs 0/2; the rest equal apart from one
    thinking-loop abort. The hint also fired on coding tasks ("look up the existing structure of rules.ts").
  - Wrap-up: `brief-check` answers with the changed subject term and the guesses, and its note quotes them
    (`stuck-check` stays a plain verdict: it only annotates). `test/integration/exttest.py` fixed for the modes-only
    config and run live: 7 of 7 (hook notes, the lookup hint, delegate in print mode).
  - Benchmark: `conflict` without the printed correction and with a repeated wrong figure, `misleading` with the
    cause four modules from the traceback (a format-version constant); not yet run against the model.
- Hooks engine (2026-11-10, user: "make it into hooks"; the submit-event unification of the handoff, pulled forward):
  `nudges-harness` is `hooks-harness`, and the router moved into it from `skills-harness`. A hook = predicate on a
  trigger (submit / tool result / run end / before delegate) + `text()`; a call = card + `when()` + answer schema
  (`calls.ts`); cards are `submit-check` (was router), `grounding-check`, `brief-check`, `stuck-check`. Calls
  answer with decisions and the hook writes the note from them (user: dynamic texts that say what to fix).
  `config/hooks.json` holds only modes (user: predicates, texts and the verify wiring live in TypeScript).
  New: `lookup-first` (submit-check says the message needs a fact looked up: a hint before the run),
  `lookup-skipped` (that was said and nothing was looked up: one continuation, no call), grounding claims with a
  kind (`unsupported` / `contradicted`) and a note per kind, `did {hook, said, did}` for every submit hook and one
  said -> did table in `sessionstats`. Old names still read: `NUDGES_DISABLE`, `NUDGES_CONFIG`, `SKILL_JUDGE_MODE`,
  `ROUTER_DELEGATE_MODE`, and old logs in the stats tool. Live cases: submit-check 16 of 16, grounding 21 of 22.
  Rule line and web-research (same day): a fact carries its source or "(from memory, unverified)", with two
  examples; research answers are written from a notes file.
  Not yet: `remember` and the clarifying question are
  further fields of submit-check (memory phase).
- Verbatim pre-check before the grounding judge (2026-11-10): `specifics()` / `notSeen()` in `rules.ts` take the
  numbers and capitalised names of the final answer and look for them in everything the session was shown (the
  branch's tool results, user messages, helper reports, and the run's own results). Missing items are appended to
  the judge's evidence and logged. `judge.precheck`: `shadow` (shipped: the judge always runs), `skip` (nothing
  missing = no judge call, `mode: verbatim-ok`), `off`. Deviation from the approved text ("all found -> no judge"):
  both wrong-relation errors seen so far (Seth Rogen as Zazu, One Pace as a Naruto cut) have every token on the
  page. Replay over the 12 judged answers on disk: 4 all found (judge ok on all 4, one of them the One Pace answer
  the judge itself missed), 8 with something missing (judge: 4 flag, 4 ok). So a skip saves about a third of the
  calls (~1 s each), not most. Judge cases: grounding 22 of 22 with the new card line.
  `sessionstats.py`: pre-check table; `--since` now applies to the side-call, router and judged tables too (they
  counted every session: 59 router calls shown for a day that had 10).
- Post-mortem 2026-11-10 (same day as the grounding commit, so no session had run on it): nothing to promote or
  drop. Seen in the 4 real sessions before it: 2 of 2 delegations read the report file (both reports fit the new
  cap); `brief-check` passed a brief with a wrong "likely" guess (1 of 2); a helper's flagged claim was repeated by
  the main answer and passed there (the report supports it); 3 of 5 spinner questions answered from memory.
- Grounding and first-use fixes (2026-11-10, on main, after the user's first two real sessions on round 3):
  - `ungrounded-claim` is live: a run that read sources and ends with claims no tool result supports gets one
    continuation ("check these, or mark them as unverified"), gated by `judge-grounding`. `unsourced-answer` (the
    same check for an answer given without reading anything) logs in shadow until its flag rate on ordinary chat
    is known; the card passes undisputed basics and claims marked unverified.
  - `judge.label` in `config/nudges.json`: each judge's waiting line ("Checking the answer against its sources…").
  - Skill `harness-help`: questions about pi or the harness are looked up (`/harness`, stats tool, README, pi
    docs) or answered "I don't know" (user: a skill, as in Claude Code). web-research: counts, dates and names
    carry a source, "(single source)" when there is only one.
  - Fixes: a run-end judge left pi's "Working" spinner on; helper reports were cut at 2.4K chars (now 6K / 60
    lines) so the model read the report file anyway; the grounding judge saw only 2K of the answer (now 8K).
  Watch: `nudges-harness:unsourced-answer` flags you agree with (>= 3 -> note), `ungrounded-claim` notes that were
  wrong (>= 2 -> back to shadow), `harness-help` loads (0 after a week of questions about pi -> router hint).
- Harness round 3, branch `harness-round-3` (2026-11-10; plan `~/.claude/plans/ok-actually-i-ll-leave-soft-globe.md`):
  - `delegate({agent, brief, mode?})` (agents-harness): through interactive_shell with a UI (background; attach,
    input, archive stay), a plain child without one; a finished helper's report arrives as one message (in the run
    the notice starts, steered in, or starting a run itself when the notice is lost). Live: 3 main turns per
    delegation in the TUI (was 4-5 plus a report-file read).
  - Rule engine: run-end and pre-delegate events, judge stage (`_lib/judge.ts`, `config/agents/judge-*.md`,
    `{ok, reason}`); `unchecked-edit` (note), `ungrounded-claim` and `brief-check` (shadow, judged), `judge-stuck`
    on the loop rules. `test/bench/judges.py`: 13 of 13 constructed cases, 0.2-1.1 s.
  - `/harness`; `sessionstats`: judged rules, delegate lines; benchmark: web tasks, `web-session`, helper columns.
  - Benchmark, same day, 2 repeats (web) / 1 (offline): offline 8/8, no slowdown. Web **direct** 10/10, 321 s model
    time, +53K main context; **delegate hint on** 9/10, helpers used in 5 of 10 runs (both JoJo, both obelisks, one
    pope), +19K main context (-64%; JoJo 15.6K -> 3.4K), wall time 707 s -> 1,092 s (+54%: a helper took 211-273 s
    on JoJo against ~100 s of model time direct). The one failure was a direct answer from memory (Zazu 1994).
    So: delegation buys context with time, as judged before; the hint is now followed (5 of 5 research runs that
    got it, against 5 of 17 before the tool).
  - In shadow the grounding judge flagged 4 of 22 answers (a count taken from memory, one from a headline, wrong
    line numbers twice) and passed a wrong one whose source was wrong (Stone Ocean "12 episodes" was on a page).
- Harness round 2, branch `harness-round-2` (2026-11-10; plan `~/.claude/plans/ok-actually-i-ll-leave-soft-globe.md`):
  - nudges-harness is one engine: `history.ts` (per-run call history), `rules.ts` (the table), `config/nudges.json`
    (mode note/shadow/off, cap per run 2, texts). Old nudges unchanged in trigger and text, counted per run (user
    prompt); log kinds are rule ids. New rules in shadow: `cycle`, `repeat`, `same-error` (Gemini CLI / Qwen Code /
    OpenHands signatures), `batch`. pi-death-loop-guard stays the hard block for identical calls.
  - checkpoint reworded for any kind of task (user 2026-11-10): "N turns of reading with nothing written down" ->
    plan or a notes file under `.agent/tmp/`; same trigger (a notes file is a write). Live: the model wrote its
    findings to `.agent/tmp/` right after the note (it chose the rules' scratch place over the `.agent/notes/` the first
    wording named, so the wording now says tmp). Replaces the open question of
    restricting it to runs that already edited.
  - toolcall-harness: a tool call lost at the output limit gets "write the file in parts" instead of "send it
    again" (cause `cut-at-limit`).
  - compaction-harness: optional thinking stubs in a stub batch (`COMPACT_STUB_THINKING=1`, off).
  - `test/bench/run.py`: 7 tasks x repeats x arms against the live model. Run of 2026-11-10 on `swift-160k`, 3
    repeats, arms interleaved: medium 20/21 passed, 1,167 s model time, 86.6K output (35.5K thinking); **high**
    19/21, 1,405 s (+20%), 108.8K output (+26%), 53.8K thinking (+52%): medium stays the default. All new nudges on:
    21/21, 1,174 s; none of the three loop rules fired on these tasks (so: silent on normal work, effect unproven).
    Two identical configs differed by 0.6% in total model time and by up to 3x on a single task: read totals.
  - Live: exttest `same_error_nudge`, `batch_nudge` pass; an interactive session on a real task (a `--perf-json`
    flag + test in a clone of this repo) finished in 13 turns with its test passing, and showed the batch note
    landing on a write result (fixed: only on a further lookup).
- perf-harness (2026-11-10, branch harness-round-2; plan `~/.claude/plans/ok-actually-i-ll-leave-soft-globe.md`):
  cache-harness renamed, new part `turns` (one log per model turn: tokens, duration, time to the first token, tool
  time, biggest tool-call argument); `sessionstats.py --perf` (time split, depth bands, slow turns by cause,
  thinking share, batching, replies at the output limit) also reads sessions from before the log. Baseline, 1,745
  local turns: thinking 55% of output, 18% of turns with calls batch, 68 turns over 60 s = 26% of model time, 1
  reply cut at the output limit with its tool call lost, 11 tool calls over 20K chars. Live: a cold 8.7K prefix
  took 8.1 s to the first token, warm turns 0.3-0.6 s.
- web-research skill: MediaWiki tables / blocked Fandom pages via the wiki's api.php wikitext (2026-11-09; second case
  after Fandom 403 on 2026-11-08: Wikipedia tables dropped by Readability, see Waiting).
- AGENTS.md: "Don't add facts the user didn't ask for unless you checked them this session" (2026-11-09; the Zazu
  answer added an unchecked 2019 voice actor, wrong, and bent a source that named the right one to fit recall).
- recap-harness (2026-11-09): Claude Code's away summary (2.1.319, read from the binary: 3 min after the turn,
  min(3 min, 0.8 x cache TTL), only while the cache is warm, terminal blurred, >= 3 user messages, >= 2 since the last
  recap, no draft, no background work, first 3 recaps say how to disable). Ours: 3 min idle, no focus check, no
  disable note (user), parent-mode side call on the cached prefix, a widget (UI only).
- Router in parent mode + "Judging…" widget (2026-11-09; session test: delegation kept ~19K out of the main context,
  but the lean router routed follow-ups as research and blocked 12-15 s behind a running scout with nothing on
  screen): the router sees the conversation (lean on the first message); TabbyAPI `json_schema` constrains its output
  (live: parent mode without it slipped into prose / a tool call in 2 of 7, with it 0 of 3; warm 0.3-0.5 s);
  side calls show a spinner widget with label + preview while they wait (pi draws neither the message nor its
  working indicator before before_agent_start returns); timeout 90 s, never skipped.
- Router hint, second round (2026-11-09; the first "a scout can do it" was read and declined: "just 1-2 web_search
  calls"): AGENTS.md says why context matters ("the scarce resource: everything you read stays in it, slows every
  later turn, is what gets summarized away"), replacing the first delegation bullet (+~20 tokens); hint "strongly
  consider a scout ... lookups that look like 1-2 calls often grow" (a directive was rejected by the user); skill part
  dropped when delegating; no hint in plan mode; `verdict-delegated` instead of a skill miss.
- JoJo post-mortem fixes (2026-11-09; the router said scout, the model researched page by page in the main
  context, ~40% of the growth was its own thinking: reconciling invented "memory" and counting by hand): router
  delegate verdict promoted to a hint (`ROUTER_DELEGATE_MODE`, default hint), router card names counts / lists /
  comparisons / current status across pages; AGENTS.md top rule: "the source wins over your recall" and
  arithmetic/counting/date math via `python3 -c`; delegation bullets trimmed (AGENTS.md net -74 chars); the
  edit-free checkpoint note points at a scout in the main session. Dropped: a question-type delegation rule in
  AGENTS.md (too specific; lives on the router card).
- Skills `debug` and `verify` (2026-11-09; +~90 always-on tokens): debug = reproduce, locate (scout for the reading),
  <= 3 hypotheses, fix, prove with the repro; verify = run the changed path through its real entry point (absorbs
  B7 run-app recipes). verify on worker/remote-worker cards. Router live: picks them for "test fails, no idea why"
  / "make sure the flag works".
- Delegation, moderate (2026-11-09; Claude Code's Explore/delegation prompts, its 2.1.319 restraint text not
  copied: opposite cost model): AGENTS.md says when to hand reading to `scout`/`answer` (several files/logs/pages
  you won't need verbatim; 1-3 known calls stay), guesses in briefs marked unverified, helpers check brief claims
  and open their report with the task as understood (+~75 tokens); fork header "the conversation above is
  reference, not work to continue"; `answer` checks stated facts. skill-judge -> router card (skill + delegate,
  delegate shadow only, `route {said, did}`); sessionstats "Delegation" section (baseline above).
- Unlisted skill loads logged 2026-11-09: a model read of a skill not in the session's prompt list (hidden helper
  skill, or not given to the agent) is `skills-harness:load-unlisted`; never blocked (skills advertise, not enforce).
- Extension naming 2026-11-09: 24 extensions -> 19 `<subject>-harness` (bash, read, edit, web, tags, thinking,
  nudges, toolcall, images, agents, remote, compaction, cache, memory, skills, commands, shell-archive; pi-guard /
  pi-plan keep upstream names). Merged ones keep their old extensions as parts (`edit-harness/path.ts`...);
  off-switches `<SUBJECT>[_<PART>]_DISABLE` with every old name as an alias (`_lib` `disabled()`); log `ext` =
  folder name, sessionstats counts old names under the new ones (path/write `block` -> `path-block` /
  `write-block`); persisted entry types (`compaction-manager` stubs, `coding` done-when) keep their names. README
  gets an "acts" column. Pure refactor: whole-stack scenario output byte-identical before/after.
- Web fetch round 2026-11-09: web notes moved to web-save; refetch of a URL that already failed is blocked
  (`repeat-blocked`, one retry for timeout/network/429/503); curl-impersonate (`curl_chrome146`) for page fetches;
  Crawl4AI 0.9.5 headless fallback (user service, token) - Reddit + YouTube results pages now return text,
  npmjs/fandom 403 stay blocked; npm patch 0003 keeps 404/410 final (the fallback rendered Wikipedia's not-found
  page as content); `screenshot.py` in the web-research skill. Not done: YouTube transcripts via yt-dlp - YouTube
  asks to sign in ("confirm you're not a bot") from this IP; cookies would be authFetch-style access (excluded).
- Refinement round 2026-11-09: fetch-failed note + curl-after-fail log (harness-guard), web-research line;
  sessionstats skills table (baseline 81 sessions: recall 3, web-research 2, code-search/wait-and-watch 0);
  pi-guard 0011 children inherit session approvals; side calls (`_lib/side-call.ts`, `modes: side` cards) +
  skill-judge in shadow; AGENTS.md examples for report, memory line, web lookup, brief (+~50 tokens). Live:
  judge 4/4 right on test prompts, ~400 ms, ~240 prompt tokens; parent-mode side call on a 15.5K prefix 0.3 s with
  15,360 cached (cold 13.5 s), and the main request after it still 15,360 cached (no eviction).
- Fetched web text marked as untrusted (2026-11-09, harness critic #11): harness-guard prepends one tagged line
  (~25 tokens) to non-error `fetch_content` / `web_search` / `get_search_content` results. Watch: prefix-audit
  UNEXPECTED stays 0. Fingerprinting retried denials (critic #17/#18): dropped (targets can't be pulled out of
  arbitrary shell/Python reliably; the guard texts already say don't work around a block).
- Compaction failure breaker (2026-11-09, harness critic #1; Claude Code `mfr=3`): `compact-failed` logged for
  every failure (pi emits it on all paths, also the idle `ctx.compact`); 3 in a row cancel automatic compaction for
  the session, one notice; `/compact` always runs. Watch: `compaction-manager:compact-failed` / `breaker-tripped`.
- sessionstats: how runs end (harness critic #9) + length stops; `--cache` misses by cause (2026-11-09). First
  run (local, 4 days): 94.2% hit; re-read after the first request ~1.48M tokens: stub batches 482K, compactions
  420K, previous reply re-rendered 276K (normal), 3 UNEXPECTED prefix breaks 210K (2026-11-07), thinking-level
  changes 76K. Remote: 125 provider-side misses, 2.47M tokens, with our prefix unchanged (OpenRouter routing to cold
  endpoints? `allow_fallbacks: true`). Runs: 87% completed, 7% aborted, 5% unfinished, 0 length stops.
- Compaction point = window - 32K for every provider (2026-11-09, your call; was ~76%, max 160K). 32K = the turn
  that crosses the point (tool results + reply up to 16K incl. 8K thinking) + the summary request. 64K now
  compacts at 32K; 256K at 229K. Risk: the 160K cap was for cold re-reads near pi's 5-minute request timeout
  (2026-11-05); watch for a timeout on a cold request above ~160K (after a server restart or a tier switch).
- Turn cap for spawned children (2026-11-09, harness critic #14; Claude Code forks: `maxTurns: 200`): card field
  `maxTurns`, default `turns.default` 100 in models.json (texts there too); scout 30, answer 8, remote-worker 150,
  from past children (scout <= 12 turns, worker 27-93, remote-worker up to 102). Warn note at max - min(5, max/3), every tool call
  blocked from max, abort after 2 more turns, report marked "stopped at the turn limit". Brief's run only.
  Watch: `spawn-guard:max-turns-*` logs.
- Remote models via OpenRouter (2026-11-08): providers `remote-256k` (= local-256k compaction) / `remote-1m`
  (`tools/gen-remote-providers.py`), preset `deepseek` (V4.1 Flash 1017; your choice: one model, no EU-only),
  `tools/pi-remote` (`--1m`, `--no-think-cap`), cards `remote` / `remote-worker` (always ask), `remote-guard` (ZDR
  routing forced + per-call cost log), compaction-manager and spawn-guard treat remote like local. Switching rules:
  a remote fork/spawn sends the conversation/brief to OpenRouter only after your approval; a remote parent spawns
  `model: local` types locally and `inherit` types on its own preset and window (also after `/model`); local KV
  and the provider's prompt cache are separate (a fork across them reads cold); compaction follows the window
  of the provider in use; limits per pool (`local` 2, `remote` 2).
- Lean agent type `answer` (2026-11-08): `systemPrompt: replace`, `agentsMd: false`, effort `off`, read/grep/find/ls;
  first request 1,194 tokens (scout ~5.6K); memory and pi-plan honour `PI_AGENT_LEAN=1`
- Answer agent for long pages (2026-11-08): replaces the 12K refusal (which never ran: pi loads pi-web-access's
  bundle dist/index.js, not the .ts files; patch 0002 carries 0001 into the bundle, generated + checked). Over 10K tokens the page is saved, the answer
  call gets an outline + 8K window and reads on with find_in_page/read_page (pi-web-access patch 0001); search
  answers via `workflow: "auto-summary"` (`summaryModel: current:off`); skill/AGENTS name `mode: "answer"`
  (a scout's prompts without it were ignored); web-save decides by `input.mode`
- One global thinking cap (2026-11-08): per-type budgets dropped (their reason, keeping one shared prompt for
  children, is gone with per-type effort; 3 hits in 1,233 local replies; scouts never hit theirs). Presets
  local-small/local-medium removed; types differ by effort only
- Answer-mode size cap (2026-11-08): a scout's `fetch_content` answer on a 299K-char page sent 69K tokens cold to
  the local model (answer model = session model) and stalled the parent 60 s. `fetch.answerMaxTokens` 12000 (npm
  patch pi-web-access 0001, package pinned 0.46.0): longer pages are refused, web-save saves them, AGENTS.md says
  to search the file
- Agent cards v2 (2026-11-08): Claude-style frontmatter (`name` = spawn key, `model` preset, `effort`, `tools`,
  `disallowedTools`, `skills`, `isolation`) + `modes`/`spawn`/`nudge`; `config/agents/models.json` (presets with
  thinking budget, limits, every spawn/fork text). Forks never touch the prefix: the card goes into the fork message
  (effort = the template's own sentence), spawn-guard blocks the card's tools; any type may fork (npm patch 0002);
  general is `general` (no more key `pi`); pi-guard `spawn:default` for a spawn without agent
- Agent types for spawned helpers (2026-11-08): `config/agents/{scout,worker,general}.md` + `tools/pi-agent` +
  `tools/gen-agents.py`; full tier window for every type (switching costs ~1 s from the RAM/SSD cache tiers);
  pi-guard patch 0010 (`spawn:<key>`), spawn-guard (type keys, nudge, STOP note before forks, per-location limits,
  children write `.agent/reports/` and exit), thinking budget per type, interactive-shell tool text patch,
  `local-child` provider retired (3406684..)
- pi-btw removed (2026-11-08): every /btw was a full cold re-read; cache-warm replacement parked under "Your decisions"
- compaction-manager: `/compact-stub` (stage 1 on demand + pre-warm); the summary format now reaches every compaction
  path (threshold and `/compact` used pi's plain one) (2026-11-08)
- 782acca pi-plan cache-stable (N-L3-1): constant system text, same tool list, mode as tagged messages, tool_call
  enforcement; approved plan -> `.agent/plan-<name>.md` ticked from [DONE:n] (B16); named plan files
  `.agent/plan-<task-name>.md` (rule + compaction-manager re-attaches only this session's plan) (2026-11-08).
  To verify live: one /plan round trip logs no `cache-break-UNEXPECTED`.
- Dynamic tiers: `llm-serve@<model>-<ctx>k` (64-256K, 16K steps), DFlash2 always, cache picked from the context by a fitted memory model, fit check before load; pi providers local-64k..256k (2026-11-06)
- Tiers named model + size for every combination: `swift|swiftheretic-128k|192k|224k` (192k/224k renamed to swift-*, new `swiftheretic-192k`, not yet load-tested; 2026-11-06)
- ebc78fe shell-archive: interactive-shell output logs kept 30 days in `~/.pi/agent/shell-logs/`
- eb19c60 ctrl+backspace deletes a word; 26cbe4b improvement-loop runbook; d87ca20 skill conventions
- fed2d2a live tests: memory, recall, HTTP error page
- cbf120b README conventions + prefix budget (~7.7K: rules 1.7K, skills 0.7K, tool schemas 4.0K)
- 2674d02 rule: bash without a timeout stops at 300 s
- ddc7831 sessionstats `--tokens`, `--propose-allow`, errors by last line
- 3353b9f AGENTS.md: memory loaded by the harness, plan file, `/handoff`, misfit clause; pi-child preamble
- f10131c web-research skill
- f8728c8 non-interactive git env; wait-and-watch crash trigger
- 74c8bd7 shorter re-read stub, read-limit cue, zoom warning first, exit-cue audit
- 7fab589 plan and edited files re-attached after compaction
- 5ee4fe9 same-name files on a missing read, oldText hint, soft block on > 200-line rewrites
- 065556e `/review`, `/commit`, `/done-when`, `/memory-init`
- 46b3f41 bash-hints: fix cards, HTTP error pages, default 300 s timeout; saved outputs mode 600
- 26c9b3b nudges: edit-free turns (the old classifier never fired), no tests ran is not a pass
- f1b615e handoff notice to you only (was an exit cue); idle summary adds tried-and-failed
- 640640a recall skill (search earlier sessions)
- f26ff0c memory: `<memory>` + `<today>` loaded at session start, `/remember`
- Before 2026-11-05 evening: bash-cap, web-save, context-guard, write/path/spawn guards, staged compaction,
  thinking budget, loop-breaker, dropped-call, syntax-check, image-zoom, pi-guard (+ patches 0001-0009),
  harness-guard, prefix-audit, wait-and-watch skill, single-repo install (see `git log`).
