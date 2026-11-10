// Side calls: one short structured question to the model, in-process, never added to the conversation.
// Driven by agent cards with `modes: side` (config/agents/<name>.md):
//   systemPrompt: replace -> lean: [system: card body, user: input]. Tiny, so cheap even without a warm prefix.
//   systemPrompt: append  -> parent: the session's last finalized request (byte-identical, as compaction-harness's
//                            prewarm sends it) + one user message (card body + input). Only the question and the
//                            answer are new tokens while the server still holds that prefix.
// Thinking off (enable_thinking false in chat_template_kwargs; the other kwargs are kept so the rendered prefix
// stays the same), output capped by the card's maxTokens, reply parsed as JSON. Local providers only for now.
// Every call is logged as `side-call:call` (card, mode, ms, prompt/cached/completion tokens, ok), so it shows up in
// the session file next to the normal requests (sessionstats counts it).
// While a call runs, the label ("Judging..." by default) and a preview (e.g. the user's message) show in pi's own
// working indicator (where "Working/thinking" shows): pi counts the run as active from before_agent_start on, so
// setWorkingVisible(true) draws it early; the default message is restored after. Without it the screen showed
// nothing while the call waited (2026-11-09, 12-15 s behind a running scout). Outside a run (no working
// indicator), or without those UI calls: a one-line spinner widget above the editor.
// opts.fallbackLean: a parent-mode card with no parent request yet (first message of a session) runs lean.
// opts.schema: TabbyAPI's `json_schema` (constrained sampling, not part of the prompt: the prefix cache is
// unaffected). In parent mode the model sees the conversation and the tools and sometimes slips back into being the
// assistant (prose, a tool call); the schema leaves it only the JSON (live 2026-11-09: 2 of 7 failed without, 0 with).
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { agentsByName, type AgentType } from "./agents.ts";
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

function apiKey(): string | undefined {
  try { return /^api_key:\s*(\S+)/m.exec(readFileSync(join(homedir(), ".config/llm-serve/api_tokens.yml"), "utf8"))?.[1]; } catch { return undefined; }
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

export interface SideResult {
  ok: boolean; json?: any; text: string; ms: number; error?: string;
  prompt?: number; cached?: number | null; completion?: number;
}

export async function sideCall(pi: any, ctx: any, cardName: string, input: string,
  opts: { timeoutMs?: number; fetchImpl?: typeof fetch; label?: string; preview?: string; fallbackLean?: boolean; schema?: any; widget?: boolean } = {}): Promise<SideResult> {
  const t0 = Date.now();
  const done = (r: Omit<SideResult, "ms">, mode: string): SideResult => {
    const out = { ...r, ms: Date.now() - t0 };
    LOG(pi, "side-call", "call", { card: cardName, mode, ms: out.ms, ok: out.ok, prompt: out.prompt, cached: out.cached,
      completion: out.completion, ...(out.error ? { error: out.error.slice(0, 200) } : {}) });
    return out;
  };
  const card = agentsByName().get(cardName);
  if (!card || !card.modes.includes("side")) return done({ ok: false, text: "", error: `no side card ${cardName}` }, "?");
  let mode = card.systemPrompt === "replace" ? "lean" : "parent";
  if (card.location !== "local") return done({ ok: false, text: "", error: "remote side calls not supported yet" }, mode);
  if (!String(ctx?.model?.provider ?? "").startsWith("local-")) return done({ ok: false, text: "", error: "session not on a local provider" }, mode);
  const parent = mode === "parent" ? lastPayload(ctx) : undefined;
  if (mode === "parent" && !parent) {
    if (!opts.fallbackLean) return done({ ok: false, text: "", error: "no parent request yet" }, mode);
    mode = "lean";
  }
  const base = String(ctx.model.baseUrl ?? "http://127.0.0.1:8183/v1").replace(/\/$/, "");
  const key = apiKey();
  const stop = indicator(ctx, opts.label ?? "Judging…", opts.preview, opts.widget);
  try {
    const r = await (opts.fetchImpl ?? fetch)(`${base}/chat/completions`, {
      method: "POST", signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
      headers: { "content-type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ ...buildBody(card, input, ctx, parent, mode === "lean"), ...(opts.schema ? { json_schema: opts.schema } : {}) }),
    });
    const j: any = await r.json();
    if (!r.ok) return done({ ok: false, text: "", error: `HTTP ${r.status}: ${JSON.stringify(j).slice(0, 150)}` }, mode);
    const msg = j?.choices?.[0]?.message ?? {};
    const u = j?.usage ?? {};
    const usage = { prompt: u.prompt_tokens, cached: u.prompt_tokens_details?.cached_tokens ?? null, completion: u.completion_tokens };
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
