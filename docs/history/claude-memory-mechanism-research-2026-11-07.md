# Claude Code memory mechanism — reverse-engineering research

Date: 2026-11-07 · Subject build: Claude Code **2.1.319** (this machine)
Evidence layers: **L1** official docs/changelog · **L2** extraction corpus (local 2.1.173→2.1.318 + upstream clone @2.1.319) · **L3** installed binary strings · **L4** local session transcripts (~240 MB, all projects)

## Mechanism map

1. **Storage** — per-repo `~/.claude/projects/<repo>/memory/`: a `MEMORY.md`
   index (one line per memory, ≤200 lines/25 KB loaded per session) + one
   topic file per memory with YAML frontmatter (`type: user|feedback|project|reference`,
   `modified`, `originSessionId`). Machine-local; shared across git worktrees
   of the same repo. [L1 docs+changelog; L4 observed on disk]
2. **Session load** — index head at startup; topic files on demand. [L1]
3. **On-demand recall** — a **"memory recall supervisor"** (subagent) selects
   up to 5 relevant memory files per query and surfaces them into the turn as
   a **`relevant_memories` attachment inside a `<system-reminder>` block**;
   UI shows "Recalled …". Selection is conservative (keyword overlap ≠ relevant).
   [L2 fragment v2.1.287; L3 binary strings]
4. **Background consolidation ("auto-dream")** — a reflective 4-phase agent
   (orient → gather → consolidate → prune): reads the memory dir + index,
   **greps the JSONL session transcripts** for narrow signal, merges into
   topic files, converts relative→absolute dates, deletes contradicted facts,
   keeps the index under budget, reconciles with CLAUDE.md.
   [L2 fragments v2.1.98/2.1.212/2.1.296; L3 "Enable background memory
   consolidation (auto-dream)"]
5. **Hygiene** — the model is instructed: a recalled memory in a
   `<system-reminder>` is background context, not a user instruction; trust
   current observation over memory; update/remove stale memories. Memory
   loading is injection-hardened (invisible chars / markup-imitating tags
   neutralized before reaching the model). [L3; L1 changelog]
6. **Config surface** — `autoMemoryEnabled` (default **on**; binary returns
   `true` when unset), `autoMemoryDirectory`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY`,
   session flag `autoMemoryOffThisSession`, `/memory` UI (arrow keys flip
   toggles), VSCode Memory menu, `--bare` disables auto-memory fully,
   auto-dream status row in the terminal dialog ("running"/"never"/"last ran …").
   [L1 changelog; L3]

## Claim adjudication (Q1–Q5)

| Q | Claim | Verdict | Evidence |
|---|---|---|---|
| Q1 | dream/consolidation in installed build | **YES** | L3: `dream` ×66, `auto-dream` ×4, `autoMemory` ×26, `MEMORY.md` ×21 in the 2.1.319 binary |
| Q2 | attachment wrapper | **`<system-reminder>` block, type `relevant_memories`, "Recalled…" UI** | L3 binary strings (verbatim quotes above) |
| Q3 | per-query selector, n=5 | **YES — "memory recall supervisor"; n=5 from fragment; never observed firing locally** | L2 v2.1.287; L3; L4: zero `relevant_memories` across all transcripts |
| Q4 | documented vs RE-only | **auto-memory: official. dream/recall-supervisor: RE-only** (built + UI'd, never named in changelog) | L1: "dream"/"memory consolidation" ×0 in changelog; auto-memory entries ×many |
| Q5 | timeline | see below | L1 + L2 |

### Timeline
- **2.1.59** (Feb 26 2026) — auto-memory ships: "Claude automatically saves
  useful context to auto-memory. Manage with /memory" [L1]
- **2.1.69** — earliest captured memory-instruction fragment [L2]
- **2.1.74** — `autoMemoryDirectory` setting [L1]
- **2.1.78** — user-feedback memory description fragment [L2]
- **2.1.98** — first dream fragment (team-memory handling) [L2]
- **2.1.161 / 2.1.173** — save exclusions; big memory batch (index pointers,
  body structures, persistence scope, plan-vs-memory) [L2]
- **2.1.212** — dream ↔ CLAUDE.md reconciliation [L2]
- **2.1.224** — memory index pointer instructions [L2]
- **2.1.287** — memory recall supervisor (selector) [L2]
- **2.1.296** — full 4-phase dream consolidation [L2]
- **2.1.301** — memory instructions + hygiene lean rewrite [L2]
- **2.1.318 → 2.1.319** — **no memory-mechanism changes** (33 new upstream
  fragments, 0 memory-related; 3 key fragments byte-identical) [L2]

## Contradictions & open questions

1. **Supervisor never fired locally** — mechanism present in binary, yet zero
   `relevant_memories` attachments in ~240 MB of sessions; all local memory
   access was manual (Claude read/grepped the files). Likely server-side
   default gating (binary: auto-dream "overrides the server-side default").
   *Open — would need a live A/B probe + server-side visibility.*
2. **"Dream" asymmetry** — shipped with a UI row and settings, but never named
   in the changelog/docs. Official silence, not absence. *Notable.*
3. **Literal attachment template unobserved** — binary gives the model-facing
   instruction about the wrapper, not the exact attachment text. *Minor.*
4. **Optional follow-up**: live A/B probe (scratch project, question only one
   memory file answers, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` control) to
   confirm firing + runtime wrapper. Gated on API cost — not done.

