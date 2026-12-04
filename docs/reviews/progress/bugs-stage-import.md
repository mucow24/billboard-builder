# Bugs: stage and import

The "stage and import" bugs of `docs/reviews/bug-followups.md`: B8 (image import without a load deadline) and B6 (filtered items shimmer) built here; B13 and B14 sized, not built.

| Step | Commit | Checks | Open |
| --- | --- | --- | --- |
| B8 (import deadline) | 5cba4e79 | Test first: `images.test.ts` failed (4 new tests), then 16 of 16 pass. eslint on both files, `tsc -p .`. | `getImageDimensions` fails after `IMPORT_IMAGE_LOAD_DEADLINE_MS` (10 s) with "“name” did not finish loading within 10 s.", which the import's existing path shows as "Failed to import image: …"; the timer is cleared on load and on error, and the image's handlers are detached once it settles. The image store's `IMAGE_LOAD_DEADLINE_MS` is not imported: io may not import rendering (layer table), so io has its own constant of the same value. Tests (fake timers): a never-firing PNG fails at 10 s and not at 9.999 s; a never-firing SVG load check fails too; an image that loads or errors at 9.999 s gets its own outcome and leaves no timer. |

| B6 (shimmer), candidate (b) | none | Code reading only: Pixi 8.17.1 `FilterSystem._calculateFilterBounds` and `applyFilter`, `DownsampledDropShadowFilter`, `itemFilterSettings`, `blurDownsampling`. No browser run. | **Stopped before building: the candidate is a no-op where the shimmer was measured.** Pixi already puts every filter's quads on whole device pixels at DPR 1. It rounds the filtered area outwards on the filter's texel grid (`bounds.scale(resolution).ceil().scale(1 / resolution)`) and then pads it by `padding \| 0`, whole CSS px. Every resolution our filters use at DPR 1 is 1 / 2^k: a shadow's is 1 (`clampRasterResolution` caps only very large regions), and blurs and the reduced shadow textures are halvings. So each quad edge already sits on a whole pixel, and the reduced shadow textures (`takeTexture`, whose frame is rounded up to a whole texel) end on whole pixels too. PR 11's probe saw the dashes at DPR 1, so snapping cannot remove them. At DPR 1.25 the `padding \| 0` step does leave quads off the grid by a fraction of a pixel, but that is not what makes the measured shimmer. Next candidate, not tried: draw a filter's last pass onto the screen as one triangle, clipped (scissored) to the quad's whole-pixel rectangle, so that no triangle edge runs inside the quad. It touches Pixi's private `_setupBindGroupsAndRender` (or a FilterSystem subclass) and only filtered items. Measurement still owed (needs a browser slot): log the final-pass quad rectangles at fit and 25% at DPR 1 to confirm the reading, and repeat the 8-frame baseline. |

## PR description draft

## Problem

Adding an image whose load never finishes leaves the import waiting for ever with no message.
