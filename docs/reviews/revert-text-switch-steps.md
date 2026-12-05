# Reverting the text switch: the step list (2026-12-04)

Mike's direction: revert the text switch, PR 6 (#262, squash `807fe44d`) and PR 6b (#265, squash
`51eeae85`), so that Pixi's Text draws text again in place of our rasteriser. This list is for the
planning session to check before anything is built. Nothing was built, run in a browser or
changed in `src` to write it.

Base: `main` at `f50d233e` (PR 12, #268, HarfBuzz, merged; it is part of the base, not an
assumption). Target: text drawn as at `807fe44d^` (`1896fac2`, PR 10's squash; the text code there
is byte-identical to PR 5's squash `f7b6d91e`: `git diff --stat f7b6d91e 1896fac2` over
`src/editor/text`, the old stage text files and `src/editor/fonts` is empty).

Marks: **[V]** verified in this session (git, grep, node_modules, a read-only Node count);
**[F]** taken from the fact-check files of 2026-12-04 (`rv-establish-revert`, `rv-refute-why`,
`rv-refute-old-canvases`, `rv-refute-speed`, `rv-final`), not re-derived; **[E]** my estimate, not
counted. Line counts: "raw" is every line; "code" leaves out blank lines and lines that start a
comment (`//`, `/*`, `*`, `*/`); diffs are `git diff --numstat --no-renames`.

## The shape of the work, in one paragraph

Not a `git revert`. Reverting PR 265 on `f50d233e` now conflicts in 8 paths (it applied cleanly on
`1e459193`, before PR 12), and reverting PR 262 on top of that conflicts in 12 more [V]. A wholesale
revert would also undo things that must stay. The work is a **forward change from main**: delete
the rasteriser, port the old Pixi text code from `807fe44d^` into `stage/items/` (PR 264's
layout, which stays), restore four helper files, lift the lint ban, and keep everything else of
PRs 262 and 265 that is not the rasteriser. Done that way, none of the 8 PR 12 conflicts arises,
and PR 12's test `text/vectorTextOutline.shaper.test.ts` does not move (see point 1).

---

## 1. Scope, commit by commit

### Simulations against `f50d233e` [V]

Run with `git merge-tree --write-tree` into a scratch object directory (the repository untouched):

- Revert of PR 265 on `f50d233e` (`--merge-base=51eeae85 f50d233e 51eeae85^`): exit 1, 8 paths:
  `ARCHITECTURE.md`, `src/editor/io/svg/svgText.test.ts`,
  `src/editor/text/glyphOutlineSubstitution.test.ts`, `src/editor/text/svgTextGlyphs.ts`,
  `vite.config.ts` (content); `src/editor/text/glyphSubstitution.ts` and `glyphSubstitution.test.ts`
  (PR 12 deleted them, the revert edits them); `src/editor/text/outlineText.test.ts` (the revert
  deletes it, PR 12 edits it). All 8 come from PR 265's SVG-export fixes (`0548f9d5`, `78d69c76`),
  its proof-kit tooling and docs; none from the rasteriser. The same revert on `1e459193` exits 0
  (tree `8142014e`), as the fact check said.
- Revert of PR 262 on that result (`--merge-base=807fe44d <tree> 807fe44d^`): exit 1, the same 12
  paths as on `1e459193`: `ARCHITECTURE.md`, `eslint.config.js`, `src/test/lintGuards.test.ts`,
  `docs/design/a6-rasteriser-types.md`, `docs/spikes/a7-report.md`, the six
  `stage/items/{PixiTextSprite,textRasterKey,textRasterTexture}(.test)` files, and
  `stage/PixiItemLayer.tsx` (deleted by PR 264, wanted by the revert).
- Revert of PR 262 alone on `f50d233e`: 37 conflict lines.

The plan below uses none of these: it is the list of why not.

### PR 262 (`807fe44d`): 39 commits of its own [V]

Listed with `git log --no-merges origin/claude/plan-a-06-a7 --not 1896fac2 6a7239d2 97627ac
origin/claude/plan-a-05-text-layer` (the rest of the branch's first-parent history is PR 5, PR 8
and PR 10, merged in). R = reverted (the code goes), K = kept, A = kept in another form, D = a
record: kept, marked superseded where it describes the rasteriser.

