#!/usr/bin/env python3
"""Generate the pi providers local-64k .. local-256k (16K steps) for the dynamic llm-serve@<model>-<ctx>k tiers.

    tools/gen-local-providers.py [agent dir, default ~/.pi/agent]

Each provider is a copy of local-128k with its own context window, maxTokens and compaction point; pi-local picks
the one matching the running server (LLM_CTX in $XDG_RUNTIME_DIR/llm-serve.state). Other providers (local-child,
local-128k-nothink, ...) are kept as they are. Run it on the desktop, then ./sync.sh to update config/.

Compaction: at ~76% of the window (as before: 128K -> 100K, 192K -> 150K), capped at 160K because above that a cold
re-read of the context gets close to pi's 5-minute request timeout (2026-11-05). claude-local uses the same rule.
"""
import copy, json, os, sys

AGENT = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser("~/.pi/agent")
SIZES = range(64, 257, 16)
CAP = 160_000


def compact_at(ctx):
    return min(round(ctx * 0.763 / 1000) * 1000, CAP)


def main():
    mpath, spath = f"{AGENT}/models.json", f"{AGENT}/settings.json"
    models, settings = json.load(open(mpath)), json.load(open(spath))
    prov = models["providers"]
    template = copy.deepcopy(prov["local-128k"])
    fixed = {k: v for k, v in prov.items() if not (k.startswith("local-") and k[6:-1].isdigit() and k.endswith("k"))}
    sized = {}
    over = settings.setdefault("compaction", {}).setdefault("modelOverrides", {})
    for key in [k for k in over if k.split("/")[0] not in fixed]:
        del over[key]
    for k in SIZES:
        ctx = min(k * 1024, 262_144)
        p = copy.deepcopy(template)
        p["name"] = f"Local TabbyAPI {k}k"
        m = p["models"][0]
        m["name"] = f"Local Qwen3.8 {k}k (Swift 1.5 or Swift-heretic, DFlash2 drafter)"
        m["contextWindow"] = ctx
        m["maxTokens"] = 32768 if k >= 192 else 16384
        sized[f"local-{k}k"] = p
        over[f"local-{k}k/{m['id']}"] = {"reserveTokens": ctx - compact_at(ctx)}
    models["providers"] = {**fixed, **sized}
    for path, data in ((mpath, models), (spath, settings)):
        tmp = path + ".tmp"
        with open(tmp, "w") as f:
            json.dump(data, f, indent=2); f.write("\n")
        os.replace(tmp, path)
    print(f"providers: {', '.join(fixed)} + local-{SIZES[0]}k..local-{SIZES[-1]}k")
    for k in SIZES:
        ctx = min(k * 1024, 262_144)
        print(f"  local-{k}k  window {ctx:>7,}  compacts at {compact_at(ctx):>7,}")


if __name__ == "__main__":
    main()
