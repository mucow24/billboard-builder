# Bugs: stage and import

B8 of the programme's bug follow-up list (`docs/reviews/bug-followups.md`): an image import with no load deadline. B6 (items shimmer at fit and 25%) was measured here and moved to its own pull request, below. B13 and B14 are frozen while Mike decides whether the text rasteriser stays; they were neither sized nor built.

| Step | Commit | Checks | Open |
| --- | --- | --- | --- |
| B8 (import deadline) | 5cba4e79 | Test first: `images.test.ts` failed (4 new tests), then 16 of 16 passed. eslint on both files, `tsc -p .`. Typecheck (src and e2e), full lint, both knip runs and the full `npm test` (251 files, 4,365 tests) at 48d6d3f4. | `getImageDimensions` fails after `IMPORT_IMAGE_LOAD_DEADLINE_MS` (10 s) with "“name” did not finish loading within 10 s.". The import's existing error path shows it as "Failed to import image: …". The timer is cleared on load and on error, and the image's handlers are detached once it settles. The image store's `IMAGE_LOAD_DEADLINE_MS` is not imported, because io may not import rendering (layer table); io has its own constant with the same value. Tests use fake timers: a PNG that never fires fails at 10 s and not at 9.999 s; an SVG load check that never fires fails too; an image that loads or errors at 9.999 s gets its own outcome and leaves no timer running. |
| B6 (shimmer) | none | Code reading (Pixi 8.17.1 `FilterSystem`, `DownsampledDropShadowFilter`, `itemFilterSettings`, `blurDownsampling`), then one probe run (below). | **Moved to its own PR.** The planning session decides between the candidates first. What was found is recorded below. |

## B6: what the measurement found

The probe was a scratch spec, not committed, run once under the proof kit's config. It used the render reference at DPR 1, a 1600 x 1200 window, an RTX 5090 Laptop GPU through ANGLE D3D11, and Chrome 145.0.7632.6. It took 8 consecutive composited frames (`page.screenshot`) and then 8 stage readbacks, at fit (66%) and at 25%, with the canvas's antialiasing on and off. Antialiasing was switched by a temporary local edit. It also logged the rectangle of every filter pass that draws onto the screen.

- **The filter quads already sit on whole device pixels.** All 12 last passes, at both zooms, have whole-pixel corners, as the code reading predicted. Pixi rounds the filtered area out on the filter's texel grid and pads it by whole CSS px, and every filter resolution at DPR 1 is 1 / 2^k. Snapping the quads to whole pixels would change nothing.
- **The flicker exists only with antialiasing on.** With it off (0 samples), 0 pixels change between frames, on screen and in the readback, at fit and at 25%. With it on (4 samples), pixels change on every frame:
  - fit, on screen: 67 to 192 pixels change per pair of frames, by up to 43 to 55 levels;
  - fit, readback: up to 136 pixels change, by 1 level;
  - 25%, readback: 58 to 92 pixels change, by up to 48 to 52 levels;
  - 25%, on screen: after a first pair that differed everywhere by up to 4 levels (not explained), 1 to 12 pixels change, by up to 6 levels.

  The readback flickers because Pixi's `generateTexture` takes the view's antialiasing and so renders into a multisampled texture.
- **It is not limited to filtered items.** At fit, 277 pixels changed across the 8 frames:
  - 112 lie on the top-left to bottom-right diagonal of a filter's quad, only where the item has content: shadow-rectangle (47 pixels, up to 55 levels), image-shadow (35, up to 51), shadow-ellipse-see-through (20, up to 13) and shadow-rotation (10, up to 49).
  - 87 lie on the diagonal of the whole canvas square, the quad of the background generators' texture, which has no filter. Most change by 1 level; two dashes of 8 pixels change by 38 to 44 levels.
  - 78 lie along the canvas's right edge and change by 1 level.

  At 25% the readback flickers along the same canvas diagonal (up to 52 levels) and along shadow-ellipse-see-through's diagonal (up to 49). Any textured quad drawn as two triangles into a multisampled target flickers along its diagonal. So a fix limited to filters (snapping, or drawing a filter's last pass as one triangle) would leave the canvas diagonal flickering.
- **The proof kit's note needs correcting.** The note beside `SCREEN_VIEWS` in `e2e/proof/proofSupport.ts`, and PR 11's ledger, say the 25% readback differs by at most 1 level. It now differs by up to 52. The correction belongs to B6's PR.
- **A headless run should reproduce it, but that is not yet confirmed.** The probe ran headed to match PR 11's. A headless run under the same config keeps the GPU flags and the 4-sample context, and the proof kit already records this flicker from its headless runs. One headless run would confirm it; it waits for the planning session.

## PR description draft

## Problem

Adding an image whose load never finishes (it fires neither load nor error) leaves the import waiting for ever, with no message.

## Fix

The import's load check now has a 10 s deadline, the same as the canvas's image store. An image that has not loaded or failed by then fails the import with "“name” did not finish loading within 10 s.", shown through the existing import error ("Failed to import image: …"). The deadline is cleared as soon as the image loads or fails, so a slow image that arrives in time imports as before.

## Tests

`src/editor/io/images.test.ts`, written first and failing first, with fake timers:
- a PNG that never fires is still waiting at 9.999 s and fails at 10 s with the message;
- an SVG whose load check never fires fails the same way;
- an image that loads at 9.999 s imports, and one that errors at 9.999 s reports its own error; neither leaves a timer running.

B6 (items shimmering at fit and 25%), first planned for this pull request, moves to its own: measuring showed that its premise was wrong.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
