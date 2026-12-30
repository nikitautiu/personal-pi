// Agent types for spawned pi helpers: config/agents/<name>.md (flat frontmatter + role prompt) and models.json
// (model presets, limits, all spawn/fork texts). Same format as tools/agents.py (launcher and generator, which
// validate); agents-harness reads it for names, modes, nudges, limits and a fork's tool allowlist.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export interface AgentType {
  name: string; description: string; model: string; effort: string; location: string;
  tools: string[] | null; disallowedTools: string[]; skills: string[] | null; isolation: string | null;
  modes: string[]; spawn: string; nudge: boolean; body: string; systemPrompt: string; agentsMd: boolean;
  maxTurns: number | null;   // null = models.json turns.default; 0 = no cap
  maxTokens: number | null;  // side calls: output cap
  remote: boolean;           // false = can't be started on a remote model (delegate's `model` option)
  remoteModel: string | null;     // preset when the parent session is remote: a remote preset or inherit; null = model
  remoteMaxTurns: number | null;  // cap when the helper runs remote; null = maxTurns
}

export const AGENTS_DIR = (): string =>
  process.env.PI_AGENTS_DIR ?? fileURLToPath(new URL("../../config/agents/", import.meta.url));

const LIST = new Set(["tools", "disallowedTools", "skills", "modes"]);

/** A model that talks to OpenRouter (any provider name): ZDR request routing is forced here. Featherless has a
 *  separate remote-prompt approval but does not use this router (docs/spec.md). */
export const isOpenRouter = (m: any): boolean => String(m?.provider ?? "") === "openrouter" || String(m?.baseUrl ?? "").includes("openrouter.ai");
/** The routing block every OpenRouter request carries: models.json "routing" with the ZDR floor always on top. */
/** A model on a Tabby endpoint: the `tabby` provider (docs/spec.md), wherever the server runs. */
export const isTabby = (m: any): boolean => String(m?.provider ?? "") === "tabby";
/** A model on OpenCode Go/Zen (the `opencode-go` provider, or any baseUrl under opencode.ai). */
export const isOpenCode = (m: any): boolean =>
  ["opencode-go", "opencode"].includes(String(m?.provider ?? "")) || String(m?.baseUrl ?? "").includes("opencode.ai");
/** Base URL and API key of a model as pi resolves them (models.json baseUrl + apiKey command); undefined when pi has
 *  no key for it. Never read a server's files directly: the endpoint is configuration (install.sh). */
export async function endpointOf(ctx: any, model: any = ctx?.model): Promise<{ base: string; key: string; headers: Record<string, string> } | undefined> {
  let auth: any;
  try { auth = await ctx?.modelRegistry?.getApiKeyAndHeaders?.(model); } catch { return undefined; }
  if (!auth?.ok || !auth.apiKey) return undefined;
  const base = String(auth.baseUrl ?? model?.baseUrl ?? "").replace(/\/$/, "");
  return base ? { base, key: String(auth.apiKey), headers: { ...(auth.headers ?? {}), Authorization: `Bearer ${auth.apiKey}` } } : undefined;
}
export function remoteRouting(modelId = "", dir = AGENTS_DIR()): Record<string, unknown> {
  const cfg = agentModels(dir);
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cfg.routing ?? {})) if (!k.startsWith("_")) r[k] = v;
  const own = modelId ? remotePresetOf(modelId, cfg)?.routing : undefined;
  return { ...r, ...(own && typeof own === "object" && !Array.isArray(own) ? own : {}), zdr: true, data_collection: "deny" };
}
/** A request's own routing block under ours: our block wins, except `order` (the upstream pin is a default: a request
 *  that names its own providers keeps them). */
export function withRouting(own: any, modelId = "", dir = AGENTS_DIR()): Record<string, unknown> {
  const ours = remoteRouting(modelId, dir);
  return { ...(own ?? {}), ...ours, ...(Array.isArray(own?.order) && own.order.length ? { order: own.order } : {}) };
}

