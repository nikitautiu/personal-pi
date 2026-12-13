# Warm every prompt-tail length (tokens past the last 256-token page boundary) once, with a short
# generation, so per-shape Triton compiles / CUDA-graph captures happen now and not on user turns.
import re, sys, os, time, random, httpx
key = re.search(r'^api_key: *(\S+)', open(os.path.expanduser('~/.config/llm-serve/api_tokens.yml')).read(), re.M).group(1)
H = {"Authorization": "Bearer " + key}; U = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8183"
c = httpx.Client(headers=H, timeout=600)
def ntok(t): return c.post(U + "/v1/token/encode", json={"text": t, "add_bos_token": False}).json()["length"]
rng = random.Random(0)
words = [w + str(i) for w in "alpha beta gamma delta kappa sigma omega theta".split() for i in range(10)]
t0 = time.time(); slow = 0
MAXT = int(sys.argv[2]) if len(sys.argv) > 2 else 256
for r in range(1, MAXT + 1):
    # head: random words so nothing is cached between iterations; then exactly r tokens of " x"
    head = "<|im_start|>user\n" + " ".join(rng.choice(words) for _ in range(300))
    n = ntok(head); head += " x" * (512 - n % 256 if n % 256 else 256)   # pad head to a page boundary
    prompt = head + " x" * r
    t = time.time()
    u = c.post(U + "/v1/completions", json={"prompt": prompt, "max_tokens": 24, "temperature": 1.0}).json()["usage"]
    dt = time.time() - t; slow += dt > 1.5
    if dt > 1.5: print(f"tail {r}: {u['prompt_tokens']} tok ({u['prompt_tokens'] % 256} past page) {dt:.2f}s", flush=True)
print(f"warmed {MAXT} tail lengths in {time.time()-t0:.0f}s, {slow} slow", flush=True)
