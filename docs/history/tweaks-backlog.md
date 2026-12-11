> **Superseded 2026-11-05 night:** the live backlog is `~/Documents/local_llm/pi-config/BACKLOG.md`. This file is
> history (statuses in tables A-H are not kept current).

# Tweaks backlog: local Qwen + pi (single source of truth)
Started 2026-11-05 overnight. Ranked by context efficiency for local coding (tokens saved / added, prefix-cache
impact) first, robustness second (user priority). Status: PROPOSED (needs user OK) / APPROVED / APPLIED / DROPPED.
Nothing below is applied unless the status says so. Update this file whenever an item changes state.

Sources: R1 = harness-research-2026-11-04.md, C = claude-prompt-distilled.md, R2 = harness-forum-research-2026-11-05.md,
R3 = harness-sources-2026-11-05.md, R4 = harness-tools-web-subagents-2026-11-05.md, R5 = harness-personality-2026-11-05.md.

## A. Settings / config (0 prompt tokens)
| # | Tweak | Effect | Evidence | Status |
|---|---|---|---|---|
| A1 | `~/.pi/agent/web-search.json`: `maxInlineContentChars: 6000` (default 30,000 verified), `image.enabled: false`, source_check/raw off | web call <= ~1.5K tokens; no video-frame floods (the 28K-token results of 11-04) | source-read (R4), verified default | PROPOSED |
| A2 | pi `shellCommandPrefix`: `export NO_COLOR=1 TQDM_DISABLE=1 PIP_PROGRESS_BAR=off PAGER=cat GIT_PAGER=cat` | no color codes / progress bars / pagers in tool output | widely used (mini-SWE-agent), setting verified in docs (R3) | PROPOSED |
| A3 | Thinking cap via Tabby `reasoning_budget_tokens` (~8K) + `reasoning_budget_message`; pi side: models.json compat `thinkingTokenBudgetField: "thinking_budget"` + settings `thinkingBudgets` | stops thinking spirals; thinking stays in context (preserve_thinking), so saves context too | VERIFIED 2026-11-04 23:10: Tabby honours a per-request cap; pi docs have the field (models-configuration.md:129). CAUTION: a 200-token cap gave a wrong answer ("1000003 = 17x58823"), so keep it generous and watch real use | PROPOSED |
| A4 | pi-local `--exclude-tools add_directory,search_external_files` (or remove pi-add-dir, user undecided) | ~350 tokens/request | source-read (R4) | PROPOSED |
| A5 | Keep thinking level fixed per session (no per-turn switching): effort text sits at the top of the system prompt | avoids full re-reads | template-read (R5) | NOTE / rule for any future extension |
| A6 | presence_penalty: keep 0.4; ~1.0 only if loops persist | - | anecdote (R2) | NO CHANGE |

## B. Small local extensions (0 standing prompt tokens; ~20-120 lines each, sketches in ext-sketches/)
| # | Tweak | Effect | Evidence | Status |
|---|---|---|---|---|
| B1 | Stub old tool outputs in ONE batch before compaction (keep first msg + last ~10 results; only if >= 20K freed or after idle) | ~halves cost at same solve rate | measured, 2 papers incl. Qwen3-32B (R3) | PROPOSED (sketch to write) |
| B2 | Bash output cap: head + tail (~150 lines / 12 KB) + "narrow it" hint, full output to .agent/tmp/ | caps the biggest tool results; then drop the "pipe through tail" rule | widely used (R2/R3) | PROPOSED (sketch: bash-output-cap.ts, switch to head+tail) |
| B3 | Nudges appended to the newest tool result (cache-safe), stamped `[harness:<nonce>]`: exploration checkpoint after ~10-12 read-only calls; "already verified, report now" after a passing check with no edits since | fewer wasted turns | Qwen Code default (R3, R5) | PROPOSED (+ companion rule line, in proposal) |
| B4 | Syntax check after edit/write (<1 s: py_compile, node --check, bash -n, JSON), errors appended to the result | catches broken edits without a re-run | measured (SWE-agent ACI, R3) | PROPOSED |
| B5 | pi-plan patch: stop rewriting the system prompt with remaining steps each step (verified in src/index.ts:352) | removes one full re-read per plan step | source-read, verified (R4) | PROPOSED |
| B6 | Handoff nudge: one-time notice at ~100K tokens | fresh sessions earlier | widely reported (R2) | PROPOSED (sketch: handoff-nudge.ts) |
| B7 | Thinking-loop breaker (message_update + ctx.abort) | stops loops mid-stream | anecdote; Qwen Code ships it OFF (false positives) | TRIAL ONLY, after A3 |
| B8 | Edit-miss hint (closest lines on "oldText not found") | saves a re-read | widely used (aider) | ONLY IF logs show misses |

