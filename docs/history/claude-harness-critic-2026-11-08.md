# Critic — Phase 3 audit of `harness-brainstorm.md` (2026-11-08)

Adversarial pass. Verdicts: **verified** = mechanism B-code-verified *and* worth adopting as scoped;
**unverified-keep** = evidence sound but local adaptation/evidence missing; **weak** = keep at most a reduced
variant; **killed** = do not do. Criterion numbers are from the plan §"Phase 2 steal criteria".

## 1. Binary spot-checks — 6/6 PASS (fresh `off=`, byte-sliced, 0 NULs around each)

| # | claim | result | my evidence |
|---|---|---|---|
| a | `Van=13000` + threshold formula | **PASS** | `off=293643542` `var Van=13000;var oZr=3000,DCe=0.2`; `off=293644331` `function MY(e,n){let r=e-13000,…}`; `off=293650587` `function Pre(e,n){let r=Math.min(e.maxOutputTokens,iZr)…return h-r}` with `off=293646623` `var iZr=20000`; bands `off=293644556` (`S-20000`, `s-3000`) |
| b | `Joe=3` PTL bound + truncation marker | **PASS** | `off=294520919` `var yve="Not enough messages to compact.",Joe=3,yrt="[earlier conversation truncated for compaction retry]"`; bound is real: `off=294206179` `leaveOutPasses+1>=Joe`, `off=294206365` `headTruncations>=Joe`; retry log `off=294526152` `tengu_compact_ptl_retry`; partial path `off=294532857` |
| c | `mfr=3` failure breaker + `fln=3` rapid-refill | **PASS** | `off=294554701` `var mfr=3;function Jkn(…){…if(S>=mfr)…"circuit breaker tripped after ${S} consecutive failures…"`; `off=293652683` `var fln=3;function wnr(e){…turnCounter<3…}function lZr(e){…n>=3?"trip":"proceed"}`; text `off=293652989` "Autocompact is thrashing… 3 times in a row." |
| d | 2000 / 95% cache-break test | **PASS** | `off=293596645` `var yQe=2000,…;function bne(e,n){return n<e*0.95&&e-n>=yQe}` (writes a break only for a gap ≥2k tokens and >5%) |
| e | 5000 / 45000 / 1024 stall triple | **PASS** | `off=290173098` `var _s=5000,bs=45000,ys=1024,ks=[/\(y\/n\)/i,/\[y\/n\]/i,/\(yes\/no\)/i,/\b(?:Do you\|Would you\|Shall I\|Are you sure\|Ready to)\b.*\? *$/i,/Press (any key\|Enter)/i,/Continue\?/i,/Overwrite\?/i]` + `Ss(e)` last-line test + remedy text `off=290173232` |
| f | model-routing fallback rung (my choice) | **PASS** | `off=294744166` and `off=294747228` `let hr=r.fallbackModel??(Tr&&Pd(r.model)==="firstParty"?uOe(r):void 0);…reason:(model_not_found\|permission_denied\|server_error)` — note the *default* rung is first-party-gated, so only an explicitly configured `fallbackModel` would port |

