import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Text } from "@earendil-works/pi-tui";
import { auto, autoActive, loadAuto, projectAuto, setAutoHooks, withAutoCall, type AutoCall } from "./auto.ts";
import type { GuardContext } from "./commands.ts";
import { handleGuardCommand, parseGuardArgs } from "./commands.ts";
import {
	buildEffectiveRules,
	loadConfig,
	loadProjectConfig,
	projectRoot,
	saveConfig,
	savedProjectRules,
} from "./config.ts";
import {
	handleBashTool,
	handleExactTool,
	handleGlobTool,
	handleInteractiveApproval,
	canAsk,
	setDecisionLog,
} from "./handlers.ts";
import type {
	Action,
	Matchers,
	Rules,
	ToolCallInput,
	ToolRules,
} from "./types.ts";
// LOCAL PATCH 0016: the preset table (config/agents/models.json, through ../_lib) tells which helper start would
// run on a second endpoint. Binds this copy of pi-guard to this repo (the tarball build would not resolve it).
import { agentModels, agentsByName, canonicalPreset, helperPreset, presetOf, remotePresets, splitAgent } from "../../_lib/agents.ts";

// LOCAL PATCH 0015/0017/0020: a hosted model behind OpenRouter, Featherless or OpenCode Go, decided by endpoint/provider
const isRemoteModel = (m: any): boolean =>
	String(m?.provider ?? "") === "openrouter" || String(m?.baseUrl ?? "").includes("openrouter.ai") ||
	String(m?.baseUrl ?? "").startsWith("https://api.featherless.ai/") ||
	String(m?.provider ?? "") === "opencode-go" || String(m?.baseUrl ?? "").includes("opencode.ai");

const block = (reason: string): { block: true; reason: string } => ({
	block: true,
	reason: `[Blocked by pi-guard: ${reason}]`,
});

export { parseGuardArgs };

/** LOCAL PATCH 0009: tools whose input is a search query, not a path or command (pi-web-access). */
const DENYTEXT_EXEMPT = new Set(["web_search", "get_search_content", "source_check"]);

/** LOCAL PATCH 0002: where an "always allow" goes. */
export type SaveScope = "project" | "user";

function getEffectiveRulesForEvent(
	userRules: Rules,
	projectRules: Rules[],
	envRules: Rules | undefined,
	context: GuardContext,
): Rules {
	const profiles = context.config.profiles ?? {};
	const profileRules = context.activeProfile
		? profiles[context.activeProfile]
		: undefined;
	return buildEffectiveRules(
		userRules,
		projectRules,
		envRules,
		profileRules,
		context.sessionRules,
	);
}

// LOCAL PATCH 0019: pi-subagents launches (`subagent` tool with agent + task) are checked as pi-guard rule
// actions keyed `spawn:<agent>` (or `spawn:<agent>.<preset>` when the helper would run on a remote model other
// than the parent session's): default allow for worker/scout/answer, ask for general (guard-config.json), and a
// remote switch always asks unless that exact key was allowed. The dialog offers Allow / this session / project /
// everywhere, like every other pi-guard action.
function requestedRemotePreset(input: any, cfg: any): string {
	const m = input?.model ?? input?.options?.model;
	if (typeof m !== "string" || !m) return "";
	if (cfg.models?.[m]) return canonicalPreset(m, cfg);
	for (const [name, p] of Object.entries(cfg.models ?? {}) as [string, any][]) {
		if (p?.location !== "remote" || p?.aliasOf) continue;
		if (m === `${p.provider}/${p.model}` || m === `${name}/${p.model}` || m.startsWith(`${name}/`)) return name;
	}
	return "";
}

