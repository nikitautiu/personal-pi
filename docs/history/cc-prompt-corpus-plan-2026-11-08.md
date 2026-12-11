# Plan: Claude Code prompt corpus — triage, binary-existence map, and non-duplicate findings

Status: **READY TO HAND OFF** — 2026-11-08. Self-contained: an executor with no session history can run it.
Working dir for artifacts: `/home/nikita/Documents/newnew__test` (artifacts under `.agent/tmp/`).

## Goal
Turn the 1,101-fragment Claude Code **prompt corpus** into three things:
1. a complete **index** of the corpus (every fragment classified, versioned, deduplicated);
2. an **existence map** against the shipped 2.1.319 binary — which prompt text is still live, which is dead;
3. a short list of **new** model-facing control patterns that (a) exist in 2.1.319, (b) are missing from the
   earlier dossier, and (c) map onto concrete pi mechanisms.

Explicitly NOT the goal: re-cataloguing prompt prose that the 2026-11-05 dossier already covered.

## Prior art — read first, do not redo
- `~/models/plans/cc-steering-research-2026-11-05.md` — the dossier: 195 catalogued entries in 11 shards
  (tool-shaping 39, system-prompt 30, reminder 21, guardrail 34, skill 20, subagent 17, compaction 9,
  permission 13, other 12) + 29 dead ends. This is the baseline of "already found".
- `~/models/plans/cc-steering-brainstorm-2026-11-05.md`, `cc-steering-overview-2026-11-05.md`,
  `cc-steering-backlog-2026-11-05.md` — what was already turned into pi ideas (ids B*, N-L*).
- `~/Documents/local_llm/pi-config/BACKLOG.md` — the **live** backlog; anything shipped already is here.
- Code-side catalogs (2026-11-08, binary-verified): `/home/nikita/Documents/newnew__test/.agent/tmp/harness-catalog/`
  (`turn-loop.md`, `prompt-assembly.md`, `reminders-attachments.md`, `compaction-cache.md`,
  `tool-result-shaping.md`, `subagent-forks.md`) and `.agent/tmp/harness-gap-re/*.md`. These describe the
  machinery AROUND the prompt; if a finding needs a code mechanism, cite these instead of re-deriving it.

## Sources
- **C (corpus)**: `~/models/downloads/2026-11-05-claude-code-system-prompts/system-prompts/` — 1,101 `.md`
  files, 7.4 MB, each with frontmatter `name`, `description`, `ccVersion`. Filename prefixes and counts:
  `system-reminder-*` 408, `tool-prompt-*` 292, `data-*` 227, `agent-prompt-*` 100, `skill-*` 74.
  Versions cluster at 2.1.173 (89), 2.1.318 (44), 2.1.317 (40) — the corpus spans ~150 versions and is NOT
  one snapshot: `ccVersion` is the version a fragment was last seen in, never proof of current behaviour.
- **B (binary, ground truth)**: `/home/nikita/.local/share/claude/versions/2.1.319` (~340 MB Bun single-file exe).
- **P (our setup)**: `~/Documents/local_llm/pi-config/` (`config/AGENTS.md`, `extensions/*/index.ts`, `README.md`,
  `BACKLOG.md`).

## Method

### Step 1 — index (mechanical, no judgment)
Python script over the corpus directory: parse frontmatter (`name`, `description`, `ccVersion`), file path,
bytes, filename prefix class (`system-reminder|tool-prompt|data|agent-prompt|skill|other`).
Deduplicate by normalized text (first 200 non-empty chars, whitespace-collapsed) → `dup_of` column.
Output `.agent/tmp/prompt-corpus/index.tsv` with header:
`file  class  ccVersion  bytes  dup_of  name  description`.
Also `.agent/tmp/prompt-corpus/class-sizes.md`: per class, count, distinct-after-dedup, version histogram.
Done when: 1,101 rows, no unparsed frontmatter (report any), dedup column populated.

### Step 2 — existence in 2.1.319 (the unique value of this plan)
For every **deduplicated** fragment, choose up to 3 distinctive literals: substrings >= 40 chars, whitespace
normalized, unique within the corpus (drop any literal that appears in > 3 fragments — boilerplate).
Bulk search once with a pattern file (fast, one pass):
`rg -a -F -f patterns.txt -o -b /home/nikita/.local/share/claude/versions/2.1.319 > hits.txt`
then map hits back to fragments.
Classify per fragment: `LIVE` (>=1 literal in code region), `POOL-ONLY` (>=1 literal, inside the Bun string
pool), `ABSENT` (0 literals).
Pool vs code test: read 600-1500 bytes around the offset in python; the enclosing segment is **string pool** if
it contains >8 NUL bytes (`\x00`), otherwise **code**.
Output `.agent/tmp/prompt-corpus/existence.tsv`: `file  verdict  n_literals  n_hits  best_off  evidence_class`
and `.agent/tmp/prompt-corpus/existence-summary.md` (counts per class and per ccVersion; list of ABSENT
fragments with the highest ccVersion — those are the prompt texts that were removed).
Rules: never claim a fragment is current just because it is LIVE (the literal may survive in a legacy path);
a bare ABSENT literal is only evidence of absence for that literal, so require all 3 literals absent.

