// images-harness: images are downscaled by default; full detail needs a stated reason.
// - `read` of an image: re-encoded at <= MAX px (default 768) as JPEG q85 with a note (original size, scale, token
//   cost); the full note on the first downscale of a run, a short one after. JPEG, not PNG: OpenRouter refuses a
//   request over 30 MB of images, and with ~500 KB PNGs that hit every ~50-65 images, each 413 forcing a
//   compaction (14 of 16 in one remote session, 2026-11-28..30). zoom_image stays PNG (fine detail is its job).
// - tool zoom_image {path, reason, x?, y?, width?, height?}: region in ORIGINAL pixels at native resolution,
//   or the whole image at full size (pi still caps tool images at its 2000 px provider limit).
//   Reasons are logged in the session (harness-log), nothing is written into the project.
// - If ImageMagick fails on a read image, the image is replaced by a note: an unchecked tiny image breaks the
//   whole Tabby session (see MIN_SIDE).
// Env: IMAGE_MAX_PX (768), IMAGES_DISABLE=1 (alias IMAGE_ZOOM_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { execFile } from "node:child_process";
import { HT, LOG, normPath, disabled } from "../_lib/harness.ts";

const MAX = Number(process.env.IMAGE_MAX_PX ?? 768);
// Qwen's vision encoder rejects images with a side < 32 px (Tabby 500 "must be larger than factor:32"), and the
// bad image then breaks every later request of the session (seen 2026-11-05). Keep every side >= MIN_SIDE.
const MIN_SIDE = 64;
const tok = (w: number, h: number) => Math.round((w * h) / 1024);

function magick(args: string[], encoding: "buffer" | "utf8" = "buffer"): Promise<any> {
  return new Promise((res, rej) => execFile("magick", args, { encoding: encoding as any, maxBuffer: 64 << 20, timeout: 15000 },
    (err, out) => (err ? rej(err) : res(out))));
}
async function dims(file: string): Promise<[number, number]> {
  const s = String(await magick(["identify", "-format", "%w %h\n", file + "[0]"], "utf8")).trim().split(/\s+/);
  return [Number(s[0]), Number(s[1])];
}

