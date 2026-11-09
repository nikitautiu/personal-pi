// Shared helpers for the pi-ext harness extensions (import "../_lib/harness.ts"). Not an extension itself: the
// package manifest (../package.json) lists the extensions and their load order; this dir isn't in it.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

// ---- harness tag ------------------------------------------------------------------------------------------
// Every model-facing harness note starts with "[harness:xxxx]". xxxx is install-wide (random, ~/.pi/agent/
// harness-tag, written once by install.sh): forks, /spawn children and resumed sessions render old notes and stubs
// byte-identically, so their inherited prefix cache stays valid. tags-harness neutralises any other tag-shaped
// token, so text from files/pages/other installs can't pose as a note. Fallback without the file: a per-session
// hash (the pre-2026-11-05 behaviour). HARNESS_TAG_FILE overrides the path (tests).
let installTag: string | null | undefined;
export function installTagValue(): string | null {
  if (installTag !== undefined) return installTag;
  try {
    const t = readFileSync(process.env.HARNESS_TAG_FILE ?? join(homedir(), ".pi/agent/harness-tag"), "utf8").trim();
    installTag = /^[0-9a-z]{4}$/.test(t) ? t : null;
  } catch { installTag = null; }
  return installTag;
}
export const HT = (ctx: any): string => {
  const t = installTagValue();
  if (t) return `[harness:${t}]`;
  const id = String(ctx?.sessionManager?.getSessionId?.() ?? "x"); let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return `[harness:${(h >>> 0).toString(36).slice(-4)}]`;
};
/** Tag-shaped tokens (ours or foreign). */
export const TAG_RE = /\[harness:[0-9a-z]{1,4}\]/gi;

// ---- harness-log --------------------------------------------------------------------------------------------
// One session entry per firing: pi.appendEntry is saved in the session file and never sent to the model.
// ~/models/bench/sessionstats.py reports them (customType "harness-log", {ext, kind, ..., at}).
export const LOG = (pi: any, ext: string, kind: string, data: Record<string, unknown> = {}) => {
  try { pi.appendEntry("harness-log", { ext, kind, ...data, at: new Date().toISOString() }); } catch {}
};

// ---- off-switches ---------------------------------------------------------------------------------------------
/** True when <NAME>_DISABLE=1 for any name: the current one first, then the pre-2026-11-09 names (extensions were
 *  renamed to <subject>-harness), kept as aliases so old setups and scripts still work. */
export const disabled = (...names: string[]): boolean => names.some((n) => process.env[`${n}_DISABLE`] === "1");

// ---- paths ---------------------------------------------------------------------------------------------------
// Same rules as pi's tools (pi-coding-agent utils/paths.js): strip a leading "@", expand "~", resolve against cwd.
export function normPath(cwd: string, p: string): string {
  let s = String(p ?? "").trim();
  if (s.startsWith("@")) s = s.slice(1);
  if (s === "~") s = homedir();
  else if (s.startsWith("~/")) s = join(homedir(), s.slice(2));
  if (s.startsWith("file://")) { try { s = new URL(s).pathname; } catch {} }
  return isAbsolute(s) ? resolve(s) : resolve(cwd || ".", s);
}

// ---- event bus channels (pi.events is a synchronous EventEmitter; listeners run in manifest order) -------------
/** {payload, ctx}: listeners replace data.payload with their final transform (stubs, tags). Emitted for every
 *  request that bypasses before_provider_request (compaction-harness pre-warm, prefix-cache warm-up). */
export const FINALIZE = "harness:finalize";
/** {paths: string[] | "all"}: context the model had is gone (stub batch, compaction); per-file state must reset. */
export const CONTEXT_LOST = "harness:context-lost";

/** Run every FINALIZE listener on a payload (sync). */
export function finalizePayload(pi: any, payload: any, ctx: any): any {
  const d = { payload, ctx };
  try { pi.events?.emit?.(FINALIZE, d); } catch {}
  return d.payload;
}

// ---- .agent/ --------------------------------------------------------------------------------------------------
/** Create <cwd>/.agent/ and list it in .git/info/exclude (never .gitignore) when cwd is a git repo. */
export function ensureAgentDir(cwd: string): string {
  const dir = join(cwd, ".agent");
  mkdirSync(dir, { recursive: true });
  try {
    if (statSync(join(cwd, ".git")).isDirectory()) {
      const ex = join(cwd, ".git/info/exclude");
      const cur = existsSync(ex) ? readFileSync(ex, "utf8") : "";
      if (!/^\/?\.agent\/?$/m.test(cur)) {
        mkdirSync(join(cwd, ".git/info"), { recursive: true });
        writeFileSync(ex, `${cur}${cur && !cur.endsWith("\n") ? "\n" : ""}.agent/\n`);
      }
    }
  } catch {}
  return dir;
}
