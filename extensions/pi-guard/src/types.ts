import type { Command } from "unbash";

/** A shell control-flow or grouping boundary shown around a command in approvals. */
export interface DisplayContext {
	id: number;
	group: number;
	open: string;
	close: string;
}

/** A concrete command node together with the source string its positions refer to. */
export interface CommandRef {
	node: Command;
	source: string;
	/** Group ID: commands in the same group are connected by operators. */
	group: number;
	/** The parent group when this command was found inside a shell expansion or wrapper. */
	parentGroup?: number;
	/** The operator connecting this command to the next ("|", "&&", "||", or ";").
	 * Undefined for the last command in a group. */
	joiner?: "|" | "&&" | "||" | ";";
	/** Control-flow and grouping boundaries surrounding this command. */
	displayContexts?: DisplayContext[];
}

/** Matcher types define how to extract and match input from a tool call. */
export type MatcherType = "bash" | "glob" | "exact";

/** Defines how to extract and match input from a tool call. */
export interface Matcher {
	/** Tool parameter to extract (e.g., "command", "path", "url") */
	param: string;
	/** How to match the extracted value */
	type: MatcherType;
}

/** Permission actions. */
export type Action = "allow" | "ask" | "deny";

/** Rules for a single tool - can be a single action or pattern-based rules. */
export type ToolRules = Action | Record<string, Action>;

/** All rules organized by tool name. */
export type Rules = Action | Record<string, ToolRules>;

/** Custom matchers for additional tools. */
export type Matchers = Record<string, Matcher>;

/** Named profile with rule overrides. */
export type Profile = Rules;

/** Full configuration for pi-guard. */
export interface GuardConfig {
	enabled: boolean;
	matchers?: Matchers;
	rules: Rules;
	profiles?: Record<string, Profile>;
	shortcuts?: Record<string, string | undefined>;
	/** LOCAL PATCH 0002: rules saved with "Always allow ... in this project", keyed by project root. */
	projects?: Record<string, Rules>;
	/** LOCAL PATCH 0003: tool calls whose input mentions any of these strings are refused (user config only). */
	denyText?: string[];
	/** LOCAL PATCH 0012: auto mode lists (defaults in auto.ts). */
	auto?: AutoConfig;
	/** LOCAL PATCH 0012: auto mode per project root: on/off and free-text lines for the judge (user config only). */
	autoProjects?: Record<string, AutoProject>;
}

export interface AutoConfig {
	/** allowed bash patterns that are judged anyway while auto mode is on */
	judge?: string[];
	/** command names that always get the dialog */
	hardStop?: string[];
}
export interface AutoProject {
	on?: boolean;
	/** LOCAL PATCH 0023: false/absent = a stopped call is blocked silently (goes back to the assistant);
	 *  true = the classic approval dialog asks (Allow once / Always allow this in this project / Keep blocked). */
	ask?: boolean;
	trusted?: string[];
	alsoBlock?: string[];
	alsoAllow?: string[];
}

/** Tool call event shape for type-safe matching. */
export interface ToolCallInput {
	[key: string]: unknown;
}
