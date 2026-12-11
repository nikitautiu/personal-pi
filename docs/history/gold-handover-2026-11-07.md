# Gold reference run (BF16) on a rented GPU — handover

Written 2026-11-07 for a fresh Claude session. Read this whole file first; then `plans/kvq-2026-11-06.md`
("Results and recommendations") for why.

## Goal
The local KV-cache study (kvq) compared caches against the best cache that fit in 24 GB: 8,8 at 144K, 8,6 at 176K,
8,4 at 208K, 6,4 at 240K. Different references per length make the KL-vs-position curves hard to read, and nothing
measured the 5.0 bpw weight quantization itself. A full-precision run gives ONE gold reference for every length:
BF16 weights + BF16 K/V cache, next-token distributions at EVERY position of the same 8 texts the local KL runs used.
Then every local pass (3 models x caches x 144/176/208/240K, already on disk) is scored against gold:
`8,8 vs gold` = weight-quant cost, lower caches = cache cost on top.

The remote machine does nothing else: compute gold, copy results home, delete the pod. User decision 2026-11-07:
both models — base `Qwen/Qwen3.8-27B` and `ukisai/Swift-1.5-Qwen3.8-27b` (Swift-heretic has no BF16 gold; it was a
local conversion of akumaburn/Swift-1.5-Qwen3.8-27b-heretic and is out of scope unless the user asks).

## What is ready (tested on the home machine)
`~/models/bench/gold/` (copy this whole directory to the pod; 6 MB):
| File | What | Tested |
|---|---|---|
| `ids/*.npy` + `ids/manifest.json` | exact token ids of the 8 texts (seed 1, haystacks h0/h1 at ctx 147456 / 180224 / 212992 / 245760 = 141,458 / 174,226 / 206,994 / 239,762 tokens), prefix `<|im_start|>user\n`, real vocab 248077 | made by `export_ids.py` with the local exllamav3 tokenizer; every sha matches the local KL runs of all 3 models |
| `gold_run.py` | transformers runner: chunks of 2048 with the model's cache, logits at every position, log_softmax over the REAL vocab (248077 of 248320 rows, as locally), saves top-128 ids+logprobs, real-next-token logprob, exact entropy | `--selftest` (tiny random model of the same architecture, on the local GPU): chunked == one pass to 1e-6 |
| `remote.sh` | `setup` (pinned packages + both model downloads), `test`, `run`, `pack` | syntax only |
| `compare_gold.py` | home side: every local pass vs gold, by 48K band of absolute position: KL(gold‖local), top-1 agreement, dNLL | `--selftest` with a fake gold (local 8,8): 8,8 vs itself = 0; 4,4 KL within 9% of the exact local analysis, top-1 exact |
| `export_ids.py` | regenerate `ids/` (only if texts change) | ran |

