#!/usr/bin/env python3
"""Generate the remote pi providers from the remote presets in config/agents/models.json, into
config/models.json.template (install.sh renders it per machine).

    tools/gen-remote-providers.py          write
    tools/gen-remote-providers.py --check  exit 1 if out of date (unit test)

Per-model effective window: each preset's `contextWindow` is the window pi gets (user 2026-12-29: configurable
per model; previously every remote preset was clamped to 400K). Presets with `aliasOf` are left out (they are a
second name for another preset's model, not a /model entry). Compaction: settings.json compaction.reserveTokens
(32,768) for every model, or compaction.modelOverrides per provider/modelId.
- provider `remote-*` -> an OpenRouter provider entry with one model per preset (contextWindow from the preset).
  Privacy: compat.openRouterRouting (ZDR endpoints only, no data collection, fp8 or better) is sent with every
  request; extensions/remote-harness forces the same block on anything bound for openrouter.ai (fail-closed).
  apiKey is a placeholder: install.sh renders the key command from its OpenRouter key file input (default
  ~/.config/pi/openrouter.key, mode 600, never in this repo).
- provider `opencode-go` -> pi's built-in opencode-go provider with `modelOverrides` for each Go preset model
  (contextWindow, maxTokens, input, cost and any thinking/sampling fields from the preset). The built-in catalog
  supplies the model list, baseUrl and API dialect; apiKey is rendered from OPENCODE_KEY_FILE (default
  ~/.config/pi/opencode.key) or, when that file is missing, the provider entry is left out so a `/login
  opencode-go` auth.json credential still works.
"""
import json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
PRESETS = os.path.join(ROOT, "config", "agents", "models.json")
TEMPLATE = os.path.join(ROOT, "config", "models.json.template")
BASE_URL = "https://openrouter.ai/api/v1"
KEY_CMD = "__OPENROUTER_KEY_COMMAND__"   # rendered by install.sh
OPENCODE_KEY_CMD = "__OPENCODE_KEY_COMMAND__"   # rendered by install.sh
OPENCODE_PROVIDER = "opencode-go"


def remote_presets():
    return {k: v for k, v in json.load(open(PRESETS, encoding="utf-8"))["models"].items()
            if v.get("location") == "remote" and not v.get("aliasOf")}


def routing():
    r = {k: v for k, v in json.load(open(PRESETS, encoding="utf-8"))["routing"].items() if not k.startswith("_")}
    return {**r, "zdr": True, "data_collection": "deny"}


def model_entry(p, prov, name):
    entry = {"id": p["model"], "name": f"{p['label']} ({prov}, preset {name})", "reasoning": True,
             "input": p.get("input", ["text"]), "contextWindow": p["contextWindow"], "maxTokens": p["maxTokens"],
             "cost": p["cost"]}
    for k in ("thinkingLevelMap", "samplingParams", "samplingParamsByThinkingLevel"):
        if k in p: entry[k] = p[k]
    return entry


def override_entry(p):
    entry = {"contextWindow": p["contextWindow"], "maxTokens": p["maxTokens"],
             "input": p.get("input", ["text"]), "cost": p["cost"]}
    for k in ("thinkingLevelMap", "samplingParams", "samplingParamsByThinkingLevel"):
        if k in p: entry[k] = p[k]
    return entry


def providers(presets):
    out = {}
    groups = {}
    go = {}
    for name, p in presets.items():
        prov = str(p.get("provider") or "")
        if prov == OPENCODE_PROVIDER:
            mid = p["model"]
            if mid in go:
                if go[mid] != override_entry(p):
                    raise SystemExit(f"conflicting opencode-go presets for {mid}")
                continue
            go[mid] = override_entry(p)
        elif prov.startswith("remote-"):
            groups.setdefault(prov, []).append((name, p))
        else:
            raise SystemExit(f"preset {name}: unknown remote provider {prov!r}")
    for prov, items in groups.items():
        out[prov] = {"name": "OpenRouter, ZDR only", "baseUrl": BASE_URL,
                     "api": "openai-completions", "apiKey": KEY_CMD, "authHeader": True,
                     "compat": {"openRouterRouting": routing()},
                     "models": [model_entry(p, prov, name) for name, p in items]}
    if go:
        out[OPENCODE_PROVIDER] = {"apiKey": OPENCODE_KEY_CMD, "modelOverrides": go}
    return out


def render(cur_t, presets):
    t = json.loads(cur_t)
    keep = {k: v for k, v in t["providers"].items() if not k.startswith("remote-") and k != OPENCODE_PROVIDER}
    t["providers"] = {**keep, **providers(presets)}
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
