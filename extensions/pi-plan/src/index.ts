import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureAgentDir, HT, LOG } from "../../_lib/harness.ts";
import { selectPlanNextActionWithInlineNote } from "./plan-action-ui";
import {
	extractTodoItems,
	isSafeReadOnlyCommand,
	markCompletedSteps,
	normalizeArg,
	tickPlanMarkers,
	type TodoItem,
} from "./utils";

const STATUS_KEY = "pi-plan";
const TODO_WIDGET_KEY = "pi-plan-todos";

const PLAN_TOOL_CANDIDATES = [
	"read",
	"bash",
	"grep",
	"find",
	"ls",
	"lsp",
	"ast_search",
	"web_search",
	"fetch_content",
	"get_search_content",
	"zoom_image",
] as const;

const WRITE_LIKE_TOOLS = new Set(["edit", "write", "ast_rewrite"]);

// LOCAL PATCH 3 (2026-11-08): ONE constant system-prompt text for every mode. Plan mode used to append its own
// text and narrow the tool list (setActiveTools), so entering, approving and leaving it each changed the prompt
// prefix -> full re-read of the conversation on the local GPU (measured 58K + 66K + 88K tokens for one round trip).
// Now the mode is announced by tagged messages ("plan mode on" / "plan mode off") and enforced in tool_call.
const PLAN_SYSTEM_TEXT = `
## Plan mode (/plan): OFF unless a "plan mode on" note says otherwise
Normal mode: do tasks directly; don't add a plan or approval step unless the user asks for planning.
The user can switch on a read-only plan mode with /plan. It is on only after a harness note "plan mode on" in the
conversation, and ends with "plan mode off" or the user's approval of the plan. While it is on:
- Only inspect, analyse and plan: edits, writes and mutating commands are blocked (don't retry or work around it).
- Gather context first: read the relevant files, symbols, config and tests (official docs when external behaviour
  matters). No evidence-free planning.
- List uncertainties and assumptions; if one blocks the plan, ask a short question before finalising.
- Answer in this structure: Goal (brief); Evidence checked (files, symbols, docs); Uncertainties / assumptions;
  "Plan name: <3-6 word kebab-case name>"; "Plan:" with numbered steps, one line each (objective - files - how to
  validate); "Done when: <one check that proves the whole task works>"; Risks and rollback. End with "Ready to
  execute when approved."
After approval, do the steps in order and put a [DONE:n] marker in your reply after finishing step n.
`.trim();

const EXECUTION_TRIGGER_PROMPT =
	"Plan approved. Switch to implementation mode and execute the latest plan now.";

const MODE_MESSAGE_TYPE = "pi-plan-mode";

/** "Fix the parser off-by-one!" -> "fix-the-parser-off-by-one" (<= 50 chars, whole words). */
export function slugify(text: string): string {
	const words = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
	let out = "";
	for (const w of words) {
		const next = out ? `${out}-${w}` : w;
		if (next.length > 50) break;
		out = next;
	}
	return out || words[0]?.slice(0, 50) || "";
}

/** Plan name, steps and done-when line from the approved plan -> markdown for .agent/plan-<name>.md. */
export function planFileFor(planText: string, items: TodoItem[]): { name: string; body: string } | null {
	if (items.length === 0) return null;
	const named = /^[\s>*_-]*Plan name:?[*_]*\s*[`"']?([^`"'\n]+)/im.exec(planText)?.[1] ?? "";
	const name = slugify(named) || slugify((items[0].raw ?? items[0].text).split(/\s+/).slice(0, 6).join(" ")) || "plan";
	const doneWhen = /^[\s>*_-]*(?:\d+[.)]\s*)?[*_]*Done when:?[*_]*\s*(.+)$/im.exec(planText)?.[1]?.trim()
		|| "all steps are done and their validation passes";
	const steps = items.map((item) => `- [${item.completed ? "x" : " "}] ${item.raw ?? item.text}`);
	return { name, body: `# ${name}\n\n${steps.join("\n")}\n\nDone when: ${doneWhen}\n` };
}

