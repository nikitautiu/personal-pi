# Harness research #5 (2026-11-05): tool calls, web search, subagents + prefix cache (pi 1.5.0, Tabby, Qwen3.8-27B)
Builds on the 2026-11-05 harness notes and multi-agent-2026-11-04 (not repeated). Ranked by context tokens / prefix cache, then robustness.
Tarballs were read only, never run (scratchpad npm-review2/, tabby-research/).

## Ranked recommendations
| # | Change | Context / cache effect | Robustness | How |
|---|---|---|---|---|
| 1 | Cap web output | -5K to -25K tokens per web call | = | `~/.pi/agent/web-search.json` (new file, see W1) |
| 2 | `fetch_content` answer mode for docs | a page becomes a ~100-500-token answer | = | allow it in config (W2), plus 1 rule line (~30 tokens) |
| 3 | Never change the tools or the system prompt mid-session | avoids full-conversation re-prefills | = | drop pi-add-dir's tools, patch pi-plan (C1, C2) |
| 4 | Children identical to the parent; fork only small parents | reuses the ~10K system block or the whole history | = | rule lines (S1, S2) |
| 5 | pi-prefix-cache-compaction@0.6.0 | 0 tokens; compaction 229 -> 86 s on Qwen3.8-27B/3090 [measured, by author] | = | `background:false`; `persist` writes a new path, so ask |
| 6 | TabbyAPI image ≥ 11-03 | 0 tokens | string args stay strings; streamed calls | new digest, so ask (T1) |
| 7 | pi-tool-repair@0.3.10 (text-call recovery off) | 0 tokens | silent empty calls get retried | only if errors show up (T3) |
| 8 | Local SearXNG | 0 tokens; snippets and no Exa 429s | + | `searxngBaseUrl` (W4) |
Not recommended: deferred tool loading (web_enable, `interactive_shell` `defer:true`), pi-subagents, separate SearXNG packages.

## 1. Tool-call robustness
**Our data** [measured]: tools.jsonl 160/160 parseable (8 configs; every "incorrect" case was a cautious `ls` first step). Claude Code
eval transcripts on the same Tabby: 879 calls, 0 leaked into content, 0 schema errors, 4 edit misses (`<parameter=` appears only
inside thinking). Tool calling is not the bottleneck; spend no prompt tokens on it.

