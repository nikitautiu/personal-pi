# Opus-like working style for local Qwen in pi (2026-11-05), tuned for coding with minimal context use
Builds on local-agent-rules.proposed.md, claude-prompt-distilled.md, harness-sources-2026-11-05.md and harness-forum-research-2026-11-05.md (not repeated).
Costs on this 3090: decode ~50 tok/s. A cold prefill at 64K takes ~75 s (README:112); a warm turn takes 0.3-1.4 s.
Thinking is preserved in context: the official template has `preserve_thinking` undefined, which it treats as true (template l.119). That means every reasoning token is both decode time and permanent context.

## Ranked (expected value for "investigates, but doesn't loop", per token added vs saved)
| # | Mechanism | Prompt tokens | Cache impact | Saves | Risk |
|---|---|---|---|---|---|
| 1 | **Server-side reasoning budget**. Tabby (current image) supports `reasoning_budget_tokens`, alias `thinking_budget`, and `reasoning_budget_message`, per request or as a config default (`common/config_models.py:572`, `endpoints/OAI/utils/chat_completion.py:722`). When the budget runs out, Tabby injects the message and `</think>` | 0 | none: it only changes output | runaway thinking: its decode time and its permanent context | a hard diagnosis gets cut off. Set the budget generously (~6-8K) and use a message like "Enough analysis: act on your best hypothesis or name the blocker." |
| 2 | **Per-phase budget via `before_provider_request`**, instead of switching the thinking level: a larger budget for the first request after a user message (planning/diagnosis), a smaller one (~2-3K) for tool follow-ups | 0 | none | the same as #1, but targeted | ~40 LOC. The budget field must not already be set by pi |
| 3 | **Exploration-streak checkpoint** (Qwen Code `tool-exploration-budget.ts`): after N≈10 read-only calls with no edit, append ONE line to the newest `tool_result`: "Checkpoint: in one line, your current hypothesis and the single check that would confirm it; if you already know enough, act." | ~35 per trigger | append-only, safe | aimless survey reads, which are the biggest context polluter | false positives on genuinely big reads. Fire once per streak and reset on edit |
| 4 | **Re-verification guard** (`tool_call` + `tool_result`): after an edit, the narrowest check passed (exit 0), and nothing has been edited since, then re-running the same check or reading the edited file appends "Already verified at turn N; report now." | ~15 per trigger | safe | over-verification loops (Anthropic: verification instructions cause over-verification on capable models) | low. Complements context-guard/death-loop-guard, which catch identical calls but not "verify again differently" |
| 5 | **Working-style block** below (net +2 lines) | ~+60 | once per session (system prompt) | wrong claims, wandering, long reports | small. Rules beyond ~what fits on one screen are followed unevenly (IFScale: degradation with instruction count, primacy bias) |
| 6 | **Report-shape check** at `agent_settled`: final text >15 lines → `ctx.ui.notify` only | 0 | none | user attention | a forced rewrite costs a full generation |
| 7 | Thinking-loop abort (`message_update` + `ctx.abort()`) | see forum research | | | |
| 8 | **Per-turn `pi.setThinkingLevel()`**: it exists (extensions.md:1938) and is persisted in the session | 0 | **busts the whole cache**. The template writes the effort sentence at the very top of the system prompt (template l.66-75, medium = no text), so every switch is a full prefill (64K ≈ 75 s) | n/a | Session start / `/plan` only |
| 9 | Persona prompt ("You are like Claude Opus") | ~20 | none | none shown | personas don't improve task accuracy and their effects are near random (Zheng et al., EMNLP Findings 2024, arXiv 2311.10054). Drop it |
| 10 | Model side: Opus-distill LoRAs (barozp/Qwen3.8-27B-Opus-Distill v1/v2, AnosVoldigoad11/...-Claude-Opus-Reasoning-Distilled). No EXL3 quants found (only FP8/GGUF). Earlier finding: distills lost 2-15 pts in pi; v1 has a documented reasoning-loop bug | 0 | n/a | unproven | they trade the Swift RL token-efficiency for Opus-style long traces, which is the opposite of the goal. Skip |
| 11 | Control vectors: the exllamav3 package in the Tabby image has no steering/control-vector code (grepped); llama.cpp has `--control-vector` (repeng-style). It would mean switching the backend (losing DFlash2 speed) and training vectors with no evidence on agentic behaviour | 0 | n/a | unknown | research project, not a setting. Skip |