async function handleSubagentLaunch(
	pi: ExtensionAPI,
	input: any,
	effectiveRules: Rules,
	ctx: ExtensionContext,
	context: GuardContext,
): Promise<{ block: true; reason: string } | undefined> {
	const cfg = agentModels();
	const agent = splitAgent(String(input.agent ?? "default")).name.replace(/[^A-Za-z0-9._-]/g, "_") || "default";
	const parent = presetOf(ctx.model, cfg);
	const parentRemote = remotePresets(cfg).includes(parent) ? parent : "";
	const type = agentsByName().get(agent);
	const requested = requestedRemotePreset(input, cfg);
	const helper = type ? helperPreset(type, requested, parentRemote, cfg) : (requested || "");
	const remoteSwitch = !!helper && canonicalPreset(helper, cfg) !== canonicalPreset(parentRemote, cfg);
	const baseKey = `spawn:${agent}`;
	const key = remoteSwitch ? `${baseKey}.${canonicalPreset(helper, cfg)}` : baseKey;
	let action: Action = "ask";
	if (typeof effectiveRules === "string") {
		action = effectiveRules === "deny" ? "deny" : remoteSwitch ? "ask" : effectiveRules;
	} else if (effectiveRules && typeof effectiveRules === "object") {
		const rule = remoteSwitch ? (effectiveRules as any)[key] : ((effectiveRules as any)[key] ?? (effectiveRules as any)["*"]);
		if (typeof rule === "string") action = rule;
		else if (rule && typeof rule === "object") action = (rule as any)["*"] ?? "ask";
		else action = "ask";
	}
	const onSave = (scope: SaveScope) => saveToolRule(key, context, scope, ctx.cwd);
	return applyToolAction(pi, key, input, action, ctx, context.sessionRules, onSave);
}

async function handleToolCall(
	pi: ExtensionAPI,
	tool: string,
	input: ToolCallInput,
	effectiveRules: Rules,
	ctx: ExtensionContext,
	context: GuardContext,
): Promise<{ block: true; reason: string } | undefined> {
	// LOCAL PATCH 0001: a top-level "*" entry is the rule for tools without their own entry
	// (the README documents it; upstream 1.6.0 ignored it, so every unlisted tool asked).
	const toolRules =
		typeof effectiveRules === "object"
			? (effectiveRules[tool] ?? effectiveRules["*"])
			: effectiveRules;

	let action: Action = "ask";
	if (typeof toolRules !== "object") {
		action = toolRules ?? "ask";
	} else {
		return handleMatchedTool(
			pi,
			tool,
			input,
			toolRules,
			effectiveRules,
			ctx,
			context,
		);
	}

	const onSave = (scope: SaveScope) =>
		saveToolRule(tool, context, scope, ctx.cwd);
	return applyToolAction(
		pi,
		tool,
		input,
		action,
		ctx,
		context.sessionRules,
		onSave,
	);
}

