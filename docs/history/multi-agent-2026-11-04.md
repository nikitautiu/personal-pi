# >>> 2026-11-05 01:35: overnight build done -> ~/models/plans/morning-2026-11-06.md (all tweaks live, swiftheretic-128k +
# >>> scheduler running; undo pi side: ~/models/pi-ext/rollback.sh). Backlog statuses: plans/tweaks-backlog.md.
# >>> 2026-11-05 MORNING: read ~/models/plans/morning-2026-11-05.md first (fits, 4 new tiers, Swift-heretic done).
# >>> All proposed tweaks with status: ~/models/plans/tweaks-backlog.md (single source of truth).
# >>> Running: llm-serve@heretic-128k. Nothing installed; live rules unchanged.

# UPDATE 2026-11-04 afternoon (read this first; older sections below still valid unless contradicted)

## Changes made this afternoon
- New tier `heretic-128k`: ~/.config/llm-serve/tabby-heretic-128k.yml (heretic-ara 4.5 bpw + DFlash2, 131072 ctx,
  cache_mode "8,8" = same KV VRAM as 256K at 4,4; 23.1 GB used, ~1.4 GB headroom). Wrapper ~/bin/llm-serve-heretic-128k.sh
  (every tier needs ~/bin/llm-serve-<tier>.sh, the unit runs that). pi provider `local-128k` in ~/.pi/agent/models.json,
  compaction reserve 31072 (~100K); pi-local / claude-local (CTX 100000) detect it. Running since 14:17 local.
  NOT in the laptop bundle yet (ask before committing).
- pi-subagents REMOVED (`pi remove npm:pi-subagents`, `subagents` block deleted from settings.json, config moved to
  ~/.config/llm-serve/old-2026-11-04/pi-ext-subagent, backup settings.json.before-rm-subagents.bak). Local rules line
  now says "Spawned sessions (interactive_shell /spawn of pi, or any subagent)". Laptop bundle still has pi-subagents
  (ask before changing). User: subagents are nice if pi doesn't abuse them; may come back with limits.
- All pi sessions deleted (~/.pi/agent/sessions, user wanted a clean slate). ~/.pi/agent/missions kept.

- Later afternoon (user decisions): removed pi-prompt-template-model, pi-memory-md (never configured), plannotator,
  slopchop, pi-simplify, pi-ask-user, pi-extension-settings. Kept: pi-web-access, pi-add-dir (undecided), usage,
  raw-paste, pi-btw, interactive-shell, pi-plan. Installed pi-death-loop-guard@0.1.2 (source reviewed: warn 3 /
  block 5 identical tool+args+result; env LOOP_GUARD_*). Backups settings.json.before-{trim2,trim3,loopguard}.bak.
- Rules file (~/.config/llm-serve/local-agent-rules.md = ~/.pi/agent/AGENTS.md, also claude-local): anti-loop block at
  top (progress note, no repeated calls, stop after 2 identical failures, ranged reads, tail/grep), project memory
  `.agent/memory.md`, shared memory `~/.pi/agent/memory.md` (user preferences only), scratch `.agent/tmp/` (+ .git/info/exclude).
- presence_penalty 0.4 (forced) in ~/.config/llm-serve/sampling-unsloth.yml (was 0.0); live after next server restart.
- Child provider `local-child` (contextWindow 65536, reserve 16384 -> compacts ~49K). ~/bin/pi-child = symlink to
  pi-local, which switches to local-child when called as pi-child. interactive-shell.json spawn -> pi-child.
  If pi-subagents is ever reinstalled: its general-purpose/default agents must use local-child
  (subagents.defaultModel "local-child/qwen3.8-27b", verify format) + caps {maxSubagentSpawnsPerSession 6,
  maxActiveAsyncRunsPerSession 2, parallel {maxTasks 2, concurrency 1}, maxSubagentDepth 1}.
- wl-clipboard still NOT installed (needs sudo; user runs `sudo pacman -S --needed wl-clipboard`).
- None of today's pi changes are in the laptop bundle yet (ask, then sync.sh + commit).

