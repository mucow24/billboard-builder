# Bug B17: TrueType glyphs placed by their left side bearing

Branch `claude/bugs-b17`, cut from `origin/main` at `53a9f457`. B17 only. It was measured on `claude/bugs-export` (its ledger, `bugs-export.md`, holds B19 and the B7 work, which wait); the measurement is copied below.

Every browser run was headless, through the e2e queue.

| Step | Commit | Checks | Open |
| --- | --- | --- | --- |
| Measurement (on `claude/bugs-export`) | none | Headless, one queue slot. Chromium 145.0.7632.6 (from the config), Firefox 146.0.1 and WebKit 26.0 (launched with `headless: true`). At 200 px: a bare 2D canvas `fillText` against opentype.js's xMin and lsb placements, and the app's Export PNG against its Export SVG in each engine (best horizontal shift of the ink profiles, at most 3.7% of the ink left over). | All three engines draw a TrueType glyph by its hmtx left side bearing. SVG minus canvas, px, the same in all three: Rahkshi Font `I` -276, `a` -91, `L` +4, `B` -125; Sarina `Y` -7, `7` -4 (WebKit -5), `P` -2, `H` 0, `A` 0. Each is (lsb - xMin) x 200 / 2048 to the pixel. |
| Tests first | `df49e660` | `tsc -p e2e`, eslint of the three files. On main: the unit tests fail for Rahkshi `B` (124.51 px) and Sarina `Y` (7.32 px); the e2e SVG case fails by 124 px (Rahkshi `B`) and 7 to 8 px (Sarina `Y`); the e2e canvas case finds the faked-bold outline 126 px past the fill on the left and -122 px on the right. | |
| Fix | `bcdec7b4` | `src/editor/text` and `src/editor/io/svg` unit tests (43 files, 653 tests). | **Beyond the brief:** opentype.js 2.0.0 misreads the bearing of every glyph past the hmtx table's full metrics (`numberOfHMetrics`): it gives them the last full metric's bearing (`parseHmtxTableAll`). With its value the shift moved 3,015 glyphs that HarfBuzz and opentype.js had agreed on (Linefont, Kodchasan, BitcountSingle, CalSans, comic, edusong-big5). The fix reads those bearings from the file's hmtx table (`leftSideBearings`). For a font that is not a bare TrueType file (WOFF), those glyphs are left unmoved. |
| A11 record rerun | `6e19fa46` | `node docs/reviews/a11-contour-equality.mjs`, with the script taking the outlines as `glyphPath` does. | **0 of the 442 still differ**, and no other glyph changed: 1,105 differ, all float rounding (at most 0.05 units), as before. The record's first line still says "harfbuzzjs 15.0.0" (the script writes `hb.versionString()`, which is HarfBuzz's version); another PR corrects that wording and may conflict with this rerun. |
| e2e after the fix | `9913ab9d` | `-g "left side bearing"`: 2 passed. Targeted specs `export-svg`, `text-stroke`, `export-svg-filter`, `bold-weight`, `emoji-fallback`, `rich-text`, `--retries=0`: 28 passed. | |
| B28 pinned | this commit | After B17's gate had ended (no preflight process, queue empty): `glyphOutline.test.ts`, `src/test/docs.test.ts`. | **B28**, the WOFF limit, is its own bug now; its fix goes into the paused export PR with B7. A unit test named for it pins today's behaviour: Linefont rewrapped as WOFF, glyph 261 (past the full metrics) stays where its coordinates put it, moved neither by opentype.js's misread -50 nor by its own bearing. |
| Full checks | `9913ab9d` | Queue quiet first. `npm run typecheck`, `npm run lint` (eslint and CSS), `npx knip`, `npx knip --production`: nothing reported. `npm test` with coverage: 261 files, 4,340 tests, all pass. | Two short unit runs (one file, then `src/editor/text` with `src/editor/io/svg`) started while another session's `e2e --forbid-only` held the queue: my mistake; the full run waited for a quiet queue. |

## PR description draft

## Problem

TrueType glyphs whose left side bearing (hmtx) differs from where their outline coordinates start (glyf xMin) come out in the wrong place in Export > SVG: Rahkshi Font's B lands 125 px left of the canvas at 200 px, Sarina's Y 7 px. The canvas's own outline of faked bold in such a font sits off its fill by the same distance, wherever the fill is see-through. 442 glyphs in 11 bundled fonts are affected (`docs/reviews/a11-contour-equality.md`).

## Cause

opentype.js keeps a glyph where its glyf coordinates put it. Chromium, Firefox and WebKit (measured, headless, all three to the pixel) and HarfBuzz place a TrueType glyph by its left side bearing. `glyphPath` (`src/editor/text/glyphOutline.ts`) took opentype.js's outline as it was, and two things draw from it: the SVG export's glyphs, and the canvas's contour outline of faked bold (`textRasterTexture.ts` -> `vectorTextOutline.ts` -> `outlineText.ts` -> `svgTextGlyphs.ts` -> `glyphPath`; drawn by `drawContourOutline` in `textRaster.ts`, used when the text has an outline, faked bold and a see-through fill).

How old: the SVG export has drawn glyphs from opentype.js coordinates since it was added, `eb21a75d` (#100, 2026-06-24). The canvas outline has taken them since `24048515` (#176, 2026-11-18).

## Fix

- `glyphPath` moves a TrueType glyph's outline across by its left side bearing less its glyf xMin, scaled to the size, before any lean (faked italic or a font-matrix slant). CFF outlines are unchanged.
- One change fixes both the SVG export and the canvas's faked-bold outline.

### Beyond the brief: the bearings are read from the hmtx table

The brief was to shift each glyph by opentype.js's left side bearing less its xMin. That alone would have broken other glyphs: opentype.js 2.0.0 misreads the bearing of every glyph past the hmtx table's full metrics (`numberOfHMetrics`). Its `parseHmtxTableAll` reads advances and bearings for the full metrics only, then gives each later glyph the last bearing it read instead of that glyph's own entry in the table. Linefont's glyph 261, for example, gets -50 where the table says -85 (its xMin, so it belongs where it is). Shifted by opentype.js's values, 3,015 glyphs that the export already placed right would have moved (Linefont, Kodchasan, BitcountSingle, CalSans, comic, edusong-big5): the first A11 rerun showed them. So `glyphPath` reads those bearings from the font file's hmtx table itself (`leftSideBearings`); the final A11 rerun, with the same reading, is the proof: no glyph moved that should not have.

Known limit, **B28**: the table is read from a bare TrueType file only. In a WOFF file a glyph past the full metrics is not moved at all, which is wrong wherever its bearing differs from its xMin (no bundled font has such a glyph). A unit test named B28 pins today's behaviour; the fix comes later, with the export work it belongs to.

## Tests

- Unit (`glyphOutline.test.ts`): Rahkshi Font's B and Sarina's Y start at the pen plus the bearing (within 0.01 px) and are only moved across; Sarina's A and CFF glyphs are unchanged; the lean is applied after; glyphs of Linefont and Kodchasan past the full metrics stay where they are.
- e2e (`editor.export-svg.spec.ts`): the SVG against the canvas at 200 px, left and right ink edges within 1 px. Failed on main by 124 px (Rahkshi B) and 7 to 8 px (Sarina Y).
- e2e (`editor.text-stroke.spec.ts`): a faked-bold outline around a see-through Rahkshi B reaches as far past the fill on the left as on the right. Failed on main: 126 px on the left, -122 px on the right.
- `docs/reviews/a11-contour-equality.md` rerun with the same placement: none of the 442 glyphs differs from HarfBuzz any more; the 1,105 float-rounding differences remain.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
