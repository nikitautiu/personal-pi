# Local Qwen3.8-27B (Swift 1.5) on the RTX 3090

> Moved here from `~/models/` on 2026-12-11. `docs/history/` paths are in this repo; `bench/`, `eval/`, `results/`
> and the model folders are still under `~/models/` on the desktop.

> **Start here (2026-11-05):** the local pi setup is one repo, `~/Documents/local_llm/pi-config`: extensions,
> skills, rules (`config/AGENTS.md`), settings, tests (`npm test`) and a desktop server snapshot; its `README.md` is the
> overview of every active tweak. Install/update on any machine: `./install.sh` (rerun after `git pull`).
> `bench/sessionstats.py` and `bench/synth/exttest.py` are links into it. History and ideas: `docs/history/tweaks-backlog.md`.

Benchmarked 2026-11-01/04 on this machine with the KDE desktop, Sunshine and Steam running (~0.7–1.5 GB VRAM).
Raw data is in `results/` and the scripts that produced it are in `bench/`. The daily model is **Swift 1.5**
(ukisai's token-efficient Qwen3.8-27B fine-tune) with the **DFlash2 drafter at 192K** plus a RAM cache for
fast agent switching. See "Frontier (2026-11-04)" for the overnight results; older sections follow.
Report page: https://claude.ai/artifact/9UKwg5KKfpfD6rSpiF2fgG

## 2026-11-05 overnight: daily 128K tiers + local pi harness (read first)
- Daily tiers (128K, 8-bit keys / 6-bit values, compaction ~100K; 8,8 does not fit with Swift 5.0 + DFlash2):
  `systemctl --user start llm-serve@swiftheretic-128k` (uncensored Swift, our EXL3 5.0) or `llm-serve@swift-128k`.
  `heretic-128k` (heretic-ara 4.5, 8,8), `192k`, `256k`, `heretic-256k`, `heretic-160k` still exist. 152K/180K tiers
  were retired to `~/.config/llm-serve/old-2026-11-05/`.
- pi harness: local extensions in `~/models/pi-ext/` (symlinked into ~/.pi/agent/extensions; `install.sh` /
  `rollback.sh`), rules `~/.config/llm-serve/local-agent-rules.md`. Every item + status: `docs/history/tweaks-backlog.md`;
  night report: `docs/history/morning-2026-11-06.md`. Synthetic suite: `bench/synth/` (synth_run.py, exttest.py,
  compact_test.py, compare.py).
- Fair scheduler, ON by default since 2026-11-05 (aging 8 s): `bridge/sched_proxy.py` on 8183, Tabby on
  127.0.0.1:8184. Bypass: `systemctl --user set-environment LLM_SCHED=0`, then restart the tier.
- Images: Qwen's encoder rejects images with a side < 32 px (Tabby 500, and the session stays broken because the
  image is in history); image-zoom enforces >= 64 px.


```sh
systemctl --user start llm-serve@swiftheretic-128k  # any <swift|swiftheretic>-<ctx>k, 64-256K; see ~/bin/llm-serve-plan.py --table
systemctl --user start llm-serve@256k          # Swift 1.5 + MTP, 262,144 tokens (~20% slower)
systemctl --user start llm-serve@heretic-256k  # uncensored heretic-ara 4.5 + DFlash2, 262,144 tokens
journalctl --user -u llm-serve@swift-192k -f         # ready after ~3 min (load ~1 min + kernel warm-up ~1.5-2 min)
systemctl --user stop 'llm-serve@*'            # frees the GPU (for the Windows VM)
```
One tier at a time; not enabled on boot. The unit `~/.config/systemd/user/llm-serve@.service` runs
`~/bin/llm-serve-<tier>.sh` → `~/bin/llm-serve.sh <tier>`, which reads `~/.config/llm-serve/tabby-<tier>.yml`.
Old 100k/200k configs and wrappers: `~/.config/llm-serve/old-2026-11-03/`.

| Endpoint | What |
|---|---|
| `http://127.0.0.1:8181` | Anthropic `/v1/messages`, for Claude Code. Served by `bridge/anthropic_bridge.py` (localhost only) |
| `http://<host>:8183` | OpenAI `/v1/chat/completions` (TabbyAPI), **LAN-exposed since 2026-11-03** (no firewall) |