| Commit | What | Fate |
| --- | --- | --- |
| `195e106f` | A6 design, PR 6 ledger | D |
| `e52180cb` | `TextMeasure.measureInk` (canvasTextMeasurer, types, svgExportFakes; +33 -1) | R by hand: only the rasteriser calls it (`grep measureInk` outside `textRaster*`: the interface, its one implementation, the fake). `types.ts` was edited by PR 12 since, so not with git. |
| `10d461c7` | Contour outline of faked bold: `stage/vectorTextOutline.ts` split into `text/contourOutline.ts` | A: `text/vectorTextOutline.ts` (141) and `text/contourOutline.ts` (171) **stay**. The old `stage/vectorTextOutline.ts` is its first 140 lines (same exports: `wantsVectorOutline`, `peekFontOutlines`, `requestFontOutlines`, `textOutlineShapes`) plus `rasteriseVectorOutline` (old lines 147-316), whose drawing loop is `drawContourOutline` line for line. The port needs only a new canvas wrapper around `drawContourOutline` (see point 8). |
| `27a3b421` | The rasteriser as pure code | R (`textRaster.ts`, `textRasterGeometry.ts`, `textRasterInput.ts`, `textRasterTypes.ts`, `textRasterKey.ts` and tests, `src/test/rasterRecorder.ts`, knip entries). `graphemes.ts` K (seven other modules import it). |
| `0999cfa9`, `46093128` | A6 proof plug-in (docs/spikes/a6-proof) | D (its eslint lines go with it) |
| `fa6b6d6c`, `8015feae`, `7d018f1f`, `58038dd3`, `1f0af396`, `64c627ad`, `6c5ee42b` | A6/A7 records and ledger | D |
| `582e0468` | A6 diagnostics (docs, a textRaster test, rasterRecorder) | D for docs, R for code |
| `8449c2cd` | `PixiTextSprite`, `textRasterTexture` | R |
| `2037e516` | Stage switched to the sprite; 752 lines of `PixiItemLayer.tsx` deleted | R by porting (point 8) |
| `f0552b53` | Deleted what corrected Pixi's text | R in part: `stage/richTextShadow.ts`, `stage/textBaselineShift.ts`, `stage/textRasterPadding.ts`, `text/textShadowCanvas.ts` and its test come back. Not back: `stage/vectorTextOutline.ts` (see `10d461c7`), `drawnCanvasTexture.ts` (main's `canvasTexture`/`useCanvasTexture` replace it), the `io/svg` import exceptions (main's `text/vectorTextOutline.ts` takes `textItemsOf` from `text/textMeasurement`, not from `io/svg`). |
| `271bd6e8` | Deleted the line breaker's comparison with Pixi's `wordWrap` | R (the 92-line test returns with its `pixiDebt` exception), unless point 10's option is taken |
| `37de9977`, `97062ffc` | The lint ban on Pixi's text | R |
| `464afbd7`, `0a68d55d` | ARCHITECTURE and comments | rewritten (point 8) |
| `c8ce1a01`, `1f339ddd` | Comments that named the old code | R for comments outside deleted files (`fontRegistry.ts`, `rasterCaps.ts`, `textHeight.ts`, `textStroke.ts`) |
| `95310409` | late-fonts spec counts rasters, not `fillText` calls | R (back to the `807fe44d^` spec, which counts `fillText` per line; no later commit touched it) |
| `7c81348c` | Plain text's blurred shadow from the glyphs (rasteriser) | R |
| `10fbd099` | Draw and free a raster in a layout effect | R as code; A as a rule: the ported `RichTextShadow` and faked-bold outline make their textures through `useCanvasTexture` (PR 264's ownership rule), not in `useMemo` |
| `7e3691c7` | Tagged shadow on Pixi's side of the text-cells comparison (harness) | R (its edits to the old files were for the harness PR 265 deleted; the files come back as at `807fe44d^`) |
| `765984a2`, `b59e2846` | Stats tracker and perf probe count the rasteriser's own canvases | A: keep `registerRasteriserCanvas` (renamed to say "text canvases") and call it from the port's own canvases (tagged shadow, faked-bold outline), which the old path never counted [F: "canvases the old app made itself ... their share is not recorded"] |
| `21785f40`, `25cf044e` | Rasteriser test and memo | R |
| `a678dd1e` | The raster key test classifies every item field | A if point 3 (h) is built (the key becomes the text component's memo comparator), else R |
| `ffebcac5`, `aea2b690`, `f00c9395`, `90bc02a5`, `4756a708` | A7 report | D |
| `b1960ff6` | proof-kit.md as LF | K |

### PR 265 (`51eeae85`): 26 commits of its own [V]

| Commit | What | Fate |
| --- | --- | --- |
| `7141f228` | Pixi-shaped names out of `src/editor/text` (renames only) | K. The restored files are written against the new names: `pixiFirstBaseline` is `textureFirstBaseline`; `measureInkOverhang`'s input fields `wordWrap`/`wordWrapWidth` are `wraps`/`wrapWidth`; `breakLinesLikePixi` is `breakLines`, `wrapLikePixi` is `wrapText` [V: `git show 7141f228`]. |
| `5175f016` | Deleted the `text-cells` proof command and its harness (295 lines in src) | K. The harness compared the rasteriser with Pixi's generator; it has no use without the rasteriser. A plain revert would have restored it; this plan does not. |
| `caf6442b` | Decision 10: the baseline remainder removed | R (rasteriser files and the e2e reference renders in `e2e/editor.text-rendering.spec.ts`, which go back to the texture-baseline-plus-whole-texel formula of `807fe44d^`) |
| `ff22e11a` | e2e queue test waits on state | K (not text; the brief lists it with the SVG fixes, it is not one) |
| `0548f9d5` | No outline for characters that draw nothing | K. Shared code (`svgTextGlyphs.ts`), which PR 12 built on, and which the canvas's faked-bold outline uses through `outlineText` (imports `glyphsPath`, `lineGlyphs` from `svgTextGlyphs`) [V] |
| `78d69c76` | A tab is drawn as the font's space (SVG and faked-bold outline) | K |
| `6896cc3c` | Proof config comment | reworded |
| `b229528b`, `3d71c341` | Proof cells `faked-bold-outline-joiner-48`, `tag-gradient-see-through-48` | K (documents; useful on either path) |
| `1af42cfd` | Decision 14: gradient alpha on text | A on Pixi's text (point 4), or lost |
| `e3e655f1`, `a0a6f160` | Rasteriser geometry and API | R |
| `594948dd` | Comments outside `src/editor/text` | reworded |
| `1691ef22`, `d69f0847`, `3e3baff6`, `1ca2913d`, `63e9000c` | ARCHITECTURE | rewritten |
| `8933b67d`, `c910fd9c`, `aa360820`, `cfc294e9`, `dbff64a8`, `6d93a27b`, `88dcf9ee`, `91b5018a` | Records | D |

### What stays from later PRs [V]

- PR 264 (stage regroup): all of it. The port lands in `stage/items/`; text mounts where
  `PixiTextSprite` does today, `src/editor/rendering/stage/items/PixiItemView.tsx:19` (import) and
  `:332` (`<PixiTextSprite item={item} zoom={Math.max(1, rasterZoom)} devicePixelRatio={devicePixelRatio} />`).
  The old `PixiTextContent` took the same three props.
- PR 12 (`f50d233e`): all of it. It changed `text/outlineText.ts`, `fontOutlines.ts`,
  `glyphOutline.ts`, `svgTextGlyphs.ts`, `types.ts` and deleted `glyphSubstitution.ts`, but nothing
  under `src/editor/rendering` and not `text/vectorTextOutline.ts` or `contourOutline.ts`. Because
  the port keeps `text/vectorTextOutline.ts`, the fact check's open question (does the old
  `stage/vectorTextOutline.ts` compile against PR 12's `outlineText.ts`?) does not arise: main's
  copy already compiles and is tested against it.
- PRs 263, 266, 267: untouched; they only meet the switch in `eslint.config.js`,
  `PixiCanvasScene.tsx`, `fontRegistry.ts` and proof scripts, which merge by themselves in the
  simulation [V].
- PR 5 (before the switch): untouched, including decision 8 (`TAGGED_LINE_ALIGNMENT = 'ink'`,
  `src/editor/text/richTextLayout.ts:72`) and decision 9 (`layoutText.ts:19-21`, `:118`).

---

## 2. Target and proof

**Target.** Text drawn as at `807fe44d^`, with these deliberate exceptions, each listed in the
proof: the no-ink fix (`0548f9d5`, kept), decision 14 if it is rebuilt (point 4), and whatever
point 3's fixes change if they ride in the same PR (they should not: point 9).

**Do the A7 "before" captures still exist? Yes** [V]. A capture of `f7b6d91e` (1,863 captures,
made 2026-12-04 09:11, Chrome 145.0.7632.6, ANGLE D3D11 on the RTX 5090 Laptop GPU, not dirty)
is in the git-ignored `tmp/proof/before` of the A7 author's nested worktree `a7-before`, beside
a `lowrows` capture of the same commit and the A7 "after" (`fa36b90`). Since the text code of
`f7b6d91e` equals `807fe44d^`'s, it is a valid second base, but it holds the old documents (168
text cells, the render reference without the broken image), so it can only check a fresh base
capture, not stand in for it.

**Can today's proof documents be captured on `807fe44d^`? Yes, with three files copied** [V for
the facts; the run itself is not established]:

- `807fe44d^` has `proof:capture` and `proof:compare` (`package.json` there); the Playwright version
  is the same as main's (the only `package.json` differences are the removed `proof:text-cells`,
  the `notices` script and `harfbuzzjs`), so the same Chromium build captures both sides, and
  `proof:compare` refuses runs only for a different Chrome, GPU or font set; different documents
  are only a note (`scripts/proofCompare.mjs:133-142`).
