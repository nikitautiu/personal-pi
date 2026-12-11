# Plan (queued for later): RAM cache tiers so pi subagents don't re-prefill the main context

Saved 2026-11-03. Goal: enable subagents in pi without each main↔subagent switch costing a long re-prefill.

## Why it may be needed
- Tabby reuses KV prefixes that are still in the 262,144-token VRAM cache (a ~120K main + ~30K subagent fit together).
- But Qwen3.8 is hybrid: 48 of 64 layers are linear-attention with recurrent state that can't be rebuilt from KV pages.
  Resuming a context needs a recurrent checkpoint near its end, kept in system RAM, capped by
  `memory.sysmem_recurrent_cache` (default 4096 MB ≈ 27 checkpoints × 148 MiB). With
  `recurrent_checkpoint_interval_pp: 4096`, one 150K prompt makes ~37 checkpoints, so the main agent's latest one can be
  evicted and switching back replays from an older one (minutes).
- KV pages evicted from VRAM are dropped (`memory.sysmem_kv_cache: 0`).

## Settings to try (tabby-256k.yml `memory:` block; system RAM only, no VRAM change)
```yaml
memory:
  sysmem_recurrent_cache: 12288   # ~80 checkpoints
  sysmem_kv_cache: 8192           # 2nd-tier KV in RAM: ~450K tokens at 4,4 (17.6 KB/token); restore = PCIe copy
  # disk_cache_dir: /mnt/data/models/kvcache   # 3rd tier, survives restarts; EXPERIMENTAL, 50 GB default budget.
  #                                            # Ask before picking the disk/path (storage rule).
```
Machine: 46 GB RAM, ~37 GB available. Worst case ~20 GB used.

## Test (≈30 min, GPU free, llm-serve@256k)
1. Baseline (current config): main conversation ~100K tokens → subagent-style request with a different system
   prompt ~20K → back to main + 1 user turn. Record TTFT of the return turn (and the server log's "cached" tokens).
2. Repeat with the settings above. Also: main → 3 different subagents → main.
3. Adopt if the return-to-main TTFT drops from a re-prefill (minutes) to seconds and nothing destabilises
   (watch RAM, `journalctl`, any "Chat completion aborted").

## pi subagents
- The `pi-subagents` package was removed in the 2026-11-03 trim (it's still listed under `subagents` in settings.json,
  stripped by sync.sh). Re-add it after the test passes; sync + commit the bundle.
- `max_batch_size: 1` means subagents run **one at a time** (requests queue). Parallel subagents would need
  `max_batch_size` > 1, which splits the cache between slots: e.g. 2 slots → ~131K each. That's a separate trade-off to
  decide only if sequential subagents are too slow.
- Claude Code subagents through the bridge benefit from the same tiers.
