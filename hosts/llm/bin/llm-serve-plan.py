#!/usr/bin/env python3
"""Turn an llm-serve instance name into a TabbyAPI config.

    llm-serve-plan.py <spec> <out.yml>     write the runtime config, print shell variables for llm-serve.sh
    llm-serve-plan.py --table [desktop]    print what every spec would get (no GPU needed)

Spec: <model>-<ctx>k[-<flag>...]
    model   swift | swiftheretic | qwen (base Qwen3.8)
    ctx     64..256 in 16K steps (256K = Qwen3.8's native 262,144)
    flags   mtp           built-in MTP head instead of the DFlash2 drafter
            kv<K><V>      force the cache, e.g. kv86, kv44
            <name>        any other flag merges ~/.config/llm-serve/flags/<name>.yml over the config
The drafter is always DFlash2 unless -mtp. The cache is the best of 8,8 > 8,6 > 8,4 > 6,4 > 4,4 (one split per even
bit budget, K >= V) that fits at the planning desktop (LLM_PLAN_DESKTOP_MIB, default 1250 = KDE + Firefox + Sunshine,
measured 2026-11-06), so a name always means the same config. Before loading, the desktop's real GPU use is checked;
if the config won't fit right now it refuses (LLM_FORCE=1 tries anyway).

Memory model, fitted to 22 load tests 2026-11-03..05 (~/models/results/fit.jsonl, within ~35 MiB):
    peak = fixed + ctx * (KV_BYTES_PER_BIT * (K + V) + per-token extra)
Loads failed at <= 655 MiB predicted free and passed at >= 699 MiB, hence FIT_MARGIN 700.
"""
import os, re, subprocess, sys

GPU_MIB = 24576
FIT_MARGIN = int(os.environ.get("LLM_FIT_MARGIN_MIB", 700))
PLAN_DESKTOP = int(os.environ.get("LLM_PLAN_DESKTOP_MIB", 1250))
KV_BYTES_PER_BIT = 2036          # 16 attention layers x 4 KV heads x 256 dims = 2048 in theory
SPEEDUP = {                      # fixed MiB, extra bytes per token
    "dflash2": (18759, 2188),
    "mtp": (17389, 6415),
}
CACHES = [(8, 8), (8, 6), (8, 4), (6, 4), (4, 4)]
MODELS = {
    "swift": "Swift-1.5-Qwen3.8-27B-SC_5.00bpw_H6_V6",
    "swiftheretic": "Swift-1.5-Qwen3.8-27B-heretic-5.0bpw_H6_V6",
    "qwen": "Qwen3.8-27B-SC_5.00bpw_H6_V6",     # base model, turboderp SC 5.0 (same recipe as Swift), re-downloaded 2026-11-06
}
DRAFTER = "Qwen3.8-27B-DFlash2-EXL3-5.0bpw"
CONF = os.path.expanduser("~/.config/llm-serve")
SPEC_RE = re.compile(r"^(swift|swiftheretic|qwen)-(\d+)k((?:-[a-z0-9]+)*)$")


def peak_mib(speedup, kv, ctx_tokens):
    fixed, extra = SPEEDUP[speedup]
    return fixed + ctx_tokens * (KV_BYTES_PER_BIT * sum(kv) + extra) / 2**20


def free_mib(speedup, kv, ctx_tokens, desktop):
    return GPU_MIB - desktop - peak_mib(speedup, kv, ctx_tokens)


def pick_cache(speedup, ctx_tokens, desktop=PLAN_DESKTOP):
    for kv in CACHES:
        if free_mib(speedup, kv, ctx_tokens, desktop) >= FIT_MARGIN:
            return kv
    return CACHES[-1]


def max_ctx_k(speedup, kv, desktop):
    best = 0
    for k in range(16, 257, 16):
        if free_mib(speedup, kv, k * 1024, desktop) >= FIT_MARGIN:
            best = k
    return best