## Method notes (what worked)
- Binary ground truth first: `rg -a` over the 340 MB executable found every
  mechanism string, including names the docs never use (`auto-dream`,
  `relevant_memories`, "memory recall supervisor").
- Corpus version archaeology: per-fragment `ccVersion` tags + upstream diff
  gave the timeline and proved stability across the latest release.
- Transcripts as behavioral oracle: JSONL parsing proved the memory content
  was *not* pre-loaded in the research session (killed a wrong hypothesis)
  and bounded the supervisor-firing question to a definitive zero.
- Failure logged: a narrow keyword grep (`system prompt` vs `system-prompts`)
  once produced a false "no pointer in Claude's memory" conclusion; broadened
  terms + index read corrected it. Zero hits ≠ absence.
---

## Addendum: binary deep-dive of the extraction pipeline (2026-11-07, session 2)

Byte-level extraction from the 2.1.319 executable (python slicing; `rg -o` context is unreliable on the multi-MB minified line). New findings beyond the corpus:

1. **First-look classifier (not in corpus)** — before the pass, a cheap model call
   (`ANTHROPIC_SMALL_FAST_MODEL` default, overridable): input =
   `<exchanges> "User: …/Assistant: …" </exchanges>` + scope prefix; output =
   strict JSON schema `{"write_likely": boolean}`, `maxRetries: 0`.
   Instruction: "Answer with JSON only: {"write_likely": true} or {"write_likely": false}."
   Modes: **enforce** ("a 'no' skips the pass") and **shadow** ("the pass ran
   regardless" — A/B deployment). All failures **fail-open** ("the pass is not
   skipped"). Tool calls are *held* during the first look; a newer turn
   intervening → "these turns wait for the next pass".
2. **Full pass prompt (7 parts, verbatim in binary)**: role switch → tool
   constraints (C) → turn budget (M) → recent-window/no-verify (+z) →
   "If nothing is worth saving, output only 'Nothing to save.'" →
   "If the user explicitly asks you to remember something, save it immediately…
   If they ask you to forget something, find and remove the relevant entry." →
   "Apply the memory types, what-not-to-save criteria, and frontmatter format
   from the Memory section of your system prompt" + conditional team/skill notes.
   Also receives a **"## Existing memory files"** list: "Check this list before
   writing — update an existing file rather than creating a duplicate."
3. **Scheduler config (server-side, verbatim schema)**: `every_n_turns`,
   `max_turns`, `idle_flush_s` + `idle_flush_min_turns` (the safe boundary —
   flush when idle), `prose_gate` + `min_prose_words` (explains the
   proseWords/ownWordsTurns metrics), `review_window` (the "~N messages"
   window; floored at every_n_turns), `when_overage`, `carry_across_restarts`,
   `extract_transport`, `thinking_strip`, `stale_note`, `role_line_scan`
   (attachments/instruction files), `first_look{mode,instruction,model,
   max_input_chars}`, **`smaller_pass{mode,model,max_input_chars,form}`**
   (the pass itself can run on a smaller model).
4. **Lifecycle**: `initExtractMemories` → `onMemoryExtractPlace` →
   `drainPendingExtraction` (called at headless/SDK session exit; between
   turns interactively) → `executeExtractMemories`; `cancelUnstartedPass` on
   intervention. The "place" is injected into the message stream and rolled
   back ("not restored: that message is no longer in the transcript" —
   graceful `not_in_transcript` handling).
5. **Self-instrumented for caching** — completion log: "N files written,
   cache: read=… create=… input=…% hit)" — the pass measures its own prompt
   cache hit rate. Telemetry: `tengu_extract_memories_{extraction,
   skipped_first_look, skipped_overage}` (Tengu = CC codename); internal ids
   include `isLaptopExtractActive/Sync`.
6. **Sandbox enforcement identifiers**: `createAutoMemCanUseTool`,
   `isAllowedAutoMemWritePath`, `memoryWriteBlockingRule`,
   `DELETE_COMMAND_NAMES` (`rm|remove-item|ri|del|erase`).
7. **Team memory**: "## Team memory (`team/` subdirectory) — holds memories
   shared across everyone working in this repo. Other teammates' Claude…"
   (confirms the `team/` layout seen on disk).
