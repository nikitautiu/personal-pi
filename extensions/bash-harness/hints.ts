// bash-harness / hints (was bash-hints): one tagged line where a failure gives a small model the wrong idea, at the point of failure (the most
// transfer-proof steering: no rule to remember). Strict signatures only; at most one hint per result.
// 1) fix cards, only for a FAILED command (non-zero exit): pip refused (externally-managed), `python` missing, port in
//    use, killed (exit 137 / OOM), command not installed.
// 2) HTTP error page: a curl/wget command whose output is an error page (<title> with 4xx/5xx or a block phrase, an
//    HTTP/x 4xx/5xx status line, curl (22), wget ERROR nnn). curl exits 0 on a 404, so nothing else sees it.
// 3) default timeout: pi's bash has none, so a command waiting on input or a foreground server blocks the session
//    until Esc. A call WITHOUT a timeout gets BASH_DEFAULT_TIMEOUT (300 s); an explicit timeout is always kept (no cap).
//    Only when our default fired, the result says so and how to wait longer.
// Env: BASH_DEFAULT_TIMEOUT (300; 0 = none), BASH_HINT_DISABLE=1 (alias BASH_HINTS_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HT, LOG, disabled } from "../_lib/harness.ts";

const DEFAULT_TIMEOUT = Number(process.env.BASH_DEFAULT_TIMEOUT ?? 300);

type Card = { id: string; match: (out: string) => RegExpExecArray | boolean | null; text: (m: any) => string };
export const CARDS: Card[] = [
  { id: "pip-managed", match: (o) => /externally-managed-environment/.test(o),
    text: () => "pip refused: this Python is managed by the system. Use uv: `uv venv .venv` then `uv pip install ...` (or `python3 -m venv .venv` if uv is absent), or ask the user." },
  { id: "python3", match: (o) => /\bpython: (command )?not found\b/.test(o),
    text: () => "there is no `python` here: use python3." },
  { id: "port-in-use", match: (o) => /EADDRINUSE|address already in use/i.test(o),
    text: () => "the port is already in use. Find what holds it with `ss -ltnp | grep :<port>`; don't kill a process you didn't start: use another port or ask the user." },
  { id: "killed", match: (o) => /Command exited with code 137\b/.test(o) || /(^|\n)Killed\s*(\n|$)/.test(o),
    text: () => "the process was killed (exit 137, usually out of memory). Don't re-run it unchanged: use a smaller input or batch, or ask the user." },
  { id: "not-installed", match: (o) => /(?:^|\n)(?:\S+: )?(?:line \d+: )?([\w.+-]+): command not found/.exec(o),
    text: (m) => `\`${m[1]}\` is not installed here. Don't install system packages: use another tool, or tell the user what is missing.` },
];

// the title must START with the code or the phrase: "Handling 404 errors in Express" is an article, not an error page
const TITLE_CODE = /<title>\s*(?:Error\s*)?([45]\d\d)\b/i;
const TITLE_WORDS = /<title>\s*(Not Found|Page not found|Access Denied|Forbidden|Just a moment|Attention Required|Too Many Requests|Service Unavailable|Bad Gateway)\b/i;
/** Status (e.g. "404", "Just a moment") if this output is an HTTP error page, else null. */
export function httpError(out: string): string | null {
  let m = TITLE_CODE.exec(out) ?? TITLE_WORDS.exec(out);
  if (m) return m[1];
  m = /^HTTP\/[\d.]+ ([45]\d\d)\b/m.exec(out);
  if (m) return m[1];
  m = /curl: \(22\) The requested URL returned error: (\d{3})/.exec(out) ?? /\bERROR ([45]\d\d): /.exec(out);
  return m ? m[1] : null;
}

export default function (pi: ExtensionAPI) {
  if (disabled("BASH_HINT", "BASH_HINTS")) return;
  const defaulted = new Set<string>();
  pi.on("tool_call", async (event: any) => {
    if (event.toolName !== "bash" || !DEFAULT_TIMEOUT || !event.input || event.input.timeout !== undefined) return;
    event.input.timeout = DEFAULT_TIMEOUT;
    defaulted.add(event.toolCallId);
  });
  pi.on("tool_result", async (event: any, ctx: any) => {
    if (event.toolName !== "bash") return;
    const ours = defaulted.delete(event.toolCallId);
    const out = (event.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
    const cmd = String(event.input?.command ?? "");
    let id = "", text = "";
    if (event.isError && ours && /Command timed out after \d+ seconds/.test(out)) {
      id = "timeout";
      text = `timed out after ${DEFAULT_TIMEOUT} s (harness default, not a limit). It may have partly run: check its effect ` +
        `before re-running. If it really needs longer, re-run it with timeout: <seconds>, or run it in the background ` +
        `(wait-and-watch skill) so the session isn't blocked.`;
    } else if (event.isError) {
      for (const c of CARDS) { const m = c.match(out); if (m) { id = c.id; text = c.text(m); break; } }
    }
    if (!id && /\b(curl|wget)\b/.test(cmd)) {
      const st = httpError(out);
      if (st) {
        id = "http-error";
        text = `this is an HTTP error page (${st}), not content: don't parse it. If it is a block page (403, 429, ` +
          `captcha, "Just a moment"), don't try to get around it: use another source or tell the user.`;
      }
    }
    if (!id) return;
    LOG(pi, "bash-harness", id, {});
    return { content: [...(event.content ?? []), { type: "text", text: `${HT(ctx)} ${text}` }] };
  });
}
