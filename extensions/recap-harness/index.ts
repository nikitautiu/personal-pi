// recap-harness: a short "while you were away" line after idle (Claude Code's away summary, adapted 2026-11-09).
// IDLE_MS (3 min, Claude Code's default) after the last interaction (a run ended; a new message or run cancels it),
// with pi idle: a parent-mode side call (card config/agents/recap.md: the session's last request + one question;
// that prefix is still cached, so only the question and ~60 output tokens are new) writes 1-2 sentences: the goal,
// where things stand, the next step. Shown as a widget above the editor, UI only (never sent to the model), removed
// when the next run starts. Claude Code's skips, without its focus check (user choice): fewer than 3 user messages
// in the session or fewer than 2 since the last recap, a draft in the editor, spawned helpers still running (their
// report starts a run anyway), a cancelled run, not a local provider (side calls are local only). Not in spawned
// children. No "how to disable" note.
// Env: RECAP_DISABLE=1, RECAP_IDLE_MS (180000).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { unlinkSync } from "node:fs";
import { LOG, disabled } from "../_lib/harness.ts";
import { liveChildren } from "../_lib/agents.ts";
import { sideCall } from "../_lib/side-call.ts";

const IDLE_MS = Number(process.env.RECAP_IDLE_MS ?? 180000);
const MIN_USER = 3, MIN_SINCE = 2, MAX_CHARS = 400;
const SCHEMA = { type: "object", required: ["recap"], properties: { recap: { type: "string" } } };

const isUser = (e: any) => e?.type === "message" && e.message?.role === "user";
const isRecap = (e: any) => e?.type === "custom" && e.customType === "harness-log" && e.data?.ext === "recap-harness" && e.data?.kind === "recap";

/** User messages in the session, and since the last recap (from the session entries, so /resume counts too). */
export function userCounts(entries: any[]): { total: number; since: number } {
  let total = 0, since = 0;
  for (const e of entries) {
    if (isRecap(e)) since = 0;
    else if (isUser(e)) { total++; since++; }
  }
  return { total, since };
}

export default function (pi: ExtensionAPI) {
  if (disabled("RECAP")) return;
  if (process.env.PI_SPAWNED === "1") return;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let shown = false;
  const clear = () => { if (timer) clearTimeout(timer); timer = null; };
  const hide = (ctx: any) => { if (!shown) return; shown = false; try { ctx?.ui?.setWidget?.("recap", undefined); } catch {} };

  async function fire(ctx: any) {
    timer = null;
    const skip = (why: string) => LOG(pi, "recap-harness", "skip", { why });
    if (typeof ctx?.isIdle === "function" && !ctx.isIdle()) return skip("busy");
    if (!String(ctx?.model?.provider ?? "").startsWith("local-")) return skip("not local");
    const { total, since } = userCounts(ctx?.sessionManager?.getEntries?.() ?? []);
    if (total < MIN_USER || since < MIN_SINCE) return;          // short chat or nothing new: not worth a line
    try { if (String(ctx?.ui?.getEditorText?.() ?? "").trim()) return skip("draft"); } catch {}
    if (liveChildren("local", unlinkSync) + liveChildren("remote", unlinkSync) > 0) return skip("helpers running");
    const r = await sideCall(pi, ctx, "recap", "", { timeoutMs: 60_000, label: "Recapping…", schema: SCHEMA });
    const text = r.ok ? String(r.json?.recap ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_CHARS) : "";
    if (!text) return skip(r.ok ? "empty" : `error: ${String(r.error ?? "").slice(0, 80)}`);
    if (typeof ctx?.isIdle === "function" && !ctx.isIdle()) return skip("busy");   // a run started meanwhile
    LOG(pi, "recap-harness", "recap", { chars: text.length, ms: r.ms, users: total });
    let line = `↩ ${text}`;
    try { line = ctx.ui.theme?.fg?.("dim", line) ?? line; } catch {}
    try { ctx?.ui?.setWidget?.("recap", [line]); shown = true; } catch {}
  }

  pi.on("session_start", async (_e: any, ctx: any) => { clear(); hide(ctx); });
  pi.on("session_shutdown", async () => clear());
  pi.on("input", async (_e: any, ctx: any) => { clear(); hide(ctx); });
  pi.on("before_agent_start", async (_e: any, ctx: any) => { clear(); hide(ctx); });
  pi.on("agent_settled", async (event: any, ctx: any) => {
    clear();
    if (event?.aborted) return;
    timer = setTimeout(() => { fire(ctx).catch((e) => LOG(pi, "recap-harness", "skip", { why: `error: ${String(e).slice(0, 80)}` })); }, IDLE_MS);
    (timer as any).unref?.();
  });
}
