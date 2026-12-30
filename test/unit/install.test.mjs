// The pi installer contract (docs/spec.md, "pi installer"), hermetic: a temporary HOME, a PATH of tools SteamOS ships
// (no `patch`, no curl-impersonate) and a stand-in `pi` that only knows its version. No network: no test gives a key
// to a real endpoint check except through files that only exist in the temp HOME.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT, TMP } from "../harness.mjs";

const BASE_TOOLS = ["bash", "sh", "env", "python3", "git", "curl", "tar", "gzip", "diff", "cmp", "sed", "grep", "tr", "cut",
  "head", "tail", "cat", "cp", "mv", "rm", "ln", "mkdir", "mktemp", "readlink", "dirname", "basename", "uname", "date",
  "ls", "wc", "sort", "find", "chmod", "stat", "id", "xargs", "touch"];
const PIN = fs.readFileSync(path.join(ROOT, "config/pi-version"), "utf8").trim();

function machine({ openrouter = false, opencode = false, opencodeAuth = false, featherless = false, tabbyKey = false, crawl4ai = false, serverKeys = false } = {}) {
  const dir = fs.mkdtempSync(path.join(TMP, "install-"));
  const home = path.join(dir, "home"), bin = path.join(dir, "bin"), agent = path.join(home, ".pi/agent");
  fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(agent, { recursive: true });
  for (const t of BASE_TOOLS) {
    const w = spawnSync("bash", ["-c", `command -v ${t}`], { encoding: "utf8" }).stdout.trim();
    if (w.startsWith("/")) fs.symlinkSync(w, path.join(bin, t));
  }
  fs.writeFileSync(path.join(bin, "pi"), `#!/bin/sh\ncase "$1" in --version) echo ${PIN};; *) exit 0;; esac\n`, { mode: 0o755 });
  const put = (rel, text) => { const f = path.join(home, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, { mode: 0o600 }); };
  if (openrouter) put(".config/pi/openrouter.key", "test-not-a-key\n");
  if (opencode) put(".config/pi/opencode.key", "test-not-a-key\n");
  if (opencodeAuth) put(".pi/agent/auth.json", JSON.stringify({ "opencode-go": { type: "api_key", key: "test-not-a-key" } }));
  if (featherless) put(".config/pi/featherless.key", "test-not-a-key\n");
  if (tabbyKey) put(".config/pi/tabby.key", "test-not-a-key\n");
  if (crawl4ai) put(".config/pi/crawl4ai.token", "test-not-a-token\n");
  if (serverKeys) { put(".config/llm-serve/api_tokens.yml", "api_key: test-not-a-key\n"); put(".config/crawl4ai/env", "CRAWL4AI_API_TOKEN=x\n"); }
  const run = (args, env = {}) => {
    const out = path.join(dir, `out-${Math.random().toString(36).slice(2)}`);
    const r = spawnSync(path.join(ROOT, "install.sh"), args, {
      encoding: "utf8", env: { PATH: bin, HOME: home, PI_CODING_AGENT_DIR: agent, PI_INSTALL_OUT: out, ...env },
    });
    const read = (f) => JSON.parse(fs.readFileSync(path.join(out, f), "utf8"));
    return { ...r, read, all: r.stdout + r.stderr };
  };
  return { dir, home, agent, run };
}
const check = (m, args = [], env = {}) => m.run([...args, "--check"], env);
const providers = (r) => Object.keys(r.read("models.json").providers);
const machineFile = (n) => path.join(ROOT, "machines", `${n}.env`);

test("no input and no key: installs, writes no providers and says what to configure", () => {
  const r = check(machine());
  assert.doesNotMatch(r.all, /command not found/, "only SteamOS base tools");
  assert.deepEqual(providers(r), []);
  assert.match(r.stdout, /no models configured: put an OpenRouter key in ~\/\.config\/pi\/openrouter\.key/);
  assert.equal(r.read("settings.json").defaultProvider, undefined);
});

test("no input with an OpenRouter key: OpenRouter models only, DeepSeek by default, no web services", () => {
  const r = check(machine({ openrouter: true }));
  assert.ok(providers(r).length && providers(r).every((k) => k.startsWith("remote-")));
  const s = r.read("settings.json");
  assert.equal(s.defaultProvider, "remote-zdr");
  assert.match(s.packages[0], /pi-config$/, "this repo is the first package");
  assert.match(r.read("models.json").providers["remote-zdr"].apiKey, /tools\/keyfile ~\/\.config\/pi\/openrouter\.key$/);
  const w = r.read("web-search.json");
  assert.equal(w.searxngBaseUrl, undefined); assert.equal(w.crawl4aiBaseUrl, undefined);
  assert.equal(w.fetchContent?.curl, undefined, "curl-impersonate missing: plain fetch");
});