Also re-anchored (all matched verbatim, so the brainstorm's offsets are trustworthy): `compact_file_reference`
`off=297236158`, untrusted-channel `L5t` `off=292094721`, `UUt` `off=283973403`, `IH`/`isPartialView`
`off=287321309`, `maxTurns:200` `off=294348957`, `… and N more entries` `off=293356478`, cgroup `si()`
`off=283005693`, `ten()`/`lastRewriteFingerprint` `off=293325882`, terminal enum `GF`/`HF` `off=284223511`,
`resume_cache_warm` `off=293626304`, `memory_pressure` `off=296972205`, `stop_hook_blocking` `off=301540070`.

Not checked (blocked by the permission guard, not retried): per-session counts of `compact-failed` / guard blocks
in `~/.pi/agent/sessions`. So criterion 1 ("demonstrated failure mode") stays **unverified for #1/#2/#5/#6**.

## 2. Per-item verdicts

| # | item | verdict | one-line reason |
|---|---|---|---|
| 1 | compact-failure breaker | **verified** | `mfr=3` is B-code and the failure mode is structural; **hook is wrong in the brainstorm**: `compaction-manager/index.ts:297` is the *idle* path only — count in `session_compact_failed` and cancel in `session_before_compact` (both already used at `:197`,`:200`) or pi's own threshold path is invisible |
| 2 | compact-thrash breaker | **unverified-keep** | mechanism B-code, but the proposed test "≥0.70S within 3 turns" collides with stage-1 stubbing, which fires at exactly `0.70*S` (`:99` `stub: 0.7*S`) → false trips on any heavy session; use the stage-2 point `S` and count `session_before_compact` events |
| 3 | summarizer PTL ladder | **weak** | `Joe=3` verified, but locally the summary request is a **replay of the live prefix** (pi-prefix-cache-compaction); dropping the head makes a different prefix → full cold prefill, the opposite of the goal. Cheaper first: lower `keepRecentTokens`/stub harder, and let #1 bound the failure |
| 4 | reactive-compact latch | **weak** | flag name is S2-only (C9 fails), and the local spiral is already double-bounded: pi runs one overflow/length recovery and "schedules no internal retry" (`docs/compaction.md:98`), `/done-when` is 3 rounds **persisted** across restarts (`coding/index.ts:8`) |
| 5 | post-compact file pointer | **unverified-keep** | mechanism verified; local value is marginal — the stub text already says "If you need it again, re-read the file" (`:125`) and resume pointers re-attach plan+edited. Keep as one extra line in the existing note, never a second message |
| 6 | resume idle-gap clearing | **unverified-keep** (parked) | B-code `minIdleSeconds:3900,keepToolUses:12,clearAtLeastTokens`; the park is right — our `/resume` re-applies persisted stubs, so the win is unmeasured |
| 7 | absolute compaction threshold | **verified** (parked) | formula re-derived above; 0.76 is a local tuning choice, not a defect — parking is correct, do not "fix" it |
| 8 | truncated-reply resume note | **unverified-keep** | premise partly false: pi already runs one compact-and-retry on an early final `stopReason:"length"` (`docs/compaction.md:39,94`), so the turn does not just end — gate the note on "no recovery compaction this run" or it will talk over pi's recovery |
| 9 | per-turn terminal reason | **unverified-keep** | gap is real (no extension logs turn end), but a new extension is the expensive variant: `tools/sessionstats.py:51` already walks every assistant message and the session JSONL carries `n`/`stopReason` → classify there, 0 runtime cost |
| 10 | partial-view guard for memory | **weak** | the stated damage ("a blind edit deletes the lines it never saw") is **false**: pi's `edit` only replaces exact `oldText`; `write-guard` already blocks `write` over a path not read by the read tool. F14's "Edit/Write must require a Read" is S2-only (B shows only dedup exclusion). Residual: a *partial* `read` marks the path known → one line in `write-guard`, not a new guard |
| 11 | untrusted-data framing | **unverified-keep** | B-code proves the framing for *external channel messages* (`L5t`), B-text proves the wording; per-fetched-page wiring is our invention (say so). ~15 tokens/result, tail-append, no always-on cost |
| 12 | directory-listing cap | **killed** | `bash-cap` already bounds bytes; no evidence of a listing flood; the count is cosmetic |
| 13 | stall watchdog | **weak** | premise false for the common mode: dispatch **defaults to auto-exit on quiet** (`pi-interactive-shell/index.ts:1220,1298` `autoExitOnQuiet !== false`) and children get `PI_GUARD_NO_ASK=1`, so "the parent waits for minutes" rarely happens. Keep only the 7-literal prompt test in the existing quiet wake message — no 5 s poller |
| 14 | child turn cap | **unverified-keep** | `maxTurns:200` verified and pi has no turn cap (0 hits); the one item that directly bounds GPU time. Needs a `turn_end` counter in the child + report path that already exists (`spawn-guard:137`) |
| 15 | memory-pressure reap | **unverified-keep** (parked) | B-code verified (`Cao=1800000`); no local failure mode yet — trigger-based park is right |
| 16 | tool memory cgroup | **unverified-keep** (parked) | B-code verified; systemd work outside pi, GPU server is a separate unit |
| 17 | denied-action fingerprint | **unverified-keep** | B-code `ten()` verified, `pi-guard` has no counters (checked: 0 hits); the 27B-paraphrase argument is plausible but has no session evidence — keep at warn (3), not block |
| 18 | denial budget → ask user | **weak** | the auto-denier locally *is* the user; only meaningful if #17 escalates |
| 19 | memory prefetch | **weak** | wiring is S2-only, and variable per-prompt hits are a mid-history write (C11) |
| 20 | one cache marker | **killed** | no `cache_control` locally (C5); `prefix-audit` already holds the effect |
| 21 | 1h TTL latch | **killed** | no per-request TTL; recurrent checkpoint lifetime is a launch parameter we already fix per session |
| 22 | server-side tool-result clearing | **killed** | Anthropic-server edit behind `tengu_jiggly_blossom`; our persisted stubs are the local analogue |
| 23 | lean prompt per model | **verified** (no action) | the `answer` card already does it (`systemPrompt: replace`, `agentsMd: false`, ~1.2K first request) |
| 24 | on-error fallback rung | **weak** (parked) | B-code verified, but one model locally; a tier switch costs a cold recurrent re-prefill (~148 MiB checkpoint + full prefill), usually worse than the error |

## 3. Cost objections (items that spend a call, a process, or GPU time)

- **#1/#2 rationale is materially wrong.** `config/pi-prefix-cache-compaction.json` = `warmup: true, background:
  false`; the summary request is replayed from the captured live request, so only the instruction is prefilled. So
  "every retry costs a full cold prefill" (item #1) and "each cycle pays a full prefill" (item #2) are **false in our
  deployment**. A cycle costs one summary generation plus (warm-up) a cheap post-compact first turn. The breakers are
  still worth it (they stop a broken summarizer and the blocked-window tail), but they are *cheap guards*, not
  prefill savers — rank them accordingly and fix the text.
- **#3**: the drop-head retry is the one item that *adds* a full cold prefill (the captured prefix no longer matches).
  Cheaper variant: reduce the summarizer input (`keepRecentTokens`, stronger stubbing) instead of retrying.
- **#13**: a 5 s poller per session is a second process for a case the tool already auto-exits. Cheaper: extend the
  existing quiet wake text with `Ss()`'s 7 literals (~35 tokens once).
- **#8/#9**: each fires one extra model call by design (that is the point); both are bounded to the cut/limit case.
- **#14**: no extra call, but the child burns the same single GPU until the cap — 40 is the right re-derivation, and
  the cap must log `max_turns` so the number is visible.
- **#9 (terminal reason)**: a per-turn extension adds per-turn work for zero value; the `sessionstats.py` variant is 0.
- **#15/#16**: `/proc` polling + cgroups, out of scope; the GPU server is its own unit.
- **#17**: normalisation is CPU-only, but a false trip blocks a turn — warn, never block.
- **Always-on claim checked**: the shortlist really adds 0 always-on tokens; the largest per-fire text is ~35 tokens
  (#13), then ~20 (#5), then ~15 (#11). All are constant strings appended at a turn boundary (C11 holds).

## 4. Top-5 survivors (value / always-on cost)

1. **#1 compact-failure breaker** — hook `session_compact_failed` + cancel in `session_before_compact`.
   *Watch:* `session_compact_failed` count per session (must reach the breaker once, never loop past it).
2. **#14 child turn cap (40)** — counter in the child, report-and-exit on the existing path.
   *Watch:* p95 model calls per spawned child.
3. **#9 terminal-reason classification in `sessionstats.py`** — no extension.
   *Watch:* share of turns ending non-`completed` per session.
4. **#17 denied-action fingerprint (warn at 3)** — `tool_result isError` + normalised args.
   *Watch:* reworded-retry denials per prompt.
5. **#11 untrusted framing on fetched text** — constant prefix in the tool-result path.
   *Watch:* `prefix-audit` UNEXPECTED breaks (must stay 0).

Dropped from the top: #2 (needs re-derivation, collides with stage 1), #5 (we already do 90% of it), #8 (pi's own
length recovery), #13 (auto-exit already covers it). Confidence: high on the binary checks and on the five
falsified premises above; low on criterion 1 for every item, because session-log evidence was not readable here.

PHASE3-DONE