async function handleMatchedTool(
	pi: ExtensionAPI,
	tool: string,
	input: ToolCallInput,
	toolRules: Record<string, Action>,
	effectiveRules: Rules,
	ctx: ExtensionContext,
	context: GuardContext,
): Promise<{ block: true; reason: string } | undefined> {
	const matchers: Matchers | undefined = context.config.matchers;
	const matcher = matchers?.[tool];
	if (!matcher) {
		const action = toolRules["*"] ?? "ask";
		const onSave = (scope: SaveScope) =>
			saveToolRule(tool, context, scope, ctx.cwd);
		return applyToolAction(
			pi,
			tool,
			input,
			action,
			ctx,
			context.sessionRules,
			onSave,
		);
	}

	let value = input[matcher.param];
	// LOCAL PATCH 0010: a structured interactive_shell spawn ({spawn: {agent, mode}}) has no command, so it passed
	// unchecked. It is checked as the word "spawn:<agent>" instead (rules like "spawn:general": "ask"; no agent = "spawn:default", the configured default agent), with the normal
	// dialog and session/project approvals.
	if (tool === "interactive_shell" && (typeof value !== "string" || value.trim() === "") && input.spawn && typeof input.spawn === "object") {
		const agent = String((input.spawn as { agent?: unknown }).agent ?? "default").replace(/[^A-Za-z0-9._-]/g, "_") || "default";
		value = `spawn:${agent}`;
	}
	if (typeof value !== "string" || value.trim() === "") return;
	// LOCAL PATCH 0016 (was 0015): a helper on a remote model sends the session's transcript to a second endpoint.
	// From a remote session, a helper is skipped only when it would run locally or on the same OpenRouter model the
	// session already talks to: the effective preset comes from the card and the start key (helperPreset, the rule
	// agents-harness and tools/pi-agent apply). A different remote preset falls through to the spawn:<...> ask
	// (patch 0010), never judged by auto mode (handlers.ts keeps spawn keys on the dialog). A local session still
	// asks for every remote preset; an unknown card, key or session model asks too (conservative).
	if (tool === "interactive_shell" && isRemoteModel(ctx.model) && /^spawn:/.test(String(value))) {
		const cfg = agentModels();
		const parent = presetOf(ctx.model, cfg);
		if (remotePresets(cfg).includes(parent)) {
			const { name, preset } = splitAgent(String(value).slice("spawn:".length));
			const type = agentsByName().get(name);
			if (type) {
				const helper = helperPreset(type, preset, parent, cfg);
				const idOf = (p: string) => cfg.models?.[p]?.model ?? p;   // an aliasOf preset is the same endpoint
				if (helper === "" || idOf(helper) === idOf(parent)) return;
			}
		}
	}

	switch (matcher.type) {
		case "bash": {
			const writeRules =
				effectiveRules && typeof effectiveRules === "object"
					? effectiveRules.write
					: undefined;
			const resolvedWriteRules =
				typeof writeRules === "object"
					? writeRules
					: { "*": writeRules ?? "ask" };
			return handleBashTool(
				pi,
				tool,
				value,
				toolRules,
				resolvedWriteRules,
				ctx,
				context.sessionRules,
				(patterns, scope) =>
					saveBashRules(tool, patterns, context, scope, ctx.cwd),
				(patterns, scope) => saveWriteRules(patterns, context, scope, ctx.cwd),
			);
		}
		case "glob":
			return handleGlobTool(
				pi,
				tool,
				value,
				toolRules,
				ctx,
				context.sessionRules,
			);
		case "exact":
			return handleExactTool(
				pi,
				tool,
				value,
				toolRules,
				ctx,
				context.sessionRules,
				input,
			);
	}
}

// LOCAL PATCH 0002: saves go to guard.rules ("everywhere", upstream) or guard.projects[<project root>]
// ("in this project"; kept in the global settings.json, so a repo can't ship its own approvals).
async function saveRules(
	context: GuardContext,
	scope: SaveScope,
	cwd: string,
	update: (rules: Record<string, ToolRules>) => void,
) {
	// LOCAL PATCH 0022: read the file again before saving, so rules and provisions saved by other sessions are
	// kept instead of being overwritten with this session's startup copy.
	const fresh = loadConfig().config;
	if (scope === "project") {
		const root = projectRoot(cwd);
		const projects = { ...(fresh.projects ?? {}) };
		const cur = projects[root];
		const rules: Record<string, ToolRules> =
			cur && typeof cur === "object" ? { ...cur } : {};
		update(rules);
		projects[root] = rules;
		fresh.projects = projects;
	} else {
		const cur = fresh.rules;
		const rules: Record<string, ToolRules> =
			typeof cur === "string" ? {} : { ...cur };
		update(rules);
		fresh.rules = rules;
	}
	await saveConfig(fresh);
	Object.assign(context.config, fresh);
}

async function saveToolRule(
	tool: string,
	context: GuardContext,
	scope: SaveScope,
	cwd: string,
) {
	await saveRules(context, scope, cwd, (rules) => {
		rules[tool] = "allow";
	});
}

