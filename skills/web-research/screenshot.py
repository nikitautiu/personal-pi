"""Screenshot of a web page through the local Crawl4AI service (headless Chromium): a PNG for `read`.
Usage: python3 -I screenshot.py <url> [out.png] [--wait SECONDS]   (default out: .agent/tmp/screenshot.png)
Reads the token from ~/.config/crawl4ai/env itself, so it never shows up in the conversation."""
import base64, json, os, sys, urllib.request

args = [a for a in sys.argv[1:] if not a.startswith("--")]
wait = float(sys.argv[sys.argv.index("--wait") + 1]) if "--wait" in sys.argv else 2.0
if "--wait" in sys.argv:
    args.remove(sys.argv[sys.argv.index("--wait") + 1])
if not args:
    sys.exit(__doc__)
url, out = args[0], (args[1] if len(args) > 1 else ".agent/tmp/screenshot.png")
token = ""
try:
    for line in open(os.path.expanduser("~/.config/crawl4ai/env")):
        if line.startswith("CRAWL4AI_API_TOKEN="):
            token = line.split("=", 1)[1].strip()
except OSError:
    sys.exit("no ~/.config/crawl4ai/env: the Crawl4AI service isn't set up on this machine")
req = urllib.request.Request("http://127.0.0.1:11235/screenshot", method="POST",
                             data=json.dumps({"url": url, "screenshot_wait_for": wait}).encode(),
                             headers={"content-type": "application/json", "Authorization": f"Bearer {token}"})
try:
    d = json.load(urllib.request.urlopen(req, timeout=90))
except Exception as e:
    sys.exit(f"screenshot failed: {e} (is crawl4ai.service running? systemctl --user status crawl4ai)")
if not d.get("success") or not d.get("screenshot"):
    sys.exit(f"screenshot failed: {str(d)[:300]}")
os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
png = base64.b64decode(d["screenshot"])
open(out, "wb").write(png)
print(f"saved {out} ({len(png) // 1024} KB); view it with read (shown downscaled; zoom_image for detail)")