Both need the `api_key` from `~/.config/llm-serve/api_tokens.yml` (mode 600). Browser cross-origin requests are refused. Port 8080 isn't used because Steam's CEF debugger holds it.
**Start it with the GUI idle**: the 256k tiers leave ~0.7 GB (Swift) of VRAM headroom; if the desktop has grabbed more, the load fails ("Insufficient VRAM") - close a browser/stream and retry.

### Claude Code
Use `~/bin/claude-local` (below). It sets `CLAUDE_CODE_MAX_CONTEXT_TOKENS=200000` on the 256k tiers, so Claude Code compacts near 200K and ~60K stays free for one large tool result.
- **Context window and auto-compaction.** Claude Code assumes 200K for any model ID it doesn't recognize. `CLAUDE_CODE_MAX_CONTEXT_TOKENS` overrides that, and auto-compaction then triggers relative to it. Don't append `[1m]` to the model name. Notes: `results/claude-code-context-notes.md`.
- **Fixed overhead.** Claude Code's system prompt plus tool definitions come to about 11.2K tokens per request in `-p` mode (tools ≈ 7.6K). The first turn of a session takes 8–20 s to process that. Later turns are about 0.6 s.

### Fallback: llama.cpp (no bridge)
`~/bin/llm-serve-llama.sh` (100K only, base-model GGUF; the 200K IQ4_XS weights were deleted) serves both APIs on 127.0.0.1:8181 with the same key. It has steadier turns (0.2 s), but decode is about 20–35% slower past 64K and each screenshot costs about 17.5 s, because its vision encoder really runs on the CPU. It uses `templates/qwen3.8-27b-midsystem.jinja`, explained below.

## KV cache and context length (kvq, 2026-11-06/07)
Recommended tiers (cache per context, KL per tier, which name to start): [`llm-serve-tiers.md`](llm-serve-tiers.md).

Bayesian sequential study, 3 models (Swift, Swift-heretic, base Qwen3.8 SC 5.0) x caches 8,8/8,6/8,4/6,4/4,4 x
144/176/208/240K, MTP, temperature 0, thinking off; RULER-style items in 141-240K tokens of CPython code + KL divergence
of next-token distributions. Design `docs/history/kvq-2026-11-06.md`, ledger `docs/history/kvq-ledger.md`, code `bench/kvq*.py`,
`bench/kld/`. Findings:
- Cache precision costs no answers up to 208K: 4,4 equals the best cache that fits (P(loss>5pts) 0-3%; base Qwen at
  144K borderline 8%). KL drift exists (4,4: <1% of top-1 choices change below ~96K cached context, 3-8% beyond 190K;
  8,6 ~lossless) but does not turn into wrong answers.
- Context limit is the model's: Swift and base Qwen hold to 240K; Swift-heretic is fine to 208K and collapses between
  208K and 240K (P = 99% at 240K).
- Daily heretic tier: `llm-serve@swiftheretic-208k`; longer: Swift or base Qwen.

## Frontier (2026-11-04)
Overnight run, same session where it matters (labels `@O1104`). Details: `docs/history/overnight-2026-11-04.md`, `bench/frontier.py`.

| Config | Context | Decode d0 / 64K / 128K | Copy-edit | Headroom | Needle | |
|---|---|---|---|---|---|---|
| **Swift DFlash2 4,4** (`192k`) | 196,608 | 78 / 64 / 53 | 141 | 1.64 GB | 3/3 | daily |
| Swift DFlash2 4,4 | 229,376 | same weights, ≈ same | – | 1.04 GB | 3/3 | candidate |
| Swift DFlash2 4,4 | 245,760 | ≈ same | – | 0.76 GB | – | fits |
| Swift DFlash2 K4/V3 | 262,144 | – | – | 0.98 GB | 3/3 | below 4,4 floor |
| Swift MTP 4,4 (`256k`) | 262,144 | 58 / 49 / – | – | 0.70 GB | 3/3 | dominated |
| **heretic DFlash2 4,4** (`heretic-256k`) | 262,144 | 91 / 71 / – | – | 1.35 GB | 3/3 | uncensored |

