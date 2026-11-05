// bash-cap: keep bash output small. Head + tail of long output, hint to narrow, full output saved to a file.
// Env: BASH_CAP_HEAD (40), BASH_CAP_TAIL (110), BASH_CAP_BYTES (12288), BASH_CAP_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HT, LOG } from "../_lib/harness.ts";

const HEAD = Number(process.env.BASH_CAP_HEAD ?? 40);
const TAIL = Number(process.env.BASH_CAP_TAIL ?? 110);
const BYTES = Number(process.env.BASH_CAP_BYTES ?? 12288);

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
    // full output: pi's own file if it truncated, else a temp file named by content (never inside the repo; the
    // same output gives the same note, so loop-guard still sees an identical repeat)
    let full = event.details?.fullOutputPath as string | undefined;
    if (!full) {
      const dir = join(tmpdir(), "pi-bash-cap");
      await mkdir(dir, { recursive: true });
      full = join(dir, `${createHash("sha1").update(text).digest("hex").slice(0, 16)}.log`);
      await writeFile(full, text);
    }
    // pi may already have kept only the last part (details.truncation): number lines like the real output
    const tr = event.details?.truncation;
    const cut = tr?.truncated && tr.totalLines && tr.outputLines;
    const total = cut ? tr.totalLines : lines.length;
    const first = cut ? tr.totalLines - tr.outputLines + 1 : 1;
    const omitted = total - head.length - tail.length;
    const shown = first === 1 ? `first ${head.length}` : `lines ${first}-${first + head.length - 1}`;
    const note = `${HT(ctx)} output capped: ${shown} and the last ${tail.length} of ${total} lines ` +
      `(${omitted} omitted). Full output: ${full} - narrow with grep/sed -n/tail instead of re-running.`;
    LOG(pi, "bash-cap", "capped", { lines: lines.length, omitted });
    return { content: [{ type: "text", text: `${head.join("\n")}\n... [${omitted} lines omitted] ...\n${tail.join("\n")}\n${note}` }] };
  });
}