async function saveBashRules(
	tool: string,
	patterns: string[],
	context: GuardContext,
	scope: SaveScope,
	cwd: string,
) {
	await saveRules(context, scope, cwd, (rules) => {
		const toolRules: Record<string, Action> =
			rules[tool] && typeof rules[tool] === "object"
				? { ...(rules[tool] as Record<string, Action>) }
				: {};
		for (const pattern of patterns) toolRules[pattern] = "allow";
		rules[tool] = toolRules;
	});
}

async function saveWriteRules(
	patterns: string[],
	context: GuardContext,
	scope: SaveScope,
	cwd: string,
) {
	await saveRules(context, scope, cwd, (rules) => {
		const writeRules: Record<string, Action> =
			rules.write && typeof rules.write === "object"
				? { ...(rules.write as Record<string, Action>) }
				: scope === "user"
					? { "*": "ask" }
					: {};
		for (const pattern of patterns) writeRules[pattern] = "allow";
		rules.write = writeRules;
	});
}

async function applyToolAction(
	pi: ExtensionAPI,
	tool: string,
	input: ToolCallInput,
	action: Action,
	ctx: ExtensionContext,
	sessionRules: Record<string, Record<string, Action>>,
	onSave?: (scope: SaveScope) => Promise<void>,
): Promise<{ block: true; reason: string } | undefined> {
	if (action === "allow") return;
	if (action === "deny") return block("Security policy");
	// LOCAL PATCH 0012: in auto mode the check comes first (handleToolApproval), also where nobody can be asked
	if (!canAsk(ctx) && !autoActive()) return block("No interactive session available");
	return handleInteractiveApproval(pi, tool, input, ctx, sessionRules, onSave);
}

