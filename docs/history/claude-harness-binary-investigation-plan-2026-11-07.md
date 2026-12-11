# Plan: reverse-engineer the Claude Code *harness* from the binary
Status: **READY TO PICK UP** — 2026-11-07
Author: pi (this session). Executor: pi, main agent + catalog subagents.

## Goal
Map how Claude Code harnesses its model — the machinery *around* the prompt text:
turn loop, prompt assembly, reminders/attachments, tool-result shaping, subagent
forks, compaction, model routing, permissions, background jobs, telemetry —
from the installed 2.1.319 executable. Complement (not repeat) the 11-05
system-prompt research, which covered the *text*; this covers the *code*.

**Primary lens: the tricks and tweaks Claude uses to rein its model in** —
the synthesis is organized around *control mechanisms* (what fires when,
what gets held, what is denied, what is anticipated and pre-empted), not
feature areas.

Ends with **3 files** (convention: `~/models/plans/`):
1. `claude-harness-research-<date>.md` — **synthesis** (per-theme mechanism map, evidence-tagged)
2. `claude-harness-brainstorm-<date>.md` — **brainstorm** (what applies to our local pi setup, 11-05 entry format)
3. `claude-harness-critic-<date>.md` — **critic** (verified/weak/killed items, spot-check record, cost objections)

Intermediate artifacts: `.agent/tmp/harness-catalog/<theme>.md` (per-theme catalogs).

## Prior art (do not redo; link from the synthesis)
- Memory mechanism: `claude-memory-mechanism-research-2026-11-07.md` (incl. binary addendum:
  first-look classifier, scheduler schema, `tengu_*` events) — **theme "memory" is DONE**
- Prompt text: `cc-steering-research-2026-11-05.md` + corpus
  `~/models/downloads/2026-11-05-claude-code-system-prompts/system-prompts/` (1,101 fragments w/ `ccVersion:`)
- 11-05 workflow to mirror: shard → triage → per-shard synthesis → themed catalog
  with `[adopt]/[adapt]/[idea]` + 8-field entries

## Subject & sources
**S1 — 2.1.319 binary** `/home/nikita/.local/share/claude/versions/2.1.319` (340 MB Bun
executable): ground truth for the *latest* mechanisms (memory 2.1.287+, recall
supervisor, dream) and for proving old code still runs.
**S2 — leaked TypeScript source @2.1.88** (npm `cli.js.map` exposure, 2026-03-31;
~2,000 files, ~512K lines). Only complete readable source — 2.1.88 was
**purged from the npm registry**; use a GitHub mirror (e.g.
`bcefghj/Claude-Code-Source` or `xorespesp/claude-code`), clone to
`.agent/tmp/cc-leaked/`. Caveat: 230 versions behind S1 — the latest
memory/recall/dream machinery is NOT in it; core harness (loop, dispatch,
tools, compaction, permissions, prompt assembly) should be recognizable.
**S3 — npm: dead end** (verified 2026-11-07): 2.1.88 purged; 2.1.150→2.1.319
are ~150–190 KB wrapper packages whose payload is the compiled binary.

**In scope:** model-facing machinery (loop, prompts, tools, subagents,
compaction, routing, permissions, jobs, telemetry). **Out of scope:**
TUI/GUI rendering, product surface (Artifact/Chrome/Cowork/Design), SDK API
reference.

**Reading order flips vs the memory investigation**: leaked TS *first* (readable,
original identifiers), binary for verification + deltas. Evidence tags gain a
source letter: **S2** = leaked TS, **B** = binary (as before).

## Method (proven in the memory investigation — use verbatim)
1. **Discovery**: `rg -a '<identifier>'` for hit counts (NUL bytes → plain `rg` refuses)
2. **Context**: **python byte-slicing** around match offsets — `rg -o` with wide
   contexts is UNRELIABLE on the multi-MB minified line (failed repeatedly)
3. **String table vs code**: the binary has a Bun string pool (NUL-separated
   strings) *and* separate JS code regions. A hit in the pool gives you the text;
   you must find the *code* that references it for behaviour. Filter pool hits
   (`seg.count('\x00') > 8` → skip)
4. **Free feature maps**: `tengu_*` telemetry event names + server config schemas
   (`r.data.*`) expose feature names, modes and knobs without decompiling