export function agentModels(dir = AGENTS_DIR()): any {
  try { return JSON.parse(readFileSync(join(dir, "models.json"), "utf8")); } catch { return { limits: { local: 2, remote: 2 }, models: {} }; }
}

export function parseAgent(text: string, presets: Record<string, any> = {}): AgentType | null {
  if (!text.startsWith("---\n")) return null;
  const end = text.indexOf("\n---\n", 4);
  if (end < 0) return null;
  const meta: Record<string, any> = {
    model: "inherit", effort: "inherit", tools: null, disallowedTools: [], skills: null, isolation: null,
    modes: ["spawn", "fork"], spawn: "allow", nudge: false, systemPrompt: "append", agentsMd: true, maxTurns: null, maxTokens: null,
    remote: true, remoteModel: null, remoteMaxTurns: null,
  };
  for (const line of text.slice(4, end).split("\n")) {
    const i = line.indexOf(":");
    if (i < 0 || line.trimStart().startsWith("#")) continue;
    const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim();
    meta[k] = LIST.has(k) ? v.split(",").map((x) => x.trim()).filter(Boolean) : v === "true" ? true : v === "false" ? false : v;
  }
  if (!meta.name) return null;
  for (const k of ["maxTurns", "remoteMaxTurns"]) if (meta[k] !== null) meta[k] = Number.isInteger(Number(meta[k])) && Number(meta[k]) >= 0 ? Number(meta[k]) : null;
  if (meta.maxTokens !== null) meta.maxTokens = Number.isInteger(Number(meta.maxTokens)) && Number(meta.maxTokens) > 0 ? Number(meta.maxTokens) : null;
  meta.location = meta.model === "inherit" ? "local" : String(presets[meta.model]?.location ?? "remote");
  if (meta.location !== "local") meta.spawn = "ask";
  meta.body = text.slice(end + 5).trim();
  return meta as AgentType;
}

/** name -> type (re-read on every call: the files are tiny and may be edited while pi runs). */
export function agentsByName(dir = AGENTS_DIR()): Map<string, AgentType> {
  const out = new Map<string, AgentType>();
  const presets = agentModels(dir).models ?? {};
  try {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".md")) continue;
      const a = parseAgent(readFileSync(join(dir, f), "utf8"), presets);
      if (a) out.set(a.name, a);
    }
  } catch {}
  return out;
}

/** A start key: `scout.deepseek` = the scout card on the remote preset deepseek (tools/agents.py `split`). */
export function splitAgent(key: string): { name: string; preset: string } {
  const i = key.indexOf(".");
  return i < 0 ? { name: key, preset: "" } : { name: key.slice(0, i), preset: key.slice(i + 1) };
}
/** The canonical name of a preset: an `aliasOf` preset resolves to the preset it names (chains allowed). */
export function canonicalPreset(preset: string, cfg: any = agentModels()): string {
  const seen = new Set<string>();
  while (preset && cfg.models?.[preset]?.aliasOf && !seen.has(preset)) { seen.add(preset); preset = cfg.models[preset].aliasOf; }
  return preset;
}
/** The preset a helper of type `a` runs on: an explicit remote `preset` (delegate's `model`) wins; under a remote
 *  parent session the card's remoteModel (inherit = the parent's; null = model), else the card's model. "" = local.
 *  tools/gen-agents.py applies the same rule. An alias resolves to its canonical preset. */
export function helperPreset(a: AgentType, preset: string, parent: string, cfg: any = agentModels()): string {
  const remotes = remotePresets(cfg);
  if (preset) return canonicalPreset(preset, cfg);
  const p = remotes.includes(parent) ? parent : "";
  const m = p ? (a.remoteModel ?? a.model) : a.model;
  const r = m === "inherit" ? p : m;
  return r && cfg.models?.[r] && cfg.models[r].location !== "local" ? canonicalPreset(r, cfg) : "";
}
/** The models.json remote preset whose model id is `id` (undefined when none; an `aliasOf` preset never wins).
 *  `provider` narrows the match to presets served by that provider (remote-zdr vs opencode-go). */