export default function (pi: ExtensionAPI) {
	// Load all static config once at startup
	// LOCAL PATCH 0005: decisions and blocks -> session entries (customType harness-log, ext pi-guard), read
	// by ~/models/bench/sessionstats.py. pi.appendEntry is saved in the session file, never sent to the model.
	const LOG = (kind: string, data: Record<string, unknown>) => {
		try {
			pi.appendEntry("harness-log", {
				ext: "pi-guard",
				...data,
				kind,
				at: new Date().toISOString(),
			});
		} catch {}
	};
	setDecisionLog((d) => LOG(String(d.kind ?? "decision"), d));

	// LOCAL PATCH 0012: auto mode (auto.ts). Each check leaves one line in the transcript for the user
	// ("✓ auto ..." / "⛔ auto: blocked ..."): a custom entry with a renderer, which the model never sees.
	setAutoHooks({
		log: LOG,
		show: (d) => {
			try {
				pi.appendEntry("pi-guard-auto", d);
			} catch {}
		},
		publish: () => publishAuto(),
	});
	try {
		(pi as any).registerEntryRenderer?.("pi-guard-auto", (entry: any, _o: unknown, theme: any) => {
			const d = (entry?.data ?? {}) as { verdict?: string; what?: string; reason?: string };
			return d.verdict === "allow"
				? new Text(theme.fg("dim", `✓ auto  ${d.what ?? ""}`), 1, 0)
				: new Text(theme.fg("warning", `⛔ auto: blocked ${d.what ?? ""}${d.reason ? ` — ${d.reason}` : ""}`), 1, 0);
		});
	} catch {}

	const loaded = loadConfig();
	const envRules: Rules | undefined = loaded.envRules;
	if (loaded.warning) console.warn(`[pi-guard] ${loaded.warning}`);

	// LOCAL PATCH 0002: project rules per call, for the session's cwd. The repo's own .pi/settings.json
	// counts only when pi trusts the project (pi's trust prompt); upstream read it unconditionally at
	// startup. Approvals saved "in this project" (global settings.json) apply after it.
	const repoRules = new Map<string, Rules | undefined>();
	const projectLayers = (ctx: ExtensionContext): Rules[] => {
		const layers = savedProjectRules(context.config, ctx.cwd);
		let trusted = false;
		try {
			trusted = ctx.isProjectTrusted();
		} catch {}
		if (!trusted) return layers;
		if (!repoRules.has(ctx.cwd)) {
			const r = loadProjectConfig(ctx.cwd);
			if (r?.warning) console.warn(`[pi-guard] ${r.warning}`);
			repoRules.set(ctx.cwd, r?.config.rules);
		}
		const repo = repoRules.get(ctx.cwd);
		return repo === undefined ? layers : [repo, ...layers];
	};

	// LOCAL PATCH 0011: spawned children inherit the parent's session approvals. The parent (it can ask) writes
	// context.sessionRules to $XDG_RUNTIME_DIR/pi-guard/<session>.json (mode 600) whenever they change and exports
	// PI_GUARD_INHERIT=<that file>, so every process it spawns inherits the path. A child (PI_GUARD_NO_ASK=1) reads
	// the file before each call as its session layer, so approvals made after the spawn count too. Global denies
	// still win (applyUserDenies). A call allowed only thanks to an inherited rule is logged (inherited-allow).
	// LOCAL PATCH 0018: pi-subagents children (PI_SUBAGENT_CHILD=1) are spawned helpers too: treat them like
	// PI_GUARD_NO_ASK children (no dialogs, inherit session approvals, skip remote_model input approval).
	const isChild = process.env.PI_GUARD_NO_ASK === "1" || process.env.PI_SUBAGENT_CHILD === "1";
	let written = "{}";
	const publishSessionRules = (force = false) => {
		const file = process.env.PI_GUARD_INHERIT;
		if (isChild || !file) return;
		const json = JSON.stringify(context.sessionRules);
		if (!force && json === written) return;
		try {
			fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
			fs.writeFileSync(file, json, { mode: 0o600 });
			written = json;
		} catch (e) {
			console.warn(`[pi-guard] could not write ${file}: ${e}`);
		}
	};
	// LOCAL PATCH 0012: the auto-mode state travels the same way, in <session>.auto.json next to the rules file,
	// so a spawned child judges instead of blocking while its parent is in auto mode.
	const autoFile = () => process.env.PI_GUARD_INHERIT?.replace(/\.json$/, ".auto.json");
	let autoWritten = "";
	const publishAuto = () => {
		const file = autoFile();
		if (isChild || !file) return;
		const json = JSON.stringify({ on: auto.on, project: auto.project });
		if (json === autoWritten) return;
		try {
			fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
			fs.writeFileSync(file, json, { mode: 0o600 });
			autoWritten = json;
		} catch (e) {
			console.warn(`[pi-guard] could not write ${file}: ${e}`);
		}
	};
	const readAutoInherited = () => {
		const file = autoFile();
		if (!isChild || !file) return;
		try {
			const r = JSON.parse(fs.readFileSync(file, "utf8"));
			auto.on = r?.on === true;
			auto.project = r?.project && typeof r.project === "object" ? r.project : {};
		} catch {
			auto.on = false;
		}
	};
	const showAuto = (ctx: ExtensionContext) => {
		publishAuto();
		if (!ctx.hasUI) return;
		try {
			// with the guard disabled nothing is checked: say so instead of showing the mode
			const text = context.config.enabled ? "guard: auto" : "guard: off";
			ctx.ui.setStatus("pi-guard-auto", auto.on ? (ctx.ui.theme?.fg?.("warning", text) ?? text) : undefined);
		} catch {}
	};

	const readInherited = (): Record<string, Record<string, Action>> => {
		const file = process.env.PI_GUARD_INHERIT;
		if (!isChild || !file) return {};
		try {
			const r = JSON.parse(fs.readFileSync(file, "utf8"));
			return r && typeof r === "object" && !Array.isArray(r) ? r : {};
		} catch {
			return {};
		}
	};

	const inheritedProfile =
		process.env.PI_GUARD_PROFILE &&
		process.env.PI_GUARD_PROFILE in (loaded.config.profiles ?? {})
			? process.env.PI_GUARD_PROFILE
			: undefined;
	const context: GuardContext = {
		config: loaded.config,
		activeProfile: inheritedProfile,
		sessionRules: {},
		setActiveProfile: (profile) => {
			if (profile) {
				process.env.PI_GUARD_PROFILE = profile;
			} else {
				delete process.env.PI_GUARD_PROFILE;
			}
		},
	};

	// Register shortcut commands
	const shortcuts = context.config.shortcuts ?? {};
	for (const [shortcut, subcommand] of Object.entries(shortcuts)) {
		if (!subcommand) continue;
		pi.registerCommand(shortcut, {
			description: `pi-guard shortcut: ${subcommand}`,
			handler: async (_args, ctx) => {
				const { action, target } = parseGuardArgs(subcommand);
				const result = await handleGuardCommand(
					action,
					target,
					context,
					ctx.cwd,
					ctx.isProjectTrusted(),
				);
				ctx.ui.notify(result.message, result.type);
				showAuto(ctx);
			},
		});
	}

	// Settings Management Command
	pi.registerCommand("guard", {
		description: "Manage pi-guard security settings",
		handler: async (args, ctx) => {
			const { action, target } = parseGuardArgs(args);
			const result = await handleGuardCommand(
				action,
				target,
				context,
				ctx.cwd,
				ctx.isProjectTrusted(),
			);
			ctx.ui.notify(result.message, result.type);
			showAuto(ctx);
		},
	});

	// LOCAL PATCH 0009: in a background agent (PI_GUARD_NO_ASK=1, e.g. a /spawn child) "!cmd" typed into its
	// prompt (by the parent via interactive_shell input) would run unchecked: refuse it.
	pi.on("user_bash", () => {
		if (process.env.PI_GUARD_NO_ASK !== "1") return;
		LOG("block", { tool: "user_bash", reason: "background agent" });
		return {
			result: {
				output: "[pi-guard] shell commands typed into a background agent are disabled (PI_GUARD_NO_ASK).",
				exitCode: 1,
				cancelled: false,
				truncated: false,
			},
		};
	});

	// Clear stale blocked indicators when reopening a session after an interrupted prompt.
	pi.on("session_start", (_event, ctx) => {
		pi.events.emit("herdr:blocked", { active: false });
		// LOCAL PATCH 0012: a session starts in the state saved for its project
		loadAuto(context.config, ctx.cwd);
		if (!isChild) auto.on = projectAuto(context.config, ctx.cwd).on === true;
		if (isChild) return;
		const id = String((ctx as any)?.sessionManager?.getSessionId?.() ?? process.pid);
		const dir = path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), "pi-guard");
		process.env.PI_GUARD_INHERIT = path.join(dir, `${id.replace(/[^\w.-]/g, "_")}.json`);
		publishSessionRules(true);
		showAuto(ctx);
	});

	// LOCAL PATCH 0015: a prompt to a remote model sends this session's prompts, files and images off the PC.
	// Before the run starts (input can stop it: nothing is sent), it is checked as the pseudo-tool "remote_model"
	// whose rule defaults to ask whatever "*" says; the dialog has pi-guard's scopes (once, this session, always in
	// this project, everywhere). Never decided by auto mode (data leaving is the user's call); not in spawned
	// children (their start was approved, or their parent is remote already). No UI (pi -p) and no rule: stopped.
	pi.on("input", async (_event: any, ctx) => {
		if (!context.config.enabled || isChild || !isRemoteModel(ctx.model)) return;
		const rules = getEffectiveRulesForEvent(context.config.rules, projectLayers(ctx), envRules, context);
		const r = typeof rules === "object" ? (rules as Record<string, any>).remote_model : rules;
		const action: Action = typeof r === "string" ? (r as Action)
			: r && typeof r === "object" && typeof r["*"] === "string" ? (r["*"] as Action) : "ask";
		const input = { model: String((ctx.model as any)?.id ?? ""), project: projectRoot(ctx.cwd) };
		const res = await applyToolAction(pi, "remote_model", input, action, ctx, context.sessionRules,
			(scope: SaveScope) => saveToolRule("remote_model", context, scope, ctx.cwd));
		publishSessionRules();
		if (!res?.block) return;
		LOG("block", { tool: "remote_model", reason: res.reason, what: input.model });
		const msg = `pi-guard: remote model ${input.model} is not approved for ${input.project}, so nothing was sent. ` +
			"Approve it in an interactive session, or switch to a local model (/model).";
		if (ctx.hasUI) ctx.ui.notify(msg, "warning");
		else process.stderr.write(`${msg}\n`);
		return { action: "handled" as const };
	});

	// The core interception hook
	pi.on("tool_call", async (event, ctx) => {
		if (!context.config.enabled) return;

		// LOCAL PATCH 0003: protected text (secret file names/dirs) anywhere in the call is refused, whatever
		// the command (cat, python -c, rg, interactive_shell ...). write/edit: only the path counts, so
		// editing a script that mentions such a file still works.
		const deny = context.config.denyText ?? [];
		// LOCAL PATCH 0009: search queries aren't file access ("how to set up ~/.ssh/config" is fine)
		if (deny.length > 0 && !DENYTEXT_EXEMPT.has(event.toolName)) {
			const inp = event.input as ToolCallInput;
			const hay =
				event.toolName === "write" || event.toolName === "edit"
					? String(inp.path ?? "")
					: JSON.stringify(inp ?? {});
			const hit = deny.find((t) => t && hay.includes(t));
			if (hit) {
				LOG("block", { tool: event.toolName, reason: "Protected path", hit });
				return block("Protected path");
			}
		}

		if (isChild) context.sessionRules = readInherited();
		if (isChild) readAutoInherited();
		const effectiveRules = getEffectiveRulesForEvent(
			context.config.rules,
			projectLayers(ctx),
			envRules,
			context,
		);

		// LOCAL PATCH 0019: subagent launches are guard actions with session/project/global scopes.
		if (event.toolName === "subagent" && (event.input as any)?.agent && (event.input as any)?.task && !(event.input as any)?.action) {
			const result = await handleSubagentLaunch(pi, event.input, effectiveRules, ctx, context);
			publishSessionRules();
			if (result?.block) {
				const inp = event.input as ToolCallInput;
				LOG("block", { tool: "subagent", reason: result.reason, what: String(inp.agent ?? "").slice(0, 300) });
			}
			return result;
		}
		// LOCAL PATCH 0012: the call is in reach of the auto-mode check while it is handled
		const call: AutoCall = { tool: event.toolName, input: event.input as ToolCallInput };
		const result = await withAutoCall(call, () =>
			handleToolCall(
				pi,
				event.toolName,
				event.input as ToolCallInput,
				effectiveRules,
				ctx,
				context,
			),
		);
		publishSessionRules();
		if (isChild && !result?.block && !call.decided && Object.keys(context.sessionRules).length > 0) {
			const own = { ...context, sessionRules: {} };
			const without = await withAutoCall({ ...call, suspended: true }, () => handleToolCall(
				pi,
				event.toolName,
				event.input as ToolCallInput,
				getEffectiveRulesForEvent(context.config.rules, projectLayers(ctx), envRules, own),
				ctx,
				own,
			));
			if (without?.block) {
				const inp = event.input as ToolCallInput;
				LOG("inherited-allow", { tool: event.toolName, what: String(inp.command ?? inp.path ?? "").slice(0, 300) });
			}
		}
		if (result?.block) {
			const inp = event.input as ToolCallInput;
			LOG("block", {
				tool: event.toolName,
				reason: result.reason,
				what: String(inp.command ?? inp.path ?? "").slice(0, 300),
			});
		}
		return result;
	});
}