**Config-only variant of #1** (no code): in models.json `compat`, set `"thinkingTokenBudgetField": "thinking_budget"`, plus `thinkingBudgets` in settings.json (models-configuration.md:129, settings.md:17). Set `reasoning_budget_message` in the tabby yml as the server default.
Unverified: whether pi sends the field when `thinkingFormat` is `chat-template`. Check with one `before_provider_request` log, or skip straight to #2.

## What Anthropic documents publicly, and what transfers
Sources: platform.claude.com prompting best practices (`investigate_before_answering`; "choose an approach and commit"; drop CRITICAL/MUST and over-prompting); *Prompting Claude Opus 5* (verification/"double-check" instructions cause over-verification; "lead with the outcome"; flag a mistaken request in one sentence, then do it as asked); Claude's constitution (Jan 2026): honesty = truthful, **calibrated**, transparent, forthright, non-deceptive.

What transfers to a 27B: concrete, checkable behaviours ("don't claim about unopened code", "first line = outcome") and not adjectives ("rigorous", "curious"). Anthropic's own guidance moved *away* from thoroughness prompting. Anti-sycophancy works as one behavioural line; the heretic variant needs it less.
On instruction count: IFScale (arXiv 2507.11538) shows accuracy falling as instructions pile up, with earlier instructions favoured. So put the working style near the top of AGENTS.md and keep the file short.

## Proposed working-style block (6 lines; replaces 4 existing lines, net +2)
Replaces in local-agent-rules.proposed.md: Focus line 1 ("When you have enough information to act..."), the per-step "1-line progress note" half of Focus line 2 (keep the duplicate-call check), Scope line 1 ("Done means...") and Scope line 2 ("Report honestly...").
```
## Working style
- Don't state facts about code you haven't opened this session: read it first, or label the claim as a guess.
- When diagnosing, name your top hypothesis and the one check that would confirm or rule it out; run that check, not a survey.
- Pick an approach and commit; change course only when new evidence contradicts it. When you know enough to act, act.
- Done = requested change made and verified once with the narrowest test/repro. When it passes, stop: no re-reads or re-runs.
- Final report: first line is the outcome; then what you checked, what you didn't (failures with output), and your confidence when unsure; <= 8 lines.
- No praise or agreement openers. If the user's premise looks wrong, say so in one sentence with the evidence, then do the task as asked.
```

## Extension sketch: `~/.pi/agent/extensions/work-style.ts` (~120 LOC, no deps, 0 standing prompt tokens)
- `before_provider_request`: `payload.reasoning_budget_tokens = isFirstRequestAfterUser ? 8000 : 3000` and `payload.reasoning_budget_message = "Enough analysis; act on your best hypothesis or name the blocker."`. Track `isFirstRequestAfterUser` via the `input` / `turn_start` events.
- `tool_result`:
  - keep a read-only streak counter (read, grep, find, ls, and bash commands matching `^(cat|rg|grep|ls|git (status|diff|log))`); reset it on edit/write
  - at 10, append the checkpoint line once to `content`
  - after an edit, record a passing test command (exit 0); a later identical command or a read of the edited file with no edit in between gets "Already verified at turn N; report now."
- `agent_settled`: count the lines of the final assistant text; if >15, `ctx.ui.notify("long report")`. Nothing is injected.
- Never: rewrite older messages (`context`), switch thinking level mid-session, or inject a `custom_message` per turn. Appending to the newest tool result is the cheapest place to put a nudge.

## Order of work
1. Config-only budget (#1) with a 1-day look at the Tabby logs (how often the cap fires).
2. Merge the working-style block.
3. Write work-style.ts: streak checkpoint and verify guard.
4. Add the per-phase budget only if a flat budget truncates diagnoses.
Test only what decides a setting: the cap value, and the streak N.
