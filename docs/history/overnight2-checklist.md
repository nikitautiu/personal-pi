# Overnight 2 checklist (2026-11-05 night) - plan: ~/.claude/plans/these-are-nice-i-wobbly-crown.md
Status: todo / doing / done / skipped(reason). Checkpoint after every step + hourly.

## Steps
- [done 00:15] 1 baseline T1-T7 + T6 concurrent on heretic-128k: all pass (synth.jsonl label base*). Added T7 (planted json bug) since T1-T4 are easy.
- [done] 2 fits 128K: SW/SH 8,6 fit (0.98 GB), 8,8 no load; batch2 @8,6 fits one full sequence (0.78 GB); (SW 8,8 no load -> 8,6; tier files swift-128k/swiftheretic-128k written; 152K/180K tiers moved to old-2026-11-05) 8,8 Swift + Swift-heretic; tiers swift-128k / swiftheretic-128k; retire 152K/180K; batch-2 fit
- [done 00:29, live] 3 config: web-search.json, shellCommandPrefix, thinking cap, image resize, maxTokens
- [done 00:29, live] 4 extensions (staged in ~/models/pi-ext, exttest.py 12 checks passing; loop-breaker limited to thinking after a false positive on requested repetitive text): image-zoom, context-guard, bash-cap, nudges, syntax-check, edit-hint, thinking-budget,
  loop-breaker, spawn-guard, compaction-manager, pi-plan patch; death-loop-guard check; local-128k-nothink provider
- [done 00:29, live] 5 rules swap
- [done: ON by default after round 2 (aging 8 s)] 6 fair scheduler: bridge/sched_proxy.py + llm-serve.sh LLM_SCHED=1 (backup reconstructed: old-2026-11-05/llm-serve.sh.before-sched.bak)
- [done 01:35] 7 after-runs T1-T6, A/B preserve_thinking, loop-breaker on/off; morning report; backlog statuses; start swiftheretic-128k
- [done] rollback script pi-ext/rollback.sh

## Backlog IDs
A1 web cap [todo] | A2 shell prefix [todo] | A3 thinking cap [todo] | A4 pi-add-dir [skipped: user keeps] |
A5 fixed thinking level per session [practice; thinking-budget ext instead] | A6 presence_penalty [no change]
B1 stubbing [todo: compaction-manager B] | B2 bash cap [todo] | B3 nudges [todo] | B4 syntax [todo] | B5 pi-plan [todo] |
B6 handoff notice [todo: compaction-manager] | B7 loop breaker [todo] | B8 edit hint [todo]
C1 context-guard [todo: local copy] | C2 pi-handoff [later: download] | C3 prefix-cache-compaction [later: download+path] |
C4 read-guard [alt to C1, skip] | C5 loop-police [alt to B7, skip] | C6 tool-repair [later: download; only if errors]
D1 rules [todo] | D2 parallel reads [verified, keep] | D3 [harness line [todo] | D4 working style [todo] | D5 web answer mode [todo] | D6 spawn fork rule [todo: spawn-guard]
E1 scheduler [todo] | E2 batch 2 [todo: fit only] | E3 Tabby image [later: download] | E4 SearXNG [later] | E5 tiers [todo step 2]
F1 thresholds [keep] | F2 cold summary [idle compaction covers; C3 later] | F3=B1 | F4 [todo] | F5 [done] | F6 [done]
G1/G2 [resolved by H1/H2] | G3 [user: build now, measure after]
H1 128K tiers [todo] | H2 retire 152/180 [todo] | H3 retire heretic-ara [later: user] | H4 preserve_thinking [todo: A/B only] |
H5 image ext [todo: image-zoom + compaction stubs] | H6 summary format [todo: compaction-manager] | H7 large-file guard [todo] | H8 prompt stability [verify]
S1 cap child report | S2 max 2 children | S3 children medium + small budget | S4 fork < 40K | S5 rules shrink | S6 no pi-subagents [all todo except S6 done]
Extra from research: maxTokens 32K on big windows [todo step 3]; git status/diff streak [todo: nudges];
death-loop-guard warn-before-block check [done: warn 3 / block 5]; Codex/Qwen Code rule lines [in proposal]; web answer mode [D5].

## Checkpoint 00:20
- pi-plan constant-prompt patch: done (live). Spawn children: thinking-budget ext gives local-child 3K at medium template.
- Skipped with reason: report-length notify (R5 #6; user sees the report anyway, 0 saving).
- Added: showCacheMissNotices (pi setting, UI only) to install.sh. web-search.json also disables source_check tool.
- Tests: exttest.py 12 checks pass; compact_test.py (RPC idle path) written, not run yet.

## Checkpoint 00:45
- Installed everything on heretic-128k (install.sh). exttest 13/13 (+ zoom_tiny_region), compact_test: idle summary
  path OK; stub+prewarm path OK (29.7K -> 16K, follow-up 93% cached, prewarm 8.5 s while idle).
- BUG found + fixed: images < 32 px per side -> Tabby 500 and the whole session breaks (image stays in history).
  image-zoom now widens small crops to >= 64 px, enlarges tiny images, pads extreme aspect ratios.
- Suite v2 vs base (heretic-128k): all pass; T5 long session 271 s -> 190 s (-30%), output -40%, thinking -57%.
  Short tasks ~equal. T4 image 14.6 -> 12.4 s, ~340 instead of ~2,700 image tokens.
- Running: preserve_thinking A/B (local-128k-nothink). Next: agentbench FIFO, then LLM_SCHED=1 + agentbench fair.

## Checkpoint 01:10
- Scheduler A/B (agentbench SCALE 0.3, 62 req): wall 449->421 s, TTFT p50 5.9->5.3, p95 14.6->13.3, total wait 233->200 s,
  but max TTFT 17.8->27.4 s and A-return 7.8->9.4 s. Not a clear win -> LLM_SCHED unset (off). LAN + bridge OK through it.
- preserve_thinking false (T2/T3/T7/T5): T5 peak ctx -7% but 257 s vs 190 s, more output/thinking (n=1) -> stays A/B only.
  (T5 'fail' was a checker false negative: correct answer cited 'line 2082' instead of file:line.)
- H8 verified: system prompt identical across sessions except cwd; spawned child (local-child) byte-identical system+tools.
- Morning tier swiftheretic-128k up 01:07 (8,6, no scheduler); pi-local -> local-128k OK. Suite 'swh' running.

## Final checkpoint 01:35
- Scheduler round 2 (aging 8 s, same tier): every metric better -> default ON (llm-serve.sh), LAN/bridge 200.
- swiftheretic-128k suite all pass; exttest 15/15 on it; child thinking short + correct.
- Added path-guard after the model wrote to a mangled path; stray file removed (own test debris).
- Loop-breaker / death-loop-guard never fired in synthetic runs -> on/off comparison skipped (nothing to compare).
- Morning tier running: swiftheretic-128k + scheduler. Report: plans/morning-2026-11-06.md.