- Main's documents differ from `807fe44d^`'s in `text-matrix.json` (+95 -26: the two new cells
  move later cells down), `text-matrix.cells.json` (+22) and `render-reference.json` (+49: the
  `image-broken` item of PR 11b). Copy main's four files of `e2e/proof/documents/` into a scratch
  worktree of `807fe44d^`, so that both sides capture identical documents. If the old app does not
  count the broken image as drawn (the capture checks `renderedItemCount` against the document's
  leaves), drop `image-broken` from the copy on both sides.
- Copy `e2e/proof/zoomMatch.ts` and its one use in `proofSupport.ts` too: main fixed a wait that
  compared a float zoom exactly and could hang after Fit.

**The kit needs one addition: a screen view at 100%.** Today's `SCREEN_VIEWS`
(`e2e/proof/proofSupport.ts:86-102`) has the text matrix at fit, 25% and 50% and the render
reference at 200%; the screen at 100% was never captured [V; F agrees]. Add a text-matrix view at
zoom 1 (and keep the three zoomed-out ones), in both worktrees, and run a capture twice on one
commit first ("Run a capture twice on one commit first when the kit itself changed",
`docs/proof-kit.md`).

**The proof, in order:**

1. Scratch worktree at `1896fac2`, `npm install`, the copies above: `npm run proof:capture --
   base-807`. Then `proof:compare` it against the A7 `before` (f7b6d91e): every difference must be
   the documents (moved cells, the two new cells, the broken image); this validates the fresh base.
2. Revert branch: `npm run proof:capture -- revert`; `npm run proof:compare -- <base>/tmp/proof/base-807 revert`.
   Expected differences, and nothing else:
   - `faked-bold-outline-joiner-48`: `807fe44d^` draws the font's .notdef box at the joiner (the
     bug `0548f9d5` fixed and A8 captured), the revert does not.
   - the five see-through gradient cells (`gradient-see-through-45-24/-48`, `-135-24/-48`,
     `tag-gradient-see-through-48`) if decision 14 is rebuilt (point 4); 0 otherwise.
   - the render reference's `image-broken` region (PR 11b's marker), if the broken image is kept.
   Every other difference is a defect of the port, at every device pixel ratio (1 and 1.25), every
   text resolution (1 to 6), the exports at 0.25, and the screen views (fit, 25%, 50%, the new
   100%). All headless: the proof config sets no `headless`, so Playwright's default (headless)
   applies [V: `playwright.config.ts`, `playwright.proof.config.ts`].
