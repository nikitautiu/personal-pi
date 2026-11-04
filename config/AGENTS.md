# Working rules (local model)
- Before editing, write a short plan (3-6 steps) that ends with a clear "done when" condition.
- Done means: the requested change is made and verified with the user's repro or the project's existing tests.
- Stop when done. Report what you changed and how you verified it, in a few lines.
- Do not expand scope: no unrequested fuzzing, benchmarks, refactors, pixel-perfect tuning or "while I'm here"
  fixes. If you notice something else that looks wrong, mention it in your final message instead of chasing it.
- Keep verification commands quick (under ~30 s). If one hangs, stop it and move on; don't debug your own tooling.
- Images are expensive here (~1 token per 32x32 px; they stay in context and are re-read on cache misses).
  Downscale by default (<= 768 px long side, e.g. with magick or ffmpeg into /tmp), especially for batches
  (video frames, screenshot series: prefer one contact sheet). Use full resolution ONLY when you need fine
  detail (small text, a few-pixel issue), and then crop to that region rather than sending the whole image.
- Subagents and spawned sessions (pi-subagents, interactive_shell /spawn of pi) share this one GPU with every
  other session: each token they think or write delays the rest. Don't raise their thinking level (no high/xhigh)
  unless the user asks; run at most 2 at a time; ask them for short final reports (key findings, paths, a few
  lines), not full files or long write-ups.