### Step 3 — coverage gap vs the dossier
Grep the dossier for each fragment `name` and for 2 literals; mark `covered` / `partial` / `none`.
Output `.agent/tmp/prompt-corpus/coverage.tsv` (add column `dossier: covered|partial|none`).
Report: per class, how many model-facing fragments are NOT covered. Expect the 227 `data-*` fragments to be
mostly non-model-facing (connector/skill payloads) — classify those out instead of cataloguing them.

### Step 4 — findings (judgment; keep it small)
From `LIVE + POOL-ONLY` fragments that are `not-covered`, keep only those that carry **control language**
aimed at the model: prohibitions ("do not", "never", "MUST"), precedence rules ("instead", "X beats Y"),
framing ("data, not instructions"), budgets/caps, refusal/retry rules, or prose that steers a weak model.
For each kept fragment write an 8-field entry (same format as the 11-05 dossier):
`id | verbatim quote (<= 6 lines) | ccVersion | B verdict + off= + B-code|B-text | what it steers (one line) |
why it works mechanically | fits-a-weak-model? (yes/no/why) | pi mapping (existing extension/config line, or "new")`.
Cross-check every "pi mapping" against the actual file in `~/Documents/local_llm/pi-config/` — do not trust
memory; open the extension and grep for the behaviour.
Target 15-25 entries, not more. Anything that duplicates an existing AGENTS.md rule or extension is recorded
in a one-line "already have it" appendix instead of a full entry.

### Step 5 — final document
Write `~/models/plans/cc-prompt-corpus-research-<date>.md`:
- 10-line summary: corpus shape, live/absent split, what changed between the 2.1.88-era text and 2.1.319, top 5 findings.
- The findings table from step 4.
- "Dead prompts" section: prompt texts that no longer exist in the shipped build (highest-value dead list).
- "Already have it" appendix.
- Provenance: the corpus is a collection of fragments at mixed ccVersions; B = 2.1.319 only; no claim about
  Anthropic's server-side behaviour is possible from this corpus.
- Pointers to the intermediate TSVs.

## Acceptance criteria (done when)
1. `index.tsv` has 1,101 rows and every row has a class and a dedup verdict.
2. Every deduplicated fragment has an existence verdict; `existence-summary.md` shows the LIVE/POOL-ONLY/ABSENT split.
3. `coverage.tsv` exists and the final doc states how many model-facing fragments the old dossier missed.
4. The final doc has 15-25 findings, each with a verbatim quote, a B citation (`off=` + class), and a pi mapping
   verified by opening the file; every finding is `not-covered` by prior art.
5. No invented numbers: every count in the final doc is reproducible from the TSVs.

## Budget / practical notes
- Steps 1-3 are script work: expect 10-15 min index, 20-30 min existence pass. Step 4-5 are the judgment part;
  finish 1-3 before spending thinking time.
- `rg` on the 340 MB binary: always `-a`; use a pattern file for bulk; never trust wide `rg -o` windows on the
  minified line — for any offset you cite, print a python slice (1000 bytes is enough).
- Do not spawn other agents. Write only under `.agent/tmp/prompt-corpus/` and the one final plan file.
- If a literal contains regex metacharacters use `-F`; if the bulk pass is slow, chunk the pattern file.

## Steps (tick as you go)
- [ ] 1. Read the prior art (dossier + `pi-config/BACKLOG.md`) and skim one harness catalog for format.
- [ ] 2. Build `index.tsv` + `class-sizes.md`.
- [ ] 3. Build `existence.tsv` + `existence-summary.md` (bulk rg pass + pooling test).
- [ ] 4. Build `coverage.tsv` (dossier overlap).
- [ ] 5. Select control-language candidates and verify each pi mapping by reading the file.
- [ ] 6. Write the final research doc with the five sections, then self-check against the acceptance criteria.

Done when: `cc-prompt-corpus-research-<date>.md` exists in `~/models/plans/` and passes all five acceptance
criteria, and the final line of the executor's reply is exactly `CORPUS-DONE`.
