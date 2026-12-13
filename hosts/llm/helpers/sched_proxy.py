#!/usr/bin/env python3
"""Fair scheduler in front of TabbyAPI (2026-11-05, backlog E1).

TabbyAPI serves requests FIFO; with several pi windows + spawned agents a 99%-cached short turn can wait minutes
behind another session's long job. This proxy holds generation requests and releases at most SLOTS at a time
(= Tabby's max_batch_size), choosing the next one by:
  1. aging: a request waiting > AGING_S seconds goes first (oldest first), so nothing starves;
  2. otherwise shortest estimated work first: new prompt tokens (vs that session's previous request, which is
     what Tabby will actually prefill) + an output allowance.
Session = hash of the first user message (main windows, /spawn children and subagents differ).
Everything else (/v1/model, /v1/status, ...) passes straight through. Streams are relayed chunk by chunk; if the
client disconnects, the upstream request is closed (Tabby stops the job).

usage: sched_proxy.py --listen 127.0.0.1:8183 [--listen 192.168.1.5:8183 ...] --upstream http://127.0.0.1:8184
                      [--slots 1] [--aging 20]
One listener per --listen address (IPv4 or a name), all sharing one queue. IP_FREEBIND: an address that appears
later (Tailscale's) still binds. 0.0.0.0 is refused: list the addresses.
Logs one line per request to stderr: session, est tokens, queue wait, total time.
"""
import argparse, hashlib, json, socket, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx

GEN_PATHS = ("/v1/chat/completions", "/v1/completions")
OUT_ALLOWANCE = 600          # tokens of expected output per request, in "prefill-equivalent" units / 4
HOP = {"connection", "keep-alive", "transfer-encoding", "te", "trailer", "upgrade", "proxy-connection",
       "content-length", "host", "accept-encoding"}


class Scheduler:
    def __init__(self, slots, aging):
        self.slots, self.aging = slots, aging
        self.cv = threading.Condition()
        self.waiting = []            # dicts: id, session, cost, t
        self.running = 0
        self.last_len = {}           # session -> chars of the previous prompt
        self.seq = 0

    def acquire(self, session, chars):
        with self.cv:
            prev = self.last_len.get(session, 0)
            new_chars = chars - prev if chars >= prev else chars       # shorter = new branch / compaction
            self.last_len[session] = chars
            self.seq += 1
            job = {"id": self.seq, "session": session, "cost": new_chars / 3.3 + OUT_ALLOWANCE, "t": time.time()}
            self.waiting.append(job)
            while not (self.running < self.slots and self._pick() is job):
                self.cv.wait(timeout=1.0)
            self.waiting.remove(job)
            self.running += 1
            return job, time.time() - job["t"]

    def _pick(self):
        if not self.waiting:
            return None
        now = time.time()
        aged = [j for j in self.waiting if now - j["t"] > self.aging]
        if aged:
            return min(aged, key=lambda j: j["t"])
        # one request per session in flight order: only each session's oldest waiting job is eligible
        first = {}
        for j in self.waiting:
            first.setdefault(j["session"], j)
        return min(first.values(), key=lambda j: (j["cost"], j["t"]))

    def release(self):
        with self.cv:
            self.running -= 1
            self.cv.notify_all()


def session_of(body):
    try:
        msgs = json.loads(body).get("messages") or []
    except Exception:
        return "raw", len(body)
    first = next((m for m in msgs if m.get("role") == "user"), None)
    c = first.get("content") if first else ""
    if isinstance(c, list):
        c = "".join(p.get("text", "") for p in c if isinstance(p, dict))
    return hashlib.sha1(str(c)[:2000].encode()).hexdigest()[:10], len(body)


def make_handler(upstream, sched, client):
    class H(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *a):
            pass

        def _relay(self, method):
            n = int(self.headers.get("content-length") or 0)
            body = self.rfile.read(n) if n else b""
            hdrs = {k: v for k, v in self.headers.items() if k.lower() not in HOP}
            gen = method == "POST" and self.path.split("?")[0] in GEN_PATHS
            job, wait, t0 = None, 0.0, time.time()
            if gen:
                sess, chars = session_of(body)
                job, wait = sched.acquire(sess, chars)
            try:
                with client.stream(method, upstream + self.path, content=body, headers=hdrs, timeout=None) as r:
                    self.send_response(r.status_code)
                    for k, v in r.headers.items():
                        if k.lower() not in HOP:
                            self.send_header(k, v)
                    self.send_header("Transfer-Encoding", "chunked")
                    self.end_headers()
                    try:
                        for chunk in r.iter_raw():
                            if chunk:
                                self.wfile.write(b"%x\r\n%s\r\n" % (len(chunk), chunk))
                                self.wfile.flush()
                        self.wfile.write(b"0\r\n\r\n"); self.wfile.flush()
                    except (BrokenPipeError, ConnectionResetError):
                        pass        # client went away; leaving the with-block closes upstream -> Tabby aborts
            except httpx.HTTPError as e:
                try:
                    msg = json.dumps({"error": f"scheduler upstream error: {e}"}).encode()
                    self.send_response(502); self.send_header("content-type", "application/json")
                    self.send_header("content-length", str(len(msg))); self.end_headers(); self.wfile.write(msg)
                except Exception:
                    pass
            finally:
                if job:
                    sched.release()
                    print(f"{time.strftime('%T')} sched #{job['id']} s={job['session']} est={int(job['cost'])} "
                          f"wait={wait:.1f}s total={time.time() - t0:.1f}s q={len(sched.waiting)}", file=sys.stderr, flush=True)

        def do_GET(self):
            self._relay("GET")

        def do_POST(self):
            self._relay("POST")

        def do_DELETE(self):
            self._relay("DELETE")

    return H


class FreeBindServer(ThreadingHTTPServer):
    daemon_threads = True

    def server_bind(self):
        self.socket.setsockopt(socket.IPPROTO_IP, getattr(socket, "IP_FREEBIND", 15), 1)
        super().server_bind()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--listen", action="append", help="host:port, repeatable (default 127.0.0.1:8183)")
    ap.add_argument("--upstream", default="http://127.0.0.1:8184")
    ap.add_argument("--slots", type=int, default=1)
    ap.add_argument("--aging", type=float, default=20.0)
    a = ap.parse_args()
    listen = a.listen or ["127.0.0.1:8183"]
    client = httpx.Client(limits=httpx.Limits(max_connections=64, max_keepalive_connections=16))
    handler = make_handler(a.upstream.rstrip("/"), Scheduler(a.slots, a.aging), client)
    servers = []
    for addr in listen:
        host, port = addr.rsplit(":", 1)
        if host in ("0.0.0.0", "", "*", "::", "[::]"):
            sys.exit(f"sched_proxy: refusing to listen on {addr!r}: list the addresses")
        servers.append(FreeBindServer((host, int(port)), handler))
    print(f"sched_proxy {' '.join(listen)} -> {a.upstream} slots={a.slots} aging={a.aging}s", file=sys.stderr, flush=True)
    for srv in servers[1:]:
        threading.Thread(target=srv.serve_forever, daemon=True).start()
    servers[0].serve_forever()


if __name__ == "__main__":
    main()
