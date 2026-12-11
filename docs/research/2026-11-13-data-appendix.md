# Extracted data (raw rows, kept for re-checking)

Pulled 2026-11-13. Upstream data re-tabulated. **Caveat that matters for a 27B-only setup:** neither
board has a Qwen3.8-27B row. The nearest measured neighbours are Qwen3-32B (dense), Qwen3-30B-A3B
(MoE), and Arch-Agent-32B (an agentic fine-tune). Treat them as a band, not as our model.

## BFCL v4, per-model rows — `data_overall.csv`, board last updated 2026-04-12

Source: https://gorilla.cs.berkeley.edu/data_overall.csv · Multi-turn sub-scores are BFCL v3-style
(base / missing-function / missing-parameter / long-context); Format max Δ is the worst-case spread
across the board's 26 prompt configurations.

| Model | Overall | MT base | miss-func | miss-param | long-ctx | Fmt max Δ |
|---|---|---|---|---|---|---|
| Qwen3-32B (FC) | 48.71% | 56.00% | 52.50% | 40.00% | 43.00% | N/A |
| Arch-Agent-32B (FC) | 45.37% | 64.50% | 58.00% | 53.00% | 41.50% | N/A |
| Qwen3-32B (Prompt) | 46.78% | 54.00% | 46.00% | 36.50% | 36.50% | 15.5 |
| Qwen3-30B-A3B-2507 (FC) | 41.39% | 43.50% | 10.50% | 25.00% | 41.00% | N/A |
| Qwen3-30B-A3B-2507 (Prompt) | 36.70% | 33.00% | 16.00% | 16.00% | 29.00% | 16.0 |
| Qwen3-14B (FC) | 41.03% | 39.00% | 34.00% | 33.50% | 32.50% | N/A |
| Qwen3-8B (FC) | 42.57% | 50.50% | 42.00% | 40.00% | 34.50% | N/A |
| Qwen3-8B (Prompt) | 40.43% | 41.50% | 38.50% | 27.00% | 26.50% | 16.5 |
| Gemma-3-27b-it (Prompt) | 29.47% | 16.50% | 4.50% | 8.00% | 14.00% | 34.0 |
| Llama-3.1-8B (Prompt) | 25.83% | 13.00% | 9.00% | 9.50% | 13.00% | 74.5 |
| Phi-4 (Prompt) | 28.79% | 9.00% | 0.00% | 3.50% | 3.00% | 81.5 |

Readings for a 27B:
1. **miss-param is the weakest column** at 30–32B: 40.0 (Qwen3-32B) / 25.0 (30B-A3B) vs 56.0 / 43.5 base.
   That is a 16–18 pt hole a schema check can close mechanically — the single best harness target here.
2. **FC > Prompt at every Qwen size**, and the gap is largest on long-context multi-turn (43.0 vs 36.5
   at 32B). Cost of getting the tool grammar wrong: ~6.5 pts.
3. **Same size is not the same agent**: Arch-Agent-32B, an agentic fine-tune, beats Qwen3-32B on every
   multi-turn column (64.5 / 58.0 / 53.0 / 41.5) while scoring lower overall — evidence that multi-turn
   tool behaviour is trainable and not a property of parameter count.
4. Format sensitivity at 32B is 15.5 pts (Prompt) — comparable in size to the FC/Prompt gap. Prompt shape
   is a first-order variable, not a detail.

## Terminal-Bench, harness × model rows — terminalfeed snapshot, read 2026-10-28

Source: https://terminalfeed.io/api/harnesses (23 rows TB 4.0, 12 for 3.0, 18 for 2.1).

| Score | Harness | Model |
|---|---|---|
| 64.8 | Claude Code | Claude Opus 5.5 |
| 61.8 | Claude Code | Claude Sonnet 5.5 |
| 58.2 | Codex | GPT-6 Astra |
| 41.8 | Claude Code | GLM-5.3 |
| 35.8 | Claude Code | GLM-5.3 Flash |
| 27.0 | Claude Code | Qwen3.8-Max |
| 19.1 | mini-SWE-agent | Gemini 3.8 Flash |
| 11.2 | mini-SWE-agent | Gemini 3.7 Flash |

Confound, stated plainly: **zero open-weight ≤30B rows.** The only Qwen entry is Qwen3.8-Max (hosted
frontier tier) at 27.0%. The harness spread at fixed model is real — Gemini 3.8 Flash runs 19.1 in
mini-SWE-agent — but nothing here was measured in the local-27B regime, so every TB-derived scaffold
conclusion is low-transfer.

## Qwen3.8-27B: the two studies that actually ran it

| Study | Window | Thinking | Sampling | Headline |
|---|---|---|---|---|
| [2610.25516](https://arxiv.org/abs/2610.25516) | 49,429 tok | on, **no output cap** | T 0.6 / p 0.95 | compaction 41.2→52.9% on long sessions; gain gone under a 45-min budget |
| [2610.20116](https://arxiv.org/abs/2610.20116) | 6-bit llama.cpp | on, **xhigh** | T 0.7 / k 20 / p 0.95 | verbatim compaction 74.1% vs 64.2% (Pi summary) vs 53.1% (pi-vcc) |

Both differ from our harness on the axis that matters most for finding #2: neither caps thinking at
4–8K. Our thinking cap may already supply the "room for one more turn" that made compaction pay.
