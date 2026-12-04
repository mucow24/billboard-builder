# Revert R1: Pixi's text again, exactly as at `807fe44d^`

Branch `claude/revert-r1`, cut from `origin/main` at `53a9f457`. The step list is
`docs/reviews/revert-text-switch-steps.md` (its first commit); the planning session's calls on it
win where they differ. R2 (the old path's bugs) follows after this merges.

| Step | Commit | Checks | Open |
| --- | --- | --- | --- |
| Step list | `3678554c` | Cherry-pick of `f63e989c`. | |
| (1) Helpers back | this commit | Restored into `stage/items/`: `richTextShadow.ts`, `textBaselineShift.ts`, `textRasterPadding.ts` (paths, `textureFirstBaseline`, `wraps`/`wrapWidth`); `text/textShadowCanvas.ts` and test; `measureTextTop` with its test; `layoutRichTextRuns` and `canvasTextWidths`. New: `textGradient.ts` (`buildPixiGradient`, built on `gradientOptions`), `vectorOutlineImage.ts` (the old `rasteriseVectorOutline` around `drawContourOutline`, 8 M texel cap kept), `useCanvasImage` beside `useCanvasTexture`. `registerRasteriserCanvas` renamed `registerTextCanvas`, called for the shadow's and the outline's canvases. Typecheck; ESLint on the stage, text and lint config; vitest on `src/editor/text`, `src/editor/rendering/stage`, `lintGuards` (71 files, 712 tests). | knip fails until (2) uses the files. |
