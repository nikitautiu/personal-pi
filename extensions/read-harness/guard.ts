// LOCAL COPY of pi-mono-context-guard@1.8.0 (MIT, emanuelcasco/pi-mono-extensions), source reviewed 2026-11-05.
// Local changes: readLimit 200 (env CONTEXT_GUARD_READ_LIMIT), cache cleared on session_tree (/tree, forks),
// large/generated-file guard (lockfiles, minified, source maps need an explicit offset). Env READ_GUARD_DISABLE=1 (alias CONTEXT_GUARD_DISABLE).
/**
 * context-guard — keep the LLM context window lean.
 *
 * Intercepts tool calls before they execute and applies three guards:
 *
 * 1. `read` without `limit`
 *    → auto-injects `limit: DEFAULT_READ_LIMIT` and notifies the user.
 *      The model can paginate with `offset` if it needs more.
 *
 * 2. `read` for a range already seen this session (mtime unchanged)
 *    → blocks the call and returns a stub:
 *      "File unchanged since last read — refer to the earlier result."
 *      (~20 tokens vs re-sending the full content). Evicted when
 *      multi-edit emits `context-guard:file-modified`.
 *
 *      Dedup tracks the set of line ranges already pulled into context per
 *      file, and blocks any read whose requested range is fully covered by
 *      them — not just byte-identical repeat calls.
 *
 * 3. `bash` using `rg` without any output-bounding operator
 *    → appends `| head -N` so grep dumps don't fill the context window.
 *
 * All guards are enabled by default.
 */

import { stat } from "node:fs/promises";
import * as nodePath from "node:path";
import { homedir } from "node:os";
import { resolve } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { CONTEXT_LOST, HT, LOG, normPath, disabled } from "../_lib/harness.ts";

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

const DEFAULTS = {
	readLimit: Number(process.env.CONTEXT_GUARD_READ_LIMIT ?? 200),
	rgHeadLimit: 60,
	readGuard: true,
	dedupGuard: true,
	rgGuard: true,
};

type Config = typeof DEFAULTS;

// ---------------------------------------------------------------------------
// Read dedup cache
// ---------------------------------------------------------------------------

/** A half-open line interval [start, end) — 1-indexed, end may be Infinity. */
type Range = { start: number; end: number };

/** What we remember about a past read. */
type ReadEntry = {
	/** mtime in milliseconds at the time of the read. */
	mtimeMs: number;
	/** Merged, sorted line ranges already present in the conversation. */
	ranges: Range[];
};

const FILE_UNCHANGED_STUB_PREFIX = "already in context above, unchanged since";

function unchangedStub(ranges: Range[], tag: string, path: string): string {
	return (
		`${tag} lines ${describe(ranges)} of ${path} are ${FILE_UNCHANGED_STUB_PREFIX} your read: use them. ` +
		"Repeat the call to force a re-read; for other parts, read with an offset outside those lines."
	);
}

// ---------------------------------------------------------------------------
// Range helpers — `read` uses 1-indexed `offset` and a line `limit`.
// ---------------------------------------------------------------------------

function toRange(offset: number | undefined, limit: number | undefined): Range {
	const start = offset != null && offset > 0 ? offset : 1;
	const end = limit != null && limit > 0 ? start + limit : Number.POSITIVE_INFINITY;
	return { start, end };
}

/** Insert `next` into `ranges`, merging any overlapping or adjacent intervals. */
function addRange(ranges: Range[], next: Range): Range[] {
	const merged: Range[] = [];
	let cur = { ...next };
	for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
		if (r.end < cur.start || r.start > cur.end) {
			merged.push(r);
			continue;
		}
		// Overlapping or touching — absorb into cur.
		cur = { start: Math.min(cur.start, r.start), end: Math.max(cur.end, r.end) };
	}
	merged.push(cur);
	return merged.sort((a, b) => a.start - b.start);
}

/** True when `probe` lies entirely inside a single already-known range. */
function covers(ranges: Range[], probe: Range): boolean {
	return ranges.some((r) => probe.start >= r.start && probe.end <= r.end);
}

