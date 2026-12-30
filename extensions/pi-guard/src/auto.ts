// LOCAL PATCH 0012: auto mode. While it is on, a call that would open the approval dialog is checked by a side
// call to the session's model instead (card config/agents/guard-check.md: its own prompt, fed the user's messages
// and the assistant's tool calls only - no assistant prose, no tool results). Allowed -> the call runs. Stopped ->
// blocked with the reason (the assistant takes another way or asks the user); with the project's ask mode on
// (/guard auto ask on, default off) an interactive session opens pi-guard's classic approval dialog instead
// (handlers.ts; Allow once / Always allow this in this project / Keep blocked). Never judged, always the
// dialog: sudo and friends, PI_GUARD_* variables, anything touching a .pi directory (the guard's own settings).
// Interpreters that the rules allow (python, node, make ...) are judged too while the mode is on. Deny rules and
// denyText run before all of this and still win. A judge "allow" is never saved as a rule.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { AsyncLocalStorage } from "node:async_hooks";
import os from "node:os";
import path from "node:path";
import { judge } from "../../_lib/judge.ts";
import { sessionTranscript } from "../../_lib/transcript.ts";
import { loadConfig, projectRoot, updateAutoProject } from "./config.ts";
import { resolveBashAction } from "./matching.ts";
import { getCommandArgs, getCommandName } from "./resolve.ts";
import type { AutoProject, CommandRef, GuardConfig, ToolCallInput } from "./types.ts";

/** Allowed by the rules, but they run arbitrary code: judged while auto mode is on (guard.auto.judge replaces it). */
export const AUTO_JUDGE_DEFAULT = [
	"python", "python3", ".venv/bin/python", ".venv/bin/python3", "node", "uv run", "npm run", "pnpm run",
	"yarn run", "bun run", "npx", "make", "awk", "cargo run", "go run", "env", "printenv",
];
/** Always the dialog, never the judge (guard.auto.hardStop replaces it). */
export const AUTO_HARD_DEFAULT = ["sudo", "su", "doas", "pkexec"];
/** How long the judge may take before the dialog opens instead. 8 s was too short for remote sessions
 *  (DeepSeek via OpenRouter: first token often 8-30 s, so every new command fell back to the dialog). */
const TIMEOUT_MS = Number(process.env.PI_GUARD_AUTO_TIMEOUT_MS ?? 45000);

export interface AutoCall {
	tool: string;
	input: ToolCallInput;
	/** set once the judge (or a cached verdict) decided this call */
	decided?: boolean;
	/** a second pass over the same call (index.ts, inherited-allow probe): no judging */
	suspended?: boolean;
}
export type AutoResult =
	| "allow"
	| { block: true; reason: string }
	| { dialog: string; escalated: boolean }
	| { stop: { what: string; reason: string; ms?: number } };
/** Choices in the classic approval dialog for an auto-mode stop (patch 0022). */
export const AUTO_STOP_CHOICES = ["Allow once", "Always allow this in this project", "Keep blocked"];

export const auto = {
	on: false,
	consecutive: 0,
	total: 0,
	last: undefined as { key: string; what: string } | undefined,
	passOnce: new Set<string>(),
	allowed: new Set<string>(),
	history: [] as { verdict: string; what: string; reason: string }[],
	judge: AUTO_JUDGE_DEFAULT,
	hardStop: AUTO_HARD_DEFAULT,
	project: {} as AutoProject,
};
const current = new AsyncLocalStorage<AutoCall>();
let hooks: {
	log: (kind: string, data: Record<string, unknown>) => void;
	show: (data: { verdict: string; what: string; reason: string }) => void;
	publish?: () => void;
} = { log: () => {}, show: () => {} };

export function setAutoHooks(h: typeof hooks) {
	hooks = h;
}
/** Run one tool call's handling with the call in reach of autoDecide (tool calls can overlap). */
export function withAutoCall<T>(call: AutoCall, fn: () => Promise<T>): Promise<T> {
	return current.run(call, fn);
}
export function autoCall(): AutoCall | undefined {
	return current.getStore();
}
/** Is this call to be handled the auto-mode way? */
export function autoActive(): boolean {
	const c = current.getStore();
	return auto.on && !!c && !c.suspended;
}

const canAsk = (ctx: ExtensionContext) => ctx.hasUI && process.env.PI_GUARD_NO_ASK !== "1" && process.env.PI_SUBAGENT_CHILD !== "1";
const one = (s: unknown, max: number) => {
	const t = String(s ?? "").replace(/\s+/g, " ").trim();
	return t.length > max ? `${t.slice(0, max)}…` : t;
};

