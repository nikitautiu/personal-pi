const DESTRUCTIVE_PATTERNS = [
	/\brm\b/i,
	/\brmdir\b/i,
	/\bmv\b/i,
	/\bcp\b/i,
	/\bmkdir\b/i,
	/\btouch\b/i,
	/\bchmod\b/i,
	/\bchown\b/i,
	/\bchgrp\b/i,
	/\bln\b/i,
	/\btee\b/i,
	/\btruncate\b/i,
	/\bdd\b/i,
	/\bshred\b/i,
	/(^|[^<])>(?!>)/,
	/>>/,
	/\bnpm\s+(install|uninstall|update|ci|link|publish)\b/i,
	/\byarn\s+(add|remove|install|publish)\b/i,
	/\bpnpm\s+(add|remove|install|publish)\b/i,
	/\bpip\s+(install|uninstall)\b/i,
	/\bapt(-get)?\s+(install|remove|purge|update|upgrade)\b/i,
	/\bbrew\s+(install|uninstall|upgrade)\b/i,
	/\bgit\s+(add|commit|push|pull|merge|rebase|reset|checkout|branch\s+-[dD]|stash|cherry-pick|revert|tag|init|clone)\b/i,
	/\bsudo\b/i,
	/\bsu\b/i,
	/\bkill\b/i,
	/\bpkill\b/i,
	/\bkillall\b/i,
	/\breboot\b/i,
	/\bshutdown\b/i,
	/\bsystemctl\s+(start|stop|restart|enable|disable)\b/i,
	/\bservice\s+\S+\s+(start|stop|restart)\b/i,
	/\b(vim?|nano|emacs|code|subl)\b/i,
];

const SAFE_PATTERNS = [
	/^\s*cat\b/,
	/^\s*head\b/,
	/^\s*tail\b/,
	/^\s*less\b/,
	/^\s*more\b/,
	/^\s*grep\b/,
	/^\s*find\b/,
	/^\s*ls\b/,
	/^\s*pwd\b/,
	/^\s*echo\b/,
	/^\s*printf\b/,
	/^\s*wc\b/,
	/^\s*sort\b/,
	/^\s*uniq\b/,
	/^\s*diff\b/,
	/^\s*file\b/,
	/^\s*stat\b/,
	/^\s*du\b/,
	/^\s*df\b/,
	/^\s*tree\b/,
	/^\s*which\b/,
	/^\s*whereis\b/,
	/^\s*type\b/,
	/^\s*env\b/,
	/^\s*printenv\b/,
	/^\s*uname\b/,
	/^\s*whoami\b/,
	/^\s*id\b/,
	/^\s*date\b/,
	/^\s*cal\b/,
	/^\s*uptime\b/,
	/^\s*ps\b/,
	/^\s*top\b/,
	/^\s*htop\b/,
	/^\s*free\b/,
	/^\s*git\s+(status|log|diff|show|branch|remote|config\s+--get)\b/i,
	/^\s*git\s+ls-/i,
	/^\s*npm\s+(list|ls|view|info|search|outdated|audit)\b/i,
	/^\s*yarn\s+(list|info|why|audit)\b/i,
	/^\s*node\s+--version\b/i,
	/^\s*python\s+--version\b/i,
	/^\s*jq\b/,
	/^\s*sed\s+-n\b/i,
	/^\s*awk\b/,
	/^\s*rg\b/,
	/^\s*fd\b/,
];

export function isSafeReadOnlyCommand(command: string): boolean {
	const isDestructive = DESTRUCTIVE_PATTERNS.some((pattern) => pattern.test(command));
	if (isDestructive) return false;
	return SAFE_PATTERNS.some((pattern) => pattern.test(command));
}

export function normalizeArg(input: string): string {
	return input.trim().toLowerCase();
}

export interface TodoItem {
	step: number;
	text: string;
	raw?: string;   // LOCAL PATCH: the step as written (text drops leading verbs); used for .agent/plan-<name>.md
	completed: boolean;
}

