// bash-harness / cap (was bash-cap): keep bash output within ONE size budget (bytes ~ tokens), whatever the line count.
// - <= BYTES: untouched (400 short lines of `seq` or a file list are cheap; a line count would misfire on them).
// - over: whole lines from the start (~1/4 of the budget: what ran, first errors of a build) and from the end (~3/4:
//   failures, summaries), plus a tagged note with the omitted line count and the path of the full output. A single
//   line longer than its share is cut inside the line (minified JSON, base64).
// - commands the model limited itself (| head / tail / wc) pass: it chose the amount. pi's own cap (last 2000 lines /
//   50 KB, full output in a temp file) stays the backstop; its file is reused when it exists.
// Env: BASH_CAP_BYTES (12288), BASH_CAP_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HT, LOG, disabled } from "../_lib/harness.ts";

const BYTES = Number(process.env.BASH_CAP_BYTES ?? 12288);
const HEAD_SHARE = 0.25;
const size = (s: string) => Buffer.byteLength(s);

/** Cut one line to about `budget` bytes, keeping its start (1/4) and end (3/4). */
function cutLine(line: string, budget: number): string {
  const keep = Math.max(budget - 40, 16), a = Math.floor(keep * HEAD_SHARE), b = keep - a;
  if (line.length <= a + b) return line;
  return `${line.slice(0, a)} …[${line.length - a - b} chars cut]… ${line.slice(-b)}`;
}

/** Whole lines from the start within `budget` bytes; a first line that alone is too long gets cut. */
function takeLines(lines: string[], budget: number, fromEnd: boolean): string[] {
  const out: string[] = [];
  let used = 0;
  for (let k = 0; k < lines.length; k++) {
    const line = lines[fromEnd ? lines.length - 1 - k : k];
    const cost = size(line) + 1;
    if (used + cost > budget) {
      if (out.length === 0) out.push(cutLine(line, budget));
      break;
    }
    out.push(line); used += cost;
  }
  return fromEnd ? out.reverse() : out;
}

export default function (pi: ExtensionAPI) {
  if (disabled("BASH_CAP")) return;
  pi.on("tool_result", async (event: any, ctx: any) => {
    if (event.toolName !== "bash") return;
    const cmd = String(event.input?.command ?? "");
    if (/\|\s*(head|tail|wc)\b/.test(cmd)) return; // the model already limited it
    const parts = Array.isArray(event.content) ? event.content : [];
    const text = parts.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
    if (size(text) <= BYTES) return;

    const lines = text.split("\n");
    let head: string[], tail: string[];
    if (lines.length === 1) { head = [cutLine(text, BYTES)]; tail = []; }
    else {
      head = takeLines(lines, Math.floor(BYTES * HEAD_SHARE), false);
      tail = takeLines(lines.slice(head.length), BYTES - Math.floor(BYTES * HEAD_SHARE), true);
    }

    // full output: pi's own file if it truncated, else a temp file named by content (never inside the repo; the
    // same output gives the same note, so loop-guard still sees an identical repeat)
    let full = event.details?.fullOutputPath as string | undefined;
    if (!full) {
      const dir = join(tmpdir(), "pi-bash-cap");
      await mkdir(dir, { recursive: true, mode: 0o700 });
      full = join(dir, `${createHash("sha1").update(text).digest("hex").slice(0, 16)}.log`);
      await writeFile(full, text, { mode: 0o600 });   // only the user can read saved outputs
    }
    // pi may already have kept only the last part (details.truncation): number lines like the real output
    const tr = event.details?.truncation;
    const cut = tr?.truncated && tr.totalLines && tr.outputLines;
    const total = cut ? tr.totalLines : lines.length;
    const first = cut ? tr.totalLines - tr.outputLines + 1 : 1;
    const omitted = lines.length - head.length - tail.length;
    const shown = lines.length === 1 ? "one long line, cut in the middle"
      : `lines ${first}-${first + head.length - 1} and the last ${tail.length} of ${total} lines (${omitted} omitted)`;
    const note = `${HT(ctx)} output capped at ~${Math.round(BYTES / 1024)} KB: ${shown}. Full output: ${full} - search it ` +
      `(rg -n 'error|fail' <file>, sed -n, tail) instead of re-running.`;
    LOG(pi, "bash-harness", "capped", { lines: total, bytes: size(text), omitted });
    const body = tail.length ? `${head.join("\n")}\n... [${omitted} lines omitted] ...\n${tail.join("\n")}` : head.join("\n");
    return { content: [{ type: "text", text: `${body}\n${note}` }] };
  });
}
