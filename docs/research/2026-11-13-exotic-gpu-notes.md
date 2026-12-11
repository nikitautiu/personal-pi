# Exotic local-LLM GPU research (scout) — notes as of 2026-11-13
## Prices (EUR where stated)
- CMP 170HX (8GB HBM2e, GA100): $1200-2000 eBay AFTER 80GB unlock tool (wccftech 2026-08-07: https://wccftech.com/nvidia-cmp-170hx-8-10-gb-prices-explode-over-1000-usd-as-tool-unlocks-hidden-64-80gb-vram/); was $100-200 before. PSA reddit 2026-07-16: https://www.reddit.com/r/LocalLLM/comments/1uxqfrz/
- P102-100 10GB: $70-140 for 2 (reddit 2025-10-09: https://www.reddit.com/r/LocalLLaMA/comments/1o1wb1p/); Qwen3-30B-A3B 70 tok/s on 2x cards; 20GB total
- P104-100 8GB: $42.22 listing eBay (https://www.ebay.com/shop/p104100)
- P106-100 6GB: no display out (eBay https://www.ebay.com/sch/i.html?_nkw=nvidia+p106-100); price TBD
- P40 24GB: EUR 230-330 (pasqualepillitteri 2026-08-12: https://pasqualepillitteri.it/en/news/10761/); ~$420 renewed (computingforgeeks 2026-10-22: https://computingforgeeks.com/best-used-datacenter-gpu-local-ai/); 347 GB/s
- P100 16GB HBM2 732GB/s: EUR 150-220; ~$155 refub; reddit 2026-07-12 "noisy math" (precision issue)
- V100 16GB: EUR 280-450 / ~$365; V100 32GB: EUR 450-900 / ~$860 renewed; 900 GB/s; PCIe needs EPS 8-pin adapter, Above 4G, no vLLM (CC 7.0<7.5), CUDA 12.x only
- MI50 32GB HBM2 1024GB/s: EUR 200-260 (pasqualepillitteri); $170-250 (alibaba guide 2026-08-29); ~100 tok/s quant 70B; ROCm dropped gfx906 -> Vulkan llama.cpp only
- 2080 Ti 22GB mod: $499 pre-modded (videocardz 2026-08-07: https://videocardz.com/newz/geforce-rtx-2080-ti-pre-modded-cards-sell-for-499); $282 JP shop mod (tomshardware 2026-08-17)
- 4090 48GB blower mod: ~$4,000 (nodexservers ~2026-11-09: https://nodexservers.com/rtx-4090-48gb/; Linus 2025-06: loses to regular 4090)
- L40S 48GB 864GB/s: used $7,250 new $6,599 (gpudojo Nov 2026: https://gpudojo.com/l40s); eBay $6,495
- A6000 48GB 768GB/s: low ask $4,199 median $6,899 (pergb 2026-11-13: https://pergb.com/gpu/rtx-a6000/)
- 3090 24GB: EUR 600-900 (pasqualepillitteri 2026-08-12)
- 4090 24GB: $1,800-3,500 (millionminer 2026-08-20: https://millionminer.com/news/nvidia-rtx-4090-specs-price-guide)
## tok/s measured
- V100 32GB SXM2: Qwen3-32B decode 31.7 t/s, prefill 765 t/s (computingforgeeks 2026-10-22)
- P40: Qwen3-32B 12.4 t/s decode / 219 prefill; 8B 47 t/s
- P100: 8B 38.4 t/s decode
- P102: 2x, Qwen3-30B-A3B 70 t/s
## TODO
- MI100 price (truncated search q3 of mwf7gg0smpb0g2); CMP 220HX current (q1 same)
- 4090 48GB MoE tok/s (level1techs thread 253302)
- 2080 Ti 22GB tok/s
- CMP 170HX bandwidth + tok/s + 80GB unlock status
- P106-100 price
- Frankenstein: Arc B580 multi, EPYC DDR4 8ch, Optane
- community consensus