5. **Cross-check layers** (tag every claim): **B** binary (mechanism) ↔ **C**
   corpus (prompt text) ↔ **L** changelog (official) ↔ **T** transcripts
   (`~/.claude/projects/*/*.jsonl`, behaviour)
6. **Evidence format per catalog entry**: identifier(s) + verbatim string(s) +
   code context (≤15 lines) + layer tag(s) + one-line meaning

## Phases

### Phase 0 — RECON (main agent; themes EMERGE from evidence, ~2–3 h)
Goal: map what's in the binary *before* choosing themes. Cheap passes, each a
technique already proven in this session's work:
- [ ] **P0a — telemetry map**: enumerate all `tengu_*` events (python pass)
      → the free, authoritative feature list
- [ ] **P0b — steering-string corpus**: extract printable runs ≥25 chars from
      the binary; filter for model-facing *control language* ("do not",
      "never", "MUST", "enforced", "will be denied", "refused", "not a
      failure", "data, not instructions", "budget", "cap", "truncat",
      "instead", "one allowed", "stop", "do not retry", "kill") → dedup →
      the binary-side trick corpus. This complements the 11-05 prompt-text
      corpus: 11-05 gave the *prose* tricks, this finds the *mechanical* ones
      (what the code does around that prose)
- [ ] **P0c — knob map**: mine server config schemas (`r.data.*` clusters,
      as in the extraction scheduler) → every server-side feature + mode
- [ ] **P0d — feature log prefixes**: enumerate `[camelCase…]`-style log
      identifiers (as `[extractMemories]`) → per-feature code entry points
- [ ] **P0e — leaked-source tree map**: clone the 2.1.88 mirror to
      `.agent/tmp/cc-leaked/`; index the harness directories (query/loop,
      tools, compaction, permissions, subagents, prompt assembly); record the
      file map — this is the primary theme driver (a real source tree beats
      string clustering)
- [x] **P0f — gap list from changelog**: DONE — `.agent/tmp/harness-gap-2.1.88-2.1.319.md`
      (376 mechanism seeds — env vars/settings/commands — across 10 themes,
      2.1.89→2.1.319; memory section marked mostly-done). Defines what is
      binary-only and feeds the Gap-RE subagents
- [ ] **Cluster P0a–e → emergent theme map** (expect 6–10 themes); cross-check
      against the sanity list in Phase 1 (a check, not a starting point);
      record 3–8 **seed identifiers** per theme
- [ ] Write subagent briefs: `.agent/tmp/harness-briefs/<theme>.md`
      (theme, **leaked-TS dir(s) to read (primary)**, binary seed identifiers
      (verification + 2.1.88→2.1.319 delta), scope, out-of-scope, output path
      + format, method §1–6, budget: aim **15–30 findings** per theme)
Recon artifacts: `.agent/tmp/harness-recon/{events,steering-strings,knobs,log-prefixes}.md`

### Phase 1 — catalog (one subagent per emergent theme; spawn ≤2 at a time)
**Sanity list only** — recon decides the real themes (seeds in parentheses;
known strings from prior work):
- [ ] **turn-loop** — turn lifecycle, steering, tool dispatch, retraction
      (`wasSteered`, `Tool dispatch was retracted by a server fallback`,
      `runHeadless`, `stream-json`, `SDKStartup`)
- [ ] **prompt-assembly** — system prompt construction, fragment injection,
      feature gating (`systemPrompt`, `skipSystemPromptPrefix`,
      `forceAttributionHeader`, `prompt_snapshot`)
- [ ] **reminders-attachments** — which *events* fire which reminders/attachments
      (attachment types: `skill_listing`, `relevant_memories`, `prompt_snapshot`,
      `remote_session_change`; "ride on the tool result")
- [ ] **tool-result-shaping** — caps, truncation, dedup, version tokens,
      untrusted-content marking (`data, not instructions`, caps, `from=` nonces)
- [ ] **subagent-forks** — spawn/fork machinery, context passing, budgets
      (`worker fork`, worktree, spawn limits, `Agent` tool internals)
- [ ] **compaction-cache** — compaction triggers/flow, prefix-cache management
      (cache pins, `cache: read=… create=…`, summarizer flow)