export default function (pi: ExtensionAPI) {
  if (disabled("IMAGES", "IMAGE_ZOOM")) return;
  let downscales = 0;   // in this run: the full note once, then the short form
  pi.on("before_agent_start", async () => { downscales = 0; });

  pi.on("tool_result", async (event: any, ctx: any) => {
    if (event.toolName !== "read" || event.isError) return;
    const parts = event.content ?? [];
    const img = parts.findIndex((c: any) => c.type === "image");
    if (img < 0) return;
    const file = normPath(ctx.cwd, event.input.path);
    let W: number, H: number;
    const failed = (e: any) => {
      LOG(pi, "images-harness", "magick-failed", { path: event.input.path, error: String(e?.message ?? e).slice(0, 200) });
      return { content: [...parts.filter((_c: any, i: number) => i !== img), { type: "text",
        text: `${HT(ctx)} image could not be checked (ImageMagick failed), so it is not shown. Tell the user if you need it.` }] };
    };
    try { [W, H] = await dims(file); } catch (e) { return failed(e); }
    if (W <= MAX && H <= MAX && W >= MIN_SIDE && H >= MIN_SIDE) return;
    if (W < MIN_SIDE || H < MIN_SIDE) {   // tiny/extreme image: enlarge (pixel-exact) and pad so every side >= MIN_SIDE
      const f = Math.max(1, Math.ceil(MIN_SIDE / Math.max(Math.min(W, H), 1)));
      const w = Math.min(W * f, MAX), h = Math.min(H * f, MAX), ew = Math.max(w, MIN_SIDE), eh = Math.max(h, MIN_SIDE);
      let buf: Buffer;
      try {
        buf = await magick([file + "[0]", "-filter", "point", "-resize", `${w}x${h}`, "-background", "white",
          "-gravity", "center", "-extent", `${ew}x${eh}`, "png:-"]);
      } catch (e) { return failed(e); }
      const kept = parts.filter((_c: any, i: number) => i !== img);
      LOG(pi, "images-harness", "enlarged", { W, H });
      return { content: [...kept, { type: "text", text: `${HT(ctx)} small image ${W}x${H} shown enlarged to ${ew}x${eh} (the vision encoder needs >= 32 px per side).` },
        { type: "image", data: buf.toString("base64"), mimeType: "image/png" }] };
    }
    const s = Math.max(W, H) / MAX, w = Math.max(Math.round(W / s), MIN_SIDE), h = Math.max(Math.round(H / s), MIN_SIDE);
    let buf: Buffer;
    try {
      buf = await magick([file + "[0]", "-resize", `${MAX}x${MAX}>`, "-background", "white", "-alpha", "remove",
        "-alpha", "off", "-gravity", "center", "-extent", `${w}x${h}`, "-quality", "85", "jpg:-"]);   // extent pads extreme aspect ratios up to MIN_SIDE
    } catch (e) { return failed(e); }
    // the warning leads: small text read off the downscaled image was the observed failure (7 downscales, 2 zooms)
    const note = downscales++ === 0
      ? `${HT(ctx)} small text and fine detail are unreliable at this size: before concluding on them, call ` +
        `zoom_image with a reason and a region in original pixels (original = shown x ${s.toFixed(2)}). Shown at ${w}x${h} ` +
        `(original ${W}x${H}, ~${tok(w, h)} tokens instead of ~${tok(Math.min(W, 2000), Math.min(H, 2000))}).`
      : `${HT(ctx)} downscaled to ${w}x${h} (original ${W}x${H}, original = shown x ${s.toFixed(2)}); zoom_image for fine detail.`;
    const kept = parts.filter((c: any, i: number) => i !== img && !(c.type === "text" && /^\[Image: original/.test(c.text ?? "")))
      .map((c: any) => (c.type === "text" ? { ...c, text: String(c.text).replace(/\n?\[Image: original[^\]]*\]/, "") } : c));
    LOG(pi, "images-harness", "downscaled", { W, H, w, h, bytes: buf.length });
    return { content: [...kept, { type: "text", text: note }, { type: "image", data: buf.toString("base64"), mimeType: "image/jpeg" }] };
  });

  pi.registerTool({
    name: "zoom_image",
    label: "Zoom image",
    description: "View an image file at full detail: a region (x, y, width, height in ORIGINAL pixels) at native " +
      "resolution, or the whole image at full size. Costs ~1 token per 32x32 px. Requires a concrete reason.",
    promptSnippet: "zoom_image: full-detail view of an image region (needs a reason); `read` shows images downscaled",
    parameters: Type.Object({
      path: Type.String({ description: "Image file path" }),
      reason: Type.String({ minLength: 15, description: "Why the downscaled view is not enough (e.g. 'read the 9px build id text')" }),
      x: Type.Optional(Type.Integer({ minimum: 0 })), y: Type.Optional(Type.Integer({ minimum: 0 })),
      width: Type.Optional(Type.Integer({ minimum: 1 })), height: Type.Optional(Type.Integer({ minimum: 1 })),
    }),
    async execute(_id: string, p: any, _signal: any, _onUpdate: any, ctx: any) {
      const file = normPath(ctx.cwd, p.path);
      const [W, H] = await dims(file);
      const region = p.width && p.height;
      const args = [file + "[0]"];
      let w = W, h = H;
      let x = 0, y = 0;
      if (region) {
        // widen small regions around their centre to >= MIN_SIDE (the encoder needs >= 32 px; context helps too)
        w = Math.min(Math.max(p.width, MIN_SIDE), W); h = Math.min(Math.max(p.height, MIN_SIDE), H);
        const cx = (p.x ?? 0) + p.width / 2, cy = (p.y ?? 0) + p.height / 2;
        x = Math.round(Math.min(Math.max(cx - w / 2, 0), W - w)); y = Math.round(Math.min(Math.max(cy - h / 2, 0), H - h));
        args.push("-crop", `${w}x${h}+${x}+${y}`, "+repage");
      }
      if (w < MIN_SIDE || h < MIN_SIDE) {          // tiny source image: upscale so no side is < MIN_SIDE
        const f = Math.ceil(MIN_SIDE / Math.min(w, h)); w *= f; h *= f;
        args.push("-filter", "point", "-resize", `${w}x${h}!`);
      }
      const buf: Buffer = await magick([...args, "png:-"]);
      LOG(pi, "images-harness", "zoom", { path: p.path, region: region ? `${w}x${h}+${x}+${y}` : `full ${W}x${H}`, w, h, reason: String(p.reason).slice(0, 200) });
      const shown = Math.max(w, h) > 2000 ? ` (pi caps it at 2000 px)` : "";
      return {
        content: [{ type: "text", text: `${HT(ctx)} ${region ? "region" : "full image"} ${w}x${h} at native resolution${shown}, ~${tok(Math.min(w, 2000), Math.min(h, 2000))} tokens.` },
                  { type: "image", data: buf.toString("base64"), mimeType: "image/png" }],
        details: { w, h, region: !!region },
      };
    },
  } as any);
}