3. For the record, `proof:compare` of main against the revert: it lists everything the switch
   changed (decisions 10 and 14, A7's declared changes 1 to 9), now undone.

---

## 3. What comes back with the old path, each as a bug entry

Each entry: what, since when, the fix route and its size, and whether it is a few lines on Pixi's
text. None is built; sizes are [E] unless counted.

**(a) Ink cut at the texture edge.** 27 of 740 fill cell-resolutions in software (31 on the GPU),
none at resolution 1 or 1.25 [V: `docs/spikes/0.11-text-spike.md:36-41`], plus
`outline-thick-instrument-48` at 1.5 to 6 [V: a7-report change 3]. The records say only that
Pixi's texture is "a texel or more too small"; the cause is not established. Route: the old path
already pads every side by the measured overhang rounded up to whole 16-texel blocks
(`snapPaddingToTexels`), and Pixi grows the canvas and shifts the quad back by the padding, so
more padding can only keep more ink. Add the 2 texels the rasteriser keeps past the ink
(`EDGE_TEXELS`, `textRasterGeometry.ts:46`) before the snap, at the two call sites (plain text and
fragments): about 2 lines. **A few lines on Pixi's text: yes, if a diagnostic first shows the cut
is under 2 texels** (compare the cut cells' outer texels with main's rasteriser capture). Cost:
some textures grow by one block a side. Proof: the 33 cut cell-resolutions draw the ink main draws
today; every other cell 0.

**(b) Faked-bold outline off its fill's texel grid at fractional zooms** (a7 change 2, largest
141/255 at 3.75). The outline image is placed at whole px and drawn at the requested resolution,
the fill at the clamped resolution on its own grid. Route: in the new outline wrapper (which is
new code anyway), draw at the fill layer's resolution and put the image's origin on that
resolution's 16-texel blocks instead of whole px: about 5 lines. **Few lines: yes.** Leaves B14
(the fill 0.4 to 0.96 texel off its contour outline vertically), which is older than the
programme.

**(c) A see-through outline darker where it crosses an underline or strikethrough** (old
ARCHITECTURE known limit, removed by `807fe44d`) [V]. The glyphs' outline (Pixi texts with
`alpha`) and the lines' outline (`TextDecorations` with `alpha`) are faded separately. Route: draw
both opaque in one container and fade the container once through `AlphaFilter` (public Pixi API),
only when the outline is see-through and the item has a line: about 10 lines. **Few lines: yes,
but not free:** a filter pass per such item per frame, and its resolution must be set to the
text's or the outline is resampled; needs its own capture of the decoration cells.

**(d) The 5/255 overlap of see-through blurred shadows** (a7 change 7, `shadow-overlap-script-48`).
Pixi casts one canvas shadow per `fillText` call, each faded alone. Tagged text already avoids
this (`richTextShadow`: one silhouette, one shadow, faded once). Route: send plain text with a
see-through blurred shadow through the same function with one caster (its whole text, wrapped
style): about 15 lines. **Few lines: yes** (re-use, not new machinery). Cost: one more texture for
such items.

**(e) The missing-glyph box for invisible characters: does not come back.** The fix (`0548f9d5`)
is in `svgTextGlyphs.ts`, shared, and the ported path draws the faked-bold outline through main's
`text/vectorTextOutline.ts` and `outlineText` [V]. `807fe44d^` had the bug, so the joiner cell is
an expected difference in point 2.

**(f) Outline with shadow drawn heavier when zoomed out** (15.9% too heavy against 5.4% today;
faked bold 9.96 against 5.99) [V: a7 change 5a]. Cause: fill, outline and shadow are separate
textures, each minified, then laid over each other. Route: compose an outlined or shadowed text
into one render texture at its resolution, with mipmaps, and show that (a `RenderTexture` per
text, rendered when the text changes, `source.updateMipmaps()`): 40 to 80 lines with GPU memory
for one more texture per such item. **Not a few lines.** It rebuilds on the GPU what the
rasteriser did in 2D. Arrange as a known limit (it was one before the switch) unless Mike wants
the larger change.

**(g) The faked-bold outline image capped at 8 million texels** (old ARCHITECTURE; old
`stage/vectorTextOutline.ts` `MAX_TEXELS = 8_000_000`) [V]. Route: the new wrapper drops the area
cap and keeps the side clamp the fill has: 1 line. **Few lines: yes**, at the memory cost B18
names; without it, B18 is not fully fixed (point 5).

**(h) A dragged text is drawn again on every move** (canvases lent in a 20-step drag: 21 on the
old path, 0 today) [F: a7-report:504-506]. `PixiTextContent` is memoised on its props, and a drag
gives it a new `item` each move, which gives every `<pixiText>` a new style. Route: a memo
comparator on the text's content key, keeping `items/textRasterKey.ts` and its test (they
classify every item field; the key ignores position and rotation): about 5 lines plus the kept 62
and 123 lines. **Few lines: yes.** Proof: the perf probe's `dragPileUp.canvasLoans` at 0.

Also back, not bugs to fix: 1.3 to 1.6 times today's process memory on the stress document [F:
rv-final, corrected from the report's 2.4 to 2.6]; up to two Pixi texts and textures per
fragment of tagged text [V: old ARCHITECTURE]; no browser-free unit tests of the drawing (the old
path had tests only for the shadow canvas, the texture helper and the vector outline [V]).

---

## 4. Decision 14 (see-through text gradients) on Pixi's text

**A route exists. Not a STOP.** It uses only Pixi's public API (all three are root exports of
`pixi.js` 8.17.1: `FillPattern`, `CanvasTextGenerator`, `getCanvasFillStyle`) and patches
nothing [V: `node_modules/pixi.js/lib/index.mjs:462, 568, 573`]. It is read from Pixi's code, not
run.

