// nudges-harness: pattern-triggered notes. One engine: every tool result of the run goes into a short history
// (history.ts), every rule of the table (rules.ts) looks at it, and what fires is delivered the same way: a
// "[harness:xxxx]" note appended to the NEWEST tool result (keeps the prefix cache), logged under the rule's id.
// config/nudges.json decides per rule: note / shadow (log only) / off, the cap per run (then log only, the model's
// choice stands: OpenDev's capped reminders) and the text. A run = one user prompt; everything counts per run, and
// starts over when the context was summarized (re-reading is expected then).
// No exit cues in the texts ("report now" only where it really means stop).
// Env: NUDGES_DISABLE=1, NUDGES_CONFIG (path), NUDGE_EXPLORE_TURNS, NUDGE_GIT.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fill } from "../_lib/agents.ts";
import { CONTEXT_LOST, HT, LOG, disabled } from "../_lib/harness.ts";
import { toCall, type Call } from "./history.ts";
import { makeRules } from "./rules.ts";

const KEEP = 30;   // calls of history the rules can look back on

function config(): any {
  const file = process.env.NUDGES_CONFIG ?? fileURLToPath(new URL("../../config/nudges.json", import.meta.url));
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return { rules: {} }; }
}

export default function (pi: ExtensionAPI) {
  if (disabled("NUDGES")) return;
  const SPAWNED = process.env.PI_SPAWNED === "1";
  const cfg = config();
  let rules = makeRules(), hist: Call[] = [], fired = new Map<string, number>(), turn = 0, lastTurn = -1;
  const reset = () => { rules = makeRules(); hist = []; fired = new Map(); };
  pi.on("session_start", async () => { reset(); });
  pi.on("before_agent_start", async (event: any) => { if (event?.messageType === "user") reset(); });
  pi.on("turn_start", async () => { turn++; });
  pi.events.on(CONTEXT_LOST, (d: any) => { if (d?.paths === "all") reset(); });
  pi.on("tool_result", async (event: any, ctx: any) => {
    const call = toCall(event, turn, turn !== lastTurn);
    lastTurn = turn;
    hist.push(call);
    if (hist.length > KEEP) hist.shift();
    const notes: string[] = [];
    for (const rule of rules) {
      const values = rule.on(call, hist);
      const c = cfg.rules?.[rule.id];
      if (!values || !c || c.mode === "off") continue;
      const n = (fired.get(rule.id) ?? 0) + 1;
      fired.set(rule.id, n);
      const how = c.mode === "shadow" ? "shadow" : n > (c.cap ?? cfg.cap ?? 2) ? "capped" : "note";
      LOG(pi, "nudges-harness", rule.id, { mode: how, n, tool: call.tool });
      if (how === "note") notes.push(`${HT(ctx)} ${fill(c.text + (SPAWNED ? "" : c.text_main ?? ""), values)}`);
    }
    if (!notes.length) return;
    return { content: [...(event.content ?? []), { type: "text", text: notes.join("\n") }] };
  });
}