function notify(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	message: string,
	type: "info" | "warning" | "error" = "info",
): void {
	if (ctx.hasUI) {
		ctx.ui.notify(message, type);
		return;
	}

	pi.sendMessage({
		customType: "plan-mode-status",
		content: message,
		display: true,
	});
}

function getAssistantTextFromMessage(message: unknown): string {
	const candidate = message as {
		role?: unknown;
		content?: unknown;
	};

	if (candidate.role !== "assistant") {
		return "";
	}

	if (typeof candidate.content === "string") {
		return candidate.content;
	}

	if (!Array.isArray(candidate.content)) {
		return "";
	}

	return candidate.content
		.filter(
			(block): block is { type?: string; text?: string } =>
				typeof block === "object" &&
				block !== null &&
				(block as { type?: string }).type === "text" &&
				typeof (block as { text?: string }).text === "string",
		)
		.map((block) => block.text ?? "")
		.join("\n");
}

export default function planExtension(pi: ExtensionAPI): void {
	let planModeEnabled = false;
	let executionMode = false;
	let todoItems: TodoItem[] = [];
	// mode the model was last told about (messages in the conversation, never the system prompt)
	let announced: "plan" | "normal" = "normal";
	let planFile: string | null = null;   // .agent/plan-<name>.md of the approved plan (relative to cwd)

	const updateTodoWidget = (ctx: ExtensionContext): void => {
		if (!ctx.hasUI) {
			return;
		}

		if (!executionMode || todoItems.length === 0) {
			ctx.ui.setWidget(TODO_WIDGET_KEY, undefined);
			return;
		}

		const lines = todoItems.map((item) => {
			if (item.completed) {
				return (
					ctx.ui.theme.fg("success", "☑ ") +
					ctx.ui.theme.fg("muted", ctx.ui.theme.strikethrough(item.text))
				);
			}
			return `${ctx.ui.theme.fg("muted", "☐ ")}${item.text}`;
		});

		ctx.ui.setWidget(TODO_WIDGET_KEY, lines);
	};

	const setStatus = (ctx: ExtensionContext): void => {
		if (!ctx.hasUI) {
			return;
		}

		if (executionMode && todoItems.length > 0) {
			const completed = todoItems.filter((item) => item.completed).length;
			ctx.ui.setStatus(
				STATUS_KEY,
				ctx.ui.theme.fg("accent", `📋 ${completed}/${todoItems.length}`),
			);
			updateTodoWidget(ctx);
			return;
		}

		ctx.ui.setStatus(
			STATUS_KEY,
			planModeEnabled ? ctx.ui.theme.fg("warning", "⏸ plan") : undefined,
		);
		updateTodoWidget(ctx);
	};

	const enterPlanMode = (ctx: ExtensionContext): void => {
		if (planModeEnabled) {
			notify(pi, ctx, "Plan mode is already enabled.");
			return;
		}

		todoItems = [];
		executionMode = false;
		planFile = null;
		planModeEnabled = true;
		setStatus(ctx);
		notify(pi, ctx, "Plan mode enabled (read-only: edits and mutating commands are blocked).");
	};

	const exitPlanMode = (
		ctx: ExtensionContext,
		reason?: string,
		options: { resetProgress?: boolean } = {},
	): void => {
		if (!planModeEnabled) {
			if (reason) {
				notify(pi, ctx, reason);
			}
			if (options.resetProgress) {
				executionMode = false;
				todoItems = [];
				setStatus(ctx);
			}
			return;
		}

		planModeEnabled = false;
		if (options.resetProgress) {
			executionMode = false;
			todoItems = [];
		}
		setStatus(ctx);
		if (reason) {
			notify(pi, ctx, reason);
		}
	};

	pi.registerCommand("plan", {
		description:
			"Enable read-only planning mode. Usage: /plan, /plan on, /plan off, /plan status, /plan <task>",
		handler: async (args, ctx) => {
			const raw = args.trim();

			if (raw.length === 0) {
				if (planModeEnabled) {
					exitPlanMode(ctx, "Plan mode disabled. Back to normal mode.", {
						resetProgress: true,
					});
				} else {
					enterPlanMode(ctx);
				}
				return;
			}

			const command = normalizeArg(raw);
			if (["on", "enable", "start"].includes(command)) {
				enterPlanMode(ctx);
				return;
			}

			if (["off", "disable", "stop", "exit"].includes(command)) {
				exitPlanMode(ctx, "Plan mode disabled. Back to normal mode.", {
					resetProgress: true,
				});
				return;
			}

			if (["status", "state"].includes(command)) {
				notify(
					pi,
					ctx,
					planModeEnabled
						? "Plan mode: ON (read-only planning)"
						: executionMode
							? "Plan mode: OFF (executing approved plan)"
							: "Plan mode: OFF (normal mode)",
				);
				return;
			}

			if (!planModeEnabled) {
				enterPlanMode(ctx);
			}

			pi.sendUserMessage(raw);
		},
	});

	pi.registerCommand("todos", {
		description: "Show current plan execution progress",
		handler: async (_args, ctx) => {
			if (todoItems.length === 0) {
				notify(
					pi,
					ctx,
					"No tracked plan steps. Create a plan in /plan mode first.",
					"info",
				);
				return;
			}

			const completed = todoItems.filter((item) => item.completed).length;
			const progress = `${completed}/${todoItems.length}`;
			const list = todoItems
				.map((item) => `${item.step}. ${item.completed ? "✓" : "○"} ${item.text}`)
				.join("\n");
			notify(pi, ctx, `Plan progress ${progress}\n${list}`, "info");
		},
	});

	// Plan mode is enforced here, not by hiding tools (setActiveTools changes the request's tool list = cache break):
	// only the read-only tools below, and bash only for read-only commands.
	const PLAN_TOOLS = new Set<string>(PLAN_TOOL_CANDIDATES);
	const blocked = (ctx: ExtensionContext, what: string) => ({
		block: true,
		reason: `${HT(ctx)} plan mode is read-only: ${what} is blocked until the user approves the plan. Don't retry it or try to get the same result another way; keep inspecting and finish the plan.`,
	});

	pi.on("tool_call", async (event, ctx) => {
		if (!planModeEnabled) {
			return;
		}

		if (event.toolName === "bash") {
			const input = event.input as { command?: unknown };
			const command = typeof input.command === "string" ? input.command : "";
			if (!isSafeReadOnlyCommand(command)) {
				LOG(pi, "pi-plan", "block", { tool: "bash", command: command.slice(0, 200) });
				return blocked(ctx, "this command (it may change files or state)");
			}
			return;
		}

		if (WRITE_LIKE_TOOLS.has(event.toolName) || !PLAN_TOOLS.has(event.toolName)) {
			LOG(pi, "pi-plan", "block", { tool: event.toolName });
			return blocked(ctx, `the ${event.toolName} tool`);
		}
	});

	const lean = process.env.PI_AGENT_LEAN === "1";
	// The system prompt gets the same text in every mode (cache-stable); a mode change is a message appended to the
	// conversation at the start of the next run.
	pi.on("before_agent_start", async (event, ctx) => {
		if (lean) return;   // lean agent types (tools/pi-agent, PI_AGENT_LEAN=1): minimal prompt, no plan mode
		// pi's event.systemPrompt is built from the base options, whose model is the one at session start (Qwen)
		// until a later run updates it. Refresh it from ctx.model before forcing the prompt, or a model switch keeps
		// the old <model> section.
		const m = (ctx as any)?.model;
		if (m && (event as any).systemPromptOptions) {
			(event as any).systemPromptOptions.model = { id: m.id, name: m.name, provider: m.provider };
		}
		const systemPrompt = `${event.systemPrompt}\n\n${PLAN_SYSTEM_TEXT}`;
		const mode = planModeEnabled ? "plan" : "normal";
		if (mode === announced) {
			return { systemPrompt };
		}
		announced = mode;
		LOG(pi, "pi-plan", mode === "plan" ? "mode-on" : "mode-off");
		const content = mode === "plan"
			? `${HT(ctx)} plan mode on: read-only. Inspect and write the plan in the structure from your instructions; edits and mutating commands are blocked.`
			: `${HT(ctx)} plan mode off: back to normal mode, edits allowed.`;
		return { systemPrompt, message: { customType: MODE_MESSAGE_TYPE, content, display: true } };
	});

	/** Approved plan -> .agent/plan-<name>.md (B16): it comes back after a compaction (compaction-harness). */
	const writePlanFile = (ctx: ExtensionContext, planText: string): string | null => {
		const plan = planFileFor(planText, todoItems);
		if (!plan || !ctx.cwd) return null;
		try {
			const dir = ensureAgentDir(ctx.cwd);
			let rel = `.agent/plan-${plan.name}.md`;
			for (let i = 2; existsSync(join(ctx.cwd, rel)); i++) rel = `.agent/plan-${plan.name}-${i}.md`;
			writeFileSync(join(dir, rel.slice(".agent/".length)), plan.body.replace(/^# .*$/m, `# ${rel.slice(12, -3)}`));
			pi.appendEntry("pi-plan", { planFile: rel });
			LOG(pi, "pi-plan", "plan-file", { path: rel, steps: todoItems.length });
			return rel;
		} catch (err) {
			LOG(pi, "pi-plan", "plan-file-failed", { error: String(err).slice(0, 200) });
			return null;
		}
	};

	/** [DONE:n] -> "- [x]" in the plan file (only lines still matching the step text; the model may edit it too). */
	const tickPlanFile = (ctx: ExtensionContext): void => {
		if (!planFile || !ctx.cwd) return;
		try {
			const file = join(ctx.cwd, planFile);
			let text = readFileSync(file, "utf8");
			for (const item of todoItems) {
				if (item.completed) text = text.replace(`- [ ] ${item.raw ?? item.text}\n`, `- [x] ${item.raw ?? item.text}\n`);
			}
			writeFileSync(file, text);
		} catch {}
	};

	/** The newest `.agent/plan-*.md` in the cwd: a plan the model wrote itself (AGENTS.md), with no /plan state. */
	const newestPlanFile = (cwd?: string): string | null => {
		if (!cwd) return null;
		try {
			let best = "", bestMs = -1;
			for (const f of readdirSync(join(cwd, ".agent"))) {
				if (!/^plan-.+\.md$/.test(f)) continue;
				const ms = statSync(join(cwd, ".agent", f)).mtimeMs;
				if (ms > bestMs) { bestMs = ms; best = `.agent/${f}`; }
			}
			return best || null;
		} catch { return null; }
	};

	/** Tick the boxes named by [DONE:n] in a plan file, approved or hand-written. */
	const tickFileByOrdinal = (cwd: string | undefined, rel: string | null, text: string): void => {
		if (!cwd || !rel) return;
		try {
			const file = join(cwd, rel);
			const out = tickPlanMarkers(readFileSync(file, "utf8"), text);
			if (!out.ticked.length) return;
			writeFileSync(file, out.text);
			LOG(pi, "pi-plan", "plan-tick", { path: rel, steps: out.ticked });
		} catch {}
	};

	pi.on("turn_end", async (event, ctx) => {
		const text = getAssistantTextFromMessage(event.message);
		if (!text) return;

		if (executionMode && todoItems.length > 0) {
			const completedCount = markCompletedSteps(text, todoItems);
			if (completedCount > 0) {
				setStatus(ctx);
				tickPlanFile(ctx);
			}

			if (todoItems.every((item) => item.completed)) {
				executionMode = false;
				setStatus(ctx);
				notify(pi, ctx, "All tracked plan steps are complete.", "info");
			}
		}

		// Any `.agent/plan-*.md` (the model writes these itself outside /plan): [DONE:n] in the reply ticks it, so
		// finishing a step needs no extra edit turn.
		tickFileByOrdinal(ctx.cwd, planFile ?? newestPlanFile(ctx.cwd), text);
	});

	pi.on("agent_end", async (event, ctx) => {
		if (!planModeEnabled || !ctx.hasUI) {
			return;
		}

		const lastAssistantText = [...event.messages]
			.reverse()
			.map(getAssistantTextFromMessage)
			.find((text) => text.length > 0);

		if (lastAssistantText) {
			const extracted = extractTodoItems(lastAssistantText);
			if (extracted.length > 0) {
				todoItems = extracted;
			}
		}
		setStatus(ctx);

		const selection = await selectPlanNextActionWithInlineNote(ctx.ui);
		if (selection.cancelled || !selection.action) {
			return;
		}

		if (selection.action === "approve") {
			executionMode = todoItems.length > 0;
			planFile = writePlanFile(ctx, lastAssistantText ?? "");
			exitPlanMode(ctx, `Plan approved.${planFile ? ` Saved to ${planFile}.` : ""} Executing it now.`);

			// The follow-up runs inside the current run (no before_agent_start), so it carries the mode change itself.
			announced = "normal";
			const saved = planFile ? ` The plan is saved in ${planFile}; the harness ticks its steps from your [DONE:n] markers.` : "";
			const firstOpenStep = todoItems.find((item) => !item.completed);
			const start = firstOpenStep ? ` Start with step ${firstOpenStep.step}: ${firstOpenStep.text}` : "";
			pi.sendUserMessage(`${EXECUTION_TRIGGER_PROMPT} (Plan mode off: edits allowed.)${saved}${start}`, {
				deliverAs: "followUp",
			});
			return;
		}

		if (selection.action === "regenerate") {
			todoItems = [];
			setStatus(ctx);
			pi.sendUserMessage(
				"Regenerate the full plan from scratch. Re-check context and provide a refreshed Plan: section.",
				{ deliverAs: "followUp" },
			);
			return;
		}

		if (selection.action === "continue") {
			const continueNote = selection.continueNote?.trim() ?? "";
			if (continueNote.length === 0) {
				notify(
					pi,
					ctx,
					"Please enter the requested modifications, then send your message to continue planning. Waiting for your input.",
					"info",
				);
				return;
			}

			const firstOpenStep = todoItems.find((item) => !item.completed);
			if (firstOpenStep) {
				pi.sendUserMessage(
					`Continue planning from the proposed plan. User note: ${continueNote}. Focus on step ${firstOpenStep.step}: ${firstOpenStep.text}. Refine files, validation, and risks in read-only mode.`,
					{ deliverAs: "followUp" },
				);
			} else {
				pi.sendUserMessage(
					`Continue planning from the proposed plan. User note: ${continueNote}. Refine implementation details without regenerating the full plan.`,
					{ deliverAs: "followUp" },
				);
			}
			return;
		}

		if (selection.action === "exit") {
			exitPlanMode(ctx, "Exited plan mode without execution.", {
				resetProgress: true,
			});
		}
	});

	pi.on("session_start", async (_event, ctx) => {
		announced = "normal";
		for (const e of (ctx.sessionManager?.getBranch?.() ?? []) as any[]) {
			const content = e?.customType === MODE_MESSAGE_TYPE ? e.content : e?.message?.customType === MODE_MESSAGE_TYPE ? e.message.content : null;
			if (typeof content === "string") announced = content.includes("plan mode on") ? "plan" : "normal";
			else if (e?.type === "message" && e.message?.role === "user" && String(JSON.stringify(e.message.content)).includes(EXECUTION_TRIGGER_PROMPT)) announced = "normal";
		}
		setStatus(ctx);
	});

	pi.on("session_shutdown", async (_event, ctx) => {
		executionMode = false;
		if (ctx.hasUI) {
			ctx.ui.setStatus(STATUS_KEY, undefined);
			ctx.ui.setWidget(TODO_WIDGET_KEY, undefined);
		}
	});
}
