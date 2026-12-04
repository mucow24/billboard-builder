# Revert R1: Pixi's text again, exactly as at `807fe44d^`

Branch `claude/revert-r1`, cut from `origin/main` at `53a9f457`. The step list is
`docs/reviews/revert-text-switch-steps.md` (its first commit); the planning session's calls on it
win where they differ. R2 (the old path's bugs) follows after this merges.

| Step | Commit | Checks | Open |
| --- | --- | --- | --- |
| Step list | `3678554c` | Cherry-pick of `f63e989c`. | |
| (1) Helpers back | this commit | Restored into `stage/items/`: `richTextShadow.ts`, `textBaselineShift.ts`, `textRasterPadding.ts` (paths, `textureFirstBaseline`, `wraps`/`wrapWidth`); `text/textShadowCanvas.ts` and test; `measureTextTop` with its test; `layoutRichTextRuns` and `canvasTextWidths`. New: `textGradient.ts` (`buildPixiGradient`, built on `gradientOptions`), `vectorOutlineImage.ts` (the old `rasteriseVectorOutline` around `drawContourOutline`, 8 M texel cap kept), `useCanvasImage` beside `useCanvasTexture`. `registerRasteriserCanvas` renamed `registerTextCanvas`, called for the shadow's and the outline's canvases. Typecheck; ESLint on the stage, text and lint config; vitest on `src/editor/text`, `src/editor/rendering/stage`, `lintGuards` (71 files, 712 tests). | knip fails until (2) uses the files. |
| (2) Port and mount | this commit | `807fe44d^`'s `PixiItemLayer.tsx` lines 153-841 split in two: `items/pixiTextLayers.ts` (style builders, `buildTextLayers`, `buildRichTextFragments`; exported, otherwise verbatim) and `items/PixiTextContent.tsx` (`TextDecorations`, `RichTextShadow`, the vector outline, `PixiTextContent`, the `clearMetrics` subscription). `RichTextShadow` and `VectorTextOutline` take their textures from `useCanvasImage` and show them at `scale = 1 / resolution`; `useDestroyedWhenUnused` is gone. Mounted at `PixiItemView`; `Text` back in `extend`. Lint: `pixiTextNames`, `pixiTextSyntax` and its spreads, and the stage's Pixi-text import ban removed; `pixiDebt` has `textMeasurement.test.ts` again; the 92-line `wordWrap` comparison is back (names of `7141f228`); the two guard tests are gone. New `PixiTextContent.test.tsx`: plain text one Pixi text wrapped by Pixi, outline with shadow three layers in order, underline a Graphics outside the texts, tagged shadow under strict mode frees every image but the one shown. Typecheck, ESLint, the stage, text and guard tests. | |
| (3) Rasteriser deleted | this commit | Deleted: `text/textRaster.ts`, `textRasterGeometry.ts`, `textRasterInput.ts`, `textRasterTypes.ts`, `items/PixiTextSprite.tsx`, `items/textRasterTexture.ts`, `items/textRasterKey.ts` (point 3 (h) not built), their tests, `src/test/rasterRecorder.ts`; `TextMeasure.measureInk` and `TextInk`; `graphemePenOffsets`; `INK_MARGIN_*` module constants again. Comments outside the deleted files that named the rasteriser say Pixi again (`807fe44d^`'s wording where there was one). Typecheck both projects, `npm run lint`'s ESLint, `knip` both ways (no entries to remove), vitest on `src/editor/text`, `io`, `rendering`, `src/test`: 108 files, 2 failures, both `docs.test.ts` (ARCHITECTURE and the superseded records), fixed in (6). | |
| (4) Decision 14 on Pixi's text | this commit | A text gradient with a see-through colour (item fill, tagged gradient, untagged fragment) becomes a `SeeThroughGradient` (`textGradientFill`): its strip is drawn with the 2D canvas's gradient and `#rrggbbaa` stops over the projection of the whole texture onto the line, a texel per device px, 2 texels' margin a side, at most 16,384 texels; `PixiTextContent` makes the strips' textures in one layout effect per item (`useGradientStrips`; nothing is set for a text without one) and gives the text `new FillPattern(strip)` with `setTransform(P.invert())`. Opaque gradients keep `buildPixiGradient`. `textGradient.test.ts`: opaque against see-through route, the strip covers the texture's corners with its margin at a texel per device px, the strip's stops keep alpha and its ends land on the line's, and Pixi's exported `getCanvasFillStyle` hands the 2D pattern exactly `P` (the convention). Typecheck, ESLint on `stage/items`, vitest on the stage and text (66 files, 611 tests). | Not yet captured. |
| (5) E2E specs back | this commit | `editor.text-rendering.spec.ts` and `editor.late-fonts.spec.ts` as at `807fe44d^` (only PRs 262 and 265 touched them since): reference renders by the texture's baseline plus a whole-texel shift; late fonts count `fillText` per line. Typecheck of `e2e`, ESLint on both. Not yet run in a browser. | |
| (6) Docs | this commit | `ARCHITECTURE.md`: line breaking follows Pixi's `wordWrap` again (the comparison test named), the rasteriser's section replaced by Pixi's text path (`PixiTextContent`, `pixiTextLayers`, padding, resolution with no area cap, gradients and decision 14's pattern, the limits that come back), rich text, decorations, outline and faked-bold paragraphs as at `807fe44d^` with today's paths, texture owners. `a6-rasteriser-types.md`, `a6-proof.md`, `a7-report.md`, `a8-report.md`: a "Superseded" note at the top, nothing deleted; `docs.test.ts` does not scan a document so marked (a record, as `docs/reviews/` is). `0.12-text-perf-baseline.md` names `registerTextCanvas`. `pr-06.md` closes with a pointer here. Docs test (8 passed). | Superseded by (6b). |
| (7) Proof kit | this commit | `SCREEN_VIEWS`: the text matrix at 100% (`zoom1`, centre (1400, 4700): gradients opaque and see-through, outlines, shadows, faked bold). `proof:perf`: `stallMs`, every gap between frames longer than one vsync (1000/60 ms) added up, beside `frameMs`, `gapMs`, `workMs` (B13's whole wait). `proof-kit.md` and the proof config's comment say so and no longer name the rasteriser. Typecheck of `e2e`, ESLint on `e2e/proof`. | The kit changed: a capture twice on one commit is due before it is trusted. |
| (4b) Decision 14, translation | this commit | Found by the proof: at 135 degrees the strip wrapped inside the text (the end colour on the "H", the ramp one letter late). Pixi hands the 2D pattern its own `Matrix`, whose translation is `tx`/`ty`; the canvas reads `e`/`f`, so a pattern's translation is lost (45 degrees hid it: the texture's corner nearest the line's start is its origin). The strip's matrix now has no translation: texel 0 sits at the texture's top left and the strip is drawn wrapped (`texel mod length`) so that the texture's span lies inside one repeat. The test pins that Pixi's matrix has no `e`/`f` and checks the cover at six angles. Typecheck, ESLint, `stage/items` tests. | Drop with (4) if decision 14 is dropped. |
| Merge of main | `58081efd` | `origin/main` at `f1ad313b` (B17, glyph placement by left side bearing), a normal merge, no conflict. Typecheck both projects; vitest on `src/editor/text`, `io`, `rendering` (100 files, 1362 tests). | |
| (6b) Records moved | this commit | The planning session's call: the four superseded records and their assets (`a6-rasteriser-types.md`, `a6-proof.md` and `a6-proof/`, `a7-report.md` and `a7-report/`, `a8-report.md` and `a8-strips/`) moved under `docs/reviews/`, the paths in them and in `docs/spikes/0.11-text-spike.md` changed; the skip in `docs.test.ts` removed (the test is main's again). Docs test (8 passed). | |
| Checks at `68fd60e5` | none | Typecheck (both projects), `npm run lint`, `knip` both ways, vitest on `src/editor/text`, `io`, `rendering`, `fonts` and `src/test` (123 files, 1616 tests). Net lines against `origin/main` (`--no-renames`), production under `src`: +1,657 -1,742 raw (-85), -127 code; of it decision 14 is +215 raw (about +120 code). Tests -978 raw. | Full `npm test`, the e2e suite and the proof not yet run. |

## PR description (draft)

## Problem

The text switch (PRs 262 and 265) replaced Pixi's text with our own rasteriser, and Mike has
decided to go back: Pixi's text should draw text again, exactly as it did before the switch.

## What this does

- Ports `807fe44d^`'s Pixi text code into `stage/items/` (`pixiTextLayers.ts`,
  `PixiTextContent.tsx`) and restores its helpers; the tagged shadow and the faked-bold outline
  take their textures through `useCanvasImage` (PR 264's ownership rule).
- Deletes the rasteriser, its tests, `measureInk` and the lint ban on Pixi's text; Pixi wraps
  plain text again and the comparison with its `wordWrap` is back.
- Decision 14, its own commit: a text gradient with a see-through colour is drawn as a
  `FillPattern` of a strip, since Pixi's canvas text drops gradient alpha.
- Keeps everything else of PRs 262 and 265, and all of PRs 264 and 12.
- Docs: ARCHITECTURE's text sections; the A6 to A8 records marked superseded.

## Proof

To come: captures of `807fe44d^` and of this branch, equal except the joiner cell, the
see-through gradient cells and the broken-image region; the perf probe for B13.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