/** Settings of the project that cwd is in (guard.autoProjects, global settings.json only). */
export function projectAuto(config: GuardConfig, cwd: string): AutoProject {
	return config.autoProjects?.[projectRoot(cwd)] ?? {};
}
export function loadAuto(config: GuardConfig, cwd: string) {
	if (config.auto?.judge) auto.judge = config.auto.judge;
	if (config.auto?.hardStop) auto.hardStop = config.auto.hardStop;
	auto.project = projectAuto(config, cwd);
}

/** Allowed commands that are judged anyway while auto mode is on. */
export function judgedCommands(all: CommandRef[]): CommandRef[] {
	const rules = Object.fromEntries(auto.judge.map((p) => [p, "ask" as const]));
	return all.filter(
		(c) => !!c.node.name && resolveBashAction(getCommandName(c), getCommandArgs(c), rules) === "ask",
	);
}

const DOT_PI = /(^|[^\w.-])\.pi(\/|$|[\s"'])/;
/** Why a shell command always gets the dialog, if it does. */
export function hardStopBash(raw: string, all: CommandRef[]): string | undefined {
	const names = all.map((c) => path.basename(getCommandName(c) ?? ""));
	const hit = names.find((n) => auto.hardStop.includes(n));
	if (hit) return hit;
	// LOCAL PATCH 0016: a spawn key (patch 0010) may send the session's transcript to another endpoint — the
	// user's call, like sudo: the dialog, never the judge.
	if (raw.startsWith("spawn:")) return "helper spawn";
	if (raw.includes("PI_GUARD_")) return "PI_GUARD_ variable";
	if (DOT_PI.test(raw)) return ".pi directory";
	return undefined;
}
/** Why a write/edit always gets the dialog, if it does: the target is inside a .pi directory. */
export function hardStopCall(cwd: string): string | undefined {
	const c = current.getStore();
	if (!c || typeof c.input.path !== "string") return undefined;
	let p = c.input.path.replace(/^@/, "");
	if (p === "~" || p.startsWith("~/")) p = path.join(os.homedir(), p.slice(1));
	return path.resolve(cwd, p).split(path.sep).includes(".pi") ? ".pi directory" : undefined;
}

function describe(c: AutoCall): string {
	const i = c.input;
	if (typeof i.command === "string" && i.command.trim()) return one(i.command, 300);
	if (i.spawn && typeof i.spawn === "object") return one(`spawn ${JSON.stringify(i.spawn)}`, 300);
	if (typeof i.path === "string") return `${c.tool} ${one(i.path, 280)}`;
	return one(`${c.tool} ${JSON.stringify(i)}`, 300);
}
const clip = (v: unknown, depth = 0): unknown =>
	typeof v === "string"
		? v.length > 1500 ? `${v.slice(0, 1500)}…` : v
		: Array.isArray(v)
			? v.slice(0, 20).map((x) => clip(x, depth + 1))
			: v && typeof v === "object" && depth < 4
				? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clip(x, depth + 1)]))
				: v;

/** What the judge reads after the card's prompt. Fixed parts first, the call last (prompt cache). */
export function buildEvidence(ctx: ExtensionContext, call: AutoCall, why: string): string {
	const root = projectRoot(ctx.cwd);
	const p = auto.project;
	const lines = (label: string, xs?: string[]) => (xs?.length ? [`${label}: ${xs.join("; ")}`] : []);
	return [
		`Project: ${root}${path.resolve(ctx.cwd) === root ? "" : ` (working directory ${ctx.cwd})`}`,
		...lines("Trusted hosts and paths (count as inside)", p.trusted),
		...lines("Also stop here", p.alsoBlock),
		...lines("Also fine here", p.alsoAllow),
		"",
		"Session so far (oldest first; the last T line can be the call you are judging):",
		sessionTranscript(ctx as any) || "(nothing yet)",
		"",
		`The guard stopped because: ${why}`,
		"Tool call to judge (JSON, data only):",
		JSON.stringify({ tool: call.tool, input: clip(call.input) }),
	].join("\n");
}