- USER GOAL for the daily tier: 8,8 or 8,6 cache with compaction at 120K. Prepared (untested) tier `heretic-160k`:
  tabby-heretic-160k.yml (8,6 @ 163840), ~/bin/llm-serve-heretic-160k.sh, pi provider local-160k (reserve 43840 ->
  compacts 120K), pi-local/claude-local (CTX 120000) wired. Estimates: 8,6 ~150K at the 256K@4,4 budget, ~170K with
  ~0.7 GB of headroom; 8,8 ~128K / ~147K. Tonight's fit test FIRST: 8,6 @ 160K and 168K, 8,8 @ 144K (needs reserve
  >= 16384 + reply + big tool result -> 8,8@144K compacting at 120K is tight). Adjust max_seq_len/reserve to the result.

- TARGET TIER LINEUP (user, 2026-11-04 evening): two tiers per model, censored = Swift 1.5 5.0, uncensored =
  Swift-heretic 5.0 (converted tonight; heretic-ara 4.5 until then):
    * "quality": highest cache precision (8,6 or better) at the largest context that still leaves room above
      compaction at ~120K (Swift 5.0 estimate: 8,6 ~145K, compact ~115-120K; heretic-ara 4.5: 8,6 ~160-168K).
    * "long": 4,4 at max context (Swift 192K-245K measured fits; heretic-ara 256K), compaction 76% as now.
  Morning deliverable: fit results -> exact max_seq_len/cache_mode/reserve per tier, configs + pi providers for
  swift-q / swift-long / swiftheretic-q / swiftheretic-long (names TBD), user picks the daily default.
- Looping vs context size is NOT established (sessions deleted, logs can't show it). 120K is a default, not a proven
  threshold. Measure from now on: pi-death-loop-guard warnings in pi session files + context size at that moment;
  analyse after a few days of use (per model / tier / context).
- Tonight's MUST-DO: Swift-heretic download + EXL3 5.0 H6 V6 conversion (blocked on disk: needs the 41 GB kvcache
  wiped, user answer pending) + fit tests incl. Swift 5.0 @ 8,6 144K/152K as proxy for Swift-heretic.

- HARNESS RESEARCH (user, evening): how people develop with pi locally on Qwen3.8-27B, upper limits, proper harness
  without over-engineering. Research agent #2 DONE: ~/models/plans/harness-research-2026-11-04.md (if lost, redo:
  practitioner reports, Mario Zechner's pi/local posts, benchmark numbers, <= 6 new rule lines). Claude Code prompt
  distilled by Claude into ~/models/plans/claude-prompt-distilled.md (6 candidate lines). OVERNIGHT REFINEMENT:
  merge both into local-agent-rules.md (keep the file short, drop overlaps, ~35 lines max), critically drop
  anything without evidence; check pi + Qwen parallel tool calls work before adding that rule; show diff to user
  in the morning, apply only after OK.

## User observations / questions
- heretic "going in circles" at higher context (looping: repeated tool calls / retries). 128K 8,8 didn't obviously
  help, but long context is "still very nice" -> wants a middle tier, not 128K.
- Asked: realistic max context per cache mode; are we compacting too early (76%); benchmarks should include
  compaction to see efficiency; can subagents be told to use smaller context; how do people configure pi for local
  Qwen3.8-27B (extensions, prompts, prevent context waste and looping) - simple, principled, short, at the top of the
  system prompt, no "AI rain dance".
- KV-quant research done (answered): community = q8 safe, llama.cpp q4_0 risky past ~50K; exl3 users use 4,4..8,8
  ("8,8 if it fits", someone runs 6,5); exllamav2 qcache_eval: Hadamard Q4 ~= FP16 perplexity (old, short ctx).
  Keys more sensitive than values -> asymmetric K>V.
- Research agent (pi local config / looping / subagent limits / compaction) was started 2026-11-04 ~15:00 in the
  previous session; if its report isn't in the plan, REDO that research (brief: see "Pending research" below).