## C. Packages (source read, pinned)
| # | Package | Effect | Status |
|---|---|---|---|
| C1 | pi-mono-context-guard@1.8.0 (297 lines, no net/deps; spot-checked) | blocks re-reads of unchanged ranges, read limit 120, caps bare rg | PROPOSED (or local copy with limit ~200 + cache clear on /tree) |
| C2 | pi-handoff@1.1.9 | /handoff written in the same session (cache hit) | PROPOSED (test on pi 1.5) |
| C3 | pi-prefix-cache-compaction@0.6.0 | compaction 229 s -> 86 s (author, Qwen3.8-27B on 3090s) | PROPOSED; its `persist` writes to a NEW storage path -> user decides |
| C4 | pi-read-guard@0.1.13 | alternative to C1's read limit | ALTERNATIVE (pick one) |
| C5 | pi-loop-police@1.14.1 (1,220 lines) | thinking-loop abort | ALTERNATIVE to B7, trial only |
| C6 | pi-tool-repair@0.3.10 (text-call recovery OFF) | malformed calls | ONLY IF errors appear |
| - | Rejected: pi-subagents (fresh children replace system prompt, 16.9K lines), pi-anti-doom-loop, pi-context-budget, pi-smart-edit, pi-output-policy, @nicknisi/pi-handoff, persona prompts, Opus distills, control vectors | | DROPPED |

## D. Rules (prompt) - ~/models/plans/local-agent-rules.proposed.md (+ .diff), 50 lines
D1 merged rules file (focus/loops, reading, editing, scope, memory, images, spawns) - PROPOSED.
Pending inside it: D2 parallel-reads line (VERIFIED 2026-11-04: pi + Qwen made 3 reads in one turn; keep), D3 `[harness` line (only with
B3), D4 R5's 6-line working-style block (replaces 4 lines, net +2; not merged yet), D5 web "use fetch_content answer
mode for docs lookups" (~30 tokens, with A1), D6 spawn rules: fork only parents < ~40K, children at medium thinking.
When B2 lands, drop the "pipe through tail" line.

