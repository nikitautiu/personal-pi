#!/usr/bin/env python3
"""anthropic_bridge.py - minimal Anthropic Messages API -> OpenAI chat completions proxy for TabbyAPI.

Lets Claude Code talk to a local TabbyAPI server. Stdlib + httpx only; binds 127.0.0.1 only.

    uv run --with httpx python3 anthropic_bridge.py --listen 127.0.0.1:8182 \
        --upstream http://127.0.0.1:8181 [--upstream-key KEY] [--key-file api_tokens.yml] \
        [--model-name NAME] [--debug]

Supported
  POST /v1/messages              streaming (SSE) and non-streaming
  POST /v1/messages/count_tokens rendered with Tabby's own chat template (/v1/apply-template) and
                                 counted with /v1/token/encode; images are a flat estimate (IMAGE_TOKENS)
  GET  /v1/models                the loaded upstream model (or --model-name) in Anthropic shape
  Request: system (string/blocks; every role:"system" message is folded, in order, into one leading
  system message; the x-anthropic-billing-header block is dropped), text, image (base64 or url),
  tool_use, tool_result (text and images), thinking (-> reasoning_content, which Tabby's Qwen
  template re-renders as <think>), tools, tool_choice, stop_sequences, temperature/top_p/top_k,
  max_tokens, thinking.type/budget_tokens, output_config.effort (low/medium; anything else = template
  default "xhigh").
  Response: thinking (empty signature, like llama.cpp), text and tool_use blocks; stop_reason
  end_turn / max_tokens / tool_use / stop_sequence; usage incl. cache_read_input_tokens.

Not supported (clear 400 instead of guessing)
  document/PDF, search_result, server tools (web search etc.), image sources other than base64/url.
  Ignored: cache_control, metadata, context_management, redacted_thinking, tool_result.is_error,
  thinking signatures.

Faithfulness: tool calls are passed through exactly as Tabby parsed them. If Tabby returns tool-call
arguments that are not a JSON object, the bridge returns an error; it never repairs them.

Known TabbyAPI behaviour (exllamav3 build, tested against it)
  - tool_choice "required" and named tools are accepted but NOT enforced (the model may answer with
    text or call another tool). tool_choice "none" is not enforced either (the model writes raw
    <tool_call> XML as text), so for "none" the bridge leaves out the tools entirely.
  - Tool calls arrive all at once (complete arguments, possibly several in one chunk). The bridge
    also handles incremental argument deltas; either way it buffers each call's arguments and emits
    one validated input_json_delta when the block closes.
  - The streamed stop chunk says eos_reason="stop_string" but not which string; stop_sequence is
    reported only when unambiguous (non-streaming responses carry stop_str).

Security: refuses any request with an Origin header (403) and all OPTIONS (403), never sends CORS
headers, checks Host is a loopback name, and with --key-file requires the key as x-api-key or
Authorization: Bearer (hmac.compare_digest).
"""
import argparse
import hmac
import json
import re
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx

IMAGE_TOKENS = 1000          # count_tokens estimate per image (a ~1000x700 screenshot is ~1000 for Qwen3.8)
MAX_BODY = 64 * 1024 * 1024  # largest request body accepted
PING_EVERY = 10.0            # seconds of upstream silence (e.g. long prefill) before an SSE ping
BILLING_PREFIX = "x-anthropic-billing-header:"
# --effort map: Claude effort level -> Qwen3.8 reasoning_effort (template knows low / medium / xhigh)
EFFORT_MAP = {"low": "low", "medium": "medium", "high": "medium", "xhigh": "xhigh", "max": "xhigh"}
CFG = argparse.Namespace()   # filled in main()


class BridgeError(Exception):
    def __init__(self, status, etype, message):
        super().__init__(message)
        self.status, self.etype, self.message = status, etype, message


def bad_request(msg):
    return BridgeError(400, "invalid_request_error", msg)


# ---------------------------------------------------------------- request translation

