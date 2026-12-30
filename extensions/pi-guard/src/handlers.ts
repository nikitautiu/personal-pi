import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { type ParsedScript, parse as parseBash } from "unbash";
import {
	AUTO_STOP_CHOICES,
	autoActive,
	autoCall,
	autoDecide,
	autoStopChoice,
	hardStopBash,
	hardStopCall,
	judgedCommands,
} from "./auto.ts";
import { ApprovalDialog } from "./components/approval-dialog.ts";
import { extractAllCommandsFromAST } from "./extract.ts";
import {
	resolveBashAction,
	resolveExactAction,
	resolveGlobAction,
} from "./matching.ts";
import {
	type ApprovalPromptData,
	buildApprovalPromptData,
	buildBashApprovalChoices,
	buildCustomApprovalPromptData,
	buildFileApprovalPromptData,
} from "./prompt.ts";
import { getCommandArgs, getCommandName, isBareAssignment } from "./resolve.ts";
import type { Action, CommandRef, ToolCallInput } from "./types.ts";
import { expandWrapperCommands } from "./wrappers.ts";

// LOCAL PATCH 0002: approval scopes. Labels are [session, project, everywhere] (prompt.ts order).
type Scope = "session" | "project" | "user";
type SaveFn = (patterns: string[], scope: "project" | "user") => Promise<void>;
const SCOPE_TEXT: Record<Scope, string> = {
	session: "for this session",
	project: "always in this project",
	user: "always, everywhere",
};
function choiceScope(choice: string, labels: string[]): Scope {
	return choice === labels[0] ? "session" : choice === labels[1] ? "project" : "user";
}

// LOCAL PATCH 0006: PI_GUARD_NO_ASK=1 (background/spawned agents): "ask" is blocked like in non-interactive
// mode instead of opening a dialog nobody sees.
export function canAsk(ctx: ExtensionContext): boolean {
	return ctx.hasUI && process.env.PI_GUARD_NO_ASK !== "1" && process.env.PI_SUBAGENT_CHILD !== "1";
}

// LOCAL PATCH 0005: approval decisions go to the session log (set by index.ts; harness-log entries).
let decisionLog: (data: Record<string, unknown>) => void = () => {};
export function setDecisionLog(fn: (data: Record<string, unknown>) => void) {
	decisionLog = fn;
}

// Pi may execute tool calls concurrently, but the TUI can display only one guard dialog.
let approvalQueue = Promise.resolve();

async function withApprovalLock<T>(
	signal: AbortSignal | undefined,
	fn: () => Promise<T>,
): Promise<T | undefined> {
	const previous = approvalQueue;
	let release: (() => void) | undefined;
	approvalQueue = new Promise<void>((resolve) => {
		release = resolve;
	});

	await previous;
	try {
		if (signal?.aborted) return;
		return await fn();
	} finally {
		release?.();
	}
}

async function withBlockedUi<T>(
	pi: ExtensionAPI,
	label: string,
	ctx: ExtensionContext,
	fn: () => Promise<T>,
): Promise<T | undefined> {
	return withApprovalLock(ctx.signal, async () => {
		pi.events.emit("nudge", { body: label });
		pi.events.emit("herdr:blocked", { active: true, label });
		try {
			return await fn();
		} finally {
			pi.events.emit("herdr:blocked", { active: false });
		}
	});
}

function blockedByUserRejection() {
	return {
		block: true as const,
		reason: "[Blocked by pi-guard: User rejected this invocation]",
		terminate: true as const,
	};
}