- Where the alpha goes: `getCanvasFillStyle.mjs:76-78` writes each `FillGradient` stop with
  `Color.shared.setValue(stop.color).toHex()`, which drops the alpha [V]. The stops themselves
  keep it (`FillGradient.addColorStop` stores `toHexa()`, `FillGradient.mjs:58`), which is why
  shapes and the lines of `TextDecorations` (Graphics) already draw see-through gradients.
- The way round: a text style's fill may be a `FillPattern` (TextStyle documents it,
  `TextStyle.mjs:254-276`; `convertFillInputToFillStyle` accepts it; the cache key takes the
  pattern's `styleKey`). For a pattern, `getCanvasFillStyle.mjs:19-28` calls
  `context.createPattern(texture.source.resource, 'repeat')` with the pattern's transform. So:
  draw the gradient ourselves into a small canvas with the 2D canvas's own `createLinearGradient`
  and `#rrggbbaa` stops (alpha kept), wrap it with `canvasTexture`, and give the text a
  `FillPattern` of it.
- Two details the route must handle, both in Pixi's code as shipped [V]:
  - The pattern repeats (`'repeat'` is hard-coded), so a strip from offset 0 to 1 would wrap past
    the gradient's ends. Draw the strip over the projection of the whole text texture (box plus
    padding) onto the gradient's line; `createLinearGradient` pads the end colours beyond the line
    by itself. A one-texel-high strip repeats harmlessly across the line.
  - The canvas text path hands `createPattern` the inverse of what Graphics uses:
    `FillPattern.setTransform(M)` stores `M` inverted and divided by the texture's size, and
    `getCanvasFillStyle` multiplies the size back, so the 2D pattern receives `M^-1`. To place the
    strip by matrix `P` (pattern texels to texture px), call `setTransform(P.clone().invert())`.
    Pin this with a unit test that calls the exported `getCanvasFillStyle` on a recording context
    and checks the matrix, so a Pixi upgrade that changes the convention fails a test, not a
    picture.
- Ownership: the strip's texture is made and destroyed by a layout-effect hook (one map per item
  for all of its gradient fragments), like `useGradientStrip`. @pixi/react destroys a removed
  Text with no options (`helpers/removeChild.mjs:11`), which leaves its style and the pattern's
  texture alone [V].
- Only gradients with a see-through stop take the pattern; opaque ones keep `buildPixiGradient`,
  so they stay identical to `807fe44d^`. Size: about 50 to 70 production lines and 60 test lines.
- Not established: that a pattern sampled from a strip draws the same as A8's rasteriser within
  the A8 limits (a8-report: canvas against SVG mean 0.8 to 2.6 inside the glyphs); the bilinear
  sampling of the strip differs from a native gradient by a level or two. The proof: the five
  see-through cells against main's capture (expect small differences) and against the SVG export
  (A8's method); every opaque gradient cell 0 against `807fe44d^`.

Shadows: Pixi casts a text's shadow from a black copy (`_setupDropShadow`), so a see-through
gradient still casts an opaque shadow. Check against main's rasteriser in the same captures.

---

## 5. What the revert fixes, each with the test that proves it

**B12, crisp underlines and strikethroughs.** They are Graphics rectangles again
(`TextDecorations`, old lines 553-600: 48 raw, 35 code) [V]. Tests: (1) a component test that a
decorated item renders its lines as `pixiGraphics` outside any text texture; (2) the proof: the
decoration cells (`underline-24/48`, `strikethrough-24/48`, `tag-decorations-24/48`, the
`tagged-align-serif` class) equal to `807fe44d^` in the exports at 0.25 and at 1 from a 1.25
display, where today the line's darkest row is 29% to 41% lighter and a 2-row line spreads over 5
rows [V: a7 change 5b].

**B13, the zoom freeze back to about 0.2 s.** On the stress document (the text matrix), 200% to
600%, the old path's longest gap between frames was 213.6 / 299.5 / 225.7 ms against 536.7 /
535.7 / 543.7 ms today [F: rv-refute-speed, a7-report:574-575]. Test: `npm run proof:perf` with
the perf config on the integrated (Intel) GPU, three runs on the revert branch and three on main,
and on `807fe44d^` as the anchor. Count the whole wait, not Pixi's frames: today's `frameMs` and
`workMs` cover only time inside Pixi's ticks (`e2e/proof/textPerf.perf.ts:139-141`), which the
rasteriser's drawing sits outside, so read `gapMs` (it holds React's work between frames) and add
one measure to the probe: the sum, over the recorded frames, of every gap above one vsync (16.7
ms), so that work spread over several frames is counted too (about 5 lines; a kit change, so the
twice-on-one-commit rule applies). Pass: best `gapMs` within 15% of `807fe44d^`'s on the same
machine, and the new total within the same.