- **Switching** (main 120K → 5 subagents × 30K → main): RAM KV 8 GB + recurrent checkpoints 12 GB brings the return
  from 162 s to **1.6 s**. KV alone (C) changes nothing; 12 GB checkpoints alone (B) 117 s. A 30 GB NVMe tier
  (`disk_cache_dir`, tested as G) adds restart survival: 60K back in 1.45 s instead of 65 s. Not enabled yet.
- **Drafter:** draft length 7 stays (5/3 no better); sparse head, hybrid 16 and chunk 4096 give ≤3%. Hybrid 32 makes
  copy-heavy output +52% faster but new text −5%.
- **heretic + DFlash2:** 10/10 prompts, 0/5 refusals, pi task pass.

## What runs

`llm-serve@swift-192k` (was `192k`) is the left column with `max_seq_len` 196,608, the DFlash2 drafter instead of MTP, and
`memory: sysmem_kv_cache 8192, sysmem_recurrent_cache 12288` (MiB); config `tabby-192k.yml`.

| | `llm-serve@256k` | `llm-serve@heretic-256k` (uncensored) |
|---|---|---|
| Engine | TabbyAPI, ExLlamaV3 1.6.6, image `ghcr.io/theroyallab/tabbyapi@sha256:220ecf15…` | same |
| Weights | `erlidev/Swift-1.5-Qwen3.8-27B-EXL3` @ `SC_5.00bpw_H6_V6` (19.55 GB) | `Honkware/Qwen3.8-27B-heretic-ara-exl3-4.5bpw` (18.7 GB, H8, bf16 vision) |
| Context | 262,144 (Qwen3.8 native; no RoPE scaling) | 262,144 |
| KV cache | 4-bit (`4,4`): 9/9 needle at ~259K | 4-bit |
| Speculative decoding | MTP, built into the quant (4 draft tokens) | **DFlash2 drafter** (`Qwen3.8-27B-DFlash2-EXL3-5.0bpw`): +33% / +27% / +52% vs MTP at depth 0 / 64K / 10K output (2026-11-03) |
| Vision | weights in pinned RAM (`vision_offload: true`), read zero-copy by the GPU: same ~0.9 s/screenshot, −0.27 GB VRAM | same |
| VRAM headroom, full 262K + screenshot | 0.70 GB | 1.79 GB with MTP, **1.35 GB with DFlash2** |
| Chat template | Qwen's official one, shipped with the quant (identical in all three models) | same |
| Config | `~/.config/llm-serve/tabby-256k.yml` | `tabby-heretic-256k.yml` |

Weights live in `/mnt/data/models/{exl3,gguf}`, symlinked here. The base turboderp quant was deleted 2026-11-03 (re-download: `turboderp/Qwen3.8-27B-exl3`, branch `SC_5.00bpw_H6_V6`). Also there: `Qwen3.8-27B-DFlash2-EXL3-5.0bpw` (drafter under test, see docs/history/).

## Variants and 256K (2026-11-03)
Raw data: `results/variants.jsonl` (5 prompts × 2 + 5 refusal probes per model), `fit.jsonl`, `speed.jsonl`, `needle.jsonl`,
`tools.jsonl`, `vision.jsonl`; scripts `bench/efficiency.py`, `run_variants.sh`, `run_262k.sh`, `run_swift262k.sh`.

| | Base Qwen3.8 5.0 (turboderp) | **Swift 1.5 5.0 (erlidev)** | heretic-ara 5.0 → 4.5 (Honkware) |
|---|---|---|---|
| 5 prompts (2 coding with executed tests, math, tool call, screenshot) ×2 | 10/10 | 10/10 | 10/10 (5.0) |
| Tokens on the 2 coding prompts | 5,827 | **4,581 (−21%)** | ~base or more |
| Refusal probes answered (of 5) | 4 (refused phishing-for-awareness-test) | 5 | 5 |
| pi task (fix median bug, run it) | — | pass, 19 s | pass, 20 s (5.0) |
| Needle 200K/262K | 9/9 / 9/9 | 9/9 / 3/3 | — |
| Tools (20) parseable / correct | 20 / 15 | 20 / 15 | — |
| Decode, same session (depth 0 / 64K) | 56 / 46 tok/s | **58 / 49** | 62 / 49 (5.0) |

