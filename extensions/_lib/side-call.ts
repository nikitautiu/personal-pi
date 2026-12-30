// Side calls: one short structured question to the model, in-process, never added to the conversation.
// Driven by agent cards with `modes: side` (config/agents/<name>.md):
//   systemPrompt: replace -> lean: [system: card body, user: input]. Tiny, so cheap even without a warm prefix.
//   systemPrompt: append  -> parent: the session's last finalized request (byte-identical, as compaction-harness's
//                            prewarm sends it) + one user message (card body + input). Only the question and the
//                            answer are new tokens while the server still holds that prefix.
// Thinking off (enable_thinking false in chat_template_kwargs; the other kwargs are kept so the rendered prefix
// stays the same), output capped by the card's maxTokens, reply parsed as JSON.
// Where a call runs (user 2026-11-13: remote side calls are fine in a remote session; a local session asks first):
//   card `model: local` / `inherit` -> the session's own model, so the call rides on the session's prefix: the local
//     server in a local session, the session's OpenRouter model in an OpenRouter session. No question asked.
//   card `model: <remote preset>`   -> that model. In a remote session it just runs; in a local session the user
//     is asked once per session (the conversation or the question would leave the machine); no UI or "no" = the
//     call fails with "remote side call not allowed in this local session".
// Remote requests (`toRemote`): the ZDR routing floor of remote-harness on every body, thinking off
// (`reasoning: {effort: "none"}`), the schema as `response_format`, the key from pi's model registry.
// Thinking off renders a different prompt start than the session's own requests, so the checks keep a prompt cache
// of their own at the provider: the first check of a session (and the first after a pause or a summary) is billed
// in full, each later one only for what the conversation gained since the previous check (live 2026-11-13, DeepSeek
// on DeepInfra, a session growing 1.4K a turn: 6.8K of 8.3K, 8.2K of 9.7K, 9.5K of 11K cached; 0.8-2 s, 0 reasoning
// tokens). "minimal" kept the session's cache but still thought: 150-1000 tokens and 3-16 s a check in a real
// session, and from ~115K of context 7 of 16 checks failed (the 1160-token cap hit before any JSON, or a tool call).
// A model that refuses thinking off (GLM-5.3: 400 "Reasoning is mandatory") is retried once with "minimal" and 1000
// tokens of room, remembered per model. `tool_choice: none` is not used: the provider then drops the tool list from
// the prompt and the whole conversation after it is uncached. Logged with `where: "remote"`, the model and the cost.
// While a call runs, the label ("Judging..." by default) and a preview (e.g. the user's message) show in pi's own
// working indicator (where "Working/thinking" shows): pi counts the run as active from before_agent_start on, so
// setWorkingVisible(true) draws it early; the default message is restored after. Without it the screen showed
// nothing while the call waited (2026-11-09, 12-15 s behind a running scout). Outside a run (no working
// indicator), or without those UI calls: a one-line spinner widget above the editor.
// opts.fallbackLean: a parent-mode card with no parent request yet (first message of a session) runs lean.
// opts.schema: TabbyAPI's `json_schema` (constrained sampling, not part of the prompt: the prefix cache is
// unaffected). In parent mode the model sees the conversation and the tools and sometimes slips back into being the
// assistant (prose, a tool call); the schema leaves it only the JSON (live 2026-11-09: 2 of 7 failed without, 0 with).
import { agentModels, agentsByName, endpointOf, isOpenCode, isOpenRouter, isTabby, withRouting, type AgentType } from "./agents.ts";
import { LOG } from "./harness.ts";

const LAST = Symbol.for("pi-config.side-call.last-payload");
type Captured = { session: string; payload: any };

const sessionOf = (ctx: any): string => String(ctx?.sessionManager?.getSessionId?.() ?? "");

/** Remember the final payload of the session's newest main request (called from the last before_provider_request
 *  handler in the load order, so later extensions can't change it afterwards). */
