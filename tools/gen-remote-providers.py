#!/usr/bin/env python3
"""Generate the remote pi providers remote-256k, remote-400k and remote-1m (OpenRouter) from the remote presets in
config/agents/models.json, into config/models.json.template (install.sh renders it per machine).

    tools/gen-remote-providers.py          write
    tools/gen-remote-providers.py --check  exit 1 if out of date (unit test)

remote-256k = window 262,144; remote-400k = 409,600 (user 2026-12-11: DeepSeek is much more reliable at 400K than
near 1M); remote-1m = the model's full window. Compaction: settings.json compaction.reserveTokens (32,768) for every
model. The preset's `provider` is its default window (deepseek: remote-400k, glm: remote-256k); /model switches.
Privacy: compat.openRouterRouting (ZDR endpoints only, no data collection, fp8 or better) is sent with every
request; extensions/remote-harness forces the same block on anything bound for openrouter.ai (fail-closed).
apiKey is a placeholder: install.sh renders the key command from its OpenRouter key file input (default
~/.config/pi/openrouter.key, mode 600, never in this repo).
"""
import json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
PRESETS = os.path.join(ROOT, "config", "agents", "models.json")
TEMPLATE = os.path.join(ROOT, "config", "models.json.template")
BASE_URL = "https://openrouter.ai/api/v1"
KEY_CMD = "__OPENROUTER_KEY_COMMAND__"   # rendered by install.sh
WINDOWS = {"remote-256k": 262_144, "remote-400k": 409_600, "remote-1m": None}   # None = the model's own window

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


def render(cur_t, presets):
    t = json.loads(cur_t)
    t["providers"] = {**{k: v for k, v in t["providers"].items() if not k.startswith("remote-")}, **providers(presets)}
    return json.dumps(t, indent=2) + "\n"


def main():
    check = "--check" in sys.argv
    cur_t = open(TEMPLATE, encoding="utf-8").read()
    new_t = render(cur_t, remote_presets())
    if check:
        if cur_t != new_t:
            raise SystemExit("out of date (run tools/gen-remote-providers.py): config/models.json.template")
        print("up to date"); return
    open(TEMPLATE, "w", encoding="utf-8").write(new_t)
    print("updated" if cur_t != new_t else "up to date")


if __name__ == "__main__":
    main()