test("an OpenCode Go key adds the built-in opencode-go provider with per-model overrides, DeepSeek Flash by default", () => {
  const r = check(machine({ opencode: true }));
  assert.deepEqual(providers(r), ["opencode-go"]);
  const p = r.read("models.json").providers["opencode-go"];
  assert.match(p.apiKey, /tools\/keyfile ~\/\.config\/pi\/opencode\.key$/);
  assert.equal(p.models, undefined, "the built-in Go catalog stays");
  assert.equal(p.modelOverrides["kimi-k3.1-pro"].contextWindow, 1048576);
  assert.equal(p.modelOverrides["kimi-k3.1-pro-fast"].cost.input, 4);
  assert.equal(p.modelOverrides["deepseek-v4.1-flash"].cost.output, 0.6);
  const s = r.read("settings.json");
  assert.equal(s.defaultProvider, "opencode-go");
  assert.equal(s.defaultModel, "deepseek-v4.1-flash");
});

test("an /login opencode-go credential (auth.json) adds the provider overrides without an apiKey", () => {
  const r = check(machine({ opencodeAuth: true }));
  assert.deepEqual(providers(r), ["opencode-go"]);
  const p = r.read("models.json").providers["opencode-go"];
  assert.equal(p.apiKey, undefined);
  assert.equal(p.modelOverrides["kimi-k3.1-pro"].contextWindow, 1048576);
  assert.equal(r.read("settings.json").defaultProvider, "opencode-go");
});

test("OpenRouter and OpenCode Go keys together keep the OpenRouter default", () => {
  const r = check(machine({ openrouter: true, opencode: true }));
  assert.deepEqual(providers(r), ["remote-zdr", "opencode-go"]);
  assert.equal(r.read("settings.json").defaultProvider, "remote-zdr");
});

test("rendered global helper override: both providers -> OpenRouter, Go-only -> Go, neither -> frontmatter", () => {
  const roles = ["scout", "worker", "answer"];
  const overrides = (r) => r.read("settings.json").subagents.agentOverrides;
  const both = check(machine({ openrouter: true, opencode: true }));
  for (const n of roles) assert.equal(overrides(both)?.[n]?.model, "remote-zdr/deepseek/deepseek-v4.1-flash-1214");
  assert.equal(both.read("settings.json").subagents.agentOverridesByProvider?.["opencode-go"]?.scout, undefined,
    "opencode-go provider override must not beat the global preference");
  const goOnly = check(machine({ opencode: true }));
  for (const n of roles) assert.equal(overrides(goOnly)?.[n]?.model, "opencode-go/deepseek-v4.1-flash");
  const neither = check(machine());
  assert.equal(overrides(neither), undefined, "no hosted helper provider: keep frontmatter local behavior");
});

test("a Featherless key adds opt-in models without changing the OpenRouter default", () => {
  const r = check(machine({ openrouter: true, featherless: true }));
  assert.equal(providers(r).length, 2);
  assert.ok(providers(r).includes("remote-zdr"));
  const p = r.read("models.json").providers.featherless;
  assert.equal(p.baseUrl, "https://api.featherless.ai/v1");
  assert.equal(p.api, "openai-completions");
  assert.match(p.apiKey, /tools\/keyfile ~\/\.config\/pi\/featherless\.key$/);
  assert.deepEqual(p.models.map((m) => m.id), [
    "huihui-ai/Huihui-Qwen3.5-4B-abliterated",
    "huihui-ai/Huihui-Qwen3.5-27B-abliterated",
    "llmfan46/G4-MeroMero-26B-A4B-it-uncensored-heretic",
  ]);
  assert.ok(p.models.every((m) => m.contextWindow === 32768 && m.reasoning === false));
  const s = r.read("settings.json");
  assert.deepEqual([s.defaultProvider, s.defaultModel], ["remote-zdr", "deepseek/deepseek-v4.1-flash-1214"]);
});

test("desktop template: Tabby on loopback with the server's own key file, local web services, Qwen by default", () => {
  const r = check(machine({ openrouter: true, serverKeys: true }), ["--config", machineFile("desktop")]);
  const m = r.read("models.json"), w = r.read("web-search.json"), s = r.read("settings.json");
  assert.equal(m.providers.tabby.baseUrl, "http://127.0.0.1:8183/v1");
  assert.match(m.providers.tabby.apiKey, /tools\/keyfile ~\/\.config\/llm-serve\/api_tokens\.yml api_key$/);
  assert.ok(providers(r).includes("remote-zdr"));
  assert.deepEqual([s.defaultProvider, s.defaultModel], ["tabby", "qwen3.8-27b"]);
  assert.equal(w.searxngBaseUrl, "http://127.0.0.1:18731");
  assert.match(w.crawl4aiApiToken, /keyfile ~\/\.config\/crawl4ai\/env CRAWL4AI_API_TOKEN$/);
  assert.equal(w.ssrf, undefined, "loopback needs no SSRF allowance");
});

test("deck template: no Tabby, the desktop's web services, Crawl4AI only with a token file", () => {
  const withToken = check(machine({ openrouter: true, crawl4ai: true }), ["--config", machineFile("deck")]);
  assert.ok(!providers(withToken).includes("tabby"));
  assert.equal(withToken.read("settings.json").defaultProvider, "remote-zdr");
  assert.equal(withToken.read("web-search.json").searxngBaseUrl, "http://cachyos-x8664:18731");
  assert.equal(withToken.read("web-search.json").crawl4aiBaseUrl, "http://cachyos-x8664:11235");
  const noToken = check(machine({ openrouter: true }), ["--config", machineFile("deck")]);
  assert.equal(noToken.read("web-search.json").crawl4aiBaseUrl, undefined);
  assert.match(noToken.stdout, /Crawl4AI left out/);
});