export function rememberPayload(payload: any, ctx: any): void {
  if (payload && Array.isArray(payload.messages)) (globalThis as any)[LAST] = { session: sessionOf(ctx), payload } as Captured;
}
export function lastPayload(ctx: any): any | undefined {
  const c: Captured | undefined = (globalThis as any)[LAST];
  return c && c.session === sessionOf(ctx) ? c.payload : undefined;
}

/** First JSON object in a reply (thinking blocks and code fences stripped). */
export function parseJson(text: string): any | undefined {
  const t = text.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/```(?:json)?/g, "");
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) return undefined;
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return undefined; }
}

const SPIN = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
/** Shown while a side call runs; returns the function that removes it. No UI (tests, -p): no-op.
 *  `widget`: never pi's working indicator. A call made while the run is ending (agent_before_settle) must not turn
 *  that indicator on: pi has finished with it, nothing turns it off again, and "Working" keeps spinning on an idle
 *  session (seen 2026-11-10 after every run that ended with the grounding judge). */
export function indicator(ctx: any, label: string, preview = "", widget = false): () => void {
  const ui = ctx?.hasUI === false ? undefined : ctx?.ui;
  const p = preview.replace(/\s+/g, " ").trim();
  const text = `${label}${p ? `  › ${p.length > 70 ? p.slice(0, 70) + "…" : p}` : ""}`;
  const running = typeof ctx?.isIdle === "function" ? !ctx.isIdle() : true;
  if (!widget && running && typeof ui?.setWorkingMessage === "function" && typeof ui?.setWorkingVisible === "function") {
    try { ui.setWorkingMessage(text); ui.setWorkingVisible(true); } catch {}
    return () => { try { ui.setWorkingMessage(); } catch {} };
  }
  if (typeof ui?.setWidget !== "function") return () => {};
  let i = 0;
  const show = () => { try { ui.setWidget("side-call", [`${SPIN[i++ % SPIN.length]} ${text}`]); } catch {} };
  show();
  const t = setInterval(show, 120);
  return () => { clearInterval(t); try { ui.setWidget("side-call", undefined); } catch {} };
}

/** The request body for a side call (exported for tests). lean: card prompt as the system message. */
export function buildBody(card: AgentType, input: string, ctx: any, parent: any | undefined, lean = card.systemPrompt === "replace"): any {
  const max_tokens = card.maxTokens ?? 200;
  if (lean) {
    return {
      model: ctx?.model?.id, stream: false, max_tokens, temperature: 0,
      messages: [{ role: "system", content: card.body }, { role: "user", content: input }],
      chat_template_kwargs: { enable_thinking: false },
    };
  }
  const body: any = { ...parent, stream: false, max_tokens, temperature: 0 };
  delete body.stream_options;
  delete body.reasoning_budget_tokens;
  delete body.reasoning_budget_message;
  body.chat_template_kwargs = { ...(parent.chat_template_kwargs ?? {}), enable_thinking: false };
  body.messages = [...parent.messages, { role: "user", content: `${card.body}\n\n${input}` }];
  return body;
}

/** A side-call body for OpenRouter (exported for tests): local-only fields out, routing floor, thinking off (or minimal). */
export function toRemote(body: any, model: string, schema?: any, effort: "none" | "minimal" = "none"): any {
  const b: any = { ...body, model, provider: withRouting(body.provider, model), reasoning: { effort } };
  for (const k of ["chat_template_kwargs", "json_schema", "max_completion_tokens", "reasoning_effort"]) delete b[k];
  if (effort !== "none") b.max_tokens = (b.max_tokens ?? 200) + 1000;
  if (schema) b.response_format = { type: "json_schema", json_schema: { name: "answer", strict: true, schema } };
  return b;
}

/** A side-call body for OpenCode Go (exported for tests): local-only fields out, model set, no OpenRouter routing. */
export function toGoRemote(body: any, model: string, schema?: any, effort: "none" | "minimal" = "none"): any {
  const b: any = { ...body, model };
  for (const k of ["provider", "chat_template_kwargs", "json_schema", "max_completion_tokens", "reasoning", "reasoning_effort"]) delete b[k];
  if (effort !== "none") b.max_tokens = (b.max_tokens ?? 200) + 1000;
  if (schema) b.response_format = { type: "json_schema", json_schema: { name: "answer", strict: true, schema } };
  return b;
}

const ALLOWED = Symbol.for("pi-config.side-call.remote-allowed");     // session id -> the user's answer
const MINIMAL = Symbol.for("pi-config.side-call.reasoning-mandatory"); // model ids that refuse effort "none"
const store = <T>(sym: symbol, make: () => T): T => ((globalThis as any)[sym] ??= make());

interface Target { where: "local" | "remote"; base: string; model: string; headers: Record<string, string> }

/** Where this card's call goes from this session (see the header); `error` when it may not run. */
async function target(ctx: any, card: AgentType, parentMode: boolean): Promise<Target | { error: string }> {
  const provider = String(ctx?.model?.provider ?? "");
  const sessionLocal = isTabby(ctx?.model);
  if (!sessionLocal && !isOpenRouter(ctx?.model) && !isOpenCode(ctx?.model)) return { error: `session on an unsupported provider (${provider || "none"})` };
  let model = ctx.model;
  if (card.location !== "local") {
    const preset = agentModels().models?.[card.model] ?? {};
    model = ctx.modelRegistry?.find?.(sessionLocal ? preset.provider : provider, preset.model)
      ?? ctx.modelRegistry?.find?.(preset.provider, preset.model);
    if (!model) return { error: `remote preset ${card.model} is not a configured model` };
    if (sessionLocal) {
      const asked: Map<string, boolean> = store(ALLOWED, () => new Map());
      const id = sessionOf(ctx);
      if (!asked.has(id)) {
        let yes = false;
        if (ctx?.hasUI !== false && typeof ctx?.ui?.confirm === "function") {
          try {
            yes = await ctx.ui.confirm("Remote side call", `The harness check \`${card.name}\` runs on ${model.id} (OpenRouter, ZDR only). It would send ${
              parentMode ? "this session's conversation" : "its question (parts of your message or of the answer)"} there. Allow remote side calls for this session?`);
          } catch {}
        }
        asked.set(id, yes);
      }
      if (!asked.get(id)) return { error: "remote side call not allowed in this local session" };
    }
  }
  if (model === ctx.model && sessionLocal) {
    const e = await endpointOf(ctx, model);
    if (!e) return { error: `no endpoint/key for ${model.provider} (models.json)` };
    return { where: "local", model: String(model.id), base: e.base, headers: e.headers };
  }
  let auth: any;
  try { auth = await ctx.modelRegistry?.getApiKeyAndHeaders?.(model); } catch (e: any) { auth = { ok: false, error: String(e?.message ?? e) }; }
  if (!auth?.ok || !auth.apiKey) return { error: `no key for ${model.provider}: ${auth?.error ?? "none configured"}` };
  return { where: "remote", model: String(model.id), base: String(auth.baseUrl ?? model.baseUrl ?? "").replace(/\/$/, ""),
    headers: { ...(auth.headers ?? {}), Authorization: `Bearer ${auth.apiKey}` } };
}