**B18, no area cap.** The cap is `TEXT_RASTER_MAX_TEXELS = 4096 * 4096`
(`src/editor/text/textRasterGeometry.ts:33`, decision 11) and goes with the file [V]. The old path
clamps only to the GPU's side (`clampRasterResolution(requested, max(width, height, 1) + room,
getMaxTextureSize())`, old `PixiItemLayer.tsx` in `buildTextLayers`) [V]. Tests: (1) a unit test
of the ported layer builder: a 2048 x 2048 text at requested resolution 3, with a 16,384 side
limit, gets resolution 3 on every layer (6,144 texels a side, 37.7 M texels); (2) an e2e check
through `window.__BB_TEST__.rendererStats` (`textures.largest`,
`testHarness/rendererStats.ts:26-27`) that the texture is at least 6,144 texels wide at 300%.
Exception: faked bold with an outline keeps its 8 M texel cap unless 3 (g) is built.

---

## 6. Decisions 10 and 9

**Decision 10 (lines moved by at most one device pixel, PR 6b `caf6442b`) lives in the rasteriser
and goes** [V: the commit touches `textRasterGeometry.ts`, `textRasterInput.ts`,
`textRasterTypes.ts`, their tests and the e2e reference renders only]. On screen against main:
lines move back by 0 or 1 texel, vertically only (a8-report: 340 captures in 144 cells; at a 1.25
display 42 of 62 changed lines moved one whole texel, 0.8 px). Against `807fe44d^`: nothing.
Keeping it on Pixi's text is not a few lines: Pixi places the first baseline inside its texture
itself, and the only handle left is the texture's position, which must stay on whole texels or the
texture is resampled. It was the planning session's own decision, not Mike's [F: rv-refute-old-canvases].

**Decision 9 (vertical alignment by the exact block height, PR 5) stays.** It lives in
`layoutText` (`layoutText.ts:19-21`, `:118`) [V]. The old canvas took it through
`measureTextTop` (`textHeight.ts`, deleted by PR 6) for plain text and `textBlockTop` with the
exact height for tagged text [V]; restore `measureTextTop` (16 raw, 8 code). Nothing moves against
`807fe44d^`, where it was already live; nothing moves against main.

---

## 7. The styled-text alignment rule (PR 5): kept

Withdrawn as a PR: Mike calls PR 5's rule a bug fix, so `TAGGED_LINE_ALIGNMENT` stays `'ink'`
(`src/editor/text/richTextLayout.ts:72`), and the unused `'advance'` branch stays where it is.

- The revert keeps the rule on the Pixi path as `807fe44d^` had it: the rule was already live
  there (`807fe44d^:src/editor/text/richTextLayout.ts:79`, `'ink'`), and the old tagged path took
  its line widths from the layout: `layoutRichTextRuns` lays the runs out with `layoutRichText`,
  and `buildRichTextFragments` aligns each line by `line.width` (`alignedLineLeft(item,
  alignWidth, line.width)`) [V]. `layoutRichTextRuns` and its helper `canvasTextWidths` (about 28
  raw lines, deleted from `textMeasurement.ts` by PR 6) come back with the port.
- So the proof target stays `807fe44d^`, with nothing to subtract.
- The proof that a tagged centred or right-aligned line sits where the same text without tags
  does: `e2e/editor.rich-text.spec.ts:585`, "aligns centred and right-aligned tagged lines where
  the same text sits without tags" (within 1 px), unchanged since PR 5 and passing at `807fe44d^`
  [V: present at `1896fac2`, last touched by PR 10]; at layout level
  `richTextLayout.test.ts:149` and `layoutText.test.ts:65`; and in the captures, the
  `tagged-align-*` classes equal to `807fe44d^`.

---

## 8. Tests, docs, guards, and the net lines

### Code

- **Port** the text block of `807fe44d^:src/editor/rendering/stage/PixiItemLayer.tsx`, lines
  153-841 (689 raw, 436 code; with the tail of the gradient helper, 143-842: 700 raw, 445 code)
  [V], into `stage/items/` under the stage's 500-line code limit
  (`eslint.config.js:165`): for example `items/pixiTextLayers.ts` (style builders,
  `buildTextLayers`, `buildRichTextFragments`), `items/PixiTextContent.tsx` (`TextDecorations`,
  `RichTextShadow`, the outline sprite, `PixiTextContent`), `items/textGradient.ts`
  (`buildPixiGradient` written again: gone from main, 60 raw / 40 code at old lines 93-152 with its
  type; PR 264 replaced it for shapes with `pixiGradientOf` in `items/shapeDrawing.ts:12`).
- **Texture ownership.** `RichTextShadow` and the outline sprite made textures in `useMemo` and
  freed them through a module-level set after a timeout (`texturesToDestroy`,
  `useDestroyedWhenUnused`, old lines 606-623). Rewrite both on `useCanvasTexture`
  (`items/useCanvasTexture.ts`), with `scale={1 / resolution}` on the sprite as `PixiTextSprite`
  does today (the old `drawnCanvasTexture` set the resolution on the source instead).
- **Restore** with today's names: `textRasterPadding.ts` (112 raw / 75 code), `textBaselineShift.ts`
  (34 / 15), `richTextShadow.ts` (258 / 177) into `stage/items/`; `text/textShadowCanvas.ts`
  (63 / 38) and its test (38) [V]. New: the faked-bold outline wrapper around
  `drawContourOutline` (about 45 raw [E]); `measureTextTop`; `layoutRichTextRuns`.
- **Mount**: `PixiItemView.tsx:19` and `:332`; `Text` back in
  `extend({ Container, Graphics, Sprite, TilingSprite })` (`PixiCanvasScene.tsx:38`); the
  module-level `subscribeToFonts(() => CanvasTextMetrics.clearMetrics())` back with the port.
- **Delete**: `text/textRaster.ts`, `textRasterGeometry.ts`, `textRasterInput.ts`,
  `textRasterTypes.ts`, `items/PixiTextSprite.tsx`, `items/textRasterTexture.ts` (and
  `items/textRasterKey.ts` unless 3 (h) keeps it), their tests and `src/test/rasterRecorder.ts`;
  `measureInk`; the `INK_MARGIN_*` exports go back to module constants (only the rasteriser
  imports them).

### Guards

- `eslint.config.js`: drop `pixiTextNames` (lines 55-81), `pixiTextSyntax` (150-157) and its six
  spreads (lines 335, 345, 352, 358, 374, 385), and the `no-restricted-imports` block for
  `src/editor/rendering/stage/**` (471-488); "Pixi is drawn only by the stage" (455-470) stays. `pixiDebt` (line 51, empty) gets back
  `src/editor/text/textMeasurement.test.ts` if the `wordWrap` comparison returns (point 10). The
  old exceptions for `io/svg` imports and the `PixiItemLayer.tsx` size are not needed.
- `src/test/lintGuards.test.ts:172-190`: the two guard tests for Pixi's text go.
- knip: remove the rasteriser's entries, check the restored files are reached.

### Tests and specs

- `e2e/editor.text-rendering.spec.ts`: the reference renders go back to the `807fe44d^` formula
  (first baseline at the texture's baseline plus a whole-texel shift; `textTexelsPerPx` at line
  173 is still there).
- `e2e/editor.late-fonts.spec.ts`: back to counting `fillText` per line (the `807fe44d^` version
  of the part `95310409` changed).
- `e2e/editor.rich-text.spec.ts:585`: unchanged, must pass (point 7).
- New unit tests: the ported layer builders (resolutions, layers, B18), the outline wrapper, the
  gradient pattern (point 4), the memo comparator if 3 (h) is built.
- `src/test/docs.test.ts` checks ARCHITECTURE's names and paths: it fails until the docs below
  are rewritten.

### Docs

- `ARCHITECTURE.md`: rewrite lines 42-61 (line breaking and the rasteriser), 66-71 (tagged text on
  the canvas), 76-86 (outline and faked bold) and 170 (texture owners: add the text's shadow and
  outline images), from the `807fe44d^` text and the known limits that come back (point 3).
- `docs/proof-kit.md`: lines 59 and 79 name the rasteriser's canvases; the new 100% screen view.
  `playwright.proof.config.ts:31` comment.
- `docs/spikes/a7-report.md`, `docs/spikes/a8-report.md`, `docs/spikes/a6-proof.md` and
  `docs/design/a6-rasteriser-types.md`: a "Superseded" note at the top naming the revert's PR;
  nothing deleted. `docs/reviews/progress/pr-06.md`: a closing entry pointing to the revert's own
  ledger.
- The perf probe: `textPerf.perf.ts` keeps working (it reads `rendererStats`); add the
  whole-wait measure (point 5); `rendererStats.registerRasteriserCanvas` renamed and called by
  the port's own canvases.

### Net lines [V for what exists, E for what is new]

Today's PR sizes, `--no-renames`, production = non-test files under `src` outside the test
harness [V]:

| | Production raw | Production code | Harness raw | Tests raw (src and scripts) |
| --- | --- | --- | --- | --- |
| PR 262 | +2,049 -1,641 = +408 | +1,353 -1,017 = +336 | +36 | +1,097 |
| PR 265 | +377 -386 = -9 | +119 -135 = -16 | -295 | +129 |

The forward change, production:

| | Raw | Code |
| --- | --- | --- |
| Deleted from main (7 files: textRaster, -Geometry, -Input, -Types, PixiTextSprite, textRasterKey, textRasterTexture) [V] | -1,619 | -1,132 |
| Ported text block, less `useDestroyedWhenUnused` [V] | +671 | +423 |
| Gradient helper, restored helpers (4 files), `measureTextTop`, `layoutRichTextRuns` [V] | +571 | +370 |
| Outline wrapper [E] | +45 | +30 |
| **Exact restoration, net** | **about -330** | **about -310** |
| Optional: decision 14 route (point 4) [E] | +50 to +70 | +35 to +50 |
| Optional: point 3 (a), (b), (d), (g), (h) with `textRasterKey` kept [E] | +90 | +65 |

So exact restoration ends about 330 raw (310 code) production lines below main, against the 399
of a plain revert of the ordinary code [F, rv-final; the difference is the port's own code]. The
295 harness lines stay deleted.

Tests: about -1,140 raw deleted (`textRaster.test.ts` 352, `textRasterGeometry.test.ts` 198,
`textRasterInput.test.ts` 306, `PixiTextSprite.test.tsx` 112, `textRasterTexture.test.ts` 56,
`rasterRecorder.ts` 115) [V], +38 restored (`textShadowCanvas.test.ts`) [V], +92 if the
`wordWrap` comparison returns [V], and +250 to +350 of new tests [E]: about -650 to -850 net.

---

## 9. Order and size

**Two PRs, one at a time, after PR 13b or with main merged in.**

**PR R1, exact restoration** (the forward change of point 8, plus decision 14 if Mike keeps it,
as its own commit so it can be dropped). Commits: (1) restore the helpers and the gradient helper
into `stage/items/`; (2) port the text content, mount it, `Text` in `extend`, lift the lint ban;
(3) delete the rasteriser, its tests and `measureInk`, adjust `rendererStats` and knip; (4)
decision 14 on Pixi (point 4); (5) the e2e specs back; (6) docs and the superseded notes. Size:
about -330 production lines raw and about -700 test lines [E as above]; 20 to 25 files.

Its gate: the full preflight on the PR's head (lint, typecheck, unit tests with coverage, the e2e
suite); the proof of point 2 (one capture of `807fe44d^` with main's documents, one of the branch,
each about two minutes, plus the twice-on-one-commit run for the new screen view); the perf probe
(three runs a side on the integrated GPU, about fifteen minutes a side) for B13. Then
/start-review if Mike asks for it.

**PR R2, the old path's bugs** (point 3 (a), (b), (d), (g), (h), and (c) if wanted), each its own
commit with its own capture against R1, so that R1's proof stays "equal to `807fe44d^`". Size:
about +90 production lines [E]. Its gate: the preflight and one capture pair per commit.
(f) is arranged as a known limit unless Mike asks for the render-texture route.

Why not one PR: R1's proof is "no difference from `807fe44d^` except a named list", and every
fix in R2 changes pixels on purpose; in one PR the two proofs blur.

**Risks.**

- Nothing was built: whether the port type-checks, passes lint (the 500-line limit, the
  `exhaustive-deps` rules on the restored memos) and the suites is not established.
- React strict mode: the old texture pattern leaked in development (PR 264's note); the rewrite
  on `useCanvasTexture` must keep `PixiItemView`'s strict-mode tests green.
- Pixi's own text caching: textures are pooled by text, style key and resolution; a new style
  object per render re-rasterises (the drag case, 3 (h)).
- The line breaker's tie to Pixi's `wordWrap` returns (point 10), and with it a Pixi upgrade risk.
- The proof's base is a scratch worktree with copied documents; if the old app rejects the broken
  image, both sides drop it.
- Memory rises to about 1.3 to 1.6 times today's on the stress document [F]; no figure exists for a
  normal document.
- PR 13b and any other open branch that edits `eslint.config.js`, `PixiItemView.tsx` or
  `ARCHITECTURE.md` conflicts with R1: merge main into the later one.
- B3 (PNG text from the on-screen texture) is unchanged by the revert; on Pixi's text its fix is to
  draw the texts again at the export's resolution (`Text.resolution`), not sized here. B17 (SVG
  glyph offsets in 11 fonts) is SVG-only and independent of the revert.

---

## 10. Pixi wraps plain text again

**The cost, plainly.** At `807fe44d^` plain text was wrapped by Pixi itself (`wordWrap: true,
wordWrapWidth: contentWidth`, `whiteSpace: 'pre'`) [V: old `buildTextLayers`], while the SVG
export, the measured height and tagged text break lines with our port, `breakLines`. Exact
restoration brings back the duty that the two agree, and the 92-line test that runs our port and
Pixi's own `wordWrap` on the same random texts (`807fe44d^:src/editor/text/textMeasurement.test.ts`,
with a `pixiDebt` lint exception because it imports Pixi outside the stage) [V]. ARCHITECTURE
said: "Any other difference from what Pixi draws is a bug" and a Pixi upgrade "means two tests must
still pass" [V]. Today that duty is gone: the canvas draws `layoutText`'s lines.

**The option, on paper only: hand Pixi our lines.** Build the plain text from `layoutText`'s
lines joined by line breaks (`measureTextTop` lays it out already), and turn `wordWrap` off.

- What changes against `807fe44d^`: with `wordWrap` off Pixi aligns lines within its widest line,
  not within the box (`alignWidth = style.wordWrap ? max(wordWrapWidth, maxLineWidth) :
  maxLineWidth`, `CanvasTextGenerator.mjs:93`) [V]. So a centred or right-aligned text whose widest
  line is narrower than the box must be moved by `(max(contentWidth, maxLineWidth) -
  maxLineWidth)` times 1/2 or 1. That move has to land on whole texels, or the texture is
  resampled; the remainder is lost, so **such lines move sideways by up to half a texel** against
  `807fe44d^`. Left-aligned text, and lines as wide as the box, do not move. Where our lines and
  Pixi's would have differed (outside the test corpus, never measured), the canvas now follows the
  layout, as the SVG export does: a fix, not a regression.
- The trailing blank line `withBlankLastParagraph` adds must be dropped before joining (Pixi draws
  none); otherwise the texture is a line taller with no ink in it.
- Size: about 15 to 25 production lines in `buildTextLayers` and the padding measure (its
  `wraps`/`wrapWidth` inputs follow the style); the 92-line test and the `pixiDebt` entry never
  come back. Net about -70 lines against exact restoration [E].
- A middle way keeps positions exact: pass our lines with `wordWrap` still on. Pixi then re-wraps
  only a line it measures wider than the box; the duty shrinks to "our lines fit by Pixi's
  measure", which still needs a test against Pixi.
- Proof: the wrap, alignment and spacing cells against `807fe44d^`: left-aligned 0, centred and
  right-aligned within half a texel sideways and nothing vertical.

The default stays exact restoration; this is an option to weigh.

---

## Where this list disagrees with the brief and the fact checks

- **Six helper files (803 lines) are not all restored.** `stage/vectorTextOutline.ts` (316) need
  not come back: main's `text/vectorTextOutline.ts` is its first 140 lines with the same exports,
  and `text/contourOutline.ts`'s `drawContourOutline` is its drawing loop; only a canvas wrapper is
  new. `drawnCanvasTexture.ts` (20) is replaced by main's `canvasTexture`. Four files come back
  (467 raw lines) [V].
- **PR 12's test does not move**, and the "does the old outline file compile against PR 12" question
  is moot, for the same reason [V].
- **The 8 PR 12 conflicts** are real against `f50d233e` for a wholesale `git revert` of PR 265;
  this plan uses no `git revert`, so they do not arise [V].
- **The missing-glyph box does not come back** with the old path: its fix is shared SVG code that
  the ported outline uses [V].
- **`ff22e11a` is an e2e queue test fix**, not an SVG export fix (the brief lists it among them).
- **`807fe44d^` is PR 10's squash (`1896fac2`), not PR 5's**; its text code equals PR 5's, so the
  target is the same [V].
- **Decision 14 has a route on Pixi's text** (point 4); the fact checks said only that none was
  tried [V for the code path; not run].
- **Faked bold with an outline keeps an 8 M texel cap** on the old path, so B18 is not fully fixed
  by the revert alone [V].
- Not re-derived: the speed and memory figures (a7-report and rv-refute-speed, rv-final), the
  decisions log's who-decided-what, and the 1.3 to 1.6 memory factor [F].