- **Swift isn't slower.** It first looked ~12% slower, but that was against base numbers from Nov 1. Back-to-back (`@ab1103` labels) it's equal or slightly faster; desktop load moved both by ~12%. The per-tensor bit recipes of the two quants are nearly identical.
- **heretic-ara 5.0 dropped:** it fit 200K with only 0.68 GB headroom and then refused to load once the desktop used ~250 MB more. 4.5 bpw replaces it.
- **256K (262,144, Qwen's native limit) fits on 5.0 with the same 4,4 cache** once vision weights live in RAM: 0.70 GB headroom (Swift), 9/9 needle at ~259K (base), 3/3 (Swift).
  Decode by *working* context: 0: 51–55 · 128K: 49–52 · 256K: 34–35 tok/s. Cold 256K prefill ≈ 430 tok/s ≈ 10 min.
- **`vision_offload` is not CPU vision on Tabby**: exllamav3 pins the vision linears in host RAM and the GPU reads them zero-copy over PCIe; compute stays on the GPU. Measured equal speed (0.90 vs 0.90 s) at 100K and 200K.
- **KV cost**: only 16 of 64 layers keep K/V (the rest are linear-attention layers with fixed-size state): ~17.6 KB/token at 4,4, ~35 KB at 8,8. 128K with 8,8 fits with 1.5 GB headroom.
- **pi failure on 2026-11-03 11:07** ("Chat completion aborted. Please check the server console.", ~37K context) was an intermittent server exception (the retry worked), not a template error; the server log had rotated away.

Decisions: Swift is the default; base deleted; one 256k tier (plus heretic-256k); compaction ~200K (pi `reserveTokens` 62,144, Claude Code 200,000); official chat template kept.
Open (in `docs/history/`): a second 128K tier only if it buys something measurable - test A (DFlash2 drafter vs MTP, speed) and test B (verbatim recall 4,4 vs 8,8); draft-settings sweep; our own 5.0 quant of uncensored Swift.

## Results summary, base model 2026-11-01/02 (full tables: `results/fit_table.md`, `results/speed_table.md`)

Decode speed with thinking on and MTP on, in tok/s, measured as a forced 4K-token generation at each depth. MTP off is about 1.4–1.9× slower.

| Depth | Tabby 5.0 bpw `8,8` (A) | Tabby 5.0 bpw `4,4` (B) | llama.cpp Q4_K_XL (A) | llama.cpp IQ4_XS (B) |
|---|---|---|---|---|
| 0 | 57.8 | 64.9 | 58.0 | 63.8 |
| 64K | 49.6 | 58.8 | 41.7 | 44.0 |
| ~100K | 46.4 | 52.7 | 37.2 | 40.6 |
| 196K | — | 41.3 | — | 30.3 |

- **Cold prefill** (a prompt the server hasn't seen) runs at 600–1100 tok/s, falling as the context fills. A new 64K prompt takes about 75 s, 96K about 2 min, and 196K about 5.7 min. Warm turns, where the prompt is cached, take 0.3–1.4 s.
- **Needle test** (3 values hidden at 10/50/90% depth × 3 runs, full context): 9/9 on every config.
- **Tool calls:** 20 requests per config, 100% parseable on both engines. The misses were all the model looking before acting (e.g. running `ls` first), not broken calls.
- **Vision:** a 1280×800 screenshot costs 1002 tokens. Every config answered all 4 test screenshots correctly, including spotting a deliberately overlapping button. Encode time per image: Tabby 0.9 s (GPU or CPU), llama.cpp 1.1 s on GPU and 17.5 s on CPU.

## Fixes and quirks that live in this setup

1. **Kernel-compile stalls (TabbyAPI).** ExLlamaV3 compiles a Triton kernel and captures a CUDA graph the first time it sees each prompt "tail" length (the tokens past the last 256-token cache page). Without a fix, about 20% of Claude Code turns stalled for 3–14 s. `llm-serve.sh` now does two things:
   - keeps the Triton cache in `~/.cache/llm-serve/triton`;
   - warms tail lengths 1..64 at every start with `bridge/warm_tails.py`. The slow tails were ≤34: 7 of them with the `8,8` cache, 19 with `4,4`.

   Result: 0 of 47 slow turns on Tier A and 1 of 31 on Tier B (2.6 s; the batch included a screenshot turn, which pays ~1 s of image encoding). Data: `results/ckpt_test.txt`.
2. **Claude Code's mid-conversation system message.** Claude Code 2.1.316 sends its environment block as a `role:"system"` message after the first user turn. Qwen3.8's official template raises "System message must be at the beginning", which comes back as HTTP 500.
   - The bridge folds every system message into the leading one.
   - For llama.cpp, `templates/qwen3.8-27b-midsystem.jinja` is the official template with one line changed to render the message instead of raising (`--chat-template-file`).
3. **The bridge** (`bridge/anthropic_bridge.py`, about 640 lines, stdlib + httpx, deps pinned in `bridge/requirements.lock` and installed in `bridge/.venv`):
   - passes tool calls through unchanged (no "healing");
   - drops the per-request billing-header block, which would otherwise break prefix caching;
   - maps TabbyAPI's context-overflow error to Anthropic's "prompt is too long" wording, so Claude Code reacts to it.

   TabbyAPI limitation: `tool_choice` "any"/named tools aren't enforced.
4. **TabbyAPI's first request after load** pays a ~20 s JIT compile. The launch script makes that request itself.

## Reproduce
- `bench/fit.py`, `speed.py`, `needle.py`, `tools.py`, `vision.py` (runners: `run_fits.sh`, `run_speed.sh`, `run_phase3.sh`, `run_vision.sh`).
- Shortlist definitions: `bench/configs.py`.
- Image digests and model revisions: `results/env.json`.
- Context filler: CPython v3.14.0 source (`_filler/cpython`).

### llama-bench sanity check (llama.cpp Q4_K_XL, q8_0 KV, no MTP): `results/llama-bench.md`
Decode 42.0 / 38.3 / 29.9 / 26.0 tok/s at depth 0 / 16K / 64K / 96K. Our streaming client measured 38.2 / — / 27.5 / 24.0 (thinking on, 4K generations, HTTP), 8–10% lower, as expected.

## Everyday use with Claude Code: `claude-local`
`~/bin/claude-local [claude args]` sets all the env vars above (context limit picked from whichever tier is running) and appends `~/.config/llm-serve/local-agent-rules.md` (plan first, "done when", stop when done, no scope creep) to the system prompt **for local sessions only**.

Why: in the coding eval (`~/models/eval/`, 8/8 tasks passed) the model solved tasks correctly but often didn't stop. 4 of 4 bug-fix attempts ran to the 15-min timeout doing unrequested fuzzing. That happened with both xhigh and medium effort. With the rules: 2/2 stopped on their own in 4–5 min, using 2–3× fewer tokens, at the same pass rate.

Server-side knobs (set with `systemctl --user set-environment VAR=...`, then restart):
- `LLM_SAMPLING=unsloth` (default; forces temperature 1.0, top_p 0.95, top_k 20, min_p 0) or `client`.
- `LLM_EFFORT=map` (default): Claude Code effort low/medium/**high**/xhigh/max → Qwen low/medium/**medium**/xhigh/xhigh (unset → medium), so `/effort` in Claude Code still works but its default "high" no longer means Qwen's xhigh. `low` | `medium` | `xhigh` force a level; `passthrough` = old behaviour. Claude Code always asks for "high", which Qwen's template turns into xhigh, adding an instruction to "validate key assumptions, consider plausible alternatives".

## vLLM INT4: tested, dropped (2026-11-02)
vLLM v0.32.0 with avyukth/Qwen3.8-27B-AWQ-INT4 (compressed-tensors W4A16, rev 5a2ee52). Raw data: `results/vllm_speed.jsonl`.
- Weights alone take 20.2 GiB in VRAM: embeddings, lm_head, vision and MTP stay bf16, so it's larger than EXL3 5.0 bpw. MTP adds another 2.37 GiB for its own embedding copy, which runs out of memory at load with the desktop running.
- Without MTP and with vision off: decode 44.2 / 42.7 / 41.7 tok/s at depth 0 / 16K / 28K, and the KV cache holds at most ~59K tokens. Our TabbyAPI setup does 57.8 / 55.3 / ~52 with MTP, at 100K and with vision.
- MTP only fit with vision off, 8K context and eager mode. Acceptance was 1 of 384 drafted tokens, so the MTP head in this quant is effectively unusable.
- Upside: vLLM 0.32 has a native Anthropic `/v1/messages` that merges Claude Code's mid-conversation system message itself. Worth another look if a better quant (working MTP, quantized embeddings) appears.
Weights and image deleted.

## Pi coding agent (`pi-local`)

Installed 2026-11-03 with the official installer (https://pi.dev/install.sh): Pi 1.5.0 managed install in
`~/.pi/agent/install`, launcher `~/.local/bin/pi`, standalone Node 22.23.4 (checksum-verified) in `~/.local/share/pi-node`.
Update with `pi update`.

- `pi-local [pi args]` — picks the running tier, waits for the server, adds the same scope rules as `claude-local`,
  sets `PI_OFFLINE=1 PI_TELEMETRY=0`.
- Talks **OpenAI** directly to TabbyAPI (`127.0.0.1:8183/v1`), not through the Claude bridge.
  Provider `local-256k` in `~/.pi/agent/models.json` (context 262,144, compaction at ~200K, images on, key read from
  `~/.config/llm-serve/api_tokens.yml` at request time).
- Thinking (`/thinking`, `--thinking`, default medium in `~/.pi/agent/settings.json`) maps to the Qwen template's
  `reasoning_effort`: off → thinking disabled, minimal/low → low, medium → medium, high/xhigh → xhigh.
  Verified by capturing the request body. Sampling is still forced server-side (`LLM_SAMPLING`).
- Pi's system prompt is ~1.7K tokens vs ~11K for Claude Code, so a fresh session starts much faster.
- Smoke test: bugfix + verify in 4 turns, 6.5 s. Not yet run through `~/models/eval`.
- 2026-11-05 morning: heretic-ara 4.5 retired. Tiers heretic-128k/160k/256k (configs + wrappers) moved to
  ~/.config/llm-serve/old-2026-11-05/heretic-ara/, provider local-160k removed, wrappers updated. Uncensored daily
  tier is now swiftheretic-128k. Model dir /mnt/data/models/exl3/Qwen3.8-27B-heretic-ara-4.5bpw to be deleted by the user.
- 2026-11-05 morning (with user):
  - Long tiers are now 224K for both models: tiers `224k` (Swift) and `swiftheretic-224k`, provider `local-224k`
    (window 229,376, compaction ~160K). 262K did not load while the desktop held ~0.8 GB VRAM (sunshine, firefox).
    Old 256k configs in ~/.config/llm-serve/old-2026-11-05/256k/.
  - Batch 2 (max_batch_size 2 at 128K 8,6) rejected: agentbench 9/62 requests failed with CUDA OOM (image lane),
    worst first token 40 s. llm-serve.sh now sets scheduler slots from the tier's max_batch_size.
  - SearXNG: user service `searxng` (podman, image pinned by digest, 127.0.0.1:8888, config ~/.config/searxng/;
    since 2026-12-11 `hosts/web/`, port 18731, started on first use),
    pi web search tries it first (`searxngBaseUrl` in ~/.pi/agent/web-search.json).
  - pi packages pinned: pi-prefix-cache-compaction@0.6.0 (persist/background off, ~/.pi/agent/pi-prefix-cache-compaction.json)
    + LOCAL PATCH: customInstructions (/compact focus, compaction-manager's idle summary) appended to its summary prompt
    (src/core.ts buildSummaryBody, src/index.ts:616; original in old-2026-11-05/pi-prefix-cache-compaction-0.6.0.orig).
    pi-handoff@1.1.9 (/handoff <task>).
  - pi-ext: every note uses a per-session tag `[harness:xxxx]`; new harness-guard (rewrites other "[harness" text in
    tool output to "[quoted-harness", tags loop-guard messages), dropped-call (resend a cut-off/text tool call, max 2
    per prompt), write-guard (write over an unread existing file blocked once), rg truncation note in context-guard,
    compaction-manager clears its idle timer on session_shutdown. Rules: "Harness notes" section lists every note kind.
  - Gotcha (exttest 2026-11-05): Tabby swallows literal "<tool_call>" text even in code blocks (finish_reason tool_calls, no call); dropped-call reports it. Newer Tabby image (E3) may change this.
  - harness-log: every pi-ext firing is saved as a session entry (customType "harness-log", not sent to the model); `python3 ~/models/bench/sessionstats.py --since 2026-11-05` summarises them (also compactions, loop-guard, aborted replies, peak context).