## Estimates (to confirm with fit tests)
- Cache memory budget = 256K @ 4,4. 6,4 -> ~205K at same memory, ~224K using ~0.7 GB of headroom (realistic target);
  6,6 -> ~170K / ~192K. Drafter cache also scales with ctx -> fit test decides.
- Compaction: 76% of 256K leaves 62K; only needs max reply (16K) + largest tool result -> ~85% (reserve ~40K) would be
  safe, but looping at long ctx argues against; let the bench + recall test decide.
- Subagent context: a prompt can only ask; enforceable = separate provider with small contextWindow (e.g.
  `local-64k`) used by /spawn children (interactive-shell.json spawn command -> a wrapper passing that provider).

## Research report (pi local config) - DONE 2026-11-04 ~15:20, nothing applied yet; user decides
Verified (pi 1.5.0 docs in ~/.pi/agent/install/releases/1.5.0/.../pi-coding-agent/docs/, pi-subagents 0.84.0 tarball):
- Compaction fires when contextTokens > contextWindow - reserveTokens (checked between turns); reserveTokens default
  16384 (~94%); keepRecentTokens default 20000 = recent tail kept verbatim. Ours fire at 200K/150K/100K.
- Built-in tool output truncates at 2000 lines / 50 KB (~10K tokens); no settings key, only a tool_result extension.
- models.json supports samplingParams (+ samplingParamsByThinkingLevel) per provider/model, merged into requests.
  NOTE: Tabby already forces top_k 20 / top_p 0.95 server-side (llm-serve.sh SAMPLING preset, "(forced)" in log),
  so presence_penalty must be checked against that preset / may need to go in the Tabby sampler override.
- Qwen3.8-27B card: thinking temp 1.0, top_p 0.95, top_k 20, presence_penalty 0.0; "adjust presence_penalty 0-2 to
  reduce endless repetition" (high -> language mixing). preserve_thinking on by default. Lower reasoning effort
  doesn't always cut agentic task time (retries).
- pi-subagents 0.84.0: NO per-child turn/context/token limit (turnBudget removed in 0.59.0). Has
  maxSubagentSpawnsPerSession, maxSubagentSpawnsPerRun, maxActiveAsyncRunsPerSession, parallel.{maxTasks,concurrency},
  maxSubagentDepth, timeoutMs, per-call maxOutput. Child context only via the model entry it uses.
- Loop guards: pi-death-loop-guard (identical tool+args+result: warn 3, block 5), pi-anti-doom-loop; opencode has
  doom_loop built in (ask after 3 identical calls). Pi philosophy: system prompt < 1K tokens.
