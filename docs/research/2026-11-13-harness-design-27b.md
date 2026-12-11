# Annotated bibliography: harness design for a local 27B coding agent

Regime: **one model — Qwen3.8-27B dense, local.** ≤8 tools, no vendor API features, sampling and
thinking control available (our thinking cap ~4–8K), helpers are the *same weights* at lower effort in a
fresh context, 50-step planning unreliable. Compiled 2026-11-13; every source opened; ⚠️ = unverified
recall; **[F]** = frontier-only evidence.

8B results are kept as *boundary* evidence — they mark where a mechanism stops mattering (an 8B never
grows a long context; a 27B does). They are not a transfer target.

## 1. Sources

| Link | Tier | What only it gives | Cost | Models actually tested |
|---|---|---|---|---|
| [2610.25516](https://arxiv.org/abs/2610.25516) Bud ContextCompact 2.0, 2026-10-18 | **A** | Compaction timing on Qwen3.8-27B; the failure it actually fixes | 35m | Qwen3.8-27B (49,429-tok window, vLLM, T 0.6 / p 0.95, 100 SWE-bench Verified); 8B/9B/1.2B boundary arms |
| [2610.20116](https://arxiv.org/abs/2610.20116) transparent-compact, 2026-10-14 | **A** | Deterministic verbatim compaction in **Pi**; Qwen-vs-frontier inversion | 25m | Qwen3.8-27B (llama.cpp 6-bit, xhigh), Gemma4-31B, GPT-6 Luna, GPT-6.1 Sol |
| [2609.32961](https://arxiv.org/abs/2609.32961) Beyond Token Savings, 2026-09-26 | **A** | Compression axes decoupled, 35k runs; token-vs-latency inversion; summarizer sweep | 60m | Qwen3.5-35B-A3B, Devstral-Small-2-24B, GLM-4.7-Flash (mini-swe-agent, vLLM); Qwen3.5-9B, Gemma-4-12B as summarizers |
| [2610.31710](https://arxiv.org/abs/2610.31710) Compact-Bench, v2 2026-10-28 | A/B | Isolates one history replacement; 14 summarizers; mechanical vs LLM retention | 40m | 14 backbones incl. Opus 4.8, DeepSeek-Flash, Kimi-K3, Qwen3.8-Max |
| [2607.25066](https://arxiv.org/abs/2607.25066) ARC, 2026-07-27 | **A** | ID-addressable observation archive — retrieval as harness bookkeeping | 30m | Qwen3-32B (32K), Qwen3-8B (16K) |
| [2602.11988](https://arxiv.org/abs/2602.11988) AGENTS.md/CTXbench, v3 2026-09-29 | A | Context-file cost with a 30B-class row; overviews don't help discovery | 60m | Qwen3-30B-Coder (vLLM, 256K, compress@60%) + Sonnet-4.5, GPT-5.2, GPT-5.1-mini |
| [BFCL v4 rows](https://gorilla.cs.berkeley.edu/data_overall.csv) (read 2026-04-12) + [format post](https://gorilla.cs.berkeley.edu/blogs/17_bfcl_v4_prompt_variation.html) | **A** (proxy) | miss_func / miss_param / long-context; FC-vs-Prompt per model; format deltas | 15m | Qwen3-32B, Qwen3-30B-A3B, Qwen3-14B, Qwen3-8B, Arch-Agent-32B, Gemma-3-27b; 109 rows |
| [Chroma context rot](https://research.trychroma.com/context-rot), 2025-07-14 | A/B | Length alone degrades; coherent haystack **worse** than shuffled | 45m | 18 models incl. Qwen3-32B, Claude 4, GPT-4.1, Gemini 2.5 |
| [SWE-agent ACI](https://arxiv.org/abs/2405.15793), 2024-05 | **B** | Ablations: lint guardrail, viewer window, **full history vs last-5 observations** | 40m | GPT-4 Turbo, Claude 3 Opus |
| [2603.28052](https://arxiv.org/abs/2603.28052) + [artifact](https://github.com/stanford-iris-lab/meta-harness-tbench2-artifact), 2026-03-30 | **B** | Discovered env-snapshot bootstrap (~80 lines over Terminus-KIRA) | 60m | Claude Haiku 4.5, Opus 4.6 |
| [mini-swe-agent `default.py`](https://github.com/SWE-agent/mini-swe-agent/blob/main/src/minisweagent/agents/default.py) + [docs](https://mini-swe-agent.com/latest/advanced/control_flow/) | code | Exit taxonomy, 3-strike format errors, hard caps, zero custom tools | 15m | — no eval |
| [aider `repomap.py`](https://github.com/Aider-AI/aider/blob/main/aider/repomap.py) | code | PageRank weights as constants; 0.15-tolerance map sizing | 20m | — no eval |
| [qwen-code `provider/utils.ts`](https://github.com/QwenLM/qwen-code/blob/main/packages/core/src/core/openaiContentGenerator/provider/utils.ts) | code | `reasoning_content` replay/strip rules | 10m | — no eval |
| [Qwen3.8-27B card](https://huggingface.co/Qwen/Qwen3.8-27B) | **A** | Exact sampling, `preserve_thinking`, `reasoning_effort`, YaRN warning | 10m | Qwen3.8-27B |
| [humanlayer](https://www.humanlayer.dev/blog/skill-issue-harness-engineering-for-coding-agents), 2026-03-12 | B | "What didn't work"; context-efficient backpressure; hooks | 25m | Claude Code, no measurements |
| [2604.14228](https://arxiv.org/abs/2604.14228) Dive into Claude Code, v3 2026-10-10 | B | 7 permission modes + classifier, 5-layer compaction | 90m | none — source analysis |
| [2408.02442](https://arxiv.org/abs/2408.02442) + [.txt rebuttal](https://blog.dottxt.ai/say-what-you-mean.html) + [Castillo](https://dylancastillo.co/posts/say-what-you-mean-sometimes.html) | B | The structured-output penalty and its contested replication | 30m | Llama-3-8B, GPT-3.5, Claude-3-Haiku, Gemini-1.5-Flash; Castillo GPT-4o-mini |
| [terminalfeed](https://terminalfeed.io/harnesses), 2026-10-28 | B | The confound in numbers: TB 4.0 has **no** open-weight ≤30B row | 5m | frontier only (23 rows) |

## 2. Worth taking (ranked)

**1. Compaction as bookkeeping, not summarization.** Keep the archive; put addresses in context. ARC logs
observations in an append-only ID space and replaces old ones with re-requestable IDs; transparent-compact
leaves prose verbatim and flags what was stripped. Why it transfers: it removes the dependency a 27B can't
meet — a faithful summary of its own history. Transfer test: the frontier assumption is that model-written
summaries suffice (Claude Code's 5-layer pipeline); at 27B the opposite holds. Qwen3.8-27B on Pi scores
74.1% with verbatim compaction vs 64.2% with Pi's own summary and 53.1% with pi-vcc; on Sol it **loses**
69.1% vs 74.1% ([2026-10-14](https://arxiv.org/abs/2610.20116)). Adopt here, expect it not to survive a move
to a hosted frontier model. ⚠️ single-author preprint, 27 probes.

**2. Budget room for one reasoning turn, and trigger compaction early.** In a 49K window the dominant 27B
failure was a *thinking turn* eating the remainder, not history overflow: 102 of 200 sessions died that way,
median prompt only 17.8K at the last good turn. Compaction at 24K of 49K gave +13.9 pp on long pairs;
at 48K it fired in 4 of 50 sessions and the arm became a no-op; long sessions 41.2% → 52.9% (+12.3 pp,
p=0.043), 13% fewer tokens per solved task ([2026-10-18](https://arxiv.org/abs/2610.25516)). Why it
transfers: a threshold is a constant, ours to set. Transfer test: frontier harnesses assume context is cheap
and the model self-limits — a 27B doesn't. Our 4–8K thinking cap cuts both ways: it bounds the runaway turn,
so the "more reasoning room" fix is unavailable and compaction must fire earlier instead. The +12.3 pp was
measured **uncapped**, so how much survives the cap is unknown.

**3. Environment snapshot before turn one.** One compound shell call (pwd, `/app` listing, languages +
versions, package managers, memory), 15 s timeout, fails silent, injected into the first prompt
([2026-03-30](https://arxiv.org/abs/2603.28052)). Why: deletes 2–4 exploratory turns with zero model
cooperation. Transfer test: +2.1 pts over the best hand harness on Haiku 4.5 (37.6 vs 35.5), a model with
turns to spare. At 27B with a 30-turn scout / 100-turn worker, 2–4 turns is 4–13% of budget, so it should
pay more; the inversion risk is a stale snapshot (20-entry listing cap) becoming a lie the model trusts.

**4. Schema-validate tool arguments; make "ask" an exit.** Reject args failing the tool schema, return a
one-line envelope naming the missing field. Why: noticing an absent argument is mechanical, and it is the
27B's weakest measured column. Transfer test: BFCL v4 miss-parameter vs base — Qwen3-32B 40.0% vs 56.0%,
Qwen3-30B-A3B 25.0% vs 43.5%, and miss-*function* 10.5% vs 43.5% ([2026-04-12](https://gorilla.cs.berkeley.edu/data_overall.csv)).
Frontier loses the same column, just less (Opus 4.5: 58.0% vs 81.0%), so at 27B the harness recovers ~16 pts
of genuine capability, not rounding error.

**5. Native tool-call format, plus reasoning replay.** FC vs Prompt on the same weights: Qwen3-32B 48.71% vs
46.78% overall, 43.0% vs 36.5% on long-context multi-turn ([2026-04-12](https://gorilla.cs.berkeley.edu/data_overall.csv)).
Why: it is the format the weights were tuned on, and the gap grows with prompt length. Transfer test: the
inversion risk is ours, not the model's — if vLLM's chat template and the harness disagree on the grammar, FC
falls below Prompt, and that is what a reasoning-replay bug looks like. Mirror qwen-code: replay
`reasoning_content` (even empty) on every prior assistant turn, strip it only at the outbound boundary for
servers that 400 on it ([`provider/utils.ts`](https://github.com/QwenLM/qwen-code/blob/main/packages/core/src/core/openaiContentGenerator/provider/utils.ts)).

**6. Mechanical verification gate, silent on success.** Lint/typecheck/test-subset on every stop; exit 2
re-engages; passing runs print nothing. Transfer test: SWE-bench Lite 18.0% with an edit guardrail vs 15.0%
without (GPT-4 Turbo [F], [2024-05](https://arxiv.org/abs/2405.15793)) — the frontier assumption being that
the model audits itself. A 27B won't, but expect re-engage loops, so cap at 3 strikes. The documented
opposite failure: humanlayer's 4,000-line passing-test dump, after which "the agent would lose track of the
actual task and start hallucinating" ([2026-03-12](https://www.humanlayer.dev/blog/skill-issue-harness-engineering-for-coding-agents)).

**7. Frozen exit taxonomy + hard caps.** `Submitted | LimitsExceeded | FormatError | TimeoutError`, three
consecutive format errors, step/cost/wall caps, one command per turn
([`default.py`](https://github.com/SWE-agent/mini-swe-agent/blob/main/src/minisweagent/agents/default.py)).
Transfer test: frontier designs assume the model stops when done or asks when stuck; a 27B does neither
reliably (its 8B sibling submits after ~10 turns with half-empty patches). Caps cost nothing and bound the
tail. Related: harness-side truncation is a feature, not a compromise — last-5 observations beat full
history, 18.0% vs 15.0% (GPT-4 Turbo [F], [2024-05](https://arxiv.org/abs/2405.15793)).

**8. Sampling and effort as config.** Thinking 1.0 / 0.95 / top_k 20 / presence 0.0; non-thinking 0.7 / 0.80 /
20 / 1.5; `preserve_thinking` on; `reasoning_effort` xhigh→low
([card](https://huggingface.co/Qwen/Qwen3.8-27B)). Transfer test: our per-role effort (scout medium,
submit-check off) is the exact knob the vendor hedges on — lower effort "does not always reduce overall task
completion time… insufficient analysis, more failures, repeated retries" ⚠️ unverified. And don't reach for
1M via static YaRN on short tasks: the vendor says it can hurt short-text performance, and both 27B studies
above ran without it.

## 3. What NOT to take

- **Auto-generated AGENTS.md repo overviews.** Assumes a map is needed and instructions are free. 8 of 12 dev
  files had overviews; no earlier discovery of task-relevant files; +2.45/+3.92 steps; +20%/+23% cost;
  −0.5%/−2% resolve — the Qwen3-30B row moves with the rest ([2026-09-29](https://arxiv.org/abs/2602.11988)).
- **Claude Code's 5-layer compaction + ML permission classifier** [F]. Assumes summary fidelity and a
  trustworthy classifier; LLM summaries retain ≤16.0% of recurring details vs 79.1% for mechanical extraction,
  and 5–64% of 22 full-history successes are damaged depending on backbone
  ([2026-10-28](https://arxiv.org/abs/2610.31710)).
- **Per-subagent tool scoping and role-specialised subagents.** humanlayer: "we tried the frontend engineer
  sub-agent… it doesn't work"; scoping tools per agent "led to a lot of tool thrash" [F]. With same-weights
  children, the only defensible use is a fresh window.
- **Terminal-Bench-tuned scaffolds** (ForgeCode 81.8% vs Terminus-KIRA 74.7%, Opus 4.6). Assumes long-horizon
  autonomy; TB 4.0's 23 rows contain no open-weight ≤30B model
  ([2026-10-28](https://terminalfeed.io/harnesses)).
- **XML / tagged tool-call formats.** Python/JSON return beats XML; worst offenders are small models, but
  Qwen3-32B-Prompt still swings 15.5 pts across 26 prompt configurations
  ([2025-07-20](https://gorilla.cs.berkeley.edu/blogs/17_bfcl_v4_prompt_variation.html)).
- **Schema-constraining the reasoning field.** Contested: Llama-3-8B 75.13/64.67/65.07 → 48.90/56.74/46.08
  ([2024-08](https://arxiv.org/abs/2408.02442)) vs the .txt replication showing no harm (0.77→0.78, 0.73→0.77,
  0.41→0.44, Nov 2024) and Castillo finding the GPT-4o-mini gap persists on Shuffled Objects, 69.51 vs 92.68
  ([2024-12-08](https://dylancastillo.co/posts/say-what-you-mean-sometimes.html)). Constrain the envelope,
  leave reasoning free-form.

## 4. Skip list

Prompt dumps without assembly conditions; "best agent 2026" listicles; vendor agentic tables with no harness
ablation; SWE-bench Verified headlines; TB 2.1 (saturated); 8B harness results sold as harness *insight*;
anything multimodal-only; anything undated.

## 5. Open questions

- **Subagent isolation at the same weights.** No study of 27B parent + 27B child at lower effort. Every claim
  found is Claude-Code-shaped and unmeasured [F]. Given #2, a child's real function may be *resetting window
  pressure* rather than dividing labour — cheap to test.
- **Thinking cap × compaction.** Both 27B studies ran uncapped; we cap at 4–8K. The mechanism in #2 is
  "free a turn's worth of room", which is close to what the cap already does — so the +12.3 pp may shrink.
- **`preserve_thinking` vs prefix cache**: 2610.25516 disabled prefix caching outright; nobody varies the flag
  against cache hit rate, which is the reason to preserve.
- **`reasoning_effort: low`** for cheap roles: vendor claim only ⚠️.
- **Permission model**: [2604.14228](https://arxiv.org/abs/2604.14228) documents 7 modes and a classifier but
  reports no per-model data; nothing tests a 27B against a deny-list without one.
- **BFCL has no 27B row** (nearest: Qwen3-32B, Qwen3-30B-A3B, Arch-Agent-32B), rows are unlabelled by thinking
  mode, and FC/Prompt doesn't control sampling — the +2 pt edge may be a sampling artifact.
- **Compaction direction contested**: +12.3 pp at 27B/49K vs 5–64% damage in hosted long-horizon runs.
  Different regimes; nobody crosses both.
- Frontier-only, unverified at 27B: lint guardrail +3.0, last-5 observations +3.0, env bootstrap +2.1,
  model-written summaries being adequate.