Software pins (= the local TabbyAPI image, where the selftest passed): torch 2.9.0+cu128, transformers 5.22.1
(has `Qwen3_5ForConditionalGeneration`, the checkpoint's architecture), flash-linear-attention / fla-core 0.6.0
(kernels for the 48 linear-attention layers), triton 3.5.0, safetensors 0.8.0, tokenizers 0.23.3, numpy 2.5.4,
plus accelerate + hf_transfer.

## Provider and machine (user chose RunPod)
- GPU: **1x H200 141 GB** (comfortable). Fallback **1x H100 80 GB**: weights ~54 GB + BF16 cache ~16 GB at 240K
  (only 16 of 64 layers keep K/V: 64 KB/token) + logits/activations — tight at 240K; if it OOMs, run the 240K texts
  with `CHUNK=1024` or skip them (`ONLY=` the 144/176/208K stems). A100 80 GB also works (slower, cheaper).
- Template: RunPod **PyTorch** template (has SSH + CUDA 12.x); `remote.sh setup` installs the pinned versions on top.
  Container disk 30 GB, **volume 150 GB** at `/workspace` (two BF16 models ~54 GB each + results ~3 GB).
- Expected cost: setup + downloads ~20 min, gold ~10-20 min per model (8 texts, 1.5M tokens), checks ~5 min:
  **~1-1.5 h, ~$5-6 on an H200 (~$3.5-4/h)**. Prices from memory — check the live price before starting.
- User does: RunPod account, ~$20 credit, SSH public key in RunPod settings, start the pod. The session does the rest
  over SSH (address + port from the pod's "Connect" panel).

## Steps (session)
1. Home: confirm the folder is intact: `cd ~/models/bench/gold && python3 -I compare_gold.py --selftest` (OK).
2. Copy to the pod: `scp -P <port> -r ~/models/bench/gold root@<ip>:/workspace/` (or `rsync -e "ssh -p <port>"`).
3. Pod: `cd /workspace/gold && bash remote.sh setup` — prints GPU, disk, versions; downloads both models.
   Check: `torch.cuda.is_available()` True, transformers 5.22.1, each model dir ~54 GB.
4. Pod: `bash remote.sh test` — must print `SELFTEST OK` and, per model, `check: ... top-1 agree` >= 0.995
   (chunked with cache vs one pass on 8,192 tokens; max |dlogp| small, ~1e-2 or less in BF16). If check fails,
   STOP and report (cache handling or kernel problem) — do not burn GPU time on a broken run.
5. Pod: `bash remote.sh run` (use `tmux`/`nohup`: an SSH drop must not kill it). Watch tok/s and peak GiB in the log;
   one `.npz` + `.json` per text appears in `out/qwen`, `out/swift` (~150-250 MB each). Re-running skips finished texts.
6. Pod: `bash remote.sh pack`; copy home: `scp -P <port> root@<ip>:/workspace/gold-results.tar ~/models/bench/gold/`
   and check the sha256 printed by `pack`. Unpack in `~/models/bench/gold/` (gives `out/` + `logs/`).
7. **Delete the pod** (stopping is not enough: a volume keeps billing). Tell the user the final cost from the RunPod
   billing page.
8. Home: `python3 -I compare_gold.py --gold out/qwen --model qwen --json res-qwen.json` and the same for swift.
   Sanity: gold metadata `ids_sha` = manifest; top-1 agreement of local 8,8 vs gold should be high (~99%).

## What to report / write afterwards
- Weight-quant cost: local 8,8 (144K) vs gold, per band. Cache cost: 8,6 / 8,4 / 6,4 / 4,4 vs gold at each length —
  now one reference, so the curves are comparable across lengths.
- Add a section "Gold (BF16) reference" to `plans/kvq-2026-11-06.md` and a line to `~/models/README.md`;
  update the memory note `local-llm-qwen-benchmark.md`.
- KL vs gold is exact where gold's top-128 tokens are inside the local top-64; elsewhere the local log-probs are
  estimated (column `cov` = covered gold mass). For exact values: re-run local passes with log-probs at the gold ids
  (bench/kld/kld_run.py has the `--ref-dir` mechanism for a local reference; adapting it to read a gold npz is small).

## Optional (only if the user asks; same pod, extra ~1 h)
Gold ANSWERS for the kvq questions: on the pod run vLLM with the BF16 model (BF16 cache, `--max-model-len 262144`,
`--enable-prefix-caching`, served model name `qwen3.8-27b`), tunnel its port home (`ssh -L 8183:localhost:8000 ...`),
and run `~/models/bench/kvq.py run --label G1 --spec qwen-144k-bf16 --cache 16,16 --ctx 147456 --haystacks 4`
with `BENCH_BASE=http://127.0.0.1:8183` and a dummy key — kvq.py only needs an OpenAI-compatible URL. Do not start
the local llm-serve at the same time (same port). Check the chat template renders the same as Tabby's first.

## Constraints (user)
- Weights and results stay out of the pi-config repo; local paths as above (`/mnt/data` is the weights disk; ask
  before putting anything elsewhere). Nothing private goes to the pod: CPython text + token ids + public models.
- Thinking stays off; no speed study. Keep the remote use minimal: gold, copy, delete.