def text_of(content, where):
    """System content (string or blocks) -> plain text."""
    if isinstance(content, str):
        return content
    parts = []
    for b in content or []:
        if b.get("type") != "text":
            raise bad_request(f"{where}: only text blocks are supported, got {b.get('type')!r}")
        if not b["text"].startswith(BILLING_PREFIX):   # per-request noise; would break prefix caching
            parts.append(b["text"])
    return "\n\n".join(parts)


def image_part(block):
    src = block.get("source") or {}
    if src.get("type") == "base64":
        url = f"data:{src['media_type']};base64,{src['data']}"
    elif src.get("type") == "url":
        url = src["url"]                                # Tabby fetches it itself
    else:
        raise bad_request(f"image source type {src.get('type')!r} is not supported (use base64 or url)")
    return {"type": "image_url", "image_url": {"url": url}}


def tool_result_message(block):
    content = block.get("content")
    parts = []
    if isinstance(content, str):
        parts.append({"type": "text", "text": content})
    for b in content if isinstance(content, list) else []:
        if b.get("type") == "text":
            parts.append({"type": "text", "text": b["text"]})
        elif b.get("type") == "image":
            parts.append(image_part(b))                 # Tabby accepts images in tool messages
        else:
            raise bad_request(f"tool_result content block {b.get('type')!r} is not supported")
    if all(p["type"] == "text" for p in parts):         # plain string renders exactly like the template expects
        parts = "\n".join(p["text"] for p in parts)
    return {"role": "tool", "tool_call_id": block["tool_use_id"], "content": parts}


def user_messages(content):
    """One Anthropic user turn -> [tool messages..., user message]. Tool results go first so they
    directly follow the assistant message that made the calls."""
    if isinstance(content, str):
        return [{"role": "user", "content": content}]
    tools, parts = [], []
    for b in content:
        t = b.get("type")
        if t == "text":
            parts.append({"type": "text", "text": b["text"]})
        elif t == "image":
            parts.append(image_part(b))
        elif t == "tool_result":
            tools.append(tool_result_message(b))
        else:
            raise bad_request(f"user content block {t!r} is not supported by this bridge")
    return tools + ([{"role": "user", "content": parts}] if parts else [])


def assistant_message(content):
    if isinstance(content, str):
        return {"role": "assistant", "content": content}
    text, reasoning, calls = [], [], []
    for b in content:
        t = b.get("type")
        if t == "text":
            text.append(b["text"])
        elif t == "thinking":
            reasoning.append(b.get("thinking", ""))
        elif t == "redacted_thinking":
            continue
        elif t == "tool_use":
            calls.append({"id": b["id"], "type": "function",
                          "function": {"name": b["name"],
                                       "arguments": json.dumps(b.get("input") or {}, ensure_ascii=False)}})
        else:
            raise bad_request(f"assistant content block {t!r} is not supported by this bridge")
    msg = {"role": "assistant", "content": "".join(text) if text or not calls else None}
    if reasoning:
        msg["reasoning_content"] = "\n".join(reasoning)
    if calls:
        msg["tool_calls"] = calls
    return msg