async function showApprovalDialog(
	ctx: ExtensionContext,
	promptData: ApprovalPromptData,
	choices: string[],
): Promise<string | undefined> {
	const signal = ctx.signal;
	if (signal?.aborted) return undefined;

	return new Promise<string | undefined>((resolve, reject) => {
		let settled = false;
		let closeDialog: ((choice: string | undefined) => void) | undefined;
		const finish = (choice: string | undefined) => {
			if (settled) return;
			settled = true;
			signal?.removeEventListener("abort", abort);
			resolve(choice);
		};
		const abort = () => {
			try {
				closeDialog?.(undefined);
			} finally {
				finish(undefined);
			}
		};

		signal?.addEventListener("abort", abort, { once: true });
		if (signal?.aborted) {
			abort();
			return;
		}

		void ctx.ui
			.custom<string | undefined>((tui, theme, _keybindings, done) => {
				closeDialog = done;
				if (settled) {
					done(undefined);
					return {
						render: () => [],
						handleInput: () => undefined,
						invalidate: () => undefined,
					};
				}

				const dialog = new ApprovalDialog(theme, {
					data: promptData,
					choices,
					onChoice: (choice) => {
						done(choice);
						finish(choice);
					},
				});
				return {
					render: (width) => dialog.render(width),
					handleInput: (data) => {
						dialog.handleInput(data);
						tui.requestRender();
					},
					invalidate: () => dialog.invalidate(),
				};
			})
			.then(finish, (error: unknown) => {
				if (settled) return;
				settled = true;
				signal?.removeEventListener("abort", abort);
				reject(error);
			});
	}).then((choice) => {
		decisionLog({
			kind: "decision",
			choice: choice ?? "(cancelled)",
			title: promptData.title,
			what: promptData.commands
				.filter((c) => !c.allowed)
				.map((c) => c.text)
				.join(" | ")
				.slice(0, 300),
		});
		return choice;
	});
}

export async function handleInteractiveApproval(
	pi: ExtensionAPI,
	tool: string,
	input: ToolCallInput,
	ctx: ExtensionContext,
	sessionRules: Record<string, Record<string, Action>>,
	onSave?: (scope: "project" | "user") => Promise<void>,
): Promise<{ block: true; reason: string } | undefined> {
	return handleToolApproval(
		pi,
		tool,
		"ask",
		ctx,
		sessionRules,
		buildCustomApprovalPromptData(tool, input),
		onSave,
	);
}

export async function handleBashTool(
	pi: ExtensionAPI,
	tool: string,
	rawCmd: string,
	toolRules: Record<string, Action>,
	writeRules: Record<string, Action>,
	ctx: ExtensionContext,
	sessionRules: Record<string, Record<string, Action>>,
	onSaveBashRules?: SaveFn,
	onSaveWriteRules?: SaveFn,
): Promise<{ block: true; reason: string } | undefined> {
	let ast: ParsedScript | undefined;
	try {
		ast = parseBash(rawCmd);
		if (ast.errors?.length) {
			return handleBashParseFailure(pi, ctx);
		}
	} catch {
		return handleBashParseFailure(pi, ctx);
	}

	const { commands: allCommands, expandedWrappers } = expandWrapperCommands(
		extractAllCommandsFromAST(ast, rawCmd),
	);
	if (allCommands.length === 0) return;

	const unauthorizedCommands = findUnauthorizedCommands(allCommands, toolRules);
	const unauthorizedRedirects = findUnauthorizedRedirects(
		allCommands,
		writeRules,
		ctx.cwd,
	);
	const unauthorized = Array.from(
		new Set([...unauthorizedCommands, ...unauthorizedRedirects]),
	);
	// LOCAL PATCH 0012: in auto mode, allowed interpreters (python, node, make ...) are judged as well
	const judged = autoActive() ? judgedCommands(allCommands) : [];
	if (unauthorized.length === 0 && judged.length === 0) return;

	// LOCAL PATCH 0003: a command matching a "deny" rule is blocked, not offered for approval
	// (upstream only blocked denied redirects; denied commands still got the approval dialog).
	for (const cmd of unauthorizedCommands) {
		if (
			resolveBashAction(getCommandName(cmd), getCommandArgs(cmd), toolRules) ===
			"deny"
		) {
			return { block: true, reason: "[Blocked by pi-guard: Security policy]" };
		}
	}

	for (const cmd of unauthorizedRedirects) {
		if (hasDeniedRedirect(cmd, writeRules, ctx.cwd)) {
			return {
				block: true,
				reason: "[Blocked by pi-guard: Security policy]",
			};
		}
	}

	// LOCAL PATCH 0012: auto mode: the judge decides instead of the dialog (auto.ts). sudo & co, PI_GUARD_*
	// and .pi paths keep the dialog. No verdict -> as without auto mode. Escalation -> the dialog, with the reason.
	let notice: string | undefined;
	if (autoActive()) {
		const hard = hardStopBash(rawCmd, allCommands);
		if (hard) {
			decisionLog({ kind: "auto-hard", tool, hit: hard, what: rawCmd.slice(0, 300) });
		} else {
			const names = (cs: CommandRef[]) => Array.from(new Set(cs.map(getCommandName))).join(", ");
			const why = [
				unauthorizedCommands.length ? `no allow rule for: ${names(unauthorizedCommands)}` : "",
				unauthorizedRedirects.length
					? `writes to a path outside the allowed ones: ${getOutputRedirectTargets(unauthorizedRedirects).join(", ")}`
					: "",
				judged.length ? `runs code through: ${names(judged)}` : "",
			].filter(Boolean).join("; ");
			const d = await autoDecide(pi, ctx, why);
			if (d === "allow") return;
			if ("block" in d) return d;
			if ("stop" in d) {
				// LOCAL PATCH 0022: an auto-mode stop uses the classic approval dialog with the full command and
				// the auto-mode choices, so the user sees what they are allowing.
				const data = buildApprovalPromptData(
					allCommands,
					Array.from(new Set([...unauthorized, ...judged])),
					undefined,
					expandedWrappers,
				);
				data.title = "⚠️ Auto mode stopped";
				data.body = d.stop.reason;
				const choice = await withBlockedUi(pi, "Command approval", ctx, () =>
					showApprovalDialog(ctx, data, AUTO_STOP_CHOICES),
				);
				return autoStopChoice(ctx, choice, d.stop.reason, d.stop.ms);
			}
			notice = d.dialog;
		}
	}
	if (unauthorized.length === 0) return; // judged only, and nobody decided: the rules allow it

	if (!canAsk(ctx)) return handleNonInteractiveBash(unauthorized, toolRules);

	return handleInteractiveBash(
		pi,
		tool,
		allCommands,
		unauthorizedCommands,
		unauthorizedRedirects,
		toolRules,
		writeRules,
		expandedWrappers,
		ctx,
		sessionRules,
		onSaveBashRules,
		onSaveWriteRules,
		notice,
	);
}