export function cleanStepText(text: string): string {
	let cleaned = text
		.replace(/\*{1,2}([^*]+)\*{1,2}/g, "$1")
		.replace(/`([^`]+)`/g, "$1")
		.replace(
			/^(Use|Run|Execute|Create|Write|Read|Check|Verify|Update|Modify|Add|Remove|Delete|Install)\s+(the\s+)?/i,
			"",
		)
		.replace(/\s+/g, " ")
		.trim();

	if (cleaned.length > 0) {
		cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
	}
	if (cleaned.length > 80) {
		cleaned = `${cleaned.slice(0, 77)}...`;
	}
	return cleaned;
}

export function extractTodoItems(message: string): TodoItem[] {
	const items: TodoItem[] = [];
	const headerMatch = message.match(/\*{0,2}Plan:\*{0,2}\s*\n/i);
	if (!headerMatch) return items;

	let planSection = message.slice(
		message.indexOf(headerMatch[0]) + headerMatch[0].length,
	);
	// LOCAL PATCH: the steps end at the next section ("Done when", "Risks", ...), whose numbered heading
	// ("6) Risks and rollback") would otherwise become a step.
	const end = planSection.search(/^[\s>*_#-]*(?:\d+[.)]\s*)?[*_]*(?:Done when|Risks?|Rollback|Plan name|Ready to execute)\b/im);
	if (end >= 0) planSection = planSection.slice(0, end);
	const numberedPattern = /^\s*(\d+)[.)]\s+\*{0,2}([^*\n]+)/gm;

	for (const match of planSection.matchAll(numberedPattern)) {
		const text = match[2]
			.trim()
			.replace(/\*{1,2}$/, "")
			.trim();
		if (
			text.length > 5 &&
			!text.startsWith("`") &&
			!text.startsWith("/") &&
			!text.startsWith("-")
		) {
			const cleaned = cleanStepText(text);
			if (cleaned.length > 3) {
				items.push({
					step: items.length + 1,
					text: cleaned,
					raw: text,
					completed: false,
				});
			}
		}
	}
	return items;
}

export function extractDoneSteps(message: string): number[] {
	const steps: number[] = [];
	for (const match of message.matchAll(/\[DONE:(\d+)\]/gi)) {
		const step = Number(match[1]);
		if (Number.isFinite(step)) {
			steps.push(step);
		}
	}
	return steps;
}

export function markCompletedSteps(text: string, items: TodoItem[]): number {
	const doneSteps = extractDoneSteps(text);
	for (const step of doneSteps) {
		const item = items.find((candidate) => candidate.step === step);
		if (item) {
			item.completed = true;
		}
	}
	return doneSteps.length;
}

/**
 * [DONE:n] -> open boxes of a plan file the model wrote itself (no /plan, no TodoItem list). The step number is the
 * line's leading "n."/"n)" when it has one, else its position among the plan's boxes (ticked ones count too).
 * Only "- [ ]" lines are touched.
 */
export function tickPlanMarkers(text: string, message: string): { text: string; ticked: number[] } {
	const done = new Set(extractDoneSteps(message));
	if (done.size === 0) return { text, ticked: [] };
	const lines = text.split("\n");
	const ticked: number[] = [];
	let ordinal = 0;
	for (let i = 0; i < lines.length; i++) {
		const m = /^(\s*)- \[[ x]\]((?:\s*\d+[.)])?\s+)/.exec(lines[i]);
		if (!m) continue;
		ordinal++;
		if (!lines[i].startsWith(`${m[1]}- [ ]`)) continue;
		const n = m[2] && /\d+/.test(m[2]) ? Number(/\d+/.exec(m[2])![0]) : ordinal;
		if (!done.has(n)) continue;
		lines[i] = lines[i].replace("- [ ]", "- [x]");
		ticked.push(n);
	}
	return { text: lines.join("\n"), ticked };
}
