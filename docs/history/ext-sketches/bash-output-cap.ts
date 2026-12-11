// SKETCH, not installed, untested (2026-11-05). pi 1.5.0 tool_result hook (docs/extensions.md "tool_result").
// Caps bash output sent to the model at the last 150 lines / 12 KB (pi's own cap is 2000 lines / 50 KB ~ 10K tokens).
// Full output goes to .agent/tmp/ so the model can grep it. Skipped when the command already limits output.
// If adopted, drop the "Pipe noisy commands through | tail" rule line.
import { truncateTail, formatSize, isBashToolResult, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const MAX_LINES = Number(process.env.BASH_CAP_LINES ?? 150);
const MAX_BYTES = Number(process.env.BASH_CAP_BYTES ?? 12 * 1024);

export default function (pi: ExtensionAPI) {
  pi.on("tool_result", async (event, ctx) => {
    if (!isBashToolResult(event)) return;
    const cmd = String((event.input as { command?: string }).command ?? "");
    if (/\|\s*(head|tail|wc|grep -c)\b/.test(cmd)) return;            // already limited by the model
    const text = event.content.filter((c) => c.type === "text").map((c) => (c as { text: string }).text).join("\n");
    const t = truncateTail(text, { maxLines: MAX_LINES, maxBytes: MAX_BYTES });
    if (!t.truncated) return;
    const dir = join(ctx.cwd, ".agent", "tmp");
    await mkdir(dir, { recursive: true });
    const file = join(dir, `bash-${event.toolCallId}.log`);
    await writeFile(file, text);
    const note = `[output capped: last ${t.outputLines} of ${t.totalLines} lines ` +
      `(${formatSize(t.outputBytes)} of ${formatSize(t.totalBytes)}). Full output: ${file} - grep it, don't cat it]\n`;
    return { content: [{ type: "text", text: note + t.content }] };
  });
}
