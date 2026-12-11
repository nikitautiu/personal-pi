# pi proactive brainstorm — 2026-11-09

Restart of the refinement brainstorm after the Claude-reverse-engineering phase. The 2026-11-08 shortlist
(`claude-harness-brainstorm-2026-11-08.md`) is partially built: #1 compaction breaker, #5 child turn cap, #8
untrusted-data framing are Done; #2/#3/#4/#9 etc. are not. This doc is **proactive** (ways to improve, not just
failure containment), organized by layer, and graded for local inference.

## 0. Frame

**Constraints** (unchanged): one RTX 3090, Qwen3.8-27B hybrid (linear-attention layers → context resume needs the
recurrent checkpoint near its end), dynamic tiers 64–256K, prefix cache sacred, 1 shared GPU so async work competes
with live turns, small model (needs determinism, not persuasion).

**The two pillars for ≤200K local inference** (user, 2026-11-09):
1. **Context economy** — pay less per token, keep the prefix warm, make big artifacts referenceable instead of
   resident.
2. **Steering** — get the small model to do the right thing with minimal always-on text and maximum mechanical
   enforcement.

**Standing principles** (README Conventions, reaffirmed): 0 always-on tokens (or ≤50); prior art first; cheapest
form first (mechanism > timed note > user command > skill > rule line); every detector gets a `*_DISABLE` env +
LOG kind + countable trigger; no live-path side models / fan-out (rejected list).

## 1. Baseline (measured, 2026-11-05..09)

- First-request prefix **~7.7K + 0.35K (pi-plan) + ≤0.4K (memory)** = rules 1.7K, skills 0.7K, pi sections ~1.2K,
  tool schemas 4.0K (interactive_shell 1.5K).
- Cache: **94.2% hit** over 4 days; re-read after first request ~1.48M tokens (stub batches 482K, compactions 420K,
  previous reply 276K normal, 3 UNEXPECTED breaks 210K, thinking-level changes 76K). Remote: 125 provider-side
  misses / 2.47M (OpenRouter cold endpoints, `allow_fallbacks`).
- Surface: 24 extensions + 6 npm packages (pi-prefix-cache-compaction, pi-handoff, pi-death-loop-guard,
  pi-interactive-shell, pi-web-access, pi-add-dir); 5 skills (code-search, recall, wait-and-watch, web-research,
  + steam-cdn-pull global); 6 agent cards (worker, scout, general, answer, remote, remote-worker).
- Backlog: 3 Next, ~40 waiting-for-evidence (each with a trigger), ~15 rejected (with reasons).
- pi-as-is-surface (2026-11-08) lists the per-layer MISSING lines; several items below close those directly.

## 2. Brainstorm by layer

Tags: [new] idea, [extend] grows an existing mechanism, [adopt] prior-art port, [parked].

### L0 Serving / tiering

**A1 [new] Cold-tier routing for internal requests.** Summary/compaction, idle pre-warm, answer-mode, and
auto-summary requests don't need the 160K+ tier. Route them to the 64K tier: cold 64K prefill is far faster than
cold 160K on one GPU (the 160K cap existed exactly for cold re-reads near the 5-min timeout, 2026-11-05). The
machinery exists (`llm-serve@<model>-<ctx>k`, providers `local-64k..256k`); the change is in compaction-manager /
pi-prefix-cache-compaction / web-answer picking the provider for *their* requests. Verify: how the compaction
plugin selects its model today, and that a summary from a different provider stays valid (the summary request is a
fresh context — no session prefix needed, so a cold 64K is fine). Same shape as Claude Code's WebFetch remote-answer
model (our backlog already has the web variant parked).