def parse(spec):
    m = SPEC_RE.match(spec)
    if not m:
        raise SystemExit(f"bad spec '{spec}': want <swift|swiftheretic|qwen>-<ctx>k[-mtp][-kvKV][-flag], e.g. swift-208k")
    model, ctx_k, rest = m.group(1), int(m.group(2)), m.group(3)
    if ctx_k % 16 or not 64 <= ctx_k <= 256:
        raise SystemExit(f"context {ctx_k}K: use 64..256 in 16K steps")
    speedup, kv, overlays = "dflash2", None, []
    for f in filter(None, rest.split("-")):
        if f == "mtp":
            speedup = "mtp"
        elif re.fullmatch(r"kv[2-8][2-8]", f):
            kv = (int(f[2]), int(f[3]))
        else:
            path = f"{CONF}/flags/{f}.yml"
            if not os.path.isfile(path):
                raise SystemExit(f"unknown flag '{f}': no {path}")
            overlays.append(path)
    ctx = min(ctx_k * 1024, 262144)
    return dict(model=model, ctx_k=ctx_k, ctx=ctx, speedup=speedup,
                kv=kv or pick_cache(speedup, ctx), kv_forced=kv is not None, overlays=overlays)


def desktop_now():
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=10).stdout
        return int(out.split()[0])
    except Exception:
        return None


def merge(base, over):
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(base.get(k), dict):
            merge(base[k], v)
        else:
            base[k] = v
    return base


def build(p):
    import yaml
    cfg = yaml.safe_load(open(f"{CONF}/tabby-base.yml"))
    mdl = cfg["model"]
    mdl["model_name"] = MODELS[p["model"]]
    mdl["max_seq_len"] = mdl["cache_size"] = p["ctx"]
    mdl["cache_mode"] = "%d,%d" % p["kv"]
    cfg["draft_model"] = ({"draft_mode": "model", "draft_model_name": DRAFTER} if p["speedup"] == "dflash2"
                          else {"draft_mode": "mtp"})
    for path in p["overlays"]:
        merge(cfg, yaml.safe_load(open(path)) or {})
    return cfg


def table(desktop):
    print(f"planning desktop {desktop} MiB, margin {FIT_MARGIN} MiB")
    print("ctx    DFlash2 cache  free     MTP cache  free")
    for k in range(128, 257, 16):
        row = f"{k:>3}K"
        for s in ("dflash2", "mtp"):
            kv = pick_cache(s, k * 1024, desktop)
            fr = free_mib(s, kv, k * 1024, desktop)
            row += f"   {kv[0]},{kv[1]}  {fr:>6.0f}{'' if fr >= FIT_MARGIN else ' X'}"
        print(row)


def main():
    if sys.argv[1:2] == ["--table"]:
        table(int(sys.argv[2]) if len(sys.argv) > 2 else PLAN_DESKTOP)
        return
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    spec, out = sys.argv[1], sys.argv[2]
    p = parse(spec)
    desk = desktop_now()
    if desk is not None:
        fr = free_mib(p["speedup"], p["kv"], p["ctx"], desk)
        if fr < FIT_MARGIN and os.environ.get("LLM_FORCE") != "1":
            fit = max_ctx_k(p["speedup"], p["kv"], desk)
            raise SystemExit(
                f"{spec} ({p['speedup']}, cache {p['kv'][0]},{p['kv'][1]}) needs ~{FIT_MARGIN - fr:.0f} MiB more than is "
                f"free: desktop uses {desk} MiB now. Largest that fits now: {p['model']}-{fit}k. Free GPU memory "
                f"(stop Sunshine, close GPU-heavy tabs) or LLM_FORCE=1 to try anyway.")
    cfg = build(p)
    import yaml
    old = os.umask(0o077)
    with open(out, "w") as f:
        f.write(f"# generated by llm-serve-plan.py from tabby-base.yml for '{spec}'\n")
        yaml.safe_dump(cfg, f, sort_keys=False)
    os.umask(old)
    kv = "%d,%d" % p["kv"]
    note = f"desktop {desk} MiB, predicted free {free_mib(p['speedup'], p['kv'], p['ctx'], desk):.0f} MiB" if desk is not None else "desktop unknown"
    print(f"LLM_MODEL={p['model']} LLM_CTX={p['ctx']} LLM_CACHE={kv} LLM_SPEEDUP={p['speedup']}")
    print(f"LLM_PLAN='{p['model']} {p['ctx_k']}K, {p['speedup']}, cache {kv}{' (forced)' if p['kv_forced'] else ''}; {note}'")


if __name__ == "__main__":
    main()
