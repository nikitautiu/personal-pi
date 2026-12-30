// opencode-quota-harness: OpenCode Go quota footer in ctx.ui.setStatus.
// On an opencode-go session: GET https://opencode.ai/inference/go/v1/usage with the provider credential resolved by
// pi (modelRegistry.getProviderAuth("opencode-go"), Bearer auth), and show the API's used rolling 5h / weekly /
// monthly percentages directly in one compact status line ("5h 57% · wk 22% · mo 11%"; rate-limited or 100%-used
// windows show "5h LIMIT 2h45m"). Refreshes at session start, on model switch, after a Go run settles,
// and every 5 min while Go is active; limited-window countdowns tick locally every minute.
// Non-Go models clear the status. Errors keep the last good reading marked "stale" (or a concise unavailable line);
// requests never overlap, stale responses after model switches are ignored, and timers stop on session_shutdown.
// Response bodies and credentials are never logged. Env: OPENCODE_QUOTA_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { LOG, disabled } from "../_lib/harness.ts";

const STATUS_KEY = "opencode-quota";
const EXT = "opencode-quota-harness";
const PROVIDER = "opencode-go";
const USAGE_URL = "https://opencode.ai/inference/go/v1/usage";
const UNAVAILABLE = "OpenCode Go quota unavailable";
const REFRESH_MS = 5 * 60_000;
const TICK_MS = 60_000;
const TIMEOUT_MS = 10_000;
const WINDOWS = ["rolling", "weekly", "monthly"] as const;
type WindowName = typeof WINDOWS[number];
const LABELS: Record<WindowName, string> = { rolling: "5h", weekly: "wk", monthly: "mo" };

interface WindowReading { percent: number; status?: string; resetsAt?: string }
type Reading = Record<WindowName, WindowReading>;
interface QueuedRefresh { ctx: any; model: any; why: string; waiters: Array<() => void> }