def translate_request(req):
    system = [text_of(req["system"], "system")] if req.get("system") else []
    msgs = []
    for m in req.get("messages") or []:
        role = m.get("role")
        if role == "system":            # Claude Code sends these mid-conversation; Qwen only allows one, first
            system.append(text_of(m.get("content"), "system message"))
        elif role == "user":
            msgs.extend(user_messages(m.get("content")))
        elif role == "assistant":
            msgs.append(assistant_message(m.get("content")))
        else:
            raise bad_request(f"unknown message role {role!r}")
    system = [s for s in system if s]
    if system:
        msgs.insert(0, {"role": "system", "content": "\n\n".join(system)})

    out = {"messages": msgs, "max_tokens": req.get("max_tokens")}
    if CFG.model_name:
        out["model"] = CFG.model_name   # Tabby ignores the name and uses the loaded model
    for k in ("temperature", "top_p", "top_k"):
        if req.get(k) is not None:
            out[k] = req[k]
    if req.get("stop_sequences"):
        out["stop"] = list(req["stop_sequences"])

    thinking = req.get("thinking") or {}
    tvars = {"enable_thinking": thinking.get("type") != "disabled"}
    effort = (req.get("output_config") or {}).get("effort")
    if CFG.effort == "map":
        # Claude's scale is shifted vs Qwen's: Claude Code's default "high" would become Qwen's xhigh, which adds
        # "validate key assumptions, consider plausible alternatives" to the system prompt (over-long runs).
        effort = EFFORT_MAP.get(effort, "medium")
    elif CFG.effort != "passthrough":
        effort = CFG.effort
    if tvars["enable_thinking"] and effort in ("low", "medium", "xhigh"):
        tvars["reasoning_effort"] = effort  # Qwen3.8 template knows xhigh (default)/medium/low only
    out["chat_template_kwargs"] = tvars
    if thinking.get("type") == "enabled" and thinking.get("budget_tokens"):
        out["reasoning_budget_tokens"] = thinking["budget_tokens"]

    tools, choice = req.get("tools") or [], req.get("tool_choice") or {}
    if tools and choice.get("type") != "none":
        oai_tools = []
        for t in tools:
            if "input_schema" not in t:
                raise bad_request(f"tool {t.get('name')!r} has no input_schema (server tools are not supported)")
            fn = {"name": t["name"], "parameters": t["input_schema"]}
            if t.get("description"):
                fn["description"] = t["description"]
            oai_tools.append({"type": "function", "function": fn})
        out["tools"] = oai_tools
        ct = choice.get("type", "auto")
        if ct == "any":
            out["tool_choice"] = "required"            # accepted but not enforced by Tabby
        elif ct == "tool":
            out["tool_choice"] = {"type": "function", "function": {"name": choice["name"]}}
        elif ct == "auto":
            out["tool_choice"] = "auto"
        else:
            raise bad_request(f"tool_choice type {ct!r} is not supported")
        if choice.get("disable_parallel_tool_use"):
            out["parallel_tool_calls"] = False
    return out


# ---------------------------------------------------------------- response translation

def stop_reason(finish, eos_reason, has_tools):
    if has_tools or finish == "tool_calls":
        return "tool_use"
    if finish == "length":
        return "max_tokens"
    if eos_reason == "stop_string":
        return "stop_sequence"
    return "end_turn"


def stop_sequence(reason, stop_str, req):
    if reason != "stop_sequence":
        return None
    seqs = req.get("stop_sequences") or []
    return stop_str if stop_str in seqs else (seqs[0] if len(seqs) == 1 else None)


def anthropic_usage(u):
    u = u or {}
    cached = (u.get("prompt_tokens_details") or {}).get("cached_tokens") or 0
    return {"input_tokens": max((u.get("prompt_tokens") or 0) - cached, 0),
            "cache_read_input_tokens": cached, "cache_creation_input_tokens": 0,
            "output_tokens": u.get("completion_tokens") or 0}


def parse_arguments(name, args):
    try:
        val = json.loads(args) if args.strip() else {}
    except ValueError as e:
        raise BridgeError(502, "api_error", f"upstream tool call {name!r} has invalid JSON arguments ({e}): {args[:500]}")
    if not isinstance(val, dict):
        raise BridgeError(502, "api_error", f"upstream tool call {name!r} arguments are not a JSON object: {args[:500]}")
    return val