**A2 [new] Request fallback ladder.** On 500/OOM/timeout from a tier, retry that *internal* request once on the
next-smaller tier. Live user turns get a note, never a silent downgrade. Closes pi-as-is §1 MISSING ("no fallback
rung, no smaller-window retry"). Cheap: two call sites (compaction-manager, web answer).

**A3 [parked] Recurrent-checkpoint pinning across context switches.** Hybrid-model specific; needs Tabby-side
support (no API today). Revisit when the tier planner adds it.

### L1 Context economy (harness mechanisms)

**B1 [new] Unified large-output registry.** bash-cap (`$TMPDIR/pi-bash-cap/`), web-save (`$TMPDIR/pi-web/`) and
read-limit cuts already save big artifacts to files — in separate dirs with no shared index. Add one
`outputs.jsonl` (path, source tool, bytes, lines, session, ts) written by the three extensions; plus a
`large-output` skill with a bounded recipe:
`python3 -I <skill>/peek.py <path> <start> <end>` (read-only, capped). No new tool schema. Payoff: re-fetching a
chunk of a big output is ~200 targeted tokens instead of a re-dump; "what did that command output" stays answerable
after compaction; post-compact re-reads become mechanical.

**B2 [extend] Type-aware stage-1 decay.** compaction-manager keeps 10 tool results full; make the stub policy
recency+type weighted — old bash outputs → 2-line tail, old reads → header + range, newest 3 stay full. Big
tool outputs are what fill a 200K window with a local model; this attacks the fill rate directly. Small change in
the stub policy; count freed tokens in the LOG.

**B3 [new] Skill-description budget.** 5 skills × ≤35 tokens today. Cap the total (say 300 tokens) and degrade to
name-only beyond it. Verify: does pi expose a skill-rendering hook (extension) — if not, enforce by convention
(don't add a 6th skill without cutting one). Cheap insurance, zero cost now.

**B4 [new] Deterministic state trailer on big outputs.** One appended line (bytes / lines / offset / saved path) on
tool results over a few KB, written by an extension. Append-only → cache-safe; makes context-guard cues and B1
re-fetches mechanical. May fold into B1.

**B5 [extend] Byte-stable forks & /resume** — backlog item, keep; list it here as a pillar (frozen
`<memory>`/`<today>` reused). Trigger already defined (≥3 cold forks).

**B6 [extend] Compaction summary carries the artifact inventory.** Our post-compact re-attach already gives plan
file + edited files. Extend the summary instruction to list big saved artifacts (from B1's index) so a compacted
session knows where its outputs live. One line in the summary format.

### L2 Steering (notes / nudges / guards)

**C1 [new] Answer-agent as async classifier** (user's 2026-11-09 idea, worked out). Pattern: a long context that
prefills **from the RAM/SSD cache tier** (fast), tiny output, runs **offline** (idle timer like compaction-manager's,
nightly, or at task boundary), in its own `pi -p` invocation — never touches the live conversation, never competes
with a live turn. Jobs (each = answer-style card, effort off, cost-logged like remote-guard):
- **C1a brief audit before spawn** — does the brief contain unverified claims stated as fact? (the brief-prime
  failure mode, 2 observed sessions, 2026-11-08). Returns claim lines with no source in the session. Runs between
  the parent writing the brief and the child starting; the parent's recent context is warm, so it's one cheap
  prefill. New integration point in spawn-guard.
- **C1b session-end state** — classify the ending (done / unfinished / blocked / abandoned), extract durable-fact
  candidates for memory (same shape as backlog B98 offline correction mining), list dirty files. The concrete
  "dream" candidate that respects the rejected list (no background agent, no live GPU cost).
- **C1c post-compact re-read selector** — given summary + B1 index + plan, propose the 2–3 exact file ranges the
  next step needs (today the rule says "re-read only what the next step needs" and the model does it itself).
- **C1d note-quality audit** — which harness notes were ignored/misread (offline loop for note wording).
Gate: idle-only + manual command override; each job logged with tokens + seconds.

**C2 [new] Denial budget for reworded retries.** pi-as-is §7 MISSING: the death-loop guard needs *identical* calls;
nothing counts a reworded retry of a blocked/denied action. Mechanism: normalize the tool call (tool + path stem /
command verb, case+whitespace stripped); after 3 similar blocks/denials per prompt, one strong "stop this line of
action" note; further ones logged silently. Mechanical signature, near-zero false positives. Add the LOG kind first
so it's countable.

**C3 [new] Stall watchdog for children** — 11-08 shortlist #4, not built. A child waiting on an interactive prompt
looks identical to a slow one; spawn-guard gets a no-output timer → note to the parent + optional kill. Closes
pi-as-is §8 MISSING.

**C4 [parked] Per-note effectiveness A/B** — config knob + counter to compare note wordings. No evidence gap yet.

### L3 System prompt (AGENTS.md)

**D1 [extend] Always-on line audit.** `--tokens` shows section costs; go one level down: map each AGENTS.md line to
the detector/mechanism behind it; lines with no backer and no observed failure are cut candidates. Do it quarterly,
proactively (the rejected list shows the discipline; this makes it a scheduled pass).

**D2 [extend] Save-trigger line** — backlog draft exists (~+20 tokens, one observed self-save with 2 of 5 lines
task progress). Promote to Next; measure with the save counter (backlog "count model saves").

**D3 [new] Brief-hygiene rule** — "a brief states the goal and what you have ruled out; it does not state your own
unverified memory as fact" (~15 tokens). The failure is observed twice; the Claude Code investigation is the backlog
trigger, but the line is cheap and the CC Agent-tool guidance ("an agent handed your hypothesis tends to return it
confirmed") already points this way. Pair with C1a (mechanical backer) and G2 (report side).

**D4 [parked] Trimmed child rules.** Workers inherit the full AGENTS.md; a child-only variant (no web/memory
sections) would save ~0.3K per child first request. Verify value against child counts before splitting the file.

### L4 Skills (0 tokens until loaded; description ≤35)

**E1 [adopt] repo-map skill (aider prior art — VERIFY mechanics: tree-sitter symbols + PageRank ranking, token
budget).** Script `repo_map.py <budget>`: ranked symbol map of the project (defs, signatures, file:line) within a
token budget; refreshable; skill recipe says when to use it (start of exploration, after compaction, before a
multi-file edit). Payoff: one 1–2K token *tool result* replaces the 5–10 grep/read exploration calls a small model
makes to orient itself; deterministic, cache-friendly, 0 always-on. **My top skill candidate for local inference.**

**E2 [new] session-review skill.** Mechanical "what happened in this session": sessionstats filtered to this session
id (fires by kind, how it ended, big outputs, guard decisions, cache breaks) + the B1 index. One command for the
improvement-loop review step 2, without the Claude pass. Feeds D1/C4 over time.

**E3 [extend] memory-tidy / memory-review** — backlog items as user commands (0 tokens): /memory-review (model
proposes lines from this session's user messages, you approve), /memory-tidy (staleness re-check).

**E4 [parked] test-run skill** — per-project test recipes (command, timeout, failure shape). Related trigger: B29
environment facts. Low priority until seen ≥2 times.

### L5 Tools (schema cost lives in the 4.0K budget — ration hard)

**F1 [extend] `save_memory` tool** — backlog, user likes it, ~100 tokens always-on; the *one* new tool worth the
budget. Keep with its measurement plan (vs rule-only variant, save counter).

**F2 [new] Explicit decision: no new tools for B1/E1.** Registry peeking and repo maps go through skill + python
(cheapest form). Keeps the 4.0K schema budget intact.

**F3 [parked] Upstream tool shapes** (read focus/fuzzy, structured bash output): pi-core changes only.

### L6 Sub-agents

**G1 [extend] Cache-warm side questions (`/aside`)** — backlog "Your decisions", ~100 lines: reuse
compaction-manager's captured finalized payload, append the question as one user message, stream to an overlay,
never into the main conversation. This is the RAM-cache-prefill idea applied to *interactive* use — only the Q&A is
new tokens. Replaces what pi-btw did badly (full cold re-read every time). Your call.

**G2 [new] Child report contract.** Template for `.agent/reports/`: **Finding / Evidence (path:line) / Unverified /
Files touched**. Fixes the *report* side of brief-prime (scout reported a primed guess as "fan consensus"); goes in
the card bodies + one line in the pi-child preamble. 0 parent tokens.

**G3 [extend] Answer-agent jobs as cards** — C1 jobs use the same "cards that don't spawn" pattern the backlog
proposed for the web tool's inner agents (`runs_in:` field). One pattern, three uses.

**G4 [parked] /handoff --fork.** Today /handoff starts a fresh (cold) session; a fork variant would keep the prefix
warm (RAM tier makes the big prefill cheap). Tension: the child inherits the full context. Test once, keep if the
handoff is frequent.

### L7 Memory

**H1 [extend] Backlog list stands** (save triggers, save_memory tool, end-of-task save check, why-lines, index +
detail files, staleness, dream timing). This brainstorm adds C1b as the concrete offline dream candidate.

**H2 [extend] Line → source jump** — `s:<session id>` on memory lines + recall `--around` already exist; verify in
real use during the next /memory-review.

## 3. Top 10 ranked (value / cost for local inference)

| # | item | layer | why first |
|---|---|---|---|
| 1 | **E1 repo-map skill** | skills | biggest exploration saving; 0 always-on |
| 2 | **A1 cold-tier routing** | serving | biggest latency/GPU saving; machinery exists |
| 3 | **C1a brief audit** | steering | observed failure ×2; warm prefill; gates child quality |
| 4 | **B1 output registry + skill** | context economy | artifacts survive compaction; re-fetch mechanical |
| 5 | **B2 type-aware decay** | context economy | attacks window fill rate |
| 6 | **D3 brief-hygiene line** | rules | 15 tokens, observed ×2, pairs with C1a + G2 |
| 7 | **D2 save-trigger line** | rules | 20 tokens, draft + counter exist |
| 8 | **A2 fallback ladder** | serving | robustness, 2 call sites |
| 9 | **C2 denial budget** | steering | closes reworded-retry hole; LOG kind first |
| 10 | **G2 report contract** | sub-agents | 0 tokens, fixes report side of the failure |

Also strong, user's call: **G1 /aside** (interactive cache-warm prefill) and **C1b session-end state** (offline dream).

## 4. Prior art to verify before building (source checks, per Conventions)

- **aider**: repo-map mechanics (tree-sitter, PageRank, token budget); architect/editor two-model split (we have the
  card system — do we need it?); per-edit lint/test hook (backlog Coding item).
- **opencode**: LSP diagnostics relay (we relay syntax-check; LSP would be stronger); per-project agent config;
  build/plan modes (we have pi-plan).
- **qwen code / gemini cli**: save_memory shape (backlog), auto-compression details, plan mode.
- **claude code**: corpus already in `~/models/downloads/2026-11-05-claude-code-system-prompts` — Agent-tool brief
  wording ("brief it like a peer"), WebFetch remote-answer model.
- **pi upstream**: skill-rendering hook (B3); compaction plugin model selection (A1); fork/handoff prefix behavior
  (G4).

## 5. Evidence hooks (add LOG kinds / sessionstats counters first)

- E1: count orientation calls (grep/read before first edit) per session → trigger ≥8 in ≥3 sessions.
- A1: compaction/answer request duration by provider → new LOG line in compaction-manager.
- C1a: third observed brief-prime case, or the CC investigation result.
- B1: post-compact "what did X output" re-dumps → trigger ≥2.
- B2: tokens freed by stage-1 per session (already countable in the stub LOG).
- C2: normalized block/retry signature count per prompt (new LOG kind).
- G1: cold-re-read cost of side questions (none after build; baseline = old pi-btw ~60K cold).

## 6. Non-ideas (respecting the rejected list)

No fan-out, no live-path side models, no per-message pickers, no new always-on rule text beyond D2/D3 (~35 tokens
total), no new tools beyond save_memory (F1), no per-edit linting on every file type, no background consolidation
agents competing with live turns (C1's offline gate is the exception that respects the GPU).