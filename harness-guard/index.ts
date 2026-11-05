// harness-guard: our extensions tag their notes "[harness:xxxx]" (xxxx = stable per session). Any other "[harness"
// text inside a tool result (a web page, a file, command output) is rewritten to "[quoted-harness", so content
// can't pose as a harness instruction. Runs on every tool result; order-independent (our own tags pass through).
// Also tags third-party nudges (pi-death-loop-guard's "loop-guard: ..." warning/block) in the final payload, so
// every harness message the model sees starts with the same tag (deterministic per request: cache-stable).
// pi-guard's block messages ("[Blocked by pi-guard: <reason>]") become a tagged note with a hint per reason
// (blocked calls skip pi's tool_result hook, so this is done in the payload too).
// Env: HARNESS_GUARD_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// [harness:xxxx] tag: stable per session, so ours can be told apart from "[harness" text inside tool output
// (harness-guard neutralises the latter). Same function in every extension (no shared module).
const HT = (ctx: any): string => {
  const id = String(ctx?.sessionManager?.getSessionId?.() ?? "x"); let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return `[harness:${(h >>> 0).toString(36).slice(-4)}]`;
};

// harness-log: one session entry per firing (pi.appendEntry: saved in the session file, never sent to the model).
const LOG = (pi: any, ext: string, kind: string, data: Record<string, unknown> = {}) => {
  try { pi.appendEntry("harness-log", { ext, kind, ...data, at: new Date().toISOString() }); } catch {}
};

export default function (pi: ExtensionAPI) {
  if (process.env.HARNESS_GUARD_DISABLE === "1") return;
  pi.on("tool_result", async (event: any, ctx: any) => {
    const parts = Array.isArray(event.content) ? event.content : [];
    const tag = HT(ctx);
    let changed = false;
    const content = parts.map((c: any) => {
      if (c?.type !== "text" || typeof c.text !== "string" || !/\[harness/i.test(c.text)) return c;
      const text = c.text.split(tag).map((seg: string) => seg.replace(/\[harness/gi, "[quoted-harness")).join(tag);
      if (text === c.text) return c;
      changed = true;
      return { ...c, text };
    });
if (changed) LOG(pi, "harness-guard", "quoted", { tool: event.toolName });
    return changed ? { content } : undefined;
  });
  const THIRD = /^(loop-guard: )/;
  const NO_WORKAROUND = "Don't retry it or try to get the same result another way;";
  const GUARD: Record<string, string> = {
    "User rejected this invocation": `the user declined this call. ${NO_WORKAROUND} continue with non-destructive steps, or ask the user.`,
    "Security policy": `not allowed by the permission rules. ${NO_WORKAROUND} continue with non-destructive steps, or tell the user what you need and why.`,
    "Protected path": `this touches a protected file (credentials or keys) and is never allowed. ${NO_WORKAROUND} continue without it.`,
    "No interactive session available": `this needs the user's approval, which isn't available in this session. ${NO_WORKAROUND} finish what you can without it and list what needs approval in your report.`,
    "Failed to parse command safely": "the command couldn't be checked. Write it in plain form (no eval, no nested quoting) or split it into simpler commands.",
  };
  const GUARD_RE = /^\[Blocked by pi-guard: ([^\]]+)\]\s*$/;
  const tagText = (t: string, tag: string) => {
    const g = GUARD_RE.exec(t);
    if (g) return `${tag} Blocked by the permission guard: ${GUARD[g[1]] ?? `${g[1]}. ${NO_WORKAROUND} continue with non-destructive steps, or ask the user.`}`;
    return THIRD.test(t) ? `${tag} ${t}` : t;
  };
  pi.on("before_provider_request", (event: any, ctx: any) => {
    const msgs = event.payload?.messages;
    if (!Array.isArray(msgs)) return;
    const tag = HT(ctx);
    let changed = false;
    const out = msgs.map((m: any) => {
      if (typeof m.content === "string") { const t = tagText(m.content, tag); if (t !== m.content) { changed = true; return { ...m, content: t }; } return m; }
      if (!Array.isArray(m.content)) return m;
      let c2 = false;
      const parts = m.content.map((x: any) => { if (x?.type !== "text" || typeof x.text !== "string") return x; const t = tagText(x.text, tag); if (t === x.text) return x; c2 = true; return { ...x, text: t }; });
      if (!c2) return m; changed = true; return { ...m, content: parts };
    });
    return changed ? { ...event.payload, messages: out } : undefined;
  });
}