export interface SideResult {
  ok: boolean; json?: any; text: string; ms: number; error?: string;
  prompt?: number; cached?: number | null; completion?: number; cost?: number;
}

export async function sideCall(pi: any, ctx: any, cardName: string, input: string,
  opts: { timeoutMs?: number; fetchImpl?: typeof fetch; label?: string; preview?: string; fallbackLean?: boolean; schema?: any; widget?: boolean } = {}): Promise<SideResult> {
  const t0 = Date.now();
  let to: Target | undefined;
  const done = (r: Omit<SideResult, "ms">, mode: string): SideResult => {
    const out = { ...r, ms: Date.now() - t0 };
    LOG(pi, "side-call", "call", { card: cardName, mode, ms: out.ms, ok: out.ok, prompt: out.prompt, cached: out.cached,
      completion: out.completion, ...(to?.where === "remote" ? { where: "remote", model: to.model, cost: out.cost ?? 0 } : {}),
      ...(out.error ? { error: out.error.slice(0, 200) } : {}) });
    return out;
  };
  const card = agentsByName().get(cardName);
  if (!card || !card.modes.includes("side")) return done({ ok: false, text: "", error: `no side card ${cardName}` }, "?");
  let mode = card.systemPrompt === "replace" ? "lean" : "parent";
  const parent = mode === "parent" ? lastPayload(ctx) : undefined;
  if (mode === "parent" && !parent) {
    if (!opts.fallbackLean) return done({ ok: false, text: "", error: "no parent request yet" }, mode);
    mode = "lean";
  }
  const t = await target(ctx, card, mode === "parent");
  if ("error" in t) return done({ ok: false, text: "", error: t.error }, mode);
  to = t;
  const plain = buildBody(card, input, ctx, parent, mode === "lean");
  // OpenCode (Go/Zen) requires the conversation's session header on every request (400 MissingSessionID otherwise):
  // pi-ai adds it at stream dispatch (withOpenCodeSessionHeader), but this raw fetch bypasses that.
  const ocSession = sessionOf(ctx);
  const ocHeaders = ocSession && (isOpenCode(ctx?.model) || isOpenCode({ baseUrl: t.base }))
    ? { "x-opencode-session": ocSession, "x-opencode-client": "pi" }
    : {};
  const stop = indicator(ctx, opts.label ?? "Judging…", opts.preview, opts.widget);
  try {
    const mandatory: Set<string> = store(MINIMAL, () => new Set());
    const send = (effort: "none" | "minimal") => (opts.fetchImpl ?? fetch)(`${t.base}/chat/completions`, {
      method: "POST", signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
      headers: { "content-type": "application/json", ...ocHeaders, ...t.headers },
      body: JSON.stringify(t.where === "remote"
        ? (String(t.base).includes("openrouter.ai") ? toRemote(plain, t.model, opts.schema, effort) : toGoRemote(plain, t.model, opts.schema, effort))
        : { ...plain, ...(opts.schema ? { json_schema: opts.schema } : {}) }),
    });
    let r = await send(mandatory.has(t.model) ? "minimal" : "none");
    let j: any = await r.json();
    if (t.where === "remote" && r.status === 400 && !mandatory.has(t.model) && /reasoning/i.test(JSON.stringify(j))) {
      mandatory.add(t.model);
      r = await send("minimal");
      j = await r.json();
    }
    if (!r.ok) return done({ ok: false, text: "", error: `HTTP ${r.status}: ${JSON.stringify(j).slice(0, 150)}` }, mode);
    const msg = j?.choices?.[0]?.message ?? {};
    const u = j?.usage ?? {};
    const usage = { prompt: u.prompt_tokens, cached: u.prompt_tokens_details?.cached_tokens ?? null, completion: u.completion_tokens,
      ...(typeof u.cost === "number" ? { cost: u.cost } : {}) };
    if (Array.isArray(msg.tool_calls) && msg.tool_calls.length) return done({ ok: false, text: "", error: "tool call instead of an answer", ...usage }, mode);
    const text = String(msg.content ?? "");
    const json = parseJson(text);
    return done(json === undefined ? { ok: false, text, error: "no JSON in the reply", ...usage } : { ok: true, json, text, ...usage }, mode);
  } catch (e: any) {
    return done({ ok: false, text: "", error: String(e?.message ?? e) }, mode);
  } finally {
    stop();
  }
}
