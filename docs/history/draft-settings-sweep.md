# Plan (nice to have, not run yet): lossless speculative-decoding settings sweep

Saved 2026-11-03. Postponed in favour of the 262K-context test.

## Why
Today's setup drafts 4 tokens per step with the built-in MTP head (`qwen3_5_mtp.py` default, marked "best measured
performance" in exllamav3 1.6.6). Acceptance is ~40% per drafted token, ~1.7x over no drafting. TabbyAPI in our pinned
image (sha256:220ecf15…, exllamav3 1.6.6) has unused draft options. Verification always uses the full model, so output
quality doesn't change in theory; only speed does.

## What to test (base weights, tier-B config: 200K, 4,4 cache)
Configs already exist in `~/models/bench/configs.py`; runner `~/models/bench/sweep_draft.sh` (depth 0 + 64K, 3 runs,
fresh labels via `SPEED_TAG=@sweep…`). Remove its wait-loop line if nothing else is queued.

| Config | Setting | Hypothesis |
|---|---|---|
| `B-base-d3` | `draft_num_tokens: 3` | less wasted verify work |
| `B-base-d6` | `draft_num_tokens: 6` | more tokens/step on predictable text |
| `B-base-dyn6` | `draft_num_tokens: 6`, `dynamic_draft: true` | adaptive draft length |
| `B-base-sparse` | `sparse_draft_head: 32768` | cheaper drafts (full head still verifies) |
| (to add) | `hybrid_draft_tokens: 32` | long drafts when reciting context (code edits); needs an edit-style prompt, speed.py won't show it |

Compare against the same-session base A/B (`B-tabby-5.0-c44@ab1103-*` in `results/speed.jsonl`), not against the
Nov-1 numbers. Desktop load moved base decode ~12% between Nov 1 and Nov 3.

## Adopt only if
- clearly faster (>5-10%) at both depths, and
- `bench/ckpt_test.sh` still shows no kernel-compile stalls (new draft sizes = new kernel shapes; warm_tails.py may need
  extending), and
- VRAM headroom stays OK (more draft tokens = wider verify pass + longer recurrent rollback history; matters at 262K).

## Known downsides
- Longer/adaptive drafts can be slower on unpredictable text (long free-form thinking).
- Sparse head keeps a token-frequency file in the container's user cache dir: it needs a persistent volume or it
  relearns after every restart.
- One more non-default setting to remember when debugging.

## Related, bigger: DFlash2 drafter
Stock exllamav3 1.6.6 has `architecture/dflash2.py`. EXL3 drafter: `Mia-AiLab/Qwen3.8-27B-DFlash2-EXL3-5.0bpw` (1.4 GB)
or `r0b0tlab/Qwen3.8-27B-DFlash2-EXL3-4.00bpw` (1.2 GiB; the card says it needs the r0b0tlab fork). It needs ~2.5 GB extra VRAM,
so it doesn't fit 200K (even vision off leaves only ~2.2 GB). It's only an option for a ≤~128K tier. Expected +15-40% over MTP
on our sampling (temp 1.0); trained for base Qwen3.8 only (lower acceptance on Swift).

## Update 2026-11-03 (late): DFlash2 adopted, NInfer reviewed
- DFlash2 is now the daily `llm-serve@192k` tier (+17-27% decode vs MTP, same session; 262K didn't load, 192K fits with
  1.64 GB). So run this sweep **on DFlash2 at 192K**, not MTP: `draft_num_tokens` (default block_size-1 = 7),
  `sparse_draft_head`, and especially **`hybrid_draft_tokens`** (copy-drafting from context).
- NInfer review (subagent, sources in its report): its 150-170 tok/s are greedy/thinking-off/short-output numbers; on prose
  its own Swift benchmark is ~82 tok/s (≈ our DFlash2). Its Swift artifact is RTN ~4.7 bpw (NInfer's own KLD for that
  layout on base Qwen: 0.0376 vs our EXL3 SC 5.0 at 0.0016, different corpora). Not adopted.
  Transferable ideas, all lossless:
  1. n-gram/copy drafting next to DFlash2 (NInfer `--ngram-draft-tokens 15`) → exllamav3 `hybrid_draft_tokens`;
     test on agent-style prompts that echo tool output / edit files.
  2. shortlist draft head → exllamav3 `sparse_draft_head` (NInfer measured +2 to +16% on real content).
  3. their held-out KLD corpus (`eval/corpora/perplexity-heldout-2026-09`) + `run_chat_decode.py` for our own measurements.