- [ ] **model-routing** — helper-model selection, per-job models
      (`ANTHROPIC_SMALL_FAST_MODEL`, `sent as`, first-look, smaller_pass)
- [ ] **permissions-enforcement** — can-use-tool, path rules, blocking rules
      (`createAutoMemCanUseTool`, `isAllowedAutoMemWritePath`,
      `memoryWriteBlockingRule`, `DELETE_COMMAND_NAMES`)
Each subagent → `.agent/tmp/harness-catalog/<theme>.md` (format: findings list,
each with §6 evidence; a 5-line "theme summary" header for the synthesis).

### Phase 1b — GAP RE (delegated, 1–2 subagents; traditional binary RE)
Purpose: fill the 2.1.88→2.1.319 gap — the mechanisms that exist ONLY in the
binary. Input: the gap list (376 seeds). Protocol per subagent:
- [ ] Take a theme slice of the gap list (split by theme, largest first);
      for each seed: `rg -a` in the 2.1.319 binary → python-slice the code
      region → describe the mechanism (what fires, what's held/denied,
      what's the default) with §6 evidence + a one-line "rein-in trick?" note
- [ ] Triage: not every seed is a trick — classify each as
      `mechanism` (keep) / `tweak` (one-liner) / `product` (drop);
      aim for depth on the top ~10–15 mechanisms per slice, triage the rest
- [ ] Output: `.agent/tmp/harness-gap-re/<theme>-gap.md`
  These are binary-only findings — no leaked-TS cross-check possible; tag `B`

### Phase 2 — brainstorm (main agent)
- [ ] Read all 8 catalogs; produce `claude-harness-brainstorm-<date>.md`
- [ ] Entry format = 11-05 verbatim: `sources / what / why it works / evidence /
      always-on cost / fits small local model / we have it / notes` +
      `[adopt]/[adapt]/[idea]`; group by our target surface (AGENTS.md rules,
      extensions: context-guard/bash-cap/spawn-guard/pi-plan/memory, skills,
      subagent protocol)
- [ ] Budget guard: only items with always-on cost ≤ ~50 tokens or zero
      (skill-gated) reach the top of the file

### Phase 3 — critic (main agent; independent subagent only if user wants)
- [ ] Produce `claude-harness-critic-<date>.md`:
      - **Spot-check protocol**: re-verify ≥5 claims *directly in the binary*
        (python slice, fresh eyes) — record each check with pass/fail
      - Per brainstorm item: verdict `verified / unverified-keep / weak / killed`,
        one-line reason; cost objections; 27B-fit objections; "we have it" checks
        (actually open the pi-config file, don't trust the brainstorm's claim)
      - Top-5 survivors ranked by (value / always-on cost)

### Phase 4 — synthesis (main agent)
- [ ] `claude-harness-research-<date>.md`: per-theme mechanism map (per-theme
      section = catalog's theme summary + the load-bearing findings, all
      evidence-tagged), **plus a cross-theme "rein-in mechanisms" section**
      (the tricks/tweaks ranked: what fires when, what's held, what's denied,
      what's pre-empted), contradictions/open questions, links to prior art +
      the other two final files
- [ ] One pointer line in `~/.pi/agent/memory.md` (Facts)

## State (tick as you go — this is the pick-up surface)
- Phase 0: ✅ P0a events (3,696 tengu_*) ✅ P0b steering-strings (19,843)
  ✅ P0c knobs (167) ✅ P0d log-prefixes (1,324) ✅ P0e leaked-tree (2,039 src
  files; mirror xorespesp/claude-code via web — local clone declined; + online
  interpretation claudefa.st) ✅ emergent themes+seeds (9, .agent/tmp/harness-recon/themes.md)
  ✅ briefs (9, .agent/tmp/harness-briefs/)
- Phase 1: ✅ turn-loop (30 findings, S2+B) ✅ compaction-cache (28 findings, S2-primary;
  no direct 2.1.319 slice — critic will spot-check) ✅ prompt-assembly (30 findings, S2+B)
  ✅ reminders-attachments (30 findings, S2+B; 2 attachment types are pure post-2.1.88
  deltas: prompt_snapshot, remote_session_change) ✅ tool-result-shaping ✅ subagent-forks
  ✅ model-routing ✅ permissions-enforcement ✅ background-jobs (all 9, 2026-11-08)
- Phase 1b: ✅ gap-re slice 1 (tools, 74 seeds) ✅ gap-re slice 2 (skills-hooks+subagents, 108 seeds)
  (expectation: seed TRIAGE + top-N mechanism sketches, not a deep catalog — minified
  names often 0-hit in B; Phase 4 must not over-claim post-leak mechanisms)
- Phase 2: ✅ pi-as-is baseline (pi-as-is-surface-2026-11-08.md) ✅ brainstorm file
  (claude-harness-brainstorm-2026-11-08.md; C1 cites not available — noted by critic)
- Phase 3: ✅ critic file (claude-harness-critic-2026-11-08.md; 6/6 spot-checks PASS, 5 brainstorm
  premises falsified), plus a separate audit of the 3 older catalogs (harness-audit-*.md, 11 PASS/3 PARTIAL/1 UNP)
- Provenance note: mirror = MOVING main (post-2.1.88 reconstruction, some stubs), not the
  2.1.88 snapshot — synthesis must state this; S2 tag means "mirror-main"
- Phase 4: ✅ synthesis file (claude-harness-research-2026-11-08.md, 392 lines) ✅ memory pointer
- **Reconcile 2026-11-08 (deepseek redo pass)**: binary 2.1.319 verified on disk
  (340 MB); 9 briefs present; 4 catalogs on disk = ticks (no stale ticks). S2 exists
  ONLY as cached page snapshots in /tmp/pi-web/*.md (21 mirror files) — `.agent/tmp/
  cc-upstream/` is the wrapper repo (system-prompts + tools), not the src tree. Byte
  citations: turn-loop 13 `off=`, compaction-cache 0, prompt-assembly 0,
  reminders-attachments 0 → compaction-cache redo is genuine work; the other two rely
  on B-code alias mentions, so the audit samples them.

## Constraints & risks
- **Subagent cost** (27B, shared GPU): catalog subagents (≈6–10, per
  emergent themes) + Gap-RE subagents (1–2) are the whole budget; no more.
  Spawn ≤2 concurrently. If a theme comes back thin, the main agent finishes
  it — don't re-spawn.
- **Recon is main-agent work** — it is search-and-cluster, not deep reading;
  don't spend subagent budget on it.
- **Minified single line**: never trust a wide `rg -o` window; python slicing only
- **String pool ≠ behaviour**: a verbatim string proves the text exists; only
  code-region hits prove it runs. Tag accordingly (`B-text` vs `B-code`)
- **No decompilation**: if bytecode is opaque, record the string + nearest
  identifiers as the finding and mark `unverified-keep` — don't guess
- Scope creep: TUI/product strings are ~40% of the binary; the out-of-scope
  list above is binding

## Phase 2 steal criteria (brainstorm is built to this spec)
Weighted order:
1. Fixes a *demonstrated* failure mode of our setup (session evidence first)
2. Hard enforcement > soft steering (weak 27B: latches/caps/breakers over nudge text; discount second-model mechanisms)
3. Cost = wall-clock on shared GPU (net tokens + net model calls)
4. Hook-point fit in pi's existing channels (compaction mgr, attachments, interactive_shell, permission guard, AGENTS.md)
5. Infra portability (no Anthropic server features locally; steal the pattern, not the wiring)
6. Proven-necessary per incident scars (compact-loop guard, PTL death-spiral, keep-alive two-decline)
7. Verifiable once installed (fires visibly)
8. Non-interference with existing steering
9. Evidence grade (critic-confirmed S2+B only)
10. Context-window arithmetic (re-derive thresholds in absolute tokens for our window, not borrowed ratios)
11. Prefix stability = cache hits = wall-clock (steal tail-append + prefix-stable; surcharge mid-history rewrites; batch corrections to turn boundaries)
Meta: rein-in beats optimize.

## Done when
The 3 final files exist in `~/models/plans/` (synthesis with every claim
evidence-tagged S2/B/C/L/T; brainstorm in 11-05 format; critic with ≥5 recorded
binary spot-checks), catalogs in `.agent/tmp/harness-catalog/`, state section
fully ticked, source provenance (2.1.88 leak, mirror used) stated in the
synthesis, and one pointer line in shared memory.