**Tabby at our image** (pulled 11-01, about commit 01f939c0, inferred from dates) [source-read]:
- It matches the literal `<tool_call>`, also inside `<think>`, and parses only at the end of the stream.
- A call cut off before `</function>` is **dropped**: the client gets `finish_reason: tool_calls` with no calls, and pi ends the turn silently (agent-loop L161-192).
- `coerce_param_value` runs `.strip()` and then `json.loads` on every value, ignoring the schema. JSON written by `write` arrives as an object ("must be string", so the model retries), and edit text loses its edge whitespace (pi's fuzzy edit absorbs most of that).
- pi turns bad args into an error tool result that the model retries. Text-format calls are never promoted (#11151, #9569 unmerged).

**Fixes:**
- T1: an image ≥ 8ad8efe (11-03) has #513 (string params verbatim, reproduced on Qwen3.8-27B) and #462 (streamed tool deltas).
- T2: keep `maxTokens` 16384, children included, since truncated calls vanish.
- T3: pi-tool-repair@0.3.10.
  - 2,427 LOC, no deps or network; its `message_end` hook keeps the prefix stable.
  - Retries "announced but no call" turns and fixes arg shapes.
  - Leave `leakModels` off: it also scans thinking and could run a drafted call. A ~30-line local notify on "toolUse with 0 calls" is the alternative.

## 2. Web search without flooding the context
**pi-web-access 0.46.0** [source-read]
- Its 4 tools cost about 1.5K prompt tokens [estimate].
- `toolActivation:"auto"` resolves to eager for us (no `supportsMidConvoSystemMessages`), and that is good: the Qwen template renders tools first, so adding one mid-session re-prefills everything.
- Output: `maxInlineContentChars` defaults to 30K chars (~7.5K tokens) per call. The full text is cached for 1 h and retrievable with `get_search_content` (`findText` is capped at 20K chars).
- Search with no keys: SearXNG if configured, else keyless Exa (≤1K-char highlights × 5 results × 2-4 queries).
- `image.enabled:false` blocks video frames and image URLs, which caused the 28K floods.

**W1** `~/.pi/agent/web-search.json`:
```json
{ "maxInlineContentChars": 6000, "image": { "enabled": false },
  "tools": { "sourceCheck": { "enabled": false } }, "toolActivation": "eager",
  "fetch": { "defaultMode": "readable", "allowedModes": ["readable", "answer"] } }
```
This caps each call at ~1.5K tokens and drops `source_check` (~250 prompt tokens) and the `raw` mode.

**W2 answer mode** (page-query.ts) [source-read]:
A side call to the current model (thinking off, ≤ 2,000 output tokens, no tools, page ≤ 60% of the window). Only the answer enters the context; the call is cold but small.
- Rule line: "For docs/API lookups use fetch_content with mode:"answer" and a precise question; read raw pages only when you need exact text."

**W3:** multi-page research goes to a /spawn child (existing rule).

**W4 SearXNG** (optional): a podman container on 127.0.0.1 plus `"searxngBaseUrl"`. Loopback is allowed for it (searxng.ts L199), and auto tries it first.

**Alternatives:** every separate SearXNG/search package (e.g. @graelo/pi-searxng@1.6.0) registers a second `web_search`; skip.

## 3. Subagents and the prefix cache
**Request layout** (Qwen official template + pi `system-prompt.js`) [source-read]:
```
[reasoning_instructions: only at low/xhigh] -> tools JSON (registration order) -> fixed tool-call instructions ->
pi system prompt: preamble, tool snippets, rules, docs paths, addendum, AGENTS.md, skills, <cwd> -> messages
```
- pi adds no date, git status or session id, so a parent and child with the same tools, thinking level and extension text match byte for byte up to `<cwd>`. Tabby matches 256-token pages.
- What breaks sharing:
  - Thinking low/xhigh vs medium changes token 0.
  - Different tools anywhere.
  - `--worktree` changes `<cwd>`: a fresh child loses only its tail, but a fork re-prefills the whole history.
  - Any mid-session system-prompt change. `supportsMidConvoSystemMessages` must stay false (the template raises on a mid-conversation system message), so pi folds the change in front and the whole conversation is re-prefilled [docs: extensions.md:657].

**C1** pi-plan returns `systemPrompt` from `before_agent_start`. It is constant in normal mode, but in execution mode the remaining-steps list changes on each `[DONE:n]`, so **every completed step re-prefills the whole conversation**. Patch (~15 lines): keep the prompt constant and append the steps to the newest message.

**C2** pi-add-dir's 2 tools cost ~350 tokens/request, and `add_directory` rewrites the system prompt. Add `--exclude-tools add_directory,search_external_files` to `~/bin/pi-local` (pi-child is a symlink, so parent and child stay identical). Use `/add-dir` only at session start.

**Fresh vs fork:**
- A fresh /spawn already reuses the ~10K system block.
- A fork reuses the whole history, but the child has a 64K window: pi checks compaction before the first prompt, so forking a parent above ~45K compacts at once, cold.
- Rule lines: S1 "Fork only when the parent is under ~40K tokens and no worktree is used; otherwise spawn fresh with a self-contained brief." S2 "Children keep medium thinking."

**pi-subagents 0.84** [docs]: forks reuse the cache; fresh children default to `systemPromptMode: replace` (nothing shared). 16.9K LOC, big schemas; /spawn is cheaper.

**@pi-lab/subagent@1.0.1** (261 LOC, ~10 tokens): minimal, but its child drops one tool, so nothing is shared, and there is no concurrency cap.

**interactive_shell**: the lean schema is ~1.2K tokens. `defer:true` saves that, but a later enable re-prefills everything, so keep it eager.

## 4. Package survey (npm pack, read only)
| Package@ver (published) | LOC / deps | Prompt tokens | Verdict |
|---|---|---|---|
| pi-prefix-cache-compaction@0.6.0 (11-01) | 1,440 / none; HTTP only to our endpoint | 0 | **Try** (rec. 5). Untested on Tabby; the first compaction will show whether it hits |
| pi-tool-repair@0.3.10 (11-02) | 2,427 / none | 0 | Conditional (rec. 7) |
| @pi-lab/subagent@1.0.1 (10-02) | 261 / none | ~10 | Optional |
| pi-lite-subagent@0.2.2 | ~2.7K / none | ~80 | Reject: concurrency fixed at 4 |
| @nicknisi/pi-handoff@0.1.12 | 247 / none | 0 | Reject: cold summary; keep pi-handoff@1.1.9 |
Rejected: @cmcconomy/pi-qwen-tool-parser (peer <1.0), pi-json-tools, @pedro_klein/pi-auto-retry, autonomous handoffs, heavy orchestrators.

Sources: TabbyAPI #513/#462/#509/#460; pi #11151/#9569/#10944/#11112/#10270; template L72-95.
