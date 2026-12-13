# images-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** shaping, advice note, tool

read images downscaled to 768 as JPEG q85 (~6x smaller than PNG: OpenRouter refuses requests over 30 MB of images; tiny ones padded to 64); the note leads with "small text is unreliable at this size: zoom_image before concluding" on the first downscale of a run, a one-line form after; `zoom_image` with a reason for detail

**Off:** `IMAGES_DISABLE` (old: `IMAGE_ZOOM_DISABLE`)

**Tests:** `test/unit/images-harness.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