## E. Server / infra
| # | Tweak | Status |
|---|---|---|
| E1 | Fair scheduler proxy in front of Tabby (round-robin per session, short-first, aging) | IN PLAN, optional (user wanted it) |
| E2 | max_batch_size 2 | needs fit test; headroom now 0.7-0.9 GB -> likely only at smaller ctx |
| E3 | Newer TabbyAPI image (tool-arg JSON coercion fix PRs #513/#462) | PROPOSED, changes pinned digest -> user decides |
| E4 | Local SearXNG for web search | OPTIONAL |
| E5 | Tier lineup from 2026-11-04 night fits (swift-q/-long, swiftheretic-q/-long, heretic-160k) | files written, see morning report |

## F. Compaction policy (research: harness-sources-2026-11-05.md "Compaction" section)
What others do: Qwen Code min(0.85W, W-33K) = 98K/119K/147K/223K for 128K/152K/180K/256K windows, whole history ->
9-section state_snapshot, no verbatim tail, re-attaches 5 recent files; Gemini CLI 50% + keeps last 30% + masks old tool
output; opencode ~85%, keeps 15K; Codex min(limit, 0.9W); Claude Code at the limit; pi W-16384 (we override), keeps 20K.
No measured effective-context number for Qwen 27B (closest: Qwen3-32B RULER 128K ~84-86).
| # | Tweak | Status |
|---|---|---|
| F1 | Keep current thresholds (100K/120K/140K/200K): they match Qwen Code's ladder closely | NO CHANGE |
| F2 | pi's summary request is a FRESH prompt (verified compaction.md:276-291: conversation serialized to text, tool results cut to 2,000 chars, cache writes off) -> every compaction is a cold read of the serialized history. Fix = C3 pi-prefix-cache-compaction (summary appended to the cached conversation) | PROPOSED (raises C3 priority) |
| F3 | Stub old tool outputs in one batch before summarizing (= B1); makes the summary input smaller too | PROPOSED |
| F4 | [APPROVED 2026-11-05, to build: B1 + C3] Staged compaction: stage 1 = B1 stub old tool outputs in one batch at ~60-70% of the window (~90K on 152K tiers); stage 2 = LLM summary at the current threshold, made cache-warm by C3. Best setup in arXiv 2609.20804 (elision ~60% then summary ~85%) | PROPOSED (recommended) |
| F5 | 256K tiers: compact at ~160K instead of ~200K (no evidence for quality past ~128K; a cold read of ~130K serialized tokens is close to pi's 5-min timeout). User reverted this on 11-04 ("optimize later") -> re-proposed with the research | APPLIED 2026-11-05: pi reserveTokens 102144, claude-local CTX 160000 (backups *.before-256k-160k.bak) |
| F6 | Window sizes per tier unchanged (VRAM-bound; headroom above compaction absorbs big tool results). Daily default suggestion: a 152K quality tier | NO CHANGE / suggestion |

### F4 spec (explained to user 2026-11-05)
One rule for all tiers: summary point = 76% of window capped at 160K (128k 100K, 152k/160k 120K, 180k 140K, 192k 150K,
256k 160K); stub point = 70% of the summary point (70K / 84K / 84K / 98K / 105K / 112K).
Stage 1 (extension B1, `context` hook): at the stub point, if >= ~20K freeable, replace old tool-output bodies with
1-line stubs (file/command + line count), keep user/assistant text and the last ~10 tool results; one batch -> one
re-read of the slimmed context (~1-1.5 min). Size-triggered, not idle-triggered (our cache stays warm in RAM/disk).
Stage 2: pi summary at the summary point, keepRecentTokens 20K, cache-warm via C3 pi-prefix-cache-compaction.
Defaults pending user OK: 70%, keep 10, old thinking blocks NOT stripped. Needs: OK to write B1; C3 persist path choice.
F4 revision (user, 2026-11-05: "idle means we're not using it, so less disruptive"):
- Idle-first triggers: when the session is idle >= ~5 min AND Tabby /v1/status shows no running/queued job:
  stage 1 if context >= ~50% of the summary point and >= 20K freeable; stage 2 (ctx.compact()) if >= ~85% of it.
- Stage 1 must PRE-WARM, otherwise the re-read just moves to the next request: do the stub transform on the final
  payload in `before_provider_request` (so live requests and the warm-up are byte-identical by construction), keep the
  last payload, replay it stubbed to Tabby with max_tokens 1 while idle.
- Hard fallbacks if never idle: stub at 70% of the summary point, summary at the summary point (pi's trigger).
- Example 152K tier: idle stub > ~60K, idle summary > ~100K, fallbacks 84K / 120K.
- Later: E1 scheduler can run warm-ups at lowest priority instead of skip-if-busy.

## G. Plan review (2026-11-05) - decisions for the user
| # | Item | Status |
|---|---|---|
| G1 | Quality tier drift: user wanted 8,6+ AND ~120K compaction; Swift 5.0 can't do both (8,6 fits 128K) -> I used 8,4 @ 152K. Options: (a) Swift-heretic 4.5 bpw (erlidev SC_4.50 recipe; heretic-ara 4.5 fits 8,6 @ 168K) -> 8,6 @ ~160K; needs 52 GB re-download + ~70 min convert; (b) keep 8,4; (c) heretic-ara 8,6 @ 160K for uncensored quality | USER DECIDES |
| G2 | "Long" tiers (6,4 @ 180K) are shorter than the existing 192k (4,4). If long = longest: 4,4 @ ~224K (re-fit at tonight's desktop VRAM) or keep 192k and drop the -long tiers | USER DECIDES |
| G3 | Phase F4: (1) apply cheap settings first, (2) a few days of use -> count compactions + loop-guard warnings + context size from pi sessions, (3) build F4 only if needed, idle ctx.compact() first, stubbing+pre-warm last | PROPOSED |

## H. Lineup simplification + more context tweaks (2026-11-05, after user: "why keep 4.5?", "~128K is enough")
| # | Item | Status |
|---|---|---|
| H1 | Daily = 128K per model (Swift 5.0 / Swift-heretic 5.0), 8,6 (fits, 0.92 GB) or 8,8 if a fit test passes (est. +~150 MB), compaction ~100K; big jobs use existing 192k (4,4, ~150K). Resolves G1/G2: no Swift-heretic 4.5 conversion | PROPOSED (needs 8,8 fit test when GPU free) |
| H2 | Delete the 152K/180K tiers (swift-q/-long, swiftheretic-q/-long) + providers local-152k/180k if H1 adopted | PROPOSED |
| H3 | Retire heretic-ara 4.5 (17 GB) once Swift-heretic is liked in daily use | DONE 2026-11-05 (configs moved to old-2026-11-05/heretic-ara; model dir rm left to user) |
| H4 | preserve_thinking false (chatTemplateKwargs): strips thinking of turns before the latest user message; cost = re-read of the last exchange once per user message; likely biggest context saver | PROPOSED (trial a day each way) |
| H5 | Image extension: downscale tool-result images to <= 768 px, stub images older than N turns; replaces the 4-line image rule | PROPOSED |
| H6 | Short structured compaction summary (goal / decisions / files / failing tests / next; <= 2K tokens), via settings if pi supports it, else ctx.compact customInstructions | PROPOSED (check pi support) |
| H7 | Large-file guard: no full reads of lockfiles/minified/generated or >200 lines without range (context-guard / read-guard) | PROPOSED (with C1/C4) |
| H8 | System-prompt stability: no mid-day edits to rules/extensions/tool order; /spawn children at the parent's thinking level | PRACTICE |

## STATUS 2026-11-05 ~00:50 (overnight build; details morning-2026-11-06.md, checklist overnight2-checklist.md)
APPLIED (live since 00:29, install: ~/models/pi-ext/install.sh, undo: rollback.sh):
A1 web cap (web-search.json: 6000 chars, images off, source_check tool off) | A2 shellCommandPrefix |
A3 thinking cap -> as extension thinking-budget (8K first reply / 4K tool follow-ups, 8K after a failing result,
3K spawned children) | maxTokens 32768 on local-192k/256k | showCacheMissNotices |
B1/F4 compaction-manager (idle summary + stub/prewarm + fallback; tested) | B2 bash-cap | B3 nudges (+git streak,
verified) | B4 syntax-check | B5 pi-plan constant prompt | B6 handoff notice (in compaction-manager) |
B7 loop-breaker (thinking only) | B8 edit-hint | C1 context-guard local copy (limit 200, /tree, lockfiles) |
H5 image-zoom (read downscaled 768 + zoom_image with reason; whole image allowed) | H6 idle summary format |
H7 lockfile guard | S2/S4 spawn-guard (max 2, fork < 40K) | S3 children 3K budget at medium template |
D1-D6 rules (pi-ext/local-agent-rules.final.md -> ~/.config/llm-serve/local-agent-rules.md) |
H1/H2 tiers swift-128k + swiftheretic-128k (8,6), 152K/180K tiers moved to old-2026-11-05.
A/B ONLY (not default): H4 preserve_thinking false -> provider local-128k-nothink.
BUILT, being tested: E1 scheduler (LLM_SCHED=1). DATA: E2 batch 2 fits at 128K 8,6 (one sequence).
STILL LATER (downloads / user): C2, C3, C6, E3, E4, H3, laptop bundle.
UPDATE 01:35: E1 scheduler APPLIED (default ON, aging 8 s; A/B: total wait -25%, worst wait -24%; LLM_SCHED=0 bypass).
H4 preserve_thinking false: A/B done (T5 peak ctx -7% but slower, n=1) -> NOT applied, provider local-128k-nothink kept.
NEW APPLIED: path-guard ext (first write/edit outside the project blocked; repeat goes through).
FIX: image-zoom enforces >= 64 px per side (images < 32 px -> Tabby 500 and a broken session).
Morning tier: swiftheretic-128k. Report: morning-2026-11-06.md.

## STATUS 2026-11-05 morning (user decisions)
- C2 pi-handoff: INSTALLED (pinned 1.1.9). C3 pi-prefix-cache-compaction: INSTALLED (pinned 0.6.0, persist/background off,
  local patch: customInstructions honoured). E4 SearXNG: LIVE (user service, pi tries it first). H3 heretic-ara: RETIRED
  (model dir rm left to user). E2 batch 2: REJECTED (CUDA OOM on image lane, 9/62 errors). Long tiers -> 224K (both models).
- New: harness tag `[harness:xxxx]` + harness-guard (anti-spoofing, tags loop-guard), dropped-call (T2/T3 notify+resend),
  write-guard (read before overwrite, like Claude Code), rg truncation note, rules "Harness notes" section.
- Still open: C6 pi-tool-repair (only if errors), E3 newer Tabby image, laptop bundle sync + commit,
  content-based generated-file detection (header markers / minified line length) = idea.
- C6 pi-tool-repair 0.3.10 reviewed 2026-11-05: safe code, but DON'T install as-is — its phantom-tool-use handler
  (no config switch) turns Tabby's empty tool call into a non-retried error before turn_end, which disables our
  dropped-call recovery. Option if malformed args ever show up: local copy with tool-repair.ts:161-170 removed.
- harness-log (2026-11-05): every pi-ext firing -> session entry customType "harness-log" {ext, kind, ...}; report with
  ~/models/bench/sessionstats.py [--since DATE] [--details ext[:kind]].

## STATUS 2026-11-05 late morning: pi-guard (permission prompts) LIVE
- C7 pi-guard@1.6.0 (jdiamond): vendored in ~/models/pi-ext/pi-guard with 7 local patches (local/README.md):
  trust-aware project rules, user denies always win, "always allow in this project" (stored in the global
  settings), bash deny blocks, risky env prefixes ask, denyText (secret paths), redirect gaps, decision logging,
  PI_GUARD_NO_ASK for children, "./**" project globs.
  - Code review: clean (no network, no exec, no install scripts).
  - Not a sandbox: python/node/awk are allowed.
- Config template pi-guard/local/guard-config.json (lenient allowlist; asks for destructive/outside-project
  actions; denies credentials). harness-guard tags block messages with a per-reason "don't retry or work around"
  hint. The rules file lists the new note kind.
- Tested: mock suite (test/test.sh, 5 scenarios), a real pi -p smoke test, and an exttest rerun.
- Later: from sessionstats `pi-guard:decision-*`, promote commands you keep approving into guard-config.json;
  an OS sandbox (bubblewrap) only if untrusted repos or unattended runs come up.

## STATUS 2026-11-05 midday: review fixes, versioning, tests
- Review + independent audit fixed (all in ~/models/pi-ext git history, Conventional Commits, each with a test):
  - harness-guard quoted every "[harness" (broke editing the harness sources) -> tag-shaped foreign tokens only,
    also in custom messages; block texts tagged only for real error results.
  - Pre-warm and the prefix-cache warm-up now run the shared harness:finalize step (byte-identical prefix).
  - Install-wide harness tag (~/.pi/agent/harness-tag): forks/children keep the cache.
  - One ordered manifest (package.json) instead of 15 links (pi loads dirs unsorted).
  - context-guard: real returned range, 2nd identical read passes, rg | head only on a plain rg.
  - ~/@ paths like pi (pi-guard patch 0008: ~/ writes were "inside the project").
  - Context-lost signal: write-guard/context-guard/nudges reset per file after stubs/compaction.
  - Summaries leave out harness notes (compaction-manager + npm patch 0002).
  - pi-guard 0009: background agents can't run !cmd or change /guard; config misfires fixed.
  - nudges count turns; image-zoom/bash-cap write nothing into the repo; syntax-check skips JSONC.
  - compaction-manager: handoff note at 0.6 x S (rules updated), every action logged.
  - New prefix-audit extension: logs every prefix-cache break (expected vs UNEXPECTED).
- Tests: 76 unit tests (`npm test`, ~3 s, pre-commit hook), exttest.py 19/19 live, staged-compaction run:
  3 stub batches = 3 expected cache breaks, 0 unexpected; continued session served from cache.
- Versioning: ~/models/pi-ext is a git repo; the bundle repo has it as a submodule plus a desktop/ snapshot and a
  secret scan in sync.sh. Commits local only.
- Later: pi-plan changes the system prompt 3x per plan (reviewer 17); interactive_shell `input` to a non-pi
  session the user approved is not re-checked (approving a shell = approving what's typed into it); laptop /spawn
  children have no PI_GUARD_NO_ASK (no pi-child wrapper there).

## STATUS 2026-11-05 afternoon: one repo, waiting skill
- Single repo ~/Documents/local_llm/pi-config (pi-laptop-bundle + pi-ext merged, full history): pi package loaded
  in place via settings `packages` ("~/Documents/local_llm/pi-config", first), install.sh for every machine (desktop
  auto-detected), sync.sh back, one link ~/.pi/agent/AGENTS.md. ~/models/pi-ext = old copy (delete when happy).
- skills/wait-and-watch + rules: blocking waits only up to ~30 s, longer ones via interactive_shell monitor/dispatch
  in the background; pi-guard lets tail/rg/grep monitors start; loop-guard notes point at the skill.

## I. Claude Code steering, multi-lens review (2026-11-05 evening) - APPLIED 2026-11-05 night (ticks + commits in J; K-A4 kept by user)
Source: cc-steering-backlog-2026-11-05.md (134 candidates scored by 5 blind lenses + resolver + completeness critic;
workflow ~/Documents/local_llm/.claude/workflows/pi-steering-review.js, evidence pi-session-evidence-2026-11-05.md).
Ids are the backlog file's (B = brainstorm idea, N = new from a lens, K = this file). Ship each bundle as one change
(one cache break). Supersedes overview items 1-14 of cc-steering-overview-2026-11-05.md.
| Bundle | Items | Expected | Status |
|---|---|---|---|
| A rules/prefix | B34+N-L3-2 lean AGENTS.md (delete rules their notes repeat), B30 harness-notes section ~70 tok, B83 spawn section 2 lines, B93 pi-child constant preamble, B78 shorter wait-and-watch description | ~-400..-600 always-on | PROPOSED |
| B note texts | B86 delete model-facing handoff note (keep UI notify), B89 nudges: count turns since last edit (drop READONLY_BASH), N-L3-3 shorter unchanged-read stub, B63 read-limit cue vs pi's "offset=N to continue", B65/B66 note template pass, N-L5-1 exit-cue grep gate | no mid-task wrap-ups; nudge fires | PROPOSED |
| C detectors/config | B36 no-tests-ran, B37 5 error-signature cards, B57 non-interactive git env, B14 crash trigger in wait-and-watch example | 0 false "verified" | PROPOSED |
| D measurement | B99 sessionstats token share + never-fired, B71 tool-schema token count, N-L1-5 new LOG kinds, B100 --propose-allow (user edits guard-config) | numbers for the rest | PROPOSED |
| E conventions | B102 triage key, skill-description budget, env off-switch + LOG kind per detector, ask budget | 0 runtime | PROPOSED |
| standalone | B84 one shared compaction summary spec (tried-and-failed, verbatim constraints, next step); K-A4 = A4 (user call) | | PROPOSED |
| Next (try+measure) | N-L1-1 web-research skill (drafted from the 191-turn session, B104), N-L1-2 HTTP error-page note on curl/wget, N-L1-4 zoom warning first, N-L4-1 session-start memory attach | | PROPOSED |
- Checkpoint: re-run the workflow after >= 10 real sessions (new evidence file; only L1 + resolve + writer re-run).

## J. Implementation checklist (started 2026-11-05 night) - tick when committed in pi-config
Plan: ~/.claude/plans/these-are-nice-i-wobbly-crown.md. Ids from cc-steering-backlog-2026-11-05.md. Kept out: K-A4
(user keeps the add-dir tools). Not needed: N-L2-5 (rules sit in the system prompt, which survives compaction).
Memory and state
- [x] M1 (f26ff0c) memory extension: shared + project memory as a frozen `<memory>` section, ~400-token budget, oversize notify (N-L4-1)
- [x] M2 (f26ff0c) `/remember [-g] <text>`: dated line stamped with the session id
- [x] M3 (f26ff0c) today's date as a frozen section (B73)
- [x] M4 (640640a) recall skill + recall.py: list / search / show over past sessions
- [x] M5 (f1b615e) handoff: model-facing note removed, UI notice points to /handoff (B86)
- [x] M6 (f1b615e) idle summary adds tried-and-failed + verbatim constraints to the shared format (B84)
Continuity
- [x] C1 (7fab589) plan file `.agent/plan.md` (checkbox steps) re-attached after compaction (N-L4-3)
- [x] C2 (7fab589) files-touched pointer list after compaction, "re-read only what the next step needs" (B85)
- [x] C3 (065556e) `/memory-init`: model writes a short project memory (build/test commands, layout, gotchas) (B11)
Coding
- [x] K1 (065556e) `/review`: diff pre-injected, findings as file:line + failure, or (none) (B1)
- [x] K2 (065556e) `/commit`: status/diff/log pre-injected, conventional message, never push or --no-verify (B5)
- [x] K3 (065556e) `/done-when <cmd>`: check runs before the agent settles; failing output sends it back, max 3 rounds (B55)
- [x] K4 (5ee4fe9) edit-miss hint: "oldText = 1-3 unique lines copied from a fresh read" (B19; B69 if pi numbers lines)
- [x] K5 (5ee4fe9) soft block on whole-file rewrites of existing files > 200 lines, repeat to force (B44)
- [x] K6 (5ee4fe9) closest paths on a missing file (B68)
Notes
- [x] N1 (26c9b3b) nudges: count edit-free turns, drop READONLY_BASH, no exit cue (B89)
- [x] N2 (26c9b3b) no-tests-ran is not a pass (B36)
- [x] N3 (74c8bd7) shorter unchanged-read stub (N-L3-3)
- [x] N4 (74c8bd7) read-limit cue vs pi's "offset=N to continue" (B63)
- [x] N5 (74c8bd7) downscale note leads with the zoom warning (N-L1-4)
- [x] N6 (74c8bd7) exit-cue / circumvention audit of every note (B65, B66, N-L5-1)
Bash
- [x] B1 (46b3f41) error cards for failed commands: venv, python3, port in use, OOM, not installed (B37)
- [x] B2 (46b3f41) HTTP error page note for curl/wget (N-L1-2)
- [x] B3 (46b3f41) default bash timeout 300 s when none given, explicit timeouts respected (B48)
- [x] B4 (46b3f41) saved full outputs mode 600
Config and skills
- [x] S1 (f8728c8) non-interactive git env in shellCommandPrefix (B57)
- [x] S2 (f8728c8) wait-and-watch crash trigger + shorter description (B14, B78)
- [x] S3 (f10131c) web-research skill (N-L1-1)
Rules
- [x] R1 (3353b9f) AGENTS.md: memory, handoff, waiting, spawn, notes list + misfit clause (bundle A)
- [x] R2 (3353b9f) pi-child constant preamble (B93)
Measurement
- [x] D1 (ddc7831) sessionstats --tokens: prefix/tool-schema breakdown, note share, never-fired (B99, B71)
- [x] D2 (ddc7831) tool-error:other broken down by first line (N-L1-5)
- [x] D3 (ddc7831) sessionstats --propose-allow (B100)
Wrap-up
- [x] T1 (fed2d2a) live exttest cases: memory, recall, http error page, done-when
- [x] T2 (cbf120b) README overview + conventions (bundle E)
- [x] T3 (fed2d2a) install.sh + live run