def translate_response(resp, req):
    ch = resp["choices"][0]
    m = ch.get("message") or {}
    blocks = []
    if m.get("reasoning_content"):
        blocks.append({"type": "thinking", "thinking": m["reasoning_content"], "signature": ""})
    if m.get("content"):
        blocks.append({"type": "text", "text": m["content"]})
    for tc in m.get("tool_calls") or []:
        fn = tc["function"]
        blocks.append({"type": "tool_use", "id": tc["id"], "name": fn["name"],
                       "input": parse_arguments(fn["name"], fn.get("arguments") or "")})
    reason = stop_reason(ch.get("finish_reason"), ch.get("eos_reason"), bool(m.get("tool_calls")))
    return {"id": "msg_" + uuid.uuid4().hex, "type": "message", "role": "assistant",
            "model": req.get("model"), "content": blocks, "stop_reason": reason,
            "stop_sequence": stop_sequence(reason, ch.get("stop_str"), req),
            "usage": anthropic_usage(resp.get("usage"))}


def upstream_error(r):
    """Upstream non-2xx -> BridgeError with Anthropic error type/status."""
    try:
        body = json.loads(r.read())
        err = body.get("error") if isinstance(body.get("error"), dict) else {}
        msg = err.get("message") or body.get("detail") or body
        code = err.get("code")
    except ValueError:
        msg, code = r.text.strip() or r.reason_phrase, None
    msg = msg if isinstance(msg, str) else json.dumps(msg)
    # Claude Code recognises Anthropic's "prompt is too long" wording and reacts (compaction)
    m = re.search(r"Prompt length (\d+) exceeds the available context size of (\d+)", msg)
    if code == "context_length_exceeded" or m:
        detail = f"{m.group(1)} tokens > {m.group(2)} maximum" if m else "exceeds the context window"
        return BridgeError(400, "invalid_request_error", f"prompt is too long: {detail} (upstream: {msg})")
    s = r.status_code
    etype = {400: "invalid_request_error", 401: "authentication_error", 403: "permission_error",
             404: "not_found_error", 413: "request_too_large", 422: "invalid_request_error",
             429: "rate_limit_error", 503: "overloaded_error"}.get(s, "api_error")
    return BridgeError(400 if s == 422 else s if s < 600 else 502, etype, f"upstream {s}: {msg}")


class SSEWriter:
    """Turns OpenAI chunks into Anthropic stream events. One open block at a time; indices only grow."""

    def __init__(self, handler, req):
        self.h, self.req = handler, req
        self.lock = threading.Lock()
        self.last_write = time.monotonic()
        self.index = -1
        self.kind = None          # "thinking" | "text" | "tool" | None
        self.calls = {}           # upstream tool index -> {"block", "id", "name", "args": [], "closed"}
        self.cur_call = None
        self.finish = self.eos = self.stop_str = None
        self.usage = None
        self.first_token = None
        self.n_tools = 0

    def send(self, etype, data):
        data = {"type": etype, **data}
        with self.lock:
            self.h.wfile.write(f"event: {etype}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n".encode())
            self.h.wfile.flush()
            self.last_write = time.monotonic()

    def ping_loop(self, stop):
        while not stop.wait(1.0):
            if time.monotonic() - self.last_write > PING_EVERY:
                try:
                    self.send("ping", {})
                except OSError:
                    return

    def open(self, kind, block):
        self.close()
        self.index += 1
        self.kind = kind
        self.send("content_block_start", {"index": self.index, "content_block": block})

    def close(self):
        if self.kind == "thinking":     # Anthropic sends signature_delta right before the stop
            self.send("content_block_delta", {"index": self.index,
                                              "delta": {"type": "signature_delta", "signature": ""}})
        elif self.kind == "tool":       # emit the buffered arguments once, validated
            c = self.cur_call
            c["closed"] = True
            args = "".join(c["args"])
            parse_arguments(c["name"], args)
            if args.strip():
                self.send("content_block_delta", {"index": self.index,
                                                  "delta": {"type": "input_json_delta", "partial_json": args}})
        if self.kind:
            self.send("content_block_stop", {"index": self.index})
        self.kind = None

    def delta(self, kind, field, value):
        if self.kind != kind:
            self.open(kind, {"type": kind, kind: "", **({"signature": ""} if kind == "thinking" else {})})
        self.send("content_block_delta", {"index": self.index, "delta": {"type": f"{kind}_delta", field: value}})

    def chunk(self, c):
        if c.get("error"):
            e = c["error"]
            raise BridgeError(500, "api_error", f"upstream: {e.get('message', e) if isinstance(e, dict) else e}")
        if c.get("usage"):
            self.usage = c["usage"]
        for ch in c.get("choices") or []:
            d = ch.get("delta") or {}
            if (d.get("reasoning_content") or d.get("content") or d.get("tool_calls")) and not self.first_token:
                self.first_token = time.monotonic()
            if d.get("reasoning_content"):
                self.delta("thinking", "thinking", d["reasoning_content"])
            if d.get("content"):
                self.delta("text", "text", d["content"])
            for tc in d.get("tool_calls") or []:
                self.tool_delta(tc)
            if ch.get("finish_reason"):
                self.finish, self.eos = ch["finish_reason"], ch.get("eos_reason")
                self.stop_str = ch.get("stop_str")

    def tool_delta(self, tc):
        i = tc.get("index", len(self.calls))
        fn = tc.get("function") or {}
        call = self.calls.get(i)
        if call is None:                # first fragment of a new call: needs id and name
            if not tc.get("id") or not fn.get("name"):
                raise BridgeError(502, "api_error", f"upstream tool call without id/name: {json.dumps(tc)[:300]}")
            call = self.calls[i] = {"id": tc["id"], "name": fn["name"], "args": [], "closed": False}
            self.open("tool", {"type": "tool_use", "id": call["id"], "name": call["name"], "input": {}})
            self.cur_call = call
            self.n_tools += 1
        elif call["closed"] or call is not self.cur_call:
            raise BridgeError(502, "api_error", "upstream interleaved tool call deltas; cannot translate")
        call["args"].append(fn.get("arguments") or "")

    def finish_message(self):
        self.close()
        reason = stop_reason(self.finish, self.eos, self.n_tools > 0)
        self.send("message_delta", {"delta": {"stop_reason": reason,
                                              "stop_sequence": stop_sequence(reason, self.stop_str, self.req)},
                                    "usage": anthropic_usage(self.usage)})
        self.send("message_stop", {})
        return reason