Suggestions (agent's, ranked):
 1. Compact at a fixed ~110-120K on every tier (looping starts >100K; "context rot"). E.g. reserve 142144 (256k),
    76608 (192k), 21072 (128k); keepRecentTokens 24000.
 2. Install pi-death-loop-guard (read source first).
 3. presence_penalty 0.3-0.5 (card's anti-repetition knob).
 4. Child provider `local-child` (contextWindow 65536, compacts ~49K) for /spawn (interactive-shell defaultArgs;
    unverified whether --provider overrides pi-local's) and, if reinstalled, pi-subagents defaultModel + caps
    {maxSubagentSpawnsPerSession 6, maxActiveAsyncRunsPerSession 2, parallel {maxTasks 2, concurrency 1}, depth 1}.
 5. Short rules block (below).
 6. Measure: chatTemplateKwargs preserve_thinking false (less context, 1 cache miss per user msg); interactive-shell
    "defer": true (~1.2K tokens/request).
Proposed rules block (top of local-agent-rules.md):
  - Keep a 1-line progress note per step (done / next). Before any tool call, check: did I already run this exact
    call? If yes, use the earlier result.
  - If the same fix or command fails twice, stop: report what you tried, the error, and your best hypothesis.
  - Read files in ranges (offset/limit) after locating code with grep; don't re-read an unchanged file.
  - Pipe noisy commands through `| tail -n 50` or `| grep`; never dump whole logs or lockfiles.
  - Subagents/spawns: only for independent work needing >20K tokens of reading; max 2; not for 1-3-call lookups.
  - Tell children to reply in <=15 lines: findings, paths, next step.
Bench implication: add "compact at fixed 120K" as a K-variant tonight (vs 200K / ~220K).

## Pending research (DONE, see report above; brief kept for reference)
How people configure pi / similar minimal agents for local Qwen 3.x 27B-class: extensions kept/dropped, system prompt,
tool-output truncation, compaction (contextWindow - reserveTokens, keepRecentTokens), thinking levels, sampling
(Qwen presence_penalty for loops); short evidence-backed anti-looping/anti-waste rules (<= 8 lines for the top of
local-agent-rules.md); pi-subagents options to cap child context/turns/output and prevent over-spawning. Report
<= 600 words with sources, verified vs suggested separated. Don't change files.

## GUIDING PRINCIPLE (user, 2026-11-04 evening)
The goal is a better day-to-day local Qwen experience, NOT exhaustive testing. Measure only what decides a setting
(e.g. does a tier fit); prefer sensible defaults + the user's feel over benchmark matrices. Keep rules short.
The big agentbench matrix / cache-variant sweeps / scheduler are OPTIONAL now (run only if cheap or the user asks).

## TONIGHT plan (GPU overnight, one unattended script) - needs user answers first
Headless run: ~/models/plans/run-overnight-claude.sh (prompt: overnight-2026-11-04.prompt.md; log/pid next to it;
morning report -> ~/models/plans/morning-2026-11-05.md).
Answers needed: (1) OK to delete the 41 GB disk cache /mnt/data/models/kvcache (sessions wiped -> mostly dead)
to make room for Swift-heretic (/mnt/data 53 GB free; need ~72 GB: 52 GB BF16 + output/temp); (2) when is the GPU
free (Claude stops the server then); (3) which tier to start in the morning.
Before (no GPU):
 1. If (1) yes: wipe kvcache, start Swift-heretic download (akumaburn/Swift-1.5-Qwen3.8-27b-heretic) right away;
    confirm the exllamav3 1.6.6 converter handles the SC_5.00bpw_H6_V6 recipe.
 2. run_tonight.sh: fit tests -> conversion -> quick checks -> start the chosen tier; logs per step.
Overnight (GPU), in order:
 1. Fit tests (~45 min, fit.py-style full read, >= 0.5 GB headroom) - these set the tiers:
    Swift 5.0 (proxy for Swift-heretic): 8,6 @ 144K / 152K ("quality") and 6,4 @ 196K / 204K ("long").
    heretic-ara 4.5 (interim uncensored): 8,6 @ 160K / 168K.
 2. Swift-heretic EXL3 5.0 bpw H6 V6 conversion (~3-4 h); delete the BF16 source afterwards.
 3. Swift-heretic sanity only: loads, needle 1x at ~140K, tools + vision smoke, 5 refusal prompts, one pi task.
 4. Write the 4 tier configs (swift / swift-heretic x quality / long) + pi providers + compaction (quality ~120K,
    long 76%) from the fit results; start the tier the user chose.
 5. Harness refinement (no GPU). User: "I want the best of the best" - research FIRST (forums: r/LocalLLaMA, HN, pi
    GitHub issues/discussions, pi Discord summaries, practitioner blogs), take inspiration, don't go overboard.
    Not a huge harness, but also NOT aggressive trimming: a rule or extension stays if it plausibly helps.
    Rules AND hard enforcement. Prefer a small extension/setting over a prompt line
    whenever the behaviour can be enforced mechanically (like pi-death-loop-guard); keep prompt rules for judgement.
    a. Rules: merge harness-research-2026-11-04.md + claude-prompt-distilled.md + new forum findings into
       local-agent-rules.md: concise, no duplicates, drop lines an extension now enforces; length follows usefulness
       (no hard cap; ~35-50 lines is fine).
    b. Extensions: survey pi.dev packages + GitHub for genuinely useful, small, reviewable ones, e.g.: tool-output
       capping/truncation (tool_result hook: tail long bash output, cap reads), edit robustness (pi-smart-edit only
       if logs show "oldText not found"), re-read guard (warn when an unchanged file is read again), auto handoff /
       fresh-session nudge, context/usage indicator. Criteria: < ~500 lines, no network, no deps or pinned, no
       prompt bloat (few or no extra tools), maintained. Read source before proposing; pin versions.
    c. If nothing good exists for a high-value behaviour, sketch a tiny local extension (~50-100 lines, in
       ~/.pi/agent/extensions/) instead - propose, don't install.
    Morning: rules diff + extension shortlist (what it enforces, size, source reviewed) for the user's OK.
Morning: short summary (what fits, what's ready, rules diff); user picks the daily default and approves rules.
Optional later (only if wanted): agentbench matrix, cache-bit recall comparison, speculative-decoding sweeps,
fair scheduler, maxTokens 32K on the long tier, preserve_thinking check, A/B fine-tunes vs base on own tasks.

# Status and remaining work (handoff, 2026-11-04 ~12:50)

## NEXT SESSION: start here
State at handoff: server STOPPED by the user (12:42); no pi processes; a leftover pi-subagents background runner
was killed. All settings below are in place and apply on the next server start / new pi sessions.
1. When the user has started a tier again (heretic-256k or 192k) and worked a bit: check the new settings
   (journal "Disk cache: /app/kvcache ..." at load; /v1/status tier_max_tokens ~466K, disk_max_bytes ~40 GB) and
   analyse the sessions: hit rates, re-reads, queue waits, subagent reply lengths (should drop with low thinking),
   whether fresh subagents now follow the local rules (AGENTS.md), image sizes.
2. Then the "For Claude - no GPU needed" list below; ask before GPU work (server down ~5 h + overnight).
   Log watcher saved as ~/models/bench/cachewatch.py (follows the container log, flags misses/waits, 5-min status); add
   per-run log files to it (journal rotates; earlier logs were lost).

## Live observation 2026-11-04 11:46-12:42 (heretic-256k, new caches)
- Caching works: 93% hit rate (token-weighted 93.5%), turns 84-99% cached, zero image-cache overflows, RAM tier
  started taking spill-over (~96K tokens) once the GPU cache filled; disk tier 16 GB / 112 snapshots in ~55 min
  (~50 GB/h written under load -> consider disk_cache_checkpoint_interval 16384). MemAvailable 21 -> 11-13 GB.
- Image rule worked: subagent video frames were 480x270 (~130 tokens each vs ~2,200 at 2000x1125).
- Bottleneck = FIFO queue: 4-5 jobs waiting; 99%-cached turns of the user's main window waited up to 323 s
  behind subagent replies of 2-7K tokens (worker/reviewer ran at pi "high" = Qwen xhigh). Waits > 300 s did not
  time out (stream keeps pi's idle timer alive) but are terrible UX.

## pi changes made 2026-11-04 (all committed to pi-laptop-bundle, local git; laptop: git pull && ./install.sh)
- Compaction stays ~76% on all tiers (pi local-256k 200K, local-192k 150K; claude-local same). 160K was tried
  and reverted (user: optimize later). pi timeout stays 5 min (user decision).
- pi-subagents 0.84.0 reinstalled (~1,660 prompt tokens). ~/.pi/agent/extensions/subagent/config.json:
  parallel.concurrency 2, defaultSubagentContext fresh.
- Subagent thinking (user: "no xhigh, worker low"): subagents.defaultThinking low; agentOverrides worker /
  researcher / scout low; reviewer / oracle / evidence-auditor medium; all builtins inheritGlobalContext true.
- Local rules now global: ~/.pi/agent/AGENTS.md -> symlink to ~/.config/llm-serve/local-agent-rules.md (pi loads
  it for every session, /spawn, forks; subagents via inheritGlobalContext). pi-local no longer appends it;
  claude-local still does. Rules now include: small images by default (full res ONLY for fine detail, cropped),
  and GPU sharing for subagents + spawned sessions (no high/xhigh, max 2, short reports).
- ~/.pi/agent/interactive-shell.json: spawn.commands.pi = ~/bin/pi-local (desktop only).
- Bundle commits today: 2d4d483, cd6b81a (revert), 27eb6f3, 2494ce1, 5398171, 94122ac. install.sh now also
  installs AGENTS.md and extensions/subagent (it only copied pi-plan before).
- lazypi packages still NOT installed: pi-tasks (~2.9K tokens), pi-claude-cli, pi-powerbar, pi-autoresearch,
  pi-ralph-wiggum, pi-hackerman, pi-curated-themes, pi-terminal-theme; pi-plan = patched local copy.
- Open, not urgent: web_search uses Exa's cloud MCP by default (no web-search.json) -> local SearXNG if the user
  wants searches to stay local. wl-clipboard: user to install (`sudo pacman -S --needed wl-clipboard`).
- agentbench should also model pi-subagents children (fresh, <= 2 parallel, low thinking, result as tool result)
  next to /spawn dispatch.

Goal: several pi sessions in parallel (2-3 big ~120-160K windows + spawned agents + image/web work) with switching
that never costs a re-read. Daily tier stays llm-serve@192k (Swift 1.5 + DFlash2) until the user decides otherwise;
the user currently runs heretic-256k most and likes it. Report: https://claude.ai/artifact/9UKwg5KKfpfD6rSpiF2fgG

## Done this session (files only; NOT live until the next server start)
- All three tiers (192k, 256k, heretic-256k): sysmem_recurrent_cache 16384 (was 12288), sysmem_multimodal_cache 6144
  (was 1024), sysmem_kv_cache 8192 (unchanged), disk tier /app/kvcache = /mnt/data/models/kvcache, 40 GB,
  disk_cache_checkpoint_interval 4096; recurrent_checkpoint_interval_pp stays 4096 (8192 is a bench variable).
- ~/bin/llm-serve.sh mounts /mnt/data/models/kvcache permanently. Old 30 GB test cache deleted.
  Backups of everything changed: ~/.config/llm-serve/old-2026-11-04/.
- ~/.config/llm-serve/local-agent-rules.md (pi-local only): added a short generic image rule (downscale to
  <= 768 px by default, contact sheets for batches, full resolution ONLY for fine detail and then cropped).
  Backup in old-2026-11-04/. Done; the earlier "image size via the pi prompt" item below is resolved.
- Expected RAM: container up to ~35.5 GB at peak (was 26.5) of 46 GB; snapshot cache is the first to cut if tight.
- Built bench/agentbench.py (synthetic multi-agent load) + bench/run_agentbench.sh (matrix). Dry-run and template
  render OK; never run on the GPU yet.

## Findings from the logs (09:28-09:54 UTC, heretic-256k; earlier journal already rotated away)
- Time split: queue 43%, prompt reading 38%, decode 19%. 541 of 578 s prefill came from 7 re-read turns.
- Root cause: the web-research window (fetch_content, ~28K tokens/page with big images, e.g. 2000x1125).
  The 1 GB image cache held ~25 images; cached prefix then stuck at exactly 69,888 (3 turns) / 67,072 (2 turns),
  where "Image 25 does not fit in the multimodal embedding cache" fires -> everything after it re-read every turn
  (28K -> 55K -> 82K). The other window (96-99% cached) waited 61-163 s in the queue behind it.
- At ~163K the re-read passed pi's 5-min HTTP idle timeout ("Request timed out", durationMs 300068); pi re-sent and
  the retry read 163K with nothing cached (293 s).
- Decode itself normal (42-64 T/s at 70-150K); DFlash2 acceptance low on web text (21-35%).
- pi agent spawning = pi-interactive-shell (/spawn, dispatch mode: full pi processes, fresh or fork, background);
  pi-subagents is not installed.

## For the user
1. Try Swift 1.5 in pi: `systemctl --user stop 'llm-serve@*'; systemctl --user start llm-serve@192k`, wait for
   "ready:" (journalctl --user -fu llm-serve@192k), then `pi-local`. Judge feel, thinking length, tool use vs heretic.
   (Starting any tier makes the new cache settings live.)
2. pi timeout stays at 5 min (user: a longer timeout makes failures annoying). Caveat: a cold read of >~160K
   tokens takes > 5 min (~550 T/s), so it times out and pi's retry starts cold again (seen at 09:52). Mitigations
   to evaluate: caches/disk tier make cold reads rare; check whether Tabby keeps the prefilled pages after a client
   disconnect (the retry had nothing cached); user chose to keep ~76% (200K on 256k) on all tiers for now; revisit later.
3. Say when the GPU is free (bench ~5 h; Swift-heretic conversion is an overnight job).
4. Spawning habits: fresh agents by default, forks only when the parent context is needed, max 2 in parallel,
   short reports back.
5. Later: more RAM for the VM (snapshot cache is the main beneficiary).
6. Open decisions: daily 224K? hybrid drafting as daily? retire Swift 256k MTP? batch 2 if it fits?

## For Claude - no GPU needed
- Add an image-heavy pattern to agentbench matching the real one: the 28K-token tool results were NOT web pages
  but fetch_content video frame extraction, 12 frames per call at 960x720 / 1280x720 / 2000x1125 (~2.2K tokens
  per 2000x1125 frame -> ~26K per call; 1 GB image cache held ~25 frames). Run it as a dispatched agent in lane A
  while lane B's main + visual fork take screenshots, so 3 agents fill the image cache at once. Current 1280x800
  screenshots (~1K tokens, ~70 total) probably don't overflow even 1 GB; check V0 reproduces the 69,888 break.
- Compaction events (user: "we had quite a bit of that"): pi compaction reads the whole context once for the
  summary, then the session restarts from a short history. Add 1-2 per big main (at ~150K / ~200K on 256k).
- Realistic outputs: a variant with thinking on and 500-1600-token replies (queueing, batch 2), not just 256.
- Validate the synthetic bench: V0 must reproduce this morning's pattern (image-cache break, queue behind it).
- Tool use on the uncensored Swift: just read parsed-tool-call / error lines from the logs, no extra bench.
- Measure SSD write volume of the disk tier during the bench (flush on idle writes every complete page).
- Proposed, not yet answered by the user: memory cap on the container (podman --memory) so the server, not the
  desktop, hits the RAM limit; laptop pi over LAN as an extra client; a same-tasks protocol for the Swift trial.
- Dropped by the user: restore-correctness test, VRAM sharing with the Windows VM (not the case), model-switch cost
  (they don't switch models often), image downscaling in a proxy (pi prompt rule instead, see below).
- Image size via the pi prompt: ~/.config/llm-serve/local-agent-rules.md (appended by ~/bin/pi-local only, not
  plain `pi` or the laptop). pi-web-access has no frame-size option; a rule can cap `frames` per call and/or have
  the agent extract frames itself with ffmpeg at <= 768 px wide and read the files (~7x fewer tokens per frame).
- Observability: poll /v1/status every few s in agentbench (tier occupancy + hit rates timeline); bench-only
  read-only patch (mounted python file) adding exllamav3 counters to /v1/status: recurrent stash_evictions /
  _live_kv, cpu tier pushes/evictions/restores, disk tier metrics. User said yes to the same patch on the daily
  server too. Per-run Tabby log files (journal rotated away before 09:28 on 2026-11-04).
- Live /v1/status at 11:00 (heretic-256k): RAM tier 352K/466K tokens held but only 0.7% of hits from it
  (overall 90.7%) -> RAM K/V isn't the limit; snapshots/images are.
- Add a batch-2 fit test (fit.py-style full-context read with a second request running, >= 250 MB headroom)
  before V5 in run_agentbench.sh; skip V5 if it fails.
- Persistent Tabby logs (per-run log file) so whole days can be analysed.
- Offline check that pi's system prompt is byte-identical across sessions (cwd/date/extension text early in the
  prompt breaks prefix sharing; worktree spawns change cwd).
- Offline copy-share analysis of pi sessions (decides hybrid drafting).
- pi `local-64k` model entry (contextWindow 65536) for spawned agents -> early compaction.
- Swift-heretic prep: confirm exllamav3 1.6.6 converter supports our Swift's SC recipe (SC_5.00bpw_H6_V6);
  check free disk (93 GB now; disk tier up to 40 GB + ~72 GB conversion temp); then download
  akumaburn/Swift-1.5-Qwen3.8-27b-heretic (BF16, 52 GB) to /mnt/data (ask if space is short).

## For Claude - GPU (server down)
1. Multi-agent: `run_agentbench.sh smoke` (~10 min), then the matrix on heretic-256k:
   V0 = this morning's config; V1 = the prepared config; V2 snapshots 24 GB (skipped if RAM short);
   V3/V4 grid 8K/16K; V5 batch 2; V6 winners; V6R winners + restart at 60%; S6 winners on Swift 192k.
   Score = wall time; also p50/p95/max TTFT, excess re-read, queue wait, min MemAvailable.
2. Swift + uncensored: EXL3 5.0 bpw H6 V6 conversion overnight, delete BF16 source; then fit at 192K (+224K),
   speed, DFlash2 acceptance, needle/tools/vision, agentbench with the winning config, refusal + soft-refusal/tone
   check vs heretic-ara on the same prompts. (Source is classic Heretic, KL 0.06; heretic-ara used the newer ARA
   method; running ARA on Swift ourselves = bigger project, only if the classic one disappoints.)
3. Speculative decoding: hyb32 / hyb64 / dynamic_draft / hyb32+dynamic vs d7 at 0/64K/128K/~190K, copybench,
   pi-style edit bench; DFlash2 acceptance on web/research text; drafter under batch 2.
4. Context: cuda_malloc_async fit at 192K; 224K/240K fit + decode for a bigger daily tier.
5. Disk tier: restart + resume of a ~10K pi system prompt; disk_cache_checkpoint_interval 1024 vs 4096.
6. Accuracy (needle/tools/recall) on the winners.

## Wrap-up
- Update the report (explorer data, table rows, new "parallel agents" columns), README, tier files
  (e.g. 192k-hybrid, 224k), pi providers. Daily default changes only on the user's decision.

## Last: fair scheduler in front of Tabby (user wants it, also on top of max_batch_size 2)
Observed 2026-11-04 12:00: with FIFO, a 98%-cached 19K turn waited 33 s behind another session's 52 s reply.
Design (keep it simple):
- Small proxy on 8183 (Tabby moves to an internal port; LAN clients + bridge go through it). Streams through
  unchanged; cancels upstream on client disconnect. Releases at most max_batch_size requests to Tabby; Tabby itself
  stays FIFO, so the proxy's release order is the schedule.
- Session id = hash of the conversation start after the shared system prompt (first user message), so main windows,
  pi-subagents children and /spawn agents are separate sessions.
- Order: round-robin across sessions (fair queuing), and inside that shortest-expected-work-first: estimated cost =
  new tokens since the session's last request (the proxy keeps each session's last prompt length) + a fixed output
  allowance. Aging (waited > ~20 s jumps ahead) so long jobs never starve. Optional: a client header or
  pi-local flag marks interactive windows -> small priority boost.
- Measure it with agentbench (score: p95 queue wait per session and worst wait of short turns), FIFO vs fair,
  batch 1 vs 2.

## Later / maybe
- Older saved items: per-model rules extension for pi, llama.cpp image removal question.