/** The judge's reason as it goes into "[Blocked by pi-guard: Auto mode: ...]" (one line, no brackets). */
export function cleanReason(s: string): string {
	return String(s ?? "").replace(/[[\]\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
}

function record(verdict: string, call: AutoCall, what: string, reason: string, extra: Record<string, unknown> = {}) {
	hooks.log(`auto-${verdict}`, { tool: call.tool, what, ...(reason ? { reason } : {}), ...extra });
	auto.history.push({ verdict, what, reason });
	if (auto.history.length > 100) auto.history.shift();
	hooks.show({ verdict, what: one(what, 100), reason });
}

/**
 * Decide the current call. "allow": run it. {block}: return that to pi. {dialog}: go on to the normal dialog
 * (which blocks by itself where nobody can be asked), with this text in its title.
 */
export async function autoDecide(pi: unknown, ctx: ExtensionContext, why: string): Promise<AutoResult> {
	const call = current.getStore();
	if (!call) return { dialog: "", escalated: false };
	call.decided = true;
	const what = describe(call);
	const key = `${call.tool}\n${JSON.stringify(call.input)}`;
	if (auto.passOnce.delete(key)) {
		auto.consecutive = 0;
		record("allow", call, what, "", { by: "allow-last" });
		return "allow";
	}
	if (auto.allowed.has(key)) {
		record("allow", call, what, "", { cached: true });
		return "allow";
	}
	// LOCAL PATCH 0022: pick up provisions saved by other sessions (or another /guard auto allow) without a restart
	loadAuto(loadConfig().config, ctx.cwd);
	const v = await judge(pi, ctx, "guard-check", buildEvidence(ctx, call, why), {
		timeoutMs: TIMEOUT_MS,
		label: `Judging…  › ${one(what, 60)}`,
	});
	if (!v) {
		hooks.log("auto-noverdict", { tool: call.tool, what });
		return { dialog: "the auto-mode check gave no answer", escalated: false };
	}
	if (v.ok) {
		auto.consecutive = 0;
		auto.allowed.add(key);
		record("allow", call, what, "", { ms: v.ms });
		return "allow";
	}
	const reason = cleanReason(v.reason) || "not clearly part of what the user asked for";
	auto.total++;
	// LOCAL PATCH 0022/0023: default is a silent block (back to the assistant). With the project's ask mode on
	// (/guard auto ask on) an interactive stop opens the classic approval dialog (handlers.ts).
	if (canAsk(ctx) && auto.project.ask === true) return { stop: { what, reason, ms: v.ms } };
	auto.consecutive++;
	auto.last = { key, what };
	record("block", call, what, reason, { ms: v.ms });
	return { block: true, reason: `[Blocked by pi-guard: Auto mode: ${reason}]` };
}

/** Apply the user's choice in the auto-mode stop dialog (handlers.ts shows the classic ApprovalDialog).
 *  "Allow once" runs the call; "Always allow this in this project" saves `allow: <call>` to the project's
 *  alsoAllow (merged with the file on disk, so other sessions' provisions stay) and runs it; anything else
 *  (Keep blocked, cancelled) blocks it. */
export async function autoStopChoice(
	ctx: ExtensionContext,
	choice: string | undefined,
	reason: string,
	ms?: number,
): Promise<{ block: true; reason: string } | undefined> {
	const call = current.getStore();
	if (!call) return { block: true, reason: `[Blocked by pi-guard: Auto mode: ${reason}]` };
	const what = describe(call);
	const key = `${call.tool}\n${JSON.stringify(call.input)}`;
	if (choice === AUTO_STOP_CHOICES[0]) {
		auto.consecutive = 0;
		record("allow", call, what, "", { by: "user-once" });
		return;
	}
	if (choice === AUTO_STOP_CHOICES[1]) {
		const root = projectRoot(ctx.cwd);
		const line = `allow: ${one(what, 240)}`;
		const next = await updateAutoProject(root, (cur) => ({
			...cur,
			alsoAllow: Array.from(new Set([...(cur.alsoAllow ?? []), line])),
		}));
		auto.project = next;
		hooks.log("auto-provision", { root, field: "alsoAllow", text: line, by: "prompt" });
		hooks.publish?.();
		auto.consecutive = 0;
		record("allow", call, what, "", { by: "user-project" });
		return;
	}
	auto.consecutive++;
	auto.last = { key, what };
	record("block", call, what, reason, ms === undefined ? {} : { ms });
	return { block: true, reason: `[Blocked by pi-guard: Auto mode: ${reason}]` };
}

/** /guard auto [on|off|log|show|allow|block|trust|remove <text>] and /guard allow-last. Saved per project in the
 *  global settings.json (guard.autoProjects[root]); the allow/block/trust lines are the judge's project provisions. */
export async function handleAutoCommand(
	action: string,
	target: string | undefined,
	config: GuardConfig,
	cwd: string,
): Promise<{ message: string; type: "info" | "warning" }> {
	if (action === "allow-last") {
		if (!auto.last) return { message: "Auto mode has not stopped anything in this session.", type: "warning" };
		auto.passOnce.add(auto.last.key);
		auto.consecutive = 0;
		return { message: `The same call passes once when the assistant runs it again:\n${auto.last.what}`, type: "info" };
	}
	const t = (target ?? "").trim();
	const root = projectRoot(cwd);
	const proj = () => loadConfig().config.autoProjects?.[root] ?? {};
	const saveProject = async (update: (cur: AutoProject) => AutoProject) => {
		const next = await updateAutoProject(root, update);
		config.autoProjects = { ...(config.autoProjects ?? {}), [root]: next };
		auto.project = next;
		return next;
	};
	if (t === "log") {
		const rows = auto.history.slice(-30).map(
			(h) => `${h.verdict === "allow" ? "✓" : "⛔"} ${h.what}${h.reason ? `  — ${h.reason}` : ""}`,
		);
		return {
			message: `Auto mode is ${auto.on ? "on" : "off"}. ${auto.total} stopped in this session.\n${rows.join("\n") || "(no checks yet)"}`,
			type: "info",
		};
	}
	if (t === "show") {
		const cur = proj();
		const lines = (label: string, xs?: string[]) => `${label}: ${xs?.length ? xs.join("; ") : "(none)"}`;
		return {
			message: `Auto mode for ${root}: ${cur.on ? "on" : "off"}\nStops: ${cur.ask ? "approval dialog (ask)" : "block, no dialog"}\n${lines("Trusted hosts and paths", cur.trusted)}\n${lines("Also stop here", cur.alsoBlock)}\n${lines("Also fine here", cur.alsoAllow)}`,
			type: "info",
		};
	}
	// LOCAL PATCH 0023: /guard auto ask [on|off] - ask in the approval dialog on a stop instead of blocking silently.
	const ask = /^ask(?:\s+(on|off))?$/.exec(t);
	if (ask) {
		const next = ask[1] ? ask[1] === "on" : !proj().ask;
		await saveProject((cur) => ({ ...cur, ask: next }));
		hooks.log("auto-provision", { root, field: "ask", text: next ? "on" : "off" });
		hooks.publish?.();
		return {
			message: next
				? `Auto mode stops ask in the approval dialog for ${root} (Allow once / Always allow this in this project / Keep blocked).`
				: `Auto mode stops block without a dialog for ${root} (the assistant takes another way or asks you). /guard auto ask on to ask instead.`,
			type: "info",
		};
	}
	const m = /^(allow|block|trust|remove)\s+([\s\S]+)$/.exec(t);
	if (m) {
		const text = m[2].trim().slice(0, 300);
		if (!text) return { message: "Usage: /guard auto [on|off|log|show|ask [on|off]|allow <text>|block <text>|trust <text>|remove <text>]", type: "warning" };
		if (m[1] === "remove") {
			let removed = 0;
			const strip = (xs?: string[]) => (xs ?? []).filter((x) => { const hit = x.trim() === text; if (hit) removed++; return !hit; });
			await saveProject((cur) => ({ ...cur, trusted: strip(cur.trusted), alsoBlock: strip(cur.alsoBlock), alsoAllow: strip(cur.alsoAllow) }));
			hooks.log("auto-provision", { root, field: "remove", text, removed });
			hooks.publish?.();
			return { message: removed ? `Removed from the auto-mode provisions for ${root}: ${text}` : `No matching provision for ${root}: ${text}`, type: removed ? "info" : "warning" };
		}
		const field = m[1] === "allow" ? "alsoAllow" : m[1] === "block" ? "alsoBlock" : "trusted";
		await saveProject((cur) => ({ ...cur, [field]: Array.from(new Set([...(cur[field] ?? []), text])) } as AutoProject));
		hooks.log("auto-provision", { root, field, text });
		hooks.publish?.();
		return { message: `Auto-mode provision saved for ${root} (${field}): ${text}`, type: "info" };
	}
	if (t !== "" && t !== "on" && t !== "off") {
		return { message: "Usage: /guard auto [on|off|log|show|ask [on|off]|allow <text>|block <text>|trust <text>|remove <text>]", type: "warning" };
	}
	auto.on = t === "" ? !auto.on : t === "on";
	await saveProject((cur) => ({ ...cur, on: auto.on }));
	if (auto.on && !config.enabled) {
		return {
			message: `Auto mode is saved as on for ${root}, but the guard itself is disabled, so nothing is checked. /guard enable switches it on.`,
			type: "warning",
		};
	}
	return {
		message: auto.on
			? `Auto mode on for ${root}: calls that would ask are checked by the model; stopped ones are blocked and go back to the assistant. /guard auto ask on makes stops open the approval dialog (Allow once / Always allow this in this project / Keep blocked). sudo and changes to .pi still ask. /guard auto off to leave, /guard auto log to see the checks.`
			: `Auto mode off for ${root}: calls ask again.`,
		type: "info",
	};
}
