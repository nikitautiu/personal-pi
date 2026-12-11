# kvq ledger: KV-cache quality, sequential runs

Design: `kvq-2026-11-06.md`. Raw items: `~/models/results/kvq.jsonl`. Distance view: `bench/kvq_distance.py`.
Fixed for all runs: MTP, temperature 0, thinking off, sampling preset safe_defaults (`LLM_SAMPLING=client`), seed 1,
kvq v2. Three tables per run id: what was run (parameters), what came out (responses), what it means (analysis).
"back" = tokens between an item and the question; multi-value / var-tracking items count at their farthest point.

## 1. Parameters
| Run | Time (2026-11-06) | Model | Cache K,V | Server ctx | Haystacks | Items | Desktop MiB | Load |
|---|---|---|---|---|---|---|---|---|
| SMOKE | 10:53 | swiftheretic | 4,4 | 64K (16K haystack) | h0 | 16 | 803 | 116 s |
| SMOKE2 | 10:57 | swiftheretic | 4,4 | 64K (16K haystack) | h0 | 16 | 803 | 60 s |
| R1 | 11:09-11:35 | swiftheretic | 8,8 | 144K | h0-5 | 96 | 874 | 65 s |
| R2 | 11:37-12:03 | swift | 8,8 | 144K | h0-5 | 96 | 809 | 115 s |
| R3 | 12:03-12:31 | swiftheretic | 4,4 | 144K | h0-5 | 96 | 809 | 116 s |
| R4 | 12:31-12:58 | swift | 4,4 | 144K | h0-5 | 96 | 809 | 115 s |
| R5 | 13:00-13:09 | swiftheretic | 8,8 (repeat) | 144K | h0-1 | 32 | 809 | 120 s |
| R6 | 13:16- | swiftheretic | 8,8 | 144K | h6-9 | 64 | 809 | 65 s |
| R7 | queued | swiftheretic | 4,4 | 144K | h6-9 | 64 | | |

## 2. Responses
| Run | 0-48K back | 48-96K back | 96-144K back | Needle | Multi-value | Var-tracking | Verbatim (~24K back) | Total |
|---|---|---|---|---|---|---|---|---|
| SMOKE | | | | 10/10 | 3/3 | 0/2 | 0/1 | 13/16 |
| SMOKE2 | | | | 10/10 | 3/3 | 1/2 | 1/1 | 15/16 |
| R1 | 23/27 | 22/22 | 38/47 | 60/60 | 17/18 | 4/12 | 2/6 | 83/96 |
| R2 | 23/27 | 21/22 | 41/47 | 59/60 | 18/18 | 6/12 | 2/6 | 85/96 |
| R3 | 23/27 | 22/22 | 38/47 | 60/60 | 17/18 | 4/12 | 2/6 | 83/96 |
| R4 | 23/27 | 21/22 | 40/47 | 59/60 | 17/18 | 6/12 | 2/6 | 84/96 |
| R5 | 9/9 | 8/8 | 12/15 | 20/20 | 5/6 | 2/4 | 2/2 | 29/32, = R1 on h0-1 |
| R6 | | | | | | | | |
| R7 | | | | | | | | |

Verbatim misses are all 1-2 dropped blank lines (similarity 0.9999).

## 3. Analysis and decisions
| Run | Compared with | Identical answers | Lost / gained (near · far · all) | P(loss > 5 pts) far · all | Comment → next |
|---|---|---|---|---|---|
| SMOKE | - | - | - | - | v1 bugs: verbatim excerpt held a `<tool_call>` tag (parser cut output); VT list question at floor → kvq v2 |
| SMOKE2 | - | - | - | - | params check, prefix reuse (6.3 s then 0.45 s), verbatim exact → core block |
| R1 | reference | - | - | - | first attempt aborted 11:07 (server killed for login), partial records archived |
| R2 | R1 (model, both 8,8) | - | b=5 c=3 (swift better on 5) | abs. difference > 5 pts: 10% | no clear model difference |
| R3 | R1 (cache, heretic) | 90/96 | 0/0 · 2/2 · 2/2 | 8% · 1% | near identical; far flips balanced |
| R4 | R2 (cache, swift) | 91/96 | 0/0 · 2/1 · 2/1 | 10% · 1% | same picture as heretic |
| R5 | R1 (repeat) | 32/32 | 0 flips | - | noise floor 0: deterministic, so 8,8↔4,4 flips are caused by the cache but go both ways, only on multi-value / var-tracking. Far band ambiguous → R6 + R7 (heretic, h6-9) |
| R6 | | | | | |
| R7 | | | | | |
