// nudges-harness/history: what the rules see. One Call per tool result of the current run (one user prompt).
import { createHash } from "node:crypto";

export interface Call {
  turn: number;
  first: boolean;      // first result of its turn (pi runs a turn's calls in parallel)
  tool: string;
  cmd: string;         // bash command, "" otherwise
  path: string;        // input.path (read, edit, write), "" otherwise
  short: string;       // the call in a few words, for a judge's evidence
  out: string;         // result text
  key: string;         // tool + arguments (pi-death-loop-guard's fingerprint: keys sorted)
  sig: string;         // key + result: the same call with the same outcome
  isError: boolean;
  error: string;       // last line of a failed result, "" when it didn't fail or a guard/harness blocked it
  errKey: string;      // error with numbers folded, to compare across commands
}

const stable = (v: any): string =>
  v && typeof v === "object"
    ? Array.isArray(v) ? `[${v.map(stable).join(",")}]`
      : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`
    : JSON.stringify(v ?? null);
const sha = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 16);
// blocks have their own notes (pi-guard, loop-guard, harness guards): not "errors" a different command could fix
const BLOCKED = /\[Blocked by pi-guard|\[harness:|^loop-guard: /m;

export function toCall(event: any, turn: number, first: boolean): Call {
  const tool = String(event.toolName ?? "");
  const out = (event.content ?? []).map((c: any) => c.text ?? "").join("\n");
  const key = `${tool}\0${stable(event.input ?? {})}`;
  let error = "";
  if (event.isError && !BLOCKED.test(out)) {
    const lines = out.split("\n").map((l: string) => l.trim()).filter((l: string) => l && !/^Command exited with code/.test(l));
    error = (lines.at(-1) ?? "").slice(0, 160);
  }
  const cmd = tool === "bash" ? String(event.input?.command ?? "").trim() : "";
  const arg = cmd || String(event.input?.path ?? event.input?.url ?? event.input?.query ?? JSON.stringify(event.input ?? {}));
  const short = `${tool} ${arg.replace(/\s+/g, " ").slice(0, 100)} -> ${event.isError ? "ERROR " : ""}${out.replace(/\s+/g, " ").slice(0, 100)}`;
  return { turn, first, tool, cmd, path: String(event.input?.path ?? ""), short, out, key,
    sig: sha(`${key}\0${out}`), isError: !!event.isError, error, errKey: error.replace(/\d+/g, "N") };
}
