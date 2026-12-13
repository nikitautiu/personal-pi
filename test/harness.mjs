// Test harness: loads pi-ext extensions the way pi does (jiti + pi's module aliases, manifest order) into a mock
// ExtensionAPI whose hook semantics mirror pi 1.5's runner:
//   tool_call: handlers in order, first {block} wins; handlers may mutate event.input
//   tool_result: chained (content/details/isError of one handler feed the next)
//   before_provider_request: chained payload
//   turn_end: chained {entries, continue}
//   events: pi's event bus (EventEmitter + async wrapper -> sync for sync handlers)
// No network, no model. PI_INSTALL=<.../node_modules> overrides the pi install used for jiti/typebox/pi packages.
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).pi.extensions;

function piNodeModules() {
  if (process.env.PI_INSTALL) return process.env.PI_INSTALL;
  const rel = path.join(os.homedir(), ".pi/agent/install/releases");
  const vers = fs.readdirSync(rel).filter((v) => fs.existsSync(path.join(rel, v, "node_modules/@earendil-works/pi-coding-agent")));
  vers.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return path.join(rel, vers.at(-1), "node_modules");
}
export const NM = piNodeModules();
const req = createRequire(path.join(NM, "noop.js"));
const { createJiti } = await import(path.join(NM, "jiti/lib/jiti.mjs"));
const PCA = path.join(NM, "@earendil-works/pi-coding-agent/dist/index.js");
const ALIAS = {
  "@earendil-works/pi-coding-agent": PCA,
  "@earendil-works/pi-tui": path.join(NM, "@earendil-works/pi-tui/dist/index.js"),
  "@earendil-works/pi-agent-core": path.join(NM, "@earendil-works/pi-agent-core/dist/index.js"),
  "@mariozechner/pi-coding-agent": PCA,       // pi keeps the old scope as aliases too (pi-plan uses it)
  "@mariozechner/pi-tui": path.join(NM, "@earendil-works/pi-tui/dist/index.js"),
  "@mariozechner/pi-agent-core": path.join(NM, "@earendil-works/pi-agent-core/dist/index.js"),
  typebox: req.resolve("typebox"),
  "typebox/value": req.resolve("typebox/value"),
  "typebox/compile": req.resolve("typebox/compile"),
};

// fixed install tag for tests
export const TAG_VALUE = "t3st";
export const TAG = `[harness:${TAG_VALUE}]`;
const tagFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pi-ext-test-")), "harness-tag");
fs.writeFileSync(tagFile, TAG_VALUE + "\n");
process.env.HARNESS_TAG_FILE = tagFile;

// Temp dirs for projects / fake homes: NOT under /tmp, which path-guard and pi-guard treat as always writable.
export const TMP = process.env.PI_EXT_TEST_TMP ?? (process.env.XDG_RUNTIME_DIR && fs.existsSync(process.env.XDG_RUNTIME_DIR)
  ? fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR, "pi-ext-test-")) : os.tmpdir());
process.on("exit", () => { if (TMP !== os.tmpdir() && !process.env.PI_EXT_TEST_TMP) fs.rmSync(TMP, { recursive: true, force: true }); });
export function tmpdir(prefix = "proj-") {
  const d = fs.mkdtempSync(path.join(TMP, `pi-ext-${prefix}`));
  fs.mkdirSync(path.join(d, ".git"), { recursive: true });
  return d;
}

function eventBus() {
  const emitter = new EventEmitter();
  return {
    emit: (ch, data) => emitter.emit(ch, data),
    on: (ch, handler) => {
      const safe = async (data) => { try { await handler(data); } catch (err) { console.error(`bus ${ch}:`, err); } };
      emitter.on(ch, safe);
      return () => emitter.off(ch, safe);
    },
  };
}

/** Load extensions (manifest entries whose path contains one of `names`, all if omitted) into one mock pi.
 *  "<ext>/<part>" loads only that part of a merged extension (extensions/<ext>/<part>.ts) at its extension's place. */
export async function load(names, opts = {}) {
  const env = opts.env ?? {};
  const saved = {};
  for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; process.env[k] = v; }
  const jiti = createJiti(import.meta.url, { moduleCache: false, fsCache: false, alias: ALIAS });
  const h = new Harness();
  const files = names ? MANIFEST.flatMap((e) => names.map((n) => n.split("/")).filter(([x]) => e.includes(`/${x}/`))
    .map(([x, part]) => (part ? `./extensions/${x}/${part}.ts` : e))) : MANIFEST;
  if (names && files.length !== names.length) throw new Error(`unknown extension in ${names}`);
  for (const f of files) {
    const factory = await jiti.import(path.join(ROOT, f), { default: true });
    await factory(h.pi);
  }
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  return h;
}