test("a Tabby on another machine is just a URL and a key file; SSRF allowance comes from the web URL", () => {
  const r = check(machine({ tabbyKey: true }), ["--tabby-url", "http://192.168.10.238:8183/v1",
    "--web-search-url", "http://192.168.10.238:18731"]);
  const m = r.read("models.json");
  assert.deepEqual(providers(r), ["tabby"]);
  assert.equal(m.providers.tabby.baseUrl, "http://192.168.10.238:8183/v1");
  assert.match(m.providers.tabby.apiKey, /keyfile ~\/\.config\/pi\/tabby\.key api_key$/);
  assert.deepEqual(r.read("web-search.json").ssrf, { allowRanges: ["192.168.10.238/32"] });
});

test("precedence: flags > environment > config file > defaults; an empty value turns an input off", () => {
  const m = machine({ openrouter: true, serverKeys: true });
  const deck = ["--config", machineFile("deck")];
  assert.equal(check(m, deck).read("settings.json").defaultModel, "deepseek/deepseek-v4.1-flash-1214");
  assert.equal(check(m, deck, { DEFAULT_MODEL: "glm" }).read("settings.json").defaultModel, "z-ai/glm-5.4");
  assert.equal(check(m, [...deck, "--default-model", "deepseek"], { DEFAULT_MODEL: "glm" }).read("settings.json").defaultModel,
    "deepseek/deepseek-v4.1-flash-1214");
  const off = check(m, ["--config", machineFile("desktop")], { TABBY_URL: "" });
  assert.ok(!providers(off).includes("tabby"));
  assert.equal(off.read("settings.json").defaultProvider, "remote-zdr", "default falls back to an available model");
});

test("unknown config keys are refused; host-role keys are ignored", () => {
  const m = machine();
  const f = path.join(m.dir, "bad.env");
  fs.writeFileSync(f, "TABBY_HOST=x\n");
  const r = check(m, ["--config", f]);
  assert.equal(r.status, 2); assert.match(r.stderr, /unknown key TABBY_HOST/);
  fs.writeFileSync(f, "WEB_LISTEN=\"10.0.0.1\"\nLLM_LISTEN=10.0.0.1\n");
  assert.notEqual(check(m, ["--config", f]).status, 2);
});

test("--check changes nothing and reports drift on an empty machine", () => {
  const m = machine({ openrouter: true });
  const r = check(m);
  assert.equal(r.status, 1);
  assert.deepEqual(fs.readdirSync(m.agent), [], "nothing written to the pi config dir");
  assert.match(r.stdout, /DRIFT: settings\.json \(missing\)/);
  assert.match(r.stdout, /DRIFT: .*pi-personal is not a link/);
  assert.match(r.stdout, /DRIFT: package npm:/);
});

test("apply, then apply again: same files, links in place, check clean apart from packages", () => {
  const m = machine();
  const a = m.run(["--yes", "--web-search-url", "http://127.0.0.1:18731"]);
  assert.equal(a.status, 0, a.all);
  const first = fs.readFileSync(path.join(m.agent, "settings.json"), "utf8");
  for (const l of ["pi-personal"]) assert.ok(fs.lstatSync(path.join(m.home, ".local/bin", l)).isSymbolicLink(), l);
  assert.equal(fs.readlinkSync(path.join(m.agent, "AGENTS.md")), path.join(ROOT, "config/AGENTS.md"));
  assert.equal(m.run(["--yes", "--web-search-url", "http://127.0.0.1:18731"]).status, 0);
  assert.equal(fs.readFileSync(path.join(m.agent, "settings.json"), "utf8"), first, "idempotent");
  const c = check(m, ["--web-search-url", "http://127.0.0.1:18731"]);
  assert.deepEqual(c.stdout.split("\n").filter((l) => l.startsWith("DRIFT") && !/package|pi-web-access|pi-subagents|pi-intercom|pi-ask-user|pi-btw|pi-prefix/.test(l)), []);
});

test("approvals saved through pi-guard on this machine are never dropped silently", () => {
  const m = machine();
  assert.equal(m.run(["--yes"]).status, 0);
  const f = path.join(m.agent, "settings.json"), s = JSON.parse(fs.readFileSync(f, "utf8"));
  s.guard.rules.bash["make deploy"] = "allow";
  fs.writeFileSync(f, JSON.stringify(s));
  const r = m.run(["--yes"]);
  assert.equal(r.status, 1);
  assert.match(r.all, /bash: 'make deploy' = allow/); assert.match(r.all, /Run \.\/sync\.sh/);
  assert.match(check(m).stdout, /DRIFT: pi-guard approvals saved here/);
  assert.equal(m.run(["--yes", "--discard-approvals"]).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(f, "utf8")).guard.rules.bash["make deploy"], undefined);
});