function describe(ranges: Range[]): string {
	return ranges
		.map((r) =>
			r.end === Number.POSITIVE_INFINITY
				? `${r.start}-end`
				: `${r.start}-${r.end - 1}`,
		)
		.join(", ");
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Normalise a read path into a stable cache key.
 *
 * Both the `tool_call` and `tool_result` handlers MUST use this, resolving
 * against `ctx.cwd`. ~77% of reads use relative paths, so any divergence in
 * the base directory silently disables dedup.
 */
function cacheKey(cwd: string, rawPath: string): string {
	return normPath(cwd, rawPath);   // local: pi's rules (@ and ~), like the read tool itself
}

// Local 2026-11-05: only a single plain rg command (quoted args may contain anything). Appending "| head" to
// anything else broke heredocs (`... <<EOF ... rg ... EOF | head`), limited only the last of several commands, or
// hit "rg" inside a commit message.
function usesUnboundedRg(cmd: string): boolean {
	if (/\n|<</.test(cmd)) return false;
	const bare = cmd.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''");
	if (!/^\s*rg\s/.test(bare)) return false;
	if (/[;&|<>`]|\$\(/.test(bare)) return false;
	if (/\s(?:-l|--files-with-matches|-c|--count|--json|--files)\b/.test(bare)) return false;
	return true;
}

function appendHead(cmd: string, n: number): string {
	return `${cmd.trimEnd().replace(/;+$/, "").trimEnd()} | head -${n}`;
}

// ---------------------------------------------------------------------------
// Extension
// ---------------------------------------------------------------------------

export default function (pi: ExtensionAPI): void {
	if (disabled("READ_GUARD", "CONTEXT_GUARD")) return;
	const cfg: Config = { ...DEFAULTS };

	/** Session-scoped read cache: absolute path → last-seen read metadata. */
	const readCache = new Map<string, ReadEntry>();
	/** Local: reads refused once; the identical call goes through next time (the model may know better). */
	const refused = new Set<string>();
	const autoLimited = new Set<string>();   // read calls whose limit the harness set (B63 cue)

	// -------------------------------------------------------------------------
	// Cache invalidation — fired by multi-edit after every real file write
	// -------------------------------------------------------------------------
	pi.events.on("context-guard:file-modified", (data: unknown) => {
		const event = data as { path?: string };
		if (event.path) {
			readCache.delete(resolve(event.path));
		}
	});

	// -------------------------------------------------------------------------
	// Clear cache before compaction � file contents are lost but cache
	// entries would still block re-reads with "File unchanged since last read".
	// -------------------------------------------------------------------------
	pi.on("session_before_compact", async () => {
		readCache.clear();
	});

	// -------------------------------------------------------------------------
	// Cache clear � allows external extensions to invalidate the dedup cache.
	// Emitted via pi.events.emit("context-guard:clear-cache").
	// -------------------------------------------------------------------------
	pi.events.on("context-guard:clear-cache", () => {
		readCache.clear();
	});
	// Local: compaction-harness reports which read outputs were stubbed ({paths, cwd}) or "all" (compaction).
	pi.events.on(CONTEXT_LOST, (data: unknown) => {
		const d = data as { paths?: string[] | "all"; cwd?: string };
		if (d.paths === "all") readCache.clear();
		else for (const p of d.paths ?? []) readCache.delete(normPath(d.cwd ?? "", p));
	});

	// -------------------------------------------------------------------------
	// Reset cache on new session
	// -------------------------------------------------------------------------
	pi.on("session_start", async () => {
		readCache.clear();
	});
	pi.on("session_tree", async () => {
		readCache.clear();
	});

	// Local: large/generated files need an explicit offset (a 200-line page of a lockfile or one minified line is waste)
	// Known lock/generated files and build/dependency dirs, by name only (KISS; user 2026-11-05). Reading them needs
	// an explicit offset; grep always works.
	const GENERATED = new RegExp([
		/(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|pdm\.lock|Pipfile\.lock|composer\.lock|Gemfile\.lock|Podfile\.lock|Package\.resolved|go\.sum|flake\.lock|mix\.lock|pubspec\.lock|packages\.lock\.json|gradle\.lockfile)$/.source,
		/(\.min\.(js|mjs|css)|\.(js|css)\.map|\.map|\.bundle\.js|\.chunk\.js|_pb2(_grpc)?\.pyi?|\.pb\.(go|cc|h)|\.g\.dart|\.freezed\.dart|\.generated\.\w+|\.Designer\.cs)$/.source,
		/(^|\/)(node_modules|dist|build|\.next|\.nuxt|target|__pycache__|\.venv|venv|coverage)\//.source,
	].join("|"));
	pi.on("tool_call", async (event, ctx) => {
		if (!isToolCallEventType("read", event)) return;
		const p = String(event.input.path ?? "");
		const rel = nodePath.relative(ctx.cwd, nodePath.resolve(ctx.cwd, p.replace(/^~(?=\/|$)/, homedir())));   // project-relative: parent dirs named build/ etc. don't count
		if (GENERATED.test(rel) && event.input.offset === undefined) {
			LOG(pi, "read-harness", "generated-blocked", { path: rel });
			return { block: true, reason: `${HT(ctx)} ${p} is generated/lock data. Use grep (e.g. grep -n "name" ${p}) or read with an explicit offset.` };
		}
	});

	// -------------------------------------------------------------------------
	// Guard 1 + 2: read — limit injection + dedup
	// -------------------------------------------------------------------------
	pi.on("tool_call", async (event, ctx) => {
		if (!isToolCallEventType("read", event)) return;

		// Guard 1: inject limit if missing
		if (cfg.readGuard && event.input.limit === undefined) {
			event.input.limit = cfg.readLimit;
			autoLimited.add(event.toolCallId);
			LOG(pi, "read-harness", "auto-limit", { path: event.input.path });
			ctx.ui.notify(
				`[read-harness] read: auto-limit=${cfg.readLimit} (use offset to paginate)`,
				"info",
			);
		}

		// Guard 2: dedup — block if this range is already in context
		if (!cfg.dedupGuard) return;

		const rawPath = event.input.path;
		if (!rawPath) return;

		const absolutePath = cacheKey(ctx.cwd, rawPath);

		const entry = readCache.get(absolutePath);
		if (!entry) return;

		// Block when the requested range is already fully covered by a prior read.
		const probe = toRange(event.input.offset, event.input.limit);
		if (!covers(entry.ranges, probe)) return;

		// Check mtime — if the file changed on disk, let it through
		try {
			const { mtimeMs } = await stat(absolutePath);
			if (mtimeMs !== entry.mtimeMs) {
				readCache.delete(absolutePath);
				return;
			}
		} catch {
			// stat failed (file deleted, permission error, etc.) — let tool handle it
			readCache.delete(absolutePath);
			return;
		}

		// File is unchanged — block the call and return the stub, unless the identical read was refused before
		const rkey = `${absolutePath}|${event.input.offset ?? ""}|${event.input.limit ?? ""}`;
		if (refused.delete(rkey)) {
			LOG(pi, "read-harness", "reread-allowed", { path: rawPath });
			return;
		}
		refused.add(rkey);
		LOG(pi, "read-harness", "reread-blocked", { path: rawPath });
		ctx.ui.notify(`[read-harness] read dedup: ${rawPath} unchanged`, "info");
		return {
			block: true,
			reason: unchangedStub(entry.ranges, HT(ctx), rawPath),
		};
	});

	// -------------------------------------------------------------------------
	// Populate cache after a successful read
	// -------------------------------------------------------------------------
	// A read cut by the harness's limit: pi's trailer says "Use offset=N to continue", which invites paging through
	// the whole file. One tagged cue to search first (only when we set the limit, never for the model's own limit).
	pi.on("tool_result", async (event: any, ctx: any) => {
		if (event.toolName !== "read" || !autoLimited.delete(event.toolCallId) || event.isError) return;
		const text = (event.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
		if (!/Use offset=\d+ to continue/.test(text)) return;
		LOG(pi, "read-harness", "limit-cue", { path: event.input?.path });
		return { content: [...event.content, { type: "text", text: `${HT(ctx)} the ${cfg.readLimit}-line limit was set by the ` +
			`harness. To find something specific, rg -n it first instead of paging through the file.` }] };
	});

	pi.on("tool_result", async (event, ctx) => {
		if (!cfg.dedupGuard) return;
		if (event.toolName !== "read") return;
		if (event.isError) return;

		const rawPath = (event.input as { path?: string }).path;
		if (!rawPath) return;

		// Never dedup non-text reads (images, PDFs) — re-reading is the only way
		// to get them back and the stub would be a dead end.
		if (event.content.some((b) => b.type !== "text")) return;

		const resultText = event.content
			.filter((b): b is { type: "text"; text: string } => b.type === "text")
			.map((b) => b.text)
			.join("");

		// Skip stubs injected by us — don't overwrite the real entry
		if (resultText.includes(FILE_UNCHANGED_STUB_PREFIX)) return;

		// Must resolve against the same base as the tool_call handler, otherwise
		// relative paths key the cache differently on write vs lookup and dedup
		// never fires.
		const absolutePath = cacheKey(ctx.cwd, rawPath);

		// Local: the range pi actually returned. pi cuts at 2000 lines / 50 KB and says so in details.truncation
		// (and in a "[Showing lines a-b of N" note); a requested limit is not what the model saw.
		const tr = (event as any).details?.truncation;
		if (tr?.firstLineExceedsLimit) return;
		let justRead = toRange(
			(event.input as { offset?: number }).offset,
			(event.input as { limit?: number }).limit,
		);
		const shown = /\[Showing lines (\d+)-(\d+) of /.exec(resultText);
		if (tr?.truncated && tr.outputLines > 0) justRead = { start: justRead.start, end: justRead.start + tr.outputLines };
		else if (shown) justRead = { start: Number(shown[1]), end: Number(shown[2]) + 1 };

		try {
			const { mtimeMs } = await stat(absolutePath);
			const prev = readCache.get(absolutePath);
			// A changed file invalidates everything we knew about it.
			const base = prev && prev.mtimeMs === mtimeMs ? prev.ranges : [];
			readCache.set(absolutePath, {
				mtimeMs,
				ranges: addRange(base, justRead),
			});
		} catch {
			// best-effort only
		}
	});

	// Local 2026-11-05: tell the model when the appended head cut rg output short.
	const rgCut = new Set<string>();
	pi.on("tool_result", async (event: any, ctx: any) => {
		if (event.toolName !== "bash" || !rgCut.delete(event.toolCallId)) return;
		const parts = Array.isArray(event.content) ? event.content : [];
		const text = parts.filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
		if (text.split("\n").filter((l: string) => l.trim()).length < cfg.rgHeadLimit) return;
		return { content: [...parts, { type: "text", text: `${HT(ctx)} rg output limited to the first ${cfg.rgHeadLimit} lines (| head -${cfg.rgHeadLimit} was added). Narrow the pattern or path, or use rg -l / rg -c for an overview.` }] };
	});

	// -------------------------------------------------------------------------
	// Guard 3: bash — rg without head/tail/wc
	// -------------------------------------------------------------------------
	pi.on("tool_call", async (event, ctx) => {
		if (!cfg.rgGuard) return;
		if (!isToolCallEventType("bash", event)) return;

		const cmd = event.input.command ?? "";
		if (usesUnboundedRg(cmd)) {
			event.input.command = appendHead(cmd, cfg.rgHeadLimit);
			LOG(pi, "read-harness", "rg-head", {});
			rgCut.add(event.toolCallId);
			ctx.ui.notify(
				`[read-harness] bash: appended | head -${cfg.rgHeadLimit} to rg`,
				"info",
			);
		}
	});

}
