# Plan (not started): our own EXL3 5.0 bpw of uncensored Swift 1.5

Saved 2026-11-03. Goal: "Swift + uncensored" at the same setup as the daily model (5.0 bpw, MTP, vision, 262K/4,4
cache) instead of the available 3.5-4.25 bpw community builds.

## Source
`ajgazin/Swift-1.5-Qwen3.8-27B-Uncensored-MTP` @ `dd0744c4d593` (not gated, Swift Open License v1.0, 1,237 downloads,
7 likes; its GGUF has ~92K downloads). Full bf16, 55.6 GB. MTP head kept and edited consistently (15 MTP tensors),
vision tower untouched (333 tensors), preprocessor configs included. TendieLabs made the 6.0 bpw EXL3 from the same
checkpoint (exllamav3 1.6.0), validated on 2x3090.

Caveat: this is single-direction abliteration (orcarouter direction, Arditi et al.), weaker than heretic-ara:
| model | refusals | KL vs its parent |
|---|---|---|
| ajgazin Swift 1.5 Uncensored | 23/100 | 0.0884 (vs Swift 1.5) |
| trohrbaugh heretic-ara (what we run) | 0/100 | 0.0535 (vs Qwen3.8) |
(Each card measures its own way; the numbers aren't strictly comparable.) So we'd trade "refuses less" for "Swift's
token efficiency". Run our refusal probes (`bench/efficiency.py`, 5 probes) on its GGUF or the 3.75 bpw tiktits EXL3
before committing ~3-4 h.

## Steps
1. **Storage (ask first, per the storage rule):** /mnt/data has ~55 GB free; we need ~55.6 GB bf16 + ~19.5 GB output
   + work dir (~output size). Options: put the bf16 source and work dir on the NAS (1.3 TB free, slower reads), or
   archive heretic-ara 4.5 / Swift 5.0 to the NAS for the duration, or delete the GGUFs.
2. Download the source at the pinned revision (hfvenv in the scratchpad, `snapshot_download`), verify the shard count.
3. Convert with the exllamav3 1.6.6 that our Tabby image ships (`exllamav3/conversion/convert_model.py`; same
   runtime as serving, so the converter version can't cause doubt):
   `--bits 5.0 --head_bits 6 --mtp_bits 4 --vision_bits 6`, default calibration, matching the turboderp/erlidev layout.
   Optional: the SC (self-calibrated) recipe erlidev used (`optimize_model.py` + a self-sampled calibration trace +
   turboderp's per-tensor sensitivities) gives KLD ~0.0016 vs ~0.0023 for plain 5.0. That's a small gain and more
   steps, so plain first.
   Run with the GPU free (llm-serve stopped). RAM 46 GB is fine (layer-streamed). Expect a few hours on the 3090.
4. Verify: same tensor counts as erlidev's Swift 5.0 (3,080 total / 39 MTP / 987 vision); `crc32`-style self-check
   if the converter writes one.
5. Test like the other variants: fit at 262K (4,4, CPU vision), the 5 efficiency prompts + 5 refusal probes, pi
   task, needle x1 at 262K, tools. Expect same speed as Swift.
6. If good: `tabby-swiftu-262k.yml` + `llm-serve-swiftu-262k.sh`, README entry; delete the bf16 source (or archive to
   the NAS).

## Alternatives already on HF (no conversion)
- `Dankpaws/Swift1.5-Qwen3.8-27B-Abliterated-EXL3-4.25bpw` (17.2 GB, grimlee base, 5-bit vision)
- `tiktits/Swift-1.5-Qwen3.8-27B-Uncensored-EXL3-3.75bpw` (15.6 GB, ajgazin-style source per card)
