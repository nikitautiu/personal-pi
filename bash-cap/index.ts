// bash-cap: keep bash output small. Head + tail of long output, hint to narrow, full output saved to a file.
// Env: BASH_CAP_HEAD (40), BASH_CAP_TAIL (110), BASH_CAP_BYTES (12288), BASH_CAP_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const HEAD = Number(process.env.BASH_CAP_HEAD ?? 40);
const TAIL = Number(process.env.BASH_CAP_TAIL ?? 110);
const BYTES = Number(process.env.BASH_CAP_BYTES ?? 12288);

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
  if (process.env.BASH_CAP_DISABLE === "1") return;
  pi.on("tool_result", async (event: any, ctx: any) => {
    if (event.toolName !== "bash") return;
    const cmd = String(event.input?.command ?? "");
    if (/\|\s*(head|tail|wc)\b/.test(cmd)) return; // the model already limited it
    const parts = Array.isArray(event.content) ? event.content : [];
    const text = parts.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
    const lines = text.split("\n");
    if (lines.length <= HEAD + TAIL && Buffer.byteLength(text) <= BYTES) return;
    let head = lines.slice(0, HEAD), tail = lines.slice(-TAIL);
    // byte cap: shrink the tail first, keep at least 20 lines of it
    while (Buffer.byteLength(head.join("\n") + tail.join("\n")) > BYTES && tail.length > 20) tail = tail.slice(1);
    while (Buffer.byteLength(head.join("\n") + tail.join("\n")) > BYTES && head.length > 5) head = head.slice(0, -1);
    let full = event.details?.fullOutputPath as string | undefined;
    if (!full) {
      const dir = join(ctx.cwd, ".agent", "tmp");
      await mkdir(dir, { recursive: true });
      full = join(dir, `bash-${event.toolCallId}.log`);
      await writeFile(full, text);
    }
    const omitted = lines.length - head.length - tail.length;
    const note = `${HT(ctx)} output capped: first ${head.length} + last ${tail.length} of ${lines.length} lines ` +
      `(${omitted} omitted). Full output: ${full} - narrow with grep/sed -n/tail instead of re-running.`;
    LOG(pi, "bash-cap", "capped", { lines: lines.length, omitted });
    return { content: [{ type: "text", text: `${head.join("\n")}\n... [${omitted} lines omitted] ...\n${tail.join("\n")}\n${note}` }] };
  });
}
