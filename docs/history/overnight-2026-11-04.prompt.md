You are running HEADLESS and unattended overnight (no one can answer questions). Work through the plan below, then
write a morning report. When something needs a user decision, take the safe default stated here, note it in the
report, and move on; never stall waiting.

## Read first
- ~/models/plans/multi-agent-2026-11-04.md: the top section "UPDATE 2026-11-04 afternoon", then "GUIDING PRINCIPLE"
  and "TONIGHT plan". These are current. Older sections below them are background.
- ~/models/plans/harness-research-2026-11-04.md and ~/models/plans/claude-prompt-distilled.md (harness inputs).
- Memory dir ~/.claude/projects/-home-nikita-Documents-local-llm/memory/ (MEMORY.md index): storage, template,
  experience-over-testing rules apply.

## User's answers (filled in by the user before launch; the launcher substitutes them)
- Delete the 41 GB disk cache /mnt/data/models/kvcache to make room for Swift-heretic: {{DELETE_KVCACHE}}
- GPU: free from launch time. Stop llm-serve with `systemctl --user stop 'llm-serve@*'` before GPU work.
- GPU work must be finished and a tier started by: {{GPU_DEADLINE}}
- Tier to start at the end: {{MORNING_TIER}}  (if that tier doesn't exist or fails to load, start heretic-128k)

## Hard limits (no exceptions)
- No sudo, no package installs via pacman, no git push, no commits in any repo (the user commits on request).
- Don't change agreed storage locations. Models live in /mnt/data/models/exl3/. Delete only: the kvcache dir (if
  answer is yes), the Swift-heretic BF16 source after a successful conversion, your own temp files.
- Don't change the daily default tier, the chat template, or the pi/claude-local wrappers' existing tiers. NEW
  tier configs / pi providers are fine (that's the job); show what you added in the report.
- Don't install pi extensions; shortlist them (source read, version) for the user's OK.
- Never put API keys in files you write; read the key from ~/.config/llm-serve/api_tokens.yml at runtime only.
- Keep RAM in mind (46 GB total; desktop needs room). Max one model loaded at a time.
- Untrusted downloads go in their own new directory; run Python that reads them with `-I`.
- If a step fails twice the same way, stop that step, record the error, continue with the next independent step.
- If a tool/permission is denied, record it and continue with other steps.

## Work, in order
1. No-GPU prep: if kvcache deletion is "yes", wipe /mnt/data/models/kvcache/* and start the Swift-heretic download
   (akumaburn/Swift-1.5-Qwen3.8-27b-heretic, BF16 ~52 GB) into a new dir under /mnt/data/models/ in the background
   (throwaway venv in a temp dir, pinned huggingface_hub, snapshot_download). Check free space first. Confirm the
   exllamav3 1.6.6 converter in the TabbyAPI image (or a pinned exllamav3 1.6.6 venv) supports the recipe of
   erlidev's Swift SC_5.00bpw_H6_V6 (see its quantization_config) - match it.
   If "no": skip download/conversion; do everything else.
2. GPU fit tests (TONIGHT plan step 1; ~/models/bench/fit.py + tabby_cfg.py / run_fits.sh patterns; full-context
   read, >= 0.5 GB headroom): Swift 5.0 8,6 @ 144K / 152K and 6,4 @ 196K / 204K; heretic-ara 4.5 8,6 @ 160K / 168K.
   Results -> ~/models/results/fit.jsonl.
3. Swift-heretic EXL3 5.0 bpw conversion when the download is complete (resume/retry the download once if it broke).
   Output dir /mnt/data/models/exl3/Swift-1.5-Qwen3.8-27B-heretic-5.0bpw_H6_V6 (copy chat template/processor files
   as the erlidev Swift quant has them; keep the OFFICIAL template behaviour). Verify the output, then delete the
   BF16 source.
4. Swift-heretic sanity only: loads at the quality-tier size, needle 1x at ~140K, tools + vision smoke
   (bench/tools.py, bench/vision.py), 5 prompts that base refuses (record refusal yes/no only, no content in the
   report), one short pi task (`pi-local -p` or the pi CLI in a throwaway dir).
5. Tier configs from the fit results: swift-q, swift-long, swiftheretic-q, swiftheretic-long (pick clear names)
   - quality: highest cache bits (8,6) at the largest context that fits with ~25K+ above compaction at ~120K.
   - long: 6,4 at the largest fit (else 4,4), compaction 76%.
   Each needs ~/.config/llm-serve/tabby-<tier>.yml (copy an existing tier file; change only model/ctx/cache/
   comments), ~/bin/llm-serve-<tier>.sh wrapper, a pi provider in ~/.pi/agent/models.json + compaction override in
   settings.json, and detection lines in ~/bin/pi-local and ~/bin/claude-local. Back up every file first.
   Load-test each new tier once (start, warm-up ready, stop).
6. Harness refinement (no GPU, can run while the conversion runs): TONIGHT plan step 5. Research forums and
   sources first (r/LocalLLaMA, HN, pi GitHub issues/discussions, pi.dev packages, practitioner blogs; Qwen3.8-27B /
   Qwen3.x 27B local coding with pi or similar agents). Best of the best, but no huge harness and no aggressive
   trimming: keep what plausibly helps. Prefer mechanical enforcement (small reviewed extension or setting) over
   prompt lines where possible. Produce:
   - a proposed new ~/.config/llm-serve/local-agent-rules.md as a SEPARATE file
     ~/models/plans/local-agent-rules.proposed.md + a diff (do NOT replace the live file);
   - an extension shortlist (what it enforces, size, source read, pinned version, risks);
   - optional tiny local extension sketches in ~/models/plans/ext-sketches/ (not installed).
7. End: make sure no test container is left running, then start the chosen tier (`systemctl --user start
   llm-serve@<tier>`), wait for "ready", check /v1/model.

## Morning report
Write ~/models/plans/morning-2026-11-05.md (short, plain language; user reads it with coffee):
what fits (table), what's ready (tiers + how to start them), Swift-heretic status, rules diff summary + extension
shortlist awaiting OK, anything that failed or was skipped and why, decisions left for the user. Also prepend a
3-line pointer to it at the top of ~/models/plans/multi-agent-2026-11-04.md.
