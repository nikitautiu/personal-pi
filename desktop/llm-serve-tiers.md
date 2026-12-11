# Recommended llm-serve tiers (2026-11-07)

> Moved here from `~/models/` on 2026-12-11. `docs/history/` paths are in this repo; `bench/`, `eval/`, `results/`
> and the model folders are still under `~/models/` on the desktop.

Start with `systemctl --user start llm-serve@<model>-<ctx>k[-flags]`. Models: `swiftheretic` (daily), `swift`, `qwen` (base),
all Qwen3.8-27B EXL3 5.0 bpw. The drafter is DFlash2 unless `-mtp`. The cache is picked automatically
(`~/bin/llm-serve-plan.py --table`).

## Memory reserves the tiers assume
| Reserve | MiB | |
|---|---|---|
| Desktop budget | 1,250 | KDE + Sunshine + browser (`LLM_PLAN_DESKTOP_MIB`; measured idle desktop ~380) |
| Load safety margin | 700 | loads fail below ~700 MiB free |
| DFlash2 model, fixed part | 18,759 | the rest of 24,576 holds the context |

## Cache per tier (DFlash2)
| Context | Desktop + Sunshine (1,250 MiB) — the names | Browser closed (~950 MiB) | Headless (~400 MiB) |
|---|---|---|---|
| ≤112K | 8,8 | 8,8 | 8,8 |
| 128K | 8,6 | 8,6 | 8,8 |
| 144K | 8,4 | 8,4 | 8,6 |
| 160K | 6,4 | 8,4 | 8,4 |
| 176K | 4,4 (6,4 misses by a few MiB) | 6,4 | 8,4 |
| 192K | 4,4 | 4,4 | 6,4 |
| 208K | 4,4 | 4,4 | 6,4 |
| 224K | does not fit | 4,4 | 4,4 |
| 240–256K | does not fit | does not fit | 4,4 |

The names use the 1,250 MiB column, so a name always means the same config. Before loading, a check against the
GPU's real free memory refuses a tier that won't fit (`LLM_FORCE=1` overrides it). With `-mtp`, each cache fits
about 16–32K further (≤128K 8,8, 144K 8,6, 160K 8,4, 176–192K 6,4, 208–224K 4,4), but decoding is slower.

## Quality per tier (exact KL vs the model's own BF16, ×1000)
"Mean" covers all positions up to the tier's context. "Deepest" is the last 16K band. Top-1 is how often the local
model's most likely token matches BF16's. Source: gold run, `bench/gold/tables/kl_tables.txt`. A difference of
about 3 is within noise.

| Tier | Cache | swiftheretic mean / top-1 / deepest | swift | qwen |
|---|---|---|---|---|
| 64K | 8,8 | 9 / 99.2% / 6 | 7 / 99.4% / 7 | 10 / 99.2% / 8 |
| 112K | 8,8 | 10 / 99.4% / 16 | 8 / 99.5% / 14 | 11 / 99.2% / 18 |
| 128K | 8,6 | 10 / 99.2% / 19 | 10 / 99.3% / 22 | 12 / 98.9% / 19 |
| 144K | 8,4 | 14 / 99.0% / 23 | 12 / 99.1% / 19 | 15 / 98.7% / 17 |
| 160K | 6,4 | 14 / 98.9% / 21 | 14 / 99.0% / 23 | 15 / 98.7% / 22 |
| 176K | 4,4 | 20 / 98.7% / 28 | 18 / 98.8% / 26 | 19 / 98.5% / 20 |
| (176K with 6,4: browser-closed budget only) | 6,4 | 15 / 98.7% / 24 | 14 / 98.8% / 18 | 15 / 98.6% / 15 |
| 192K | 4,4 | 21 / 98.4% / 38 | 20 / 98.6% / 42 | 22 / 98.2% / 49 |
| 208K | 4,4 | 25 / 98.2% / 67 | 24 / 98.3% / 70 | 26 / 97.9% / 74 |

For scale: the fine-tune alone (Swift vs base qwen, both BF16) is 13.

## Recommendation
| Use | Name | Why |
|---|---|---|
| Daily, most room | `swiftheretic-208k` (4,4) | compaction at ~158K keeps most work below 176K, where 4,4 costs about +5 |
| Daily, higher fidelity | `swiftheretic-160k` (6,4) | the largest 6,4 tier with the desktop on; compaction at ~122K (176K gets 4,4 on the daily budget) |
| Short tasks | `swiftheretic-112k` (8,8) | best cache, lowest KL |
| Beyond 208K (headless) | `swift-240k` / `qwen-240k` (4,4) | swiftheretic's answers collapse past 208K; deep KL is high for every model |

Findings: 8,6 costs nothing; 8,4 and 6,4 add about +2 and 4,4 about +5 (up to 176K). From about 176K, KL rises at every
cache, and 4,4 is about 1.5× worse than the others there. The kvq answer tests found 4,4 gave the same answers as
the best cache that fits at every length.
Details: `docs/history/kvq-2026-11-06.md`, `docs/history/kvq-ledger.md`, `bench/gold/tables/`.
