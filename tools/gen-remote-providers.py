#!/usr/bin/env python3
"""Generate the remote pi providers remote-256k, remote-400k and remote-1m (OpenRouter) from the remote presets in
config/agents/models.json, into config/models.json.template and config/settings.json (install.sh installs both).

    tools/gen-remote-providers.py          write
    tools/gen-remote-providers.py --check  exit 1 if out of date (unit test)

Same rules as the local tiers (no preferential treatment): remote-256k = window 262,144 and the local-256k compaction
point (32K below the window, tools/gen-local-providers.py); remote-400k = 409,600 (user 2026-12-11: DeepSeek is much
more reliable at 400K than near 1M); remote-1m = the model's full window; all with the same 32K headroom.
pi-remote picks the preset's `provider` (deepseek: remote-400k, glm: remote-256k) unless --256k / --400k / --1m.
Privacy: compat.openRouterRouting (ZDR endpoints only, no data collection, fp8 or better) is sent with every
request; extensions/remote-harness forces the same block on anything bound for openrouter.ai (fail-closed).
The key is read per request from ~/.config/llm-serve/openrouter.key (mode 600, never in this repo).
"""
import json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
PRESETS = os.path.join(ROOT, "config", "agents", "models.json")
TEMPLATE = os.path.join(ROOT, "config", "models.json.template")
SETTINGS = os.path.join(ROOT, "config", "settings.json")
BASE_URL = "https://openrouter.ai/api/v1"
KEY_CMD = "!tr -d ' \\n' < ~/.config/llm-serve/openrouter.key"
WINDOWS = {"remote-256k": 262_144, "remote-400k": 409_600, "remote-1m": None}   # None = the model's own window
HEADROOM = 32_768   # = extensions/compaction-harness HEADROOM


def compact_at(ctx):
    return max(ctx - HEADROOM, ctx // 2)


def remote_presets():
    return {k: v for k, v in json.load(open(PRESETS, encoding="utf-8"))["models"].items() if v.get("location") == "remote"}


def routing():
    r = {k: v for k, v in json.load(open(PRESETS, encoding="utf-8"))["routing"].items() if not k.startswith("_")}
    return {**r, "zdr": True, "data_collection": "deny"}


def providers(presets):
    out = {}
    for prov, win in WINDOWS.items():
        models = []
        for name, p in presets.items():
            ctx = min(win, p["contextWindow"]) if win else p["contextWindow"]
            models.append({"id": p["model"], "name": f"{p['label']} ({prov}, preset {name})", "reasoning": True,
                           "input": p.get("input", ["text"]), "contextWindow": ctx, "maxTokens": p["maxTokens"],
                           "cost": p["cost"]})
        out[prov] = {"name": f"OpenRouter, ZDR only ({prov[7:] if win else 'full window'})", "baseUrl": BASE_URL,
                     "api": "openai-completions", "apiKey": KEY_CMD, "authHeader": True,
                     "compat": {"openRouterRouting": routing()}, "models": models}
    return out


def overrides(provs):
    o = {}
    for prov, p in provs.items():
        for m in p["models"]:
            ctx = m["contextWindow"]
            o[f"{prov}/{m['id']}"] = {"reserveTokens": ctx - compact_at(ctx)}
    return o


def render(cur_t, cur_s, presets):
    provs = providers(presets)
    t = json.loads(cur_t)
    t["providers"] = {**{k: v for k, v in t["providers"].items() if not k.startswith("remote-")}, **provs}
    s = json.loads(cur_s)
    over = s.setdefault("compaction", {}).setdefault("modelOverrides", {})
    for k in [k for k in over if k.startswith("remote-")]:
        del over[k]
    over.update(overrides(provs))
    return json.dumps(t, indent=2) + "\n", json.dumps(s, indent=2) + "\n"


def main():
    check = "--check" in sys.argv
    cur_t, cur_s = open(TEMPLATE, encoding="utf-8").read(), open(SETTINGS, encoding="utf-8").read()
    new_t, new_s = render(cur_t, cur_s, remote_presets())
    stale = [os.path.relpath(p, ROOT) for p, a, b in ((TEMPLATE, cur_t, new_t), (SETTINGS, cur_s, new_s)) if a != b]
    if check:
        if stale:
            raise SystemExit(f"out of date (run tools/gen-remote-providers.py): {', '.join(stale)}")
        print("up to date"); return
    for p, b in ((TEMPLATE, new_t), (SETTINGS, new_s)):
        open(p, "w", encoding="utf-8").write(b)
    print("updated: " + (", ".join(stale) or "nothing"))
    for k, v in overrides(providers(remote_presets())).items():
        print(f"  {k}: reserve {v['reserveTokens']:,}")


if __name__ == "__main__":
    main()