export function remotePresetOf(id: string, cfg: any = agentModels(), provider = ""): any {
  const entries = Object.entries(cfg.models ?? {}) as [string, any][];
  const hit = entries.find(([, p]) => p?.location === "remote" && !p?.aliasOf && p?.model === id && (!provider || p?.provider === provider))
    ?? (!provider ? entries.find(([, p]) => p?.location === "remote" && !p?.aliasOf && p?.model === id) : undefined);
  return hit ? hit[1] : undefined;
}
/** The models.json preset a pi model belongs to: matched by provider + model id (remote-* OpenRouter, opencode-go,
 *  featherless, ...), `local` for the Tabby provider, "" for an unknown model or none (callers then use their global
 *  settings). An `aliasOf` preset shares another preset's id and is skipped, so a session always resolves to the
 *  canonical preset. */
export function presetOf(model: any, cfg: any = agentModels()): string {
  if (!model) return "";
  if (isTabby(model)) return "local";
  const entries = Object.entries(cfg.models ?? {}) as [string, any][];
  const hit = entries.find(([, p]) => p?.location !== "local" && !p?.aliasOf && p?.provider === model.provider && p?.model === model.id)
    ?? (isOpenRouter(model) ? entries.find(([, p]) => p?.location === "remote" && !p?.aliasOf && p?.model === model.id) : undefined);
  return hit ? hit[0] : "";
}
/** The session's model as agents-harness exports it for children (PI_SESSION_MODEL: JSON {provider, id, baseUrl}). */
export function sessionModel(): any {
  try { return JSON.parse(process.env.PI_SESSION_MODEL ?? ""); } catch { return undefined; }
}
/** The remote preset of the session's model (OpenRouter or OpenCode Go); "" when it is local or unknown. */
export function sessionPreset(cfg: any = agentModels()): string {
  const m = sessionModel();
  const p = m ? presetOf(m, cfg) : "";
  return p === "local" ? "" : p;
}
/** Names of the remote presets in models.json, in file order. */
export function remotePresets(cfg: any = agentModels()): string[] {
  return Object.entries(cfg.models ?? {}).filter(([, p]: any) => p?.location === "remote").map(([k]) => k);
}

/** Types that run as spawned pi processes (`modes: side` cards are in-process side calls only). */
export function spawnable(types: Map<string, AgentType>): Map<string, AgentType> {
  return new Map([...types].filter(([, a]) => !a.modes.includes("side")));
}

/** Turn cap for a type where it runs: remote = the card's remoteMaxTurns, else maxTurns, else models.json
 *  turns.remote_default; local = maxTurns, else turns.default (100). 0 = none. */
export function maxTurnsOf(a: AgentType | undefined, cfg: any = agentModels(), location = "local"): number {
  const fallback = Number((location === "remote" ? cfg.turns?.remote_default : undefined) ?? cfg.turns?.default ?? 100);
  const v = (location === "remote" ? a?.remoteMaxTurns ?? a?.maxTurns : a?.maxTurns) ?? fallback;
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** Is `tool` allowed for this type (Claude semantics: disallowedTools first, then the tools allowlist)? */
export function toolAllowed(a: AgentType, tool: string): boolean {
  if (a.disallowedTools.includes(tool)) return false;
  return a.tools === null || a.tools.includes(tool);
}

/** "{x}" placeholders. */
export const fill = (t: string, v: Record<string, unknown>): string => t.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m));

/** Legacy helper kept for tests; pi-subagents manages its own children now. */
export function spawnedDir(): string {
  return join(process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 0}`, "pi-spawned");
}
export function liveChildren(location: string, unlink: (p: string) => void): number {
  const d = join(spawnedDir(), location);
  if (!existsSync(d)) return 0;
  let n = 0;
  for (const f of readdirSync(d)) {
    const pid = Number(f);
    let alive = false;
    try { if (pid > 0) { process.kill(pid, 0); alive = true; } } catch (e: any) { alive = e?.code === "EPERM"; }
    if (alive) n++; else try { unlink(join(d, f)); } catch {}
  }
  return n;
}