async function handleBashParseFailure(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
): Promise<{ block: true; reason: string } | undefined> {
	// LOCAL PATCH 0012: auto mode never opens a dialog for this; the note tells the model to write it plainly
	if (!canAsk(ctx) || autoActive()) {
		return {
			block: true,
			reason: `[Blocked by pi-guard: Failed to parse command safely]`,
		};
	}

	const confirmed = await withBlockedUi(pi, "Unparseable command", ctx, () =>
		ctx.ui.confirm(
			"⚠️ Could Not Parse Command Safely",
			"\nAllow anyway?",
			ctx.signal ? { signal: ctx.signal } : undefined,
		),
	);

	decisionLog({ kind: "decision", choice: confirmed ? "Allow" : "Reject", title: "unparseable command" });
	if (!confirmed) {
		return blockedByUserRejection();
	}

	// Returning undefined means the user allowed the command and it should run.
}

export function findUnauthorizedRedirects(
	allCommands: CommandRef[],
	writeRules: Record<string, Action>,
	cwd: string,
): CommandRef[] {
	// LOCAL PATCH 0004: a target with $VAR / `..` can't be resolved here, and after cd/pushd a relative
	// target isn't relative to cwd any more: both always ask (upstream matched them as cwd-relative paths).
	const moved = allCommands.some((c) =>
		["cd", "pushd", "popd"].includes(getCommandName(c)),
	);
	const unresolvable = (t: string) =>
		/[$`]/.test(t) || (moved && !t.startsWith("/") && !t.startsWith("~"));
	return allCommands.filter((cmd) =>
		cmd.node.redirects.some(
			(redirect) =>
				isOutputRedirect(
					redirect.operator,
					redirect.target?.value ?? redirect.target?.text,
				) &&
				redirect.target &&
				(unresolvable(redirect.target.value ?? redirect.target.text) ||
					resolveGlobAction(
						redirect.target.value ?? redirect.target.text,
						writeRules,
						cwd,
					) !== "allow"),
		),
	);
}

export function hasDeniedRedirect(
	cmd: CommandRef,
	writeRules: Record<string, Action>,
	cwd: string,
): boolean {
	return cmd.node.redirects.some(
		(redirect) =>
			isOutputRedirect(
				redirect.operator,
				redirect.target?.value ?? redirect.target?.text,
			) &&
			redirect.target &&
			resolveGlobAction(
				redirect.target.value ?? redirect.target.text,
				writeRules,
				cwd,
			) === "deny",
	);
}

export function isOutputRedirect(
	operator: string,
	target: string | undefined,
): boolean {
	if ([">", ">>", ">|", "&>", "&>>"].includes(operator)) return true;
	if (operator !== ">&") return false;

	// >&N duplicates stdout to file descriptor N; >&- closes it.
	return target !== undefined && target !== "-" && !/^\d+$/.test(target);
}

function getOutputRedirectTargets(commands: CommandRef[]): string[] {
	return Array.from(
		new Set(
			commands.flatMap((cmd) =>
				cmd.node.redirects.flatMap((redirect) => {
					const target = redirect.target?.value ?? redirect.target?.text;
					return isOutputRedirect(redirect.operator, target) && target
						? [target]
						: [];
				}),
			),
		),
	);
}

function applyAllowRules(rules: Record<string, Action>, patterns: string[]) {
	for (const pattern of patterns) rules[pattern] = "allow";
}

function findUnauthorizedCommands(
	allCommands: CommandRef[],
	toolRules: Record<string, Action>,
): CommandRef[] {
	const unauthorized: CommandRef[] = [];
	for (const cmd of allCommands) {
		if (isBareAssignment(cmd)) continue;
		if (!cmd.node.name) continue; // LOCAL PATCH 0004: bare redirect: only its target is checked
		const name = getCommandName(cmd);
		const args = getCommandArgs(cmd);
		if (
			resolveBashAction(name, args, toolRules) !== "allow" ||
			hasRiskyPrefix(cmd)
		) {
			unauthorized.push(cmd);
		}
	}
	return unauthorized;
}

// LOCAL PATCH 0003: VAR=... before an allowed command can make it run other code
// (LD_PRELOAD=x ls, PATH=.:$PATH cat, GIT_EXTERNAL_DIFF='sh -c ..' git diff). Those always ask.
const RISKY_PREFIX =
	/^(LD_\w+|PATH|BASH_ENV|ENV|IFS|SHELLOPTS|BASHOPTS|PROMPT_COMMAND|GIT_\w+|PAGER|EDITOR|VISUAL|PYTHON\w*|NODE_OPTIONS|NODE_PATH|PERL\w*|RUBY\w*|LESSOPEN|LESSCLOSE)$/;
function hasRiskyPrefix(cmd: CommandRef): boolean {
	return (
		!!cmd.node.name &&
		cmd.node.prefix.some((a) => !!a.name && RISKY_PREFIX.test(a.name))
	);
}

function handleNonInteractiveBash(
	unauthorizedCommands: CommandRef[],
	toolRules: Record<string, Action>,
): { block: true; reason: string } | undefined {
	const firstCmd = unauthorizedCommands[0];
	if (!firstCmd) return;
	const name = getCommandName(firstCmd);
	const args = getCommandArgs(firstCmd);
	const action = resolveBashAction(name, args, toolRules);

	if (action === "deny") {
		return { block: true, reason: `[Blocked by pi-guard: Security policy]` };
	}
	return {
		block: true,
		reason: `[Blocked by pi-guard: No interactive session available]`,
	};
}

async function handleInteractiveBash(
	pi: ExtensionAPI,
	tool: string,
	allCommands: CommandRef[],
	unauthorizedCommands: CommandRef[],
	unauthorizedRedirects: CommandRef[],
	toolRules: Record<string, Action>,
	writeRules: Record<string, Action>,
	expandedWrappers: Set<CommandRef>,
	ctx: ExtensionContext,
	sessionRules: Record<string, Record<string, Action>>,
	onSaveBashRules?: SaveFn,
	onSaveWriteRules?: SaveFn,
	notice?: string,
): Promise<{ block: true; reason: string } | undefined> {
	return withBlockedUi(pi, "Command approval", ctx, () =>
		runApprovalLoop(
			allCommands,
			tool,
			unauthorizedCommands,
			unauthorizedRedirects,
			toolRules,
			writeRules,
			expandedWrappers,
			ctx,
			sessionRules,
			onSaveBashRules,
			onSaveWriteRules,
			notice,
		),
	);
}

/**
 * Keep asking until all command and redirect permissions are resolved, or the
 * user explicitly allows this invocation once.
 */
async function runApprovalLoop(
	allCommands: CommandRef[],
	tool: string,
	unauthorizedCommands: CommandRef[],
	unauthorizedRedirects: CommandRef[],
	toolRules: Record<string, Action>,
	writeRules: Record<string, Action>,
	expandedWrappers: Set<CommandRef>,
	ctx: ExtensionContext,
	sessionRules: Record<string, Record<string, Action>>,
	onSaveBashRules?: SaveFn,
	onSaveWriteRules?: SaveFn,
	notice?: string,
): Promise<{ block: true; reason: string } | undefined> {
	while (true) {
		unauthorizedCommands = findUnauthorizedCommands(allCommands, toolRules);
		unauthorizedRedirects = findUnauthorizedRedirects(
			allCommands,
			writeRules,
			ctx.cwd,
		);
		if (
			unauthorizedCommands.length === 0 &&
			unauthorizedRedirects.length === 0
		) {
			return;
		}
		const unauthorized = Array.from(
			new Set([...unauthorizedCommands, ...unauthorizedRedirects]),
		);
		const commandNames = Array.from(
			new Set(unauthorizedCommands.map(getCommandName)),
		);
		const writeTargets = getOutputRedirectTargets(unauthorizedRedirects);
		const choices = buildBashApprovalChoices(commandNames, writeTargets);
		const commandLabels = commandNames.length > 0 ? choices.slice(1, 4) : [];
		const writeStart = 1 + commandLabels.length;
		const writeLabels = writeTargets.length
			? choices.slice(writeStart, writeStart + 3)
			: [];
		const promptData = buildApprovalPromptData(
			allCommands,
			unauthorized,
			undefined,
			expandedWrappers,
		);
		if (notice) promptData.title = `${promptData.title} — ${notice}`; // LOCAL PATCH 0012
		const choice = await showApprovalDialog(ctx, promptData, choices);

		if (
			await handleCommandChoice(
				choice,
				commandLabels,
				unauthorizedCommands,
				ctx,
				tool,
				toolRules,
				sessionRules,
				onSaveBashRules,
			)
		) {
			continue;
		}
		if (
			await handleWriteChoice(
				choice,
				writeLabels,
				writeTargets,
				ctx,
				writeRules,
				sessionRules,
				onSaveWriteRules,
			)
		) {
			continue;
		}
		if (choice !== "Allow") return blockedByUserRejection();
		return;
	}
}

async function handleCommandChoice(
	choice: string | undefined,
	labels: string[],
	commands: CommandRef[],
	ctx: ExtensionContext,
	tool: string,
	toolRules: Record<string, Action>,
	sessionRules: Record<string, Record<string, Action>>,
	onSave?: SaveFn,
): Promise<boolean> {
	if (labels.length === 0 || choice === undefined || !labels.includes(choice)) {
		return false;
	}
	const scope = choiceScope(choice, labels);
	const patterns = await openCommandEditor(
		commands,
		ctx,
		`Edit commands to allow ${SCOPE_TEXT[scope]} (one per line)`,
	);
	if (patterns === undefined) return true;
	applyAllowRules(toolRules, patterns);
	if (scope === "session") {
		sessionRules[tool] = sessionRules[tool] ?? {};
		applyAllowRules(sessionRules[tool], patterns);
	} else if (onSave) {
		await onSave(patterns, scope);
	}
	return true;
}

async function handleWriteChoice(
	choice: string | undefined,
	labels: string[],
	targets: string[],
	ctx: ExtensionContext,
	writeRules: Record<string, Action>,
	sessionRules: Record<string, Record<string, Action>>,
	onSave?: SaveFn,
): Promise<boolean> {
	if (labels.length === 0 || choice === undefined || !labels.includes(choice)) {
		return false;
	}
	const scope = choiceScope(choice, labels);
	const patterns = await openWriteEditor(
		targets,
		ctx,
		`Edit writes to allow ${SCOPE_TEXT[scope]} (one per line)`,
	);
	if (patterns === undefined) return true;
	applyAllowRules(writeRules, patterns);
	if (scope === "session") {
		sessionRules.write = sessionRules.write ?? {};
		applyAllowRules(sessionRules.write, patterns);
	} else if (onSave) {
		await onSave(patterns, scope);
	}
	return true;
}

async function openCommandEditor(
	unauthorizedCommands: CommandRef[],
	ctx: ExtensionContext,
	title: string,
): Promise<string[] | undefined> {
	const prefillLines = Array.from(
		new Set(
			unauthorizedCommands.map((cmd) => {
				const name = getCommandName(cmd);
				const args = getCommandArgs(cmd);
				return args.length > 0 ? `${name} ${args.join(" ")}` : name;
			}),
		),
	).join("\n");

	const result = await ctx.ui.editor(title, prefillLines);

	if (result === undefined) return undefined;

	return parseEditorLines(result);
}

async function openWriteEditor(
	targets: string[],
	ctx: ExtensionContext,
	title: string,
): Promise<string[] | undefined> {
	const result = await ctx.ui.editor(title, targets.join("\n"));
	return result === undefined ? undefined : parseEditorLines(result);
}

function parseEditorLines(result: string): string[] {
	return Array.from(
		new Set(
			result
				.split("\n")
				.map((line) => line.trim())
				.filter((line) => line.length > 0),
		),
	);
}

async function handleToolApproval(
	pi: ExtensionAPI,
	tool: string,
	action: Action | undefined,
	ctx: ExtensionContext,
	sessionRules: Record<string, Record<string, Action>>,
	promptData: ApprovalPromptData,
	onSave?: (scope: "project" | "user") => Promise<void>,
): Promise<{ block: true; reason: string } | undefined> {
	if (action === "allow") return;
	if (action === "deny") {
		return { block: true, reason: "[Blocked by pi-guard: Security policy]" };
	}
	// LOCAL PATCH 0012: auto mode (see handleBashTool); writes into a .pi directory keep the dialog
	// LOCAL PATCH 0019: spawn keys (helper launches) are always the user's call, never auto-judged.
	if (autoActive() && !tool.startsWith("spawn:")) {
		const hard = hardStopCall(ctx.cwd);
		if (hard) {
			decisionLog({ kind: "auto-hard", tool, hit: hard, what: String(autoCall()?.input.path ?? "").slice(0, 300) });
		} else {
			const d = await autoDecide(pi, ctx, `${tool} needs approval${promptData.body ? `: ${promptData.body.replace(/\s+/g, " ").slice(0, 200)}` : ""}`);
			if (d === "allow") return;
			if ("block" in d) return d;
			if ("stop" in d) {
				const data = {
					...promptData,
					title: "⚠️ Auto mode stopped",
					body: [promptData.body, d.stop.reason].filter(Boolean).join("\n"),
				};
				const choice = await withBlockedUi(pi, `${tool} approval`, ctx, () =>
					showApprovalDialog(ctx, data, AUTO_STOP_CHOICES),
				);
				return autoStopChoice(ctx, choice, d.stop.reason, d.stop.ms);
			}
			if (d.dialog) promptData = { ...promptData, title: `${promptData.title} — ${d.dialog}` };
		}
	}
	if (!canAsk(ctx)) {
		return {
			block: true,
			reason: "[Blocked by pi-guard: No interactive session available]",
		};
	}
	const temporaryAllowLabel = `Temporarily allow ${tool} (this session only)`;
	const projectAllowLabel = `Always allow ${tool} in this project`;
	const permanentAllowLabel = `Permanently allow ${tool} everywhere (save to settings.json)`;
	const choices = ["Allow", temporaryAllowLabel];
	if (onSave) choices.push(projectAllowLabel, permanentAllowLabel);
	choices.push("Reject");
	const choice = await withBlockedUi(pi, `${tool} approval`, ctx, () =>
		showApprovalDialog(ctx, promptData, choices),
	);
	if (choice === temporaryAllowLabel) {
		sessionRules[tool] = { ...sessionRules[tool], "*": "allow" };
		return;
	}
	if (choice === projectAllowLabel && onSave) {
		await onSave("project");
		return;
	}
	if (choice === permanentAllowLabel && onSave) {
		await onSave("user");
		return;
	}
	if (choice !== "Allow") {
		return blockedByUserRejection();
	}
}

export async function handleGlobTool(
	pi: ExtensionAPI,
	tool: string,
	path: string,
	toolRules: Record<string, Action>,
	ctx: ExtensionContext,
	sessionRules: Record<string, Record<string, Action>>,
): Promise<{ block: true; reason: string } | undefined> {
	return handleToolApproval(
		pi,
		tool,
		resolveGlobAction(path, toolRules, ctx.cwd),
		ctx,
		sessionRules,
		buildFileApprovalPromptData(tool, path),
	);
}

export async function handleExactTool(
	pi: ExtensionAPI,
	tool: string,
	value: string,
	toolRules: Record<string, Action>,
	ctx: ExtensionContext,
	sessionRules: Record<string, Record<string, Action>>,
	input: ToolCallInput,
): Promise<{ block: true; reason: string } | undefined> {
	return handleToolApproval(
		pi,
		tool,
		resolveExactAction(value, toolRules),
		ctx,
		sessionRules,
		buildCustomApprovalPromptData(tool, input),
	);
}