export class Harness {
  constructor() {
    this.handlers = new Map();
    this.entries = [];      // session entries (appendEntry -> {type:"custom", customType, data})
    this.tools = {};
    this.commands = {};
    this.sent = [];
    this.notes = [];        // ui.notify texts
    this.bus = eventBus();
    this.sessionId = "01aa-test-session";
    this.usage = 0;
    this.cwd = tmpdir();
    const self = this;
    this.pi = {
      on: (e, f) => { if (!self.handlers.has(e)) self.handlers.set(e, []); self.handlers.get(e).push(f); },
      registerTool: (t) => { self.tools[t.name] = t; },
      registerCommand: (n, o) => { self.commands[n] = o; },
      registerProvider: (n, c) => { (self.providers ??= []).push({ name: n, config: c }); },
      sendMessage: (m, o) => { self.sent.push({ m, o }); },
      sendUserMessage: (m, o) => { self.sent.push({ m, o, user: true }); },
      appendEntry: (customType, data) => { self.entries.push({ type: "custom", customType, data }); },
      events: self.bus,
    };
  }
  get logs() { return this.entries.filter((e) => e.customType === "harness-log").map((e) => e.data); }
  logsOf(ext, kind) { return this.logs.filter((d) => d.ext === ext && (!kind || d.kind === kind)); }
  ctx(over = {}) {
    const self = this;
    return {
      cwd: self.cwd, hasUI: false, signal: undefined,
      ui: { notify: (t) => self.notes.push(t), confirm: async () => false, custom: async () => undefined,
            editor: async (_t, pre) => pre, setStatus() {}, setWidget() {} },
      sessionManager: { getSessionId: () => self.sessionId, getEntries: () => self.entries, getBranch: () => self.entries },
      isProjectTrusted: () => true, isIdle: () => true, abort() { self.aborted = true; },
      getContextUsage: () => ({ tokens: self.usage }), compact: (o) => { self.compacted = o; },
      model: { provider: "tabby", id: "qwen3.8-27b", contextWindow: 131072, baseUrl: "http://127.0.0.1:1/v1" },
      // pi resolves endpoint + key from models.json; the fake answers for any model with its own baseUrl
      modelRegistry: { getApiKeyAndHeaders: async (m) => ({ ok: true, apiKey: "test-key", baseUrl: m?.baseUrl, headers: {} }) },
      ...over,
    };
  }
  hs(e) { return this.handlers.get(e) ?? []; }
  async emit(type, event = {}, ctx = this.ctx()) {
    let result;
    for (const f of this.hs(type)) { const r = await f({ type, ...event }, ctx); if (r !== undefined) result = r; }
    return result;
  }
  /** tool_call: returns {block, reason} or undefined; event.input may be mutated (returned as .input). */
  async toolCall(toolName, input, ctx = this.ctx(), toolCallId = `call-${Math.random().toString(36).slice(2, 8)}`) {
    const event = { type: "tool_call", toolName, toolCallId, input };
    for (const f of this.hs("tool_call")) { const r = await f(event, ctx); if (r?.block) return { ...r, input: event.input }; }
    return { input: event.input };
  }
  /** tool_result chain; content = string or content array. Returns the final event. */
  async toolResult(toolName, input, content, { isError = false, details, toolCallId = "call-r" } = {}, ctx = this.ctx()) {
    const ev = { type: "tool_result", toolName, toolCallId, input, isError, details,
      content: typeof content === "string" ? [{ type: "text", text: content }] : content };
    for (const f of this.hs("tool_result")) {
      const r = await f(ev, ctx);
      if (!r) continue;
      if (r.content !== undefined) ev.content = r.content;
      if (r.details !== undefined) ev.details = r.details;
      if (r.isError !== undefined) ev.isError = r.isError;
    }
    return ev;
  }
  /** Full call: tool_call, then (if not blocked) tool_result with `output`. */
  async call(toolName, input, output = "", opts = {}, ctx = this.ctx()) {
    const c = await this.toolCall(toolName, input, ctx, opts.toolCallId);
    if (c.block) return { blocked: true, reason: c.reason, input: c.input };
    const r = await this.toolResult(toolName, c.input, output, opts, ctx);
    return { blocked: false, input: c.input, result: r, text: r.content.map((x) => x.text ?? "").join("\n") };
  }
  async payload(payload, ctx = this.ctx()) {
    let cur = payload;
    for (const f of this.hs("before_provider_request")) { const r = await f({ type: "before_provider_request", payload: cur }, ctx); if (r !== undefined) cur = r; }
    return cur;
  }
  async turnEnd(event, ctx = this.ctx()) {
    let entries = event.entries ?? [], cont = false;
    for (const f of this.hs("turn_end")) { const r = await f({ type: "turn_end", ...event, entries }, ctx); if (r?.entries) entries = r.entries; if (r?.continue) cont = true; }
    return { entries, continue: cont };
  }
}

/** Every text a model could see in a hook result (for invariant checks). */
export const texts = (content) => (content ?? []).filter((c) => c.type === "text").map((c) => c.text);