# ---------------------------------------------------------------- HTTP server

def log(msg):
    print(time.strftime("%H:%M:%S ") + msg, file=sys.stderr, flush=True)


def usage_stats(u):
    n = u["input_tokens"] + u["cache_read_input_tokens"]
    return {"in": f"{n}(cached {u['cache_read_input_tokens']})", "out": u["output_tokens"]}


def anthropic_error(status, etype, message):
    return status, {"type": "error", "error": {"type": etype, "message": message}}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "anthropic-bridge"

    def log_message(self, *a):          # replaced by our own one-line log
        pass

    def send_json(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def guard(self):
        """Returns an error tuple if the request must be refused, else None."""
        if self.headers.get("Origin") is not None or self.command == "OPTIONS":
            return anthropic_error(403, "permission_error", "browser requests (Origin header / OPTIONS) are refused")
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]")
        if host not in ("127.0.0.1", "localhost", "::1"):     # DNS-rebinding guard
            return anthropic_error(403, "permission_error", f"unexpected Host header {host!r}")
        if CFG.client_key:
            auth = self.headers.get("Authorization") or ""
            given = self.headers.get("x-api-key") or (auth[7:] if auth[:7].lower() == "bearer " else "")
            if not hmac.compare_digest(given.encode(), CFG.client_key.encode()):
                return anthropic_error(401, "authentication_error", "invalid or missing API key")
        return None

    def handle_any(self):
        t0 = time.monotonic()
        self.stats = {"in": "-", "out": "-", "stop": "-", "ttft": None}
        path = self.path.split("?", 1)[0]
        status = 500
        try:
            refused = self.guard()
            if refused:
                status = refused[0]
                self.discard_body()
                self.send_json(*refused)
            elif self.command == "POST" and path == "/v1/messages":
                status = self.messages(self.read_json())
            elif self.command == "POST" and path == "/v1/messages/count_tokens":
                status = 200
                self.send_json(200, self.count_tokens(self.read_json()))
            elif self.command == "GET" and path == "/v1/models":
                status = 200
                self.send_json(200, self.models())
            else:
                status = 404
                self.discard_body()
                self.send_json(*anthropic_error(404, "not_found_error", f"no route {self.command} {path}"))
        except BridgeError as e:
            status = e.status
            self.send_json(*anthropic_error(e.status, e.etype, e.message))
        except httpx.HTTPError as e:
            status = 502
            self.send_json(*anthropic_error(502, "api_error", f"upstream unreachable: {e!r}"))
        except (BrokenPipeError, ConnectionResetError):
            status = 499                # client went away
            self.close_connection = True
        s = self.stats
        ttft = f"{s['ttft'] - t0:.2f}s" if s["ttft"] else "-"
        log(f"{self.command} {path} {status} in={s['in']} out={s['out']} stop={s['stop']} "
            f"ttft={ttft} total={time.monotonic() - t0:.2f}s")

    do_GET = do_POST = do_PUT = do_DELETE = do_PATCH = do_OPTIONS = do_HEAD = handle_any

    def discard_body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if 0 < n <= MAX_BODY:
            self.rfile.read(n)
        elif n:
            self.close_connection = True

    def read_json(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            self.close_connection = True
            raise BridgeError(413, "request_too_large", f"body larger than {MAX_BODY} bytes")
        try:
            body = json.loads(self.rfile.read(n))
        except ValueError as e:
            raise bad_request(f"body is not valid JSON: {e}")
        if not isinstance(body, dict):
            raise bad_request("body must be a JSON object")
        return body

    def debug_dump(self, label, obj):
        if CFG.debug:   # base64 images shortened so the dump stays readable
            s = re.sub(r'(data:[^;"]+;base64,)[A-Za-z0-9+/=]{64,}', r"\1<...>", json.dumps(obj, ensure_ascii=False))
            log(f"{label}: {s}")

    def messages(self, req):
        body = translate_request(req)
        body["stream"] = bool(req.get("stream"))
        if body["stream"]:
            body["stream_options"] = {"include_usage": True}
        self.debug_dump("translated request", body)
        url = CFG.upstream + "/v1/chat/completions"
        if not body["stream"]:
            r = CLIENT.post(url, json=body)
            if r.status_code >= 400:
                raise upstream_error(r)
            self.stats["ttft"] = time.monotonic()
            out = translate_response(r.json(), req)
            self.stats.update(usage_stats(out["usage"]), stop=out["stop_reason"])
            self.send_json(200, out)
            return 200
        with CLIENT.stream("POST", url, json=body) as r:
            if r.status_code >= 400:    # errors arrive before any SSE output, so they stay plain JSON
                raise upstream_error(r)
            return self.relay_stream(r, req)

    def relay_stream(self, r, req):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")    # no length / chunking: the stream ends at close
        self.end_headers()
        self.close_connection = True
        w = SSEWriter(self, req)
        w.send("message_start", {"message": {
            "id": "msg_" + uuid.uuid4().hex, "type": "message", "role": "assistant", "model": req.get("model"),
            "content": [], "stop_reason": None, "stop_sequence": None,
            "usage": {"input_tokens": 0, "output_tokens": 0}}})  # real numbers come in message_delta
        stop = threading.Event()
        threading.Thread(target=w.ping_loop, args=(stop,), daemon=True).start()
        try:
            for line in r.iter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                w.chunk(json.loads(data))
            reason = w.finish_message()
        except BridgeError as e:        # headers are already sent: report through an SSE error event
            w.send("error", {"error": {"type": e.etype, "message": e.message}})
            reason = f"error({e.message[:80]})"
        except httpx.HTTPError as e:
            w.send("error", {"error": {"type": "api_error", "message": f"upstream stream failed: {e!r}"}})
            reason = "error(upstream)"
        finally:
            stop.set()
        self.stats.update(usage_stats(anthropic_usage(w.usage)), stop=reason, ttft=w.first_token)
        return 200

    def count_tokens(self, req):
        body = translate_request({**req, "max_tokens": 1})
        images = 0
        for m in body["messages"]:      # images: flat estimate (rendering them would run the vision encoder)
            if isinstance(m.get("content"), list):
                images += sum(p["type"] == "image_url" for p in m["content"])
                m["content"] = [p for p in m["content"] if p["type"] != "image_url"] or ""
        r = CLIENT.post(CFG.upstream + "/v1/apply-template", json=body)
        if r.status_code >= 400:
            raise upstream_error(r)
        r2 = CLIENT.post(CFG.upstream + "/v1/token/encode", json={"text": r.json()["prompt"], "add_bos_token": False})
        if r2.status_code >= 400:
            raise upstream_error(r2)
        n = r2.json()["length"] + images * IMAGE_TOKENS
        self.stats["in"] = n
        return {"input_tokens": n}

    def models(self):
        r = CLIENT.get(CFG.upstream + "/v1/model")   # the loaded model (/v1/models lists every model dir)
        if r.status_code >= 400:
            raise upstream_error(r)
        ids = [CFG.model_name or r.json()["id"]]
        data = [{"type": "model", "id": i, "display_name": i, "created_at": "1970-01-01T00:00:00Z"} for i in ids]
        return {"data": data, "has_more": False, "first_id": ids[0] if ids else None,
                "last_id": ids[-1] if ids else None}


def read_key_file(path):
    """TabbyAPI api_tokens.yml (`api_key: ...` line) or a file containing just the key."""
    text = open(path, encoding="utf-8").read()
    m = re.search(r"""^\s*api_key\s*:\s*["']?([^"'\s#]+)""", text, re.M)
    if m:
        return m.group(1)
    lines = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.strip().startswith("#")]
    if len(lines) == 1 and ":" not in lines[0]:
        return lines[0]
    raise SystemExit(f"{path}: no 'api_key:' line and not a single-line key file")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--listen", default="127.0.0.1:8182", help="127.0.0.1:PORT (loopback only)")
    ap.add_argument("--upstream", default="http://127.0.0.1:8181", help="TabbyAPI base URL")
    ap.add_argument("--upstream-key", help="key sent upstream as Bearer (default: the --key-file key)")
    ap.add_argument("--key-file", help="require clients to send this key (Tabby api_tokens.yml or plain file)")
    ap.add_argument("--model-name", help="model name sent upstream and listed by /v1/models")
    ap.add_argument("--debug", action="store_true", help="log translated requests (images elided)")
    ap.add_argument("--effort", choices=["map", "passthrough", "low", "medium", "xhigh"], default="map",
                    help="map (default): Claude low/medium/high/xhigh/max -> Qwen low/medium/medium/xhigh/xhigh, "
                         "unset -> medium; low|medium|xhigh: force that level; passthrough: old behaviour "
                         "(client low/medium only, anything else -> template default xhigh)")
    global CFG, CLIENT
    CFG = ap.parse_args()
    host, _, port = CFG.listen.rpartition(":")
    if host != "127.0.0.1":
        raise SystemExit("--listen must be 127.0.0.1:PORT")
    CFG.upstream = CFG.upstream.rstrip("/")
    CFG.client_key = read_key_file(CFG.key_file) if CFG.key_file else None
    up_key = CFG.upstream_key or CFG.client_key
    headers = {"Authorization": f"Bearer {up_key}"} if up_key else {}
    # read timeout applies between chunks; a long prefill on a full context can take minutes
    CLIENT = httpx.Client(headers=headers, timeout=httpx.Timeout(900.0, connect=10.0))
    srv = ThreadingHTTPServer((host, int(port)), Handler)
    srv.daemon_threads = True
    log(f"listening on http://{CFG.listen} -> {CFG.upstream} (client auth {'on' if CFG.client_key else 'off'}, effort {CFG.effort})")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
