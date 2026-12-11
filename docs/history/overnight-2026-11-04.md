# Overnight plan 2026-11-03 → 04: Pareto frontier over speed, accuracy, context, switching

Fixed: Swift 1.5 EXL3 5.0 (daily) and heretic-ara 4.5 (uncensored), TabbyAPI/exllamav3 1.6.6, official template,
vision weights in RAM, 4-bit-or-better KV (user floor: nothing below 4,4 for daily use; K4/V3 only as a measured
experiment), RAM use kept moderate (>= 12 GB free).

## Dimensions and how each is measured
| Dimension | Metric | Tool |
|---|---|---|
| Decode speed | tok/s at depth 0 / 64K (+ deep where relevant), 4K forced output, thinking on | `speed.py` |
| Copy-heavy speed | tok/s when re-emitting a file with one edit (agent edit pattern) | `copybench.py` (new) |
| Prefill speed | cold prefill tok/s at 64K / 128K | `speed.py` cold rows |
| Switching | worst TTFT returning to an agent (switch + shared scenarios) | `ramcache2.py` |
| Accuracy | needle, verbatim recall, 5 prompts (executed tests), tools, pi task | existing scripts |
| Context | max loadable context with >= 250 MB headroom (full fill + screenshot) | `fit.py` |

## Phases (each waits for the previous; logs in results/logs/overnight-*.log)
0. heretic MTP vs DFlash2 speed at 262K (running) → decide heretic tier drafter.
1. Cache matrix (queued, `run_cache_matrix.sh`): A, C, D (+B/E/G by early-stop rules) → switching winner.
2. DFlash2 draft sweep on Swift 192K, same session, each with `speed.py 0,65536` + `copybench.py`:
   d7 (default) baseline · d5 · d3 (only if d5 ≥ d7) · sparse_draft_head 32768 · hybrid_draft_tokens 32 ·
   combination of winners. Lossless: verification unchanged.
3. Context with DFlash2: Swift 224K (229,376) fit; Swift 262K with K4/V3 fit → if it loads: needle ×1 + recall ×2.
4. Prefill: chunk_size 4096 vs 2048 on the 192K tier (fit at full context + cold prefill at 64K/128K).
5. Accuracy pass for frontier candidates: 5 prompts ×2, needle ×1, tools, pi task.
6. Morning: consolidated frontier report (README + page), production configs updated only for clear, lossless wins.

## Early-stop rules
- A setting that is < 5% faster than its baseline in the same session is "no gain" and isn't combined further.
- A context config that doesn't load, or leaves < 250 MB, stops that direction.
- Anything that changes outputs (accuracy checks fail) is rejected regardless of speed.

## Results log
### Cache matrix (done 00:36, Swift 192K DFlash2, worst return TTFT)
| Config | sysmem KV | recurrent ckpt RAM | disk | main return (120K) | sub0 return | shared after 150K evict | MemAvailable during |
|---|---|---|---|---|---|---|---|
| A | 0 | 4 GB | – | 162.1 s | 28.5 s | 65.3 s | ~36 GB |
| C | 8 GB | 4 GB | – | 162.7 s | 28.6 s | 65.3 s | ~28 GB |
| B | 0 | 12 GB | – | 117.5 s | 28.7 s | 20.1 s | ~33 GB |
| **D** (= current 192k) | 8 GB | 12 GB | – | **1.64 s** | 0.59 s | 0.89 s | ~21 GB |
| G | 8 GB | 12 GB | 30 GB NVMe | 1.30 s | 0.64 s | 0.86 s | ~21 GB |
| G after server restart | | | | – | – | first 60K agent 1.45 s (vs 65 s cold), 150K ctx 1.99 s (vs 224 s) | ~26 GB |
- KV in RAM alone does nothing: the hybrid model needs a recurrent-state checkpoint too, and 4 GB of
  checkpoints (~27 x 148 MiB) is too few for a 120K main + 5 x 30K subagents. 12 GB + 8 GB KV fixes it.
- E (more RAM) skipped: D already at ~1.6 s. Disk tier adds survival across restarts.

### Draft sweep (phase 2, Swift 192K DFlash2, same session @O1104; tok/s)
| Setting | decode d0 | decode 64K | copy-heavy | verdict |
|---|---|---|---|---|
| d7 (default) | 78.3 | 63.9 | 141.2 | baseline |
| d5 | 84.3 | 59.0 | 127.6 | mean +0.8% (noise), copy −10% → keep d7 |
| d3 | 72.6 | 61.8 | 102.9 | worse |
| sparse_draft_head 32768 | 80.6 | 62.3 | 145.4 | +1.5% / +3% → noise, not worth it |
| hybrid_draft_tokens 32 | 74.0 | 61.4 | **214.4** | copy +52%, decode −5% → trade-off |
- Script bug: draft_num_tokens had no 5% threshold, so it picked d5 as "best" (O-best = d5). Overruled: d7 stays.
- Phase 5 accuracy on d5 (drafter settings are lossless anyway): needle 3/3 at 194K, tools 17/20.

### Context fits with DFlash2 (phase 3/4) — all fit, script misread them as failures
| Config | headroom after full fill + screenshot | cold prefill |
|---|---|---|
| 224K 4,4 | 1036 MB | 531 tok/s over 227K |
| 262K K4/V3 | 976 MB | 493 tok/s over 260K |
| 192K 4,4 chunk 4096 | 1216 MB (vs 1636 at chunk 2048) | 585 tok/s over 194K |
- Bug: `fits_ok` used `tee /dev/stderr`, which re-opened and truncated overnight.log, and its jq check failed.
  Skipped work rerun by `run_morning.sh` (needle/recall at 262K K4/V3, needle 224K, chunk speed, hyb16, fit 240K 4,4).