export default function (pi: ExtensionAPI) {
  if (disabled("OPENCODE_QUOTA")) return;

  let epoch = 0;
  let active = false;
  let uiCtx: any = null;
  let currentModel: any = null;
  let lastGood: Reading | null = null;
  let stale = false;
  let refreshTimer: any = null;
  let tickTimer: any = null;
  let inflight: { promise: Promise<void>; controller: AbortController } | null = null;
  let queued: QueuedRefresh | null = null;

  const isGo = (model: any) => String(model?.provider ?? "") === PROVIDER;
  const hasUi = (ctx: any) => Boolean(ctx?.hasUI && typeof ctx?.ui?.setStatus === "function");

  function tokenFromAuth(res: any): string {
    const auth = res?.auth;
    if (!auth || typeof auth !== "object") return "";
    if (typeof auth.apiKey === "string" && auth.apiKey.trim()) return auth.apiKey.trim();
    const headers = auth.headers;
    if (!headers) return "";
    const bearer = (v: unknown) => {
      if (typeof v !== "string") return "";
      const m = /^Bearer\s+(.+)$/i.exec(v.trim());
      return m ? m[1].trim() : "";
    };
    if (typeof headers.get === "function") {
      return bearer(headers.get("authorization") ?? headers.get("Authorization"));
    }
    if (typeof headers === "object") {
      for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === "authorization") return bearer(v);
    }
    return "";
  }

  function parseUsage(json: any): Reading | null {
    const u = json?.usage;
    if (!u || typeof u !== "object" || Array.isArray(u)) return null;
    const out = {} as Reading;
    for (const name of WINDOWS) {
      const w = u[name];
      if (!w || typeof w !== "object" || Array.isArray(w)) return null;
      if (typeof w.percent !== "number" || !Number.isFinite(w.percent) || w.percent < 0 || w.percent > 100) return null;
      if (w.status !== undefined && typeof w.status !== "string") return null;
      if (w.resetsAt !== undefined && w.resetsAt !== null) {
        if (typeof w.resetsAt !== "string" || !Number.isFinite(Date.parse(w.resetsAt))) return null;
      }
      out[name] = {
        percent: w.percent,
        ...(typeof w.status === "string" ? { status: w.status } : {}),
        ...(typeof w.resetsAt === "string" ? { resetsAt: w.resetsAt } : {}),
      };
    }
    return out;
  }

  function render(ctx: any = uiCtx, now = Date.now()) {
    if (!hasUi(ctx) || !isGo(currentModel)) return;
    let text = UNAVAILABLE;
    if (lastGood) {
      const parts: string[] = [];
      for (const name of WINDOWS) {
        const w = lastGood[name];
        const limited = String(w.status ?? "").toLowerCase() === "rate-limited" || w.percent >= 100;
        if (limited) {
          const left = w.resetsAt ? Date.parse(w.resetsAt) - now : NaN;
          const cd = Number.isFinite(left) ? ` ${duration(left)}` : "";
          parts.push(`${LABELS[name]} LIMIT${cd}`);
        } else {
          parts.push(`${LABELS[name]} ${w.percent}%`);
        }
      }
      text = `${parts.join(" · ")}${stale ? " · stale" : ""}`;
    }
    try { ctx.ui.setStatus(STATUS_KEY, text); } catch {}
  }

  function clearStatus(ctx: any) {
    if (!hasUi(ctx)) return;
    try { ctx.ui.setStatus(STATUS_KEY, undefined); } catch {}
  }

  function clearTimers() {
    if (refreshTimer !== null) { try { clearInterval(refreshTimer); } catch {} refreshTimer = null; }
    if (tickTimer !== null) { try { clearInterval(tickTimer); } catch {} tickTimer = null; }
  }

  function ensureTimers() {
    if (refreshTimer === null) {
      refreshTimer = setInterval(() => {
        if (!active || !isGo(currentModel) || !hasUi(uiCtx)) return;
        void requestRefresh(uiCtx, currentModel, "timer");
      }, REFRESH_MS);
      try { refreshTimer?.unref?.(); } catch {}
    }
    if (tickTimer === null) {
      tickTimer = setInterval(() => {
        if (!active || !isGo(currentModel) || !hasUi(uiCtx) || !lastGood) return;
        render(uiCtx);
      }, TICK_MS);
      try { tickTimer?.unref?.(); } catch {}
    }
  }

  function dropQueued() {
    const q = queued;
    queued = null;
    if (q) for (const resolve of q.waiters) { try { resolve(); } catch {} }
  }

  function invalidate() {
    epoch++;
    dropQueued();
    if (inflight) { try { inflight.controller.abort(); } catch {} }
    clearTimers();
    active = false;
  }

  function activate(ctx: any, model: any) {
    uiCtx = ctx;
    currentModel = model;
    if (!hasUi(ctx) || !isGo(model)) { active = false; return false; }
    active = true;
    ensureTimers();
    return true;
  }

  async function doRefresh(ctx: any, model: any, why: string, signal: AbortSignal) {
    const myEpoch = epoch;
    if (!hasUi(ctx) || !isGo(model) || !active) return;
    let token = "";
    try {
      const res = await ctx?.modelRegistry?.getProviderAuth?.(PROVIDER);
      token = tokenFromAuth(res);
    } catch { token = ""; }
    if (myEpoch !== epoch || !active) return;
    if (!token) {
      stale = true;
      render(ctx);
      LOG(pi, EXT, "skip", { why: "no-credential" });
      return;
    }

    let failure = "";
    try {
      const signals = [signal];
      if (typeof AbortSignal?.timeout === "function") signals.push(AbortSignal.timeout(TIMEOUT_MS));
      const combined = typeof AbortSignal?.any === "function" ? AbortSignal.any(signals) : signal;
      const r = await fetch(USAGE_URL, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        signal: combined,
      });
      if (myEpoch !== epoch || !active) return;
      if (!r?.ok) {
        failure = `http-${Number(r?.status) || 0}`;
      } else {
        let json: any;
        try { json = await r.json(); } catch { failure = "invalid-json"; }
        if (myEpoch !== epoch || !active) return;
        if (!failure) {
          const reading = parseUsage(json);
          if (!reading) failure = "invalid-schema";
          else {
            lastGood = reading;
            stale = false;
            render(ctx);
            LOG(pi, EXT, "usage", {
              rolling: reading.rolling.percent, weekly: reading.weekly.percent, monthly: reading.monthly.percent,
            });
            return;
          }
        }
      }
    } catch {
      if (myEpoch !== epoch || !active) return;
      failure = signal.aborted ? "aborted" : "network";
    }
    if (myEpoch !== epoch || !active) return;
    stale = true;
    render(ctx);
    LOG(pi, EXT, "error", { why: failure || "error" });
  }

  function requestRefresh(ctx: any, model: any, why: string, { queue = false } = {}): Promise<void> {
    if (inflight) {
      if (!queue) return inflight.promise;
      return new Promise<void>((resolve) => {
        if (queued) {
          queued.ctx = ctx;
          queued.model = model;
          queued.why = why;
          queued.waiters.push(resolve);
        } else {
          queued = { ctx, model, why, waiters: [resolve] };
        }
      });
    }
    const controller = new AbortController();
    const p = (async () => {
      try { await doRefresh(ctx, model, why, controller.signal); }
      catch {}
      finally {
        if (!inflight || inflight.controller !== controller) return;   // only the inflight owner clears state and consumes a queue
        inflight = null;
        const q = queued;
        queued = null;
        if (q) {
          const finishWaiters = () => { for (const resolve of q.waiters) { try { resolve(); } catch {} } };
          if (active && isGo(q.model) && hasUi(q.ctx)) {
            requestRefresh(q.ctx, q.model, q.why).then(finishWaiters, finishWaiters);
          } else {
            finishWaiters();
          }
        }
      }
    })();
    inflight = { promise: p, controller };
    return p;
  }

  pi.on("session_start", async (_e: any, ctx: any) => {
    invalidate();
    lastGood = null;
    stale = false;
    uiCtx = ctx;
    currentModel = ctx?.model;
    if (!hasUi(ctx)) { active = false; return; }
    if (!isGo(currentModel)) { clearStatus(ctx); active = false; return; }
    active = true;
    ensureTimers();
    await requestRefresh(ctx, currentModel, "session", { queue: true });
  });

  pi.on("model_select", async (e: any, ctx: any) => {
    const model = e?.model ?? ctx?.model;
    invalidate();
    lastGood = null;
    stale = false;
    uiCtx = ctx;
    currentModel = model;
    if (!hasUi(ctx)) { active = false; return; }
    if (!isGo(model)) { clearStatus(ctx); active = false; return; }
    active = true;
    ensureTimers();
    await requestRefresh(ctx, model, "model", { queue: true });
  });

  pi.on("agent_settled", async (_e: any, ctx: any) => {
    const model = ctx?.model ?? currentModel;
    if (!hasUi(ctx)) return;
    if (!isGo(model)) {
      invalidate();
      lastGood = null;
      stale = false;
      uiCtx = ctx;
      currentModel = model;
      clearStatus(ctx);
      return;
    }
    uiCtx = ctx;
    currentModel = model;
    if (!active) { active = true; ensureTimers(); }
    await requestRefresh(ctx, model, "settled", { queue: true });
  });

  pi.on("session_shutdown", async () => {
    epoch++;
    dropQueued();
    if (inflight) { try { inflight.controller.abort(); } catch {} }
    clearTimers();
    active = false;
    lastGood = null;
    stale = false;
    uiCtx = null;
    currentModel = null;
  });
}

function duration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0m";
  const mins = Math.floor(ms / 60000);
  if (mins >= 1440) {
    const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60);
    return h ? `${d}d${h}h` : `${d}d`;
  }
  if (mins >= 60) {
    const h = Math.floor(mins / 60), m = mins % 60;
    return m ? `${h}h${m}m` : `${h}h`;
  }
  return `${mins}m`;
}
