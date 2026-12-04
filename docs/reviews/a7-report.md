# Step A7: the switch to one text sprite, against main

> **Superseded.** This report describes the switch to the text rasteriser (step A7, PR 262). The text switch was reverted by R1 (`docs/reviews/revert-text-switch-steps.md`, ledger `docs/reviews/progress/revert-r1.md`): Pixi's text draws text again, as at `807fe44d^`. This record is kept as it was written; the code it names is gone.

Plan: `docs/reviews/plan-to-a-2026-12-03.md`, track A, step A7. Design:
`docs/reviews/a6-rasteriser-types.md`. Before it: `docs/reviews/a6-proof.md`
(the rasteriser against Pixi's generator, cell by cell). The limits, guards
and declarations below are the planning session's answers to this report's
first draft, taken under Mike's delegation; where an answer corrects a
number, the corrected number is the one given here.

## Verdict

**Every class is within the limit the planning session set for it, and every
change that shows is declared below.** No rasteriser change was needed. One
change is accepted only provisionally and is held for Mike: underlines and
strikethroughs look softer when the text is shown smaller than it is drawn
(see "Declared changes", 5b).

Also declared, and not blocking:
- **Zooming in on a document with very many texts freezes longer.** On a
  normal document (the render reference), zooming from 200% to 600% is
  within 15% of main on every measure; only on the 168-text stress document
  (the text matrix, integrated GPU) does the zoom freeze for about 0.5 s
  where main froze for about 0.2 s, because every text is redrawn at once
  before the frame. That is the one a person can feel, and only on a
  document with very many texts. The zoom to 200% moved its work
  before the frame (the gap +31%, the frame 44% faster, all the work 25%
  less): the work moved, it did not grow. The step of resizing a text box
  waits a little longer between frames (gap 18.7 to 22.5 ms, +20%). A
  keystroke on a lone text stays well inside one frame (7.3 to 7.7 ms). Text
  memory at rest is less than half of main's at every zoom, and the peaks
  are lower; releasing each text's canvas after its upload would roughly
  halve it again (a known option, not built). A follow-up is offered to Mike: redraw the
  texts in view first and spread the rest over the following frames, keeping
  the old picture until its replacement is ready. Not built now; it needs its
  own design.
- **The lower rows on screen** (decorated, tagged, faked-bold and effect
  text, at 50% and 25%) differ as declared changes 1, 2, 5a and 5b show
  there, within limits set as measured (see "Screen views of the lower
  rows").
- **WebKit sometimes draws nothing on the stage,** on main (3 of 5 quiet
  runs) as on PR 6 (1 of 5): an existing problem of Playwright's headless
  WebKit on Windows, not of Safari and not of A7.

## What was compared

- Before: `origin/main` at `f7b6d91` (PR 5's squash), in a worktree of its
  own. After: PR 6's branch at `fa36b90` (A7 with main merged in).
- `npm run proof:capture` on each side (1,863 captures each), then
  `npm run proof:compare`: 2,983 comparisons (whole captures and their cell
  regions), 1,403 differ. Same machine, Chrome 145.0.7632.6, ANGLE on the
  NVIDIA GeForce RTX 5090 Laptop GPU (D3D11), 2D canvases in software as the
  proof config draws them.
- Every table below is built by cell, from the cell list
  (`e2e/proof/documents/text-matrix.cells.json`). The report's own class
  field is empty in 1,135 of the 2,983 rows (every minified crop and every
  whole-document row), so it is not used.
- "Texel for texel" means a capture exported at the resolution the text is
  drawn at. "Shown smaller" means exported at 0.25, or at 1 from a display
  at 1.25, where the GPU minifies the texture.
- Largest differences are in one premultiplied channel, out of 255.
- The difference images, one folder per class, largest first (`01-`, `02-`,
  ...; three digits where a class has more than 99), are in the proof
  worktree's git-ignored tmp/proof/a7-report/. The strips cited below are
  in tmp/proof/a7-report/strips/, copied from the assessors' look.

## Declared changes, in plain words

Each has its worst strip: before on the left, after in the middle, their
difference on the right, enlarged as the file name says.

1. **Lines after the first in text with styled runs now sit on whole
   texels.** They are crisper; the gap between two lines can differ by one
   texel where the line height is not a whole number of texels. The first
   line does not move; each later line moves only up or down, by at most
   half a texel, never along the line, and the direction alternates down the
   block, so nothing adds up. Before, main left those lines between texels
   and the GPU blurred them. Largest: 179, `tagged-align-barlow-pangram-*`.
   Strip: strips/1-tagged-lines-pangram-center-48-pr1_x5.png.
2. **The outline of faked bold now sits on the same texel grid as its
   fill.** Main drew the outline as a sprite of its own, placed at a whole
   pixel and resampled at fractional zooms; now outline and fill are one
   image. The outline moves by at most 0.03 texel, the same along the whole
   line, and keeps its weight (ink within 0.4%). After matches a drawing at
   resolution 6 better than before did. Largest: 141, `faked-bold-outline-48`
   at 3.75. Strip: strips/2-faked-bold-outline-48-pr3.75-max141_x2.png.
3. **Ink that the old text texture cut off is now shown** (a fix). Before,
   the edge of a glyph that reached past Pixi's texture was cut flat; now the
   rest of it is drawn, and no texel loses ink. The cells and their
   resolutions:
   - `font-instrument-14` (4), `font-instrument-24` (1.5, 2.5, 3, 3.75, 4),
     `font-instrument-48` (1.5, 1.875, 2, 2.5, 6);
   - `font-poiret-100` (2.5, 3, 3.75, 4, 6);
   - `font-arial-48` (6), `font-arial-100` (3, 4, 6), `font-arial-220`
     (1.875, 2, 2.5, 3, 3.75, 4, 6);
   - `outline-thick-instrument-48` (255 at 4; 180 at 1.875, 2, 2.5 and 6; 51
     at 1.5): both the outline and the fill were cut before.
   Strips: strips/3-cut-ink-outline-thick-instrument-48-res4_x2.png,
   strips/3b-cut-ink-font-arial-220-res6.png.
4. **The 220 px headline at resolution 6 sits half a texel lower** (about
   0.08 px), the same along the whole word, and is crisper. Main drew it at
   5.98, the most its clamp on the item's width allowed, and its baseline
   shift snapped to the texel grid of 5.98; the branch caps on the canvas
   instead, draws it at 6 and snaps the shift to the grid of 6. The two snaps
   land half a texel apart. Largest: 169, `clamp-headline-220` at 6. Strip:
   strips/4-clamp-headline-220-res6-half-texel_x2.png.
5. **Text shown smaller than it is drawn** (zoomed out, an export at 0.25,
   or an export at 1 from a display at 1.25). Mipmaps, trilinear filtering
   and the resolution formula are unchanged. Two changes:
   - **(a) Outlined, shadowed and faked-bold text looks a little lighter when
     zoomed out, closer to how it looks at 100%.** Main shrank the fill, the
     outline and the shadow as separate images and laid them over each
     other; now the layers are put together first and shrunk once. Measured
     against the same text shrunk from its 1:1 picture: faked bold's error
     drops from 9.96 to 5.99; outline with shadow was 15.9% too heavy and is
     now 5.4%. At zoom fit, outline with shadow has about 25% less colour
     ink. Strips: strips/5a-fit-outline-shadow-48_x10.png,
     strips/5a-fit-faked-bold-outline-48_x12.png.
   - **(b) Underlines and strikethroughs look softer when the text is shown
     smaller than it is drawn.** ACCEPTED PROVISIONALLY, HELD FOR MIKE. They
     used to be drawn as crisp vector lines on top of the text; they are now
     part of the text's image, so they shrink with it. In an export at 0.25
     the underline's darkest row drops by 29% (display at 1) to 41% (display
     at 1.25) and spreads over 2 to 3 rows; in an export at 1 from a display
     at 1.25, a line 2 rows thick spreads over 5 rows (its darkest row 255 to
     203). This is the view most people use when zoomed out. It does not
     block PR 6. Strips: strips/5b-underline-48-export-0.25-dpr1.25_x8.png,
     strips/5b-tag-decorations-24-export-1-from-1.25_x4.png.
6. **Underlines and strikethroughs have slightly different edges at the
   text's own resolution.** They are drawn by the 2D canvas with the glyphs,
   not by Pixi's vector graphics. Only their top and bottom edge rows
   change; their thickness changes by at most 0.13 texel. In the same cells,
   two glyphs of one word move 0.19 texel against a neighbour, which does not
   show. Largest: 62, `tag-decorations-48` at 1.5; 61,
   `tag-bold-italic-100` at 6. Strips:
   strips/6-tag-decorations-48-pr1.5-edges_x4.png,
   strips/6b-tag-bold-italic-100-pr1.25_x4.png.
7. **The shadow of a see-through blurred shadow is no darker where the
   shadows of separate lines or letters overlap** (declared in A6). Main
   faded each line's shadow on its own, so overlaps were darker; now they
   merge first and fade once. Largest: 5, `shadow-overlap-script-48`.
8. **An item blur's area follows the larger text image** (declared in A6):
   `item-blur-48` 29 and `item-blur-24` 19, both at 1.875.
9. **What Export > PNG shows of rotated, fractionally placed and minified
   text** comes from the whole canvas the sprite shows ("our quad"), not
   from Pixi's power-of-two texture. The numbers equal A6's shipped-quad
   numbers: rotated 68 and 64 at resolution 1, `fractional-24` 73 at 1, 67
   at 2.5 and 42 at 2, minified fill-only 51 (at 1 from 1.25) and 77 (at
   0.25). With the texture's frame set to today's quad and the texels
   outside it cleared, A6 measured a remainder of 2 (rotated) and 7
   (minified) whose cause is **unproven**.

Found while assessing, on main too, not for PR 6: the fill of faked bold sits
0.4 to 0.96 texel off the contour outline vertically. It goes to PR 6b as a
bounded look.

## Per class, texel for texel

| Class | Limit | Guard | Measured | Differ |
| --- | --- | --- | --- | --- |
| Fill-only (fill, emoji, empty, clamp) | 0 at 1 and 1.25; elsewhere only cut ink (3), the large canvas (`wrap-100` at 6) and the clamp cell (4) | | 0 at 1 and 1.25; 255 cut ink; 169 clamp; 64 `wrap-100` at 6; 1 elsewhere (resolutions 3.75 to 6) | 36 of 740 |
| Gradient | 1 | Every differing texel is an antialiased edge texel whose alpha changes by one; no opaque texel differs | 1 (`gradient-45-14` at 6, 668 texels) | 1 of 140 |
| Outline | 2 at 1 and 1.25; 7 elsewhere; cut ink apart | The 2 at 1 and 1.25 is a uniform one-level bias (alpha ratio 0.99997), no change of shape | 2 at 1 and 1.25 (`outline-see-through-24`, `-48`, `outline-thick-9`); 5 elsewhere (`outline-thick-albertus-48` at 6); cut ink 255 | 110 of 110 |
| Plain blurred shadow | 6 | | 6 (`shadow-blur-14`) | 78 of 110 |
| See-through shadow, no overlapping casts | 3 | | 3 (`shadow-see-through-24`) | 30 of 30 |
| Unblurred shadow | 0 | | 0 | 0 of 20 |
| Outline with shadow | 3 | | 3 (`outline-shadow-24`, `-48`) | 20 of 20 |
| Shadow overlap (declared, 7) | 5 | | 5 (`shadow-overlap-script-48`) | 30 of 30 |
| Tagged shadow | 2 up to resolution 4; 7 at 6 | | 2 up to 4; 6 at 6 | 20 of 20 |
| Tagged and decorated, glyphs and decoration edges (declared, 6) | 62 | Edge rows only; decoration thickness within 0.13 texel | 62 (`tag-decorations-48` at 1.5), 61 (`tag-bold-italic-100` at 6) | 91 of 140 |
| Tagged multi-line text (declared, 1): tagged alignment, Barlow, serif, script | 180 | Line 1 moves 0; each later line moves at most 0.5 texel vertically and 0 horizontally | 179 (Barlow pangram), 55 (serif), 12 (script) | 30 of 80, 40 of 40, 12 of 40 |
| Faked bold (declared, 2) | 3 at whole resolutions; 141 at fractional ones | The outline moves at most 0.1 texel against before; ink mass within 1% | 3 at whole; 141 at 3.75 | 20 of 40 |
| Effect: opacity, item blur (declared, 8) | as A6 shipped | | 29 (`item-blur-48` at 1.875) | 10 of 40 |
| Rotated (declared, 9) | A6's shipped numbers | | 68, 64 at 1; 3 elsewhere | 20 of 30 |
| Fractional position (declared, 9) | A6's shipped numbers | | 73 at 1, 67 at 2.5, 42 at 2, 1 elsewhere | 7 of 10 |
| Decision 9, vertical placement | declared in A5 (main already places by the exact block height) | | 1 (`valign-bottom-48` at 6) | 1 of 40 |

## Per class, shown smaller than the texture

Limits as measured, accepted with declarations 5a and 5b.

| Capture | Class | Limit (measured) |
| --- | --- | --- |
| Export at 0.25 | Faked bold | 119 |
| | Tagged | 96 |
| | Decorations (underline, strikethrough) | 93 |
| | Fill | 77 (72 at display 1, 77 at 1.25) |
| | Gradient | 72 |
| | Tagged shadow | 68 |
| | Outline | 60 |
| | Effect | 59 |
| | Outline with shadow | 50 |
| | Emoji | 32 |
| | Shadow | 12 |
| | The whole text matrix | 119 (display 1), 107 (display 1.25) |
| Export at 1 from a display at 1.25 | Tagged alignment, serif (its underline) | 105 |
| | Decorations | 76 |
| | Outline | 60 |
| Screen | Zoom fit | 83 (`faked-bold-outline-48`) |
| | 50% | 55 (`outline-see-through-48`) |
| | 25% | 7 |
| Render reference | Text regions at 0.25 | 25 (`text-gradient-outline`) |
| | Text regions at 1 | 4 (`text-plain`, `text-shadow-rotated`) |

The render reference's 33 other regions, and both of its screen views at
200%, are identical.

No screen view of the standard kit at 25% or 50% holds a decorated, tagged,
faked-bold or effect cell (those cells are at y 5744 and below). They were
captured separately: see "Screen views of the lower rows" below, where
several numbers are larger than this table's screen rows.

## Facts the planning session asked for

- **Plain multi-line text** is one glyph run: its lines are drawn into one
  canvas at pens worked out in that run's own texels, so a later line keeps
  its fractional texel position, as Pixi drew it; only the run's start is on
  a whole texel. Tagged text is one run per fragment, each on whole texels
  (declaration 1). So adding a tag to one word moves the lines below it: each
  later line by up to half a texel up or down, and the words on it along the
  line by up to half a texel, since a fragment also starts on a whole texel.
  The first line does not move up or down. A unit test now pins that a tagged
  line's texel top comes from its own exact layout top, never from the line
  above's rounded one (`textRaster.test.ts`).
- **The headline's half texel:** see declaration 4. The snapped baseline
  shift is `round(shift x r) / r`; at 5.98 and at 6 it rounds to texels half
  a texel apart.
- **The outlines' one-level bias at 1 and 1.25** (twenty minutes, nothing
  fixed). Not proven. It shows only where a see-through outline or a small
  text's outline lies under the fill (`outline-see-through-*`,
  `outline-thick-9`); opaque outlines at 24 px and up do not show it. Main
  composited the outline and the fill as two textures in the GPU, in floating
  point, and rounded once when writing the pixel. The branch composites them
  in the 2D canvas, in 8-bit premultiplied arithmetic: the outline layer is
  laid on with `globalAlpha` and the fill over it, each step rounding to a
  whole level. Skia's 8-bit blend scales by `(alpha + 1) / 256` and drops the
  remainder, which biases a level down; that, or the order of premultiplying
  around the layer, is the likely source. A single-texel test in the browser
  (one see-through stroke laid with `drawImage` at `globalAlpha` against the
  same stroke composited by WebGL) would settle it.
- **Export > PNG draws text from the texture on screen.** Yes, as main did:
  the export renders the current scene at the requested pixel ratio and
  reconfigures only the filters for it; every text sprite keeps the texture
  it has for the screen, drawn at `max(1, settled zoom) x device pixel ratio`.
  So exported text pixels depend on the display's scaling and the zoom at
  the moment of export (the rows exported at 1 from a display at 1.25 differ
  from those of a display at 1). Existing behaviour, not changed.
- **Mip levels of the new canvases (unmeasured):** text canvases are whole
  blocks of 16 texels, not powers of two, so mip levels 5 and up (text shown
  under about 3% of its drawn size) halve unevenly, where Pixi's pooled
  power-of-two textures halved exactly.

## Placement rules that stay

Five fields of the rasteriser place text where Pixi put it. PR 6b renames
three of them and keeps all five. For each: whether it is geometry any
rasteriser needs or a rule that only matches Pixi, about how many production
lines would go if it were dropped (counted from this branch, comments
included, before whatever would replace it), and how far text would move,
from numbers already measured (step 0.11's report, decisions 9 and 10 in
`docs/reviews/plan-to-a-2026-12-03.md`, A6's and this report); nothing was
measured for this.

- **pixiTexture (6b: `runTexture`).** (i) It matches Pixi: it works out the
  texture and padding Pixi gave each text, so that every glyph run starts on
  the texel grid of that texture. (ii) About 320 lines: the function and its
  Pixi text shape in `textRasterInput.ts` (about 75), and the ink-overhang
  measurement in `textInkOverhang.ts` that only it uses (about 240). (iii)
  Glyphs would move by under one texel, onto other fractions of a texel:
  step 0.11 found glyphs placed anywhere but on Pixi's texture grid differ by
  up to 10/255 (60/255 for tagged text).
- **pixiFont (6b: `fontMetricsOf`).** (i) It matches Pixi: the ascent and
  descent from the ink of the characters Pixi measures, which put Pixi's
  first baseline; a rasteriser needs a baseline, but the layout already gives
  one. (ii) About 30 lines (it and pixiFirstBaseline, in 6b `textureFirstBaseline`), and with it the
  baseline shift below goes too. (iii) Dropped with `baselineShift`, lines
  move as decision 10 measured: by 0 or 1 whole texel where Chrome draws
  glyphs from its cache (of 1,290 untagged cell-resolutions 1,079 stay, 40
  move down one texel, 69 up one), and by the exact remainder, at most half a
  texel, for glyphs of 256 device px and more.
- **todayQuad (6b: `textureQuad`).** (i) It matches Pixi: Pixi's texture
  as a rectangle of our canvas, kept inside the canvas for the option of
  showing today's quad, which PR 6 does not ship. (ii) About 25 lines
  (geometry, types, and the texture size `textRasterInput` keeps for it).
  (iii) Text would not move at all; only the canvas could end a little
  sooner to the right and below where the ink ends before Pixi's texture did.
- **`strokeRoom`.** (i) Room for the outline is geometry, and that is all it
  amounts to: Pixi's separate outline texture starts whole blocks of texels
  from the fill's (`strokedTextPlacement`), so the outline's glyphs land on
  the fill's texels. (ii) About 35 lines (`strokedTextPlacement` and the
  outline frame), if the outline were drawn in the fill's own frame. (iii)
  Nothing would move, by construction; A6 measured outlines within 1/255 of
  Pixi's inside the fill's texture.
- **`baselineShift`.** (i) The shift is geometry (our cap-centred first
  baseline less Pixi's), but moving it in whole texels only matches Pixi;
  what it leaves is decision 10's remainder. (ii) About 10 lines (the field,
  its snap, and the geometry's glyphBaselineOffset, which 6b deletes). (iii) Decision 10's
  numbers, as above: 0 or 1 whole texel per line where glyphs come from the
  cache (109 of 1,290 cell-resolutions move one texel), the exact remainder
  of at most half a texel for glyphs of 256 device px and more.

**All the Pixi-matching rules dropped together** (runTexture,
fontMetricsOf, textureQuad, `baselineShift`'s whole-texel snap, and the
outline's separate frame): about 420 production lines go, before the few
dozen that would place pens from the layout directly, and the largest move
is one texel per line (decision 10), with everything else under one texel.

## Corrections to the first draft

- The whole text matrix at 0.25 differs by 119 (display 1) and 107 (display
  1.25), not 77. Fill at 0.25 is 72 (display 1) and 77 (display 1.25).
- 1,135 of the 2,983 comparison rows have an empty class field (every
  minified crop and every whole-document row); every table here is built by
  cell.
- The sprite is `src/editor/rendering/stage/items/PixiTextSprite.tsx`.

## Decision 14: a text gradient with a see-through stop

Condition 1 of decision 14: does PR 6 draw a text gradient whose stops are
see-through differently from main? **No: identical.**

A scratch document (tmp/decision14/decision-14.json in the proof worktree,
not committed) with gradients that run top to bottom: opaque red to
transparent blue, and red at alpha 0.5 to opaque blue, each on a text item,
on a rectangle, and as a `<gradient>` tag. Each item captured on both sides
three ways: the canvas (the screen capture), Export > PNG (the export path),
and Export > SVG (downloaded from the menu and drawn by Chrome).

- **Main against PR 6:** 0 in every crop, all three ways, text, tagged text
  and rectangle alike.
- **(a) On main**, as the plan read from Pixi's code: the text gradient is
  drawn opaque on the canvas and in the PNG (alpha 255 in every glyph row),
  and see-through in the SVG (alpha 203, 152, 101, 75 down the glyphs, the
  same as the rectangle's).
- **(b) On PR 6:** the same; A7 changes nothing here
  (TEXT_GRADIENT_STOP_ALPHA is off, as on main; 6b removes the switch).
- **(c) The rectangle's gradient** is see-through on the canvas, in the PNG
  and in the SVG, on both sides.
- Text against rectangle, largest difference in the glyph rows: 175 (PNG
  alpha, red to transparent), 101 (red at 0.5 to blue), 139 and 80 on the
  canvas (red plus blue over the dark canvas), 0 in the SVG for untagged
  text (24 and 12 for tagged text, whose gradient runs over its 88 px line
  box, not the 100 px item box). The same on both sides.

Crops: tmp/decision14/main/ and tmp/decision14/pr6/ in the proof
worktree (png-, canvas- and svg- crops per item, and export.png,
screen.png and export.svg).

## Firefox and WebKit

Playwright's own builds, already installed (nothing downloaded): Firefox
146.0.1 and WebKit 26.0, headless, on Windows. Each opened the built app with
the text matrix and the render reference as the saved canvas, at zoom fit and
at 100%, on main and on PR 6.

- **Firefox:** both documents draw on both sides, text included (plain,
  wrapped, outlined, shadowed, gradients, faked bold), at fit and at 100%.
  Console: only Firefox's font sanitiser messages about four bundled fonts
  (Sapphiresativa, Showtime, Bionicle, GENAU: tables it discards), which are
  known and accepted, and one warning "WebGL context was lost", on main too.
- **WebKit:** both documents draw on both sides, text included, with no
  console error or warning, in the runs where the stage draws at all. In the
  first look, PR 6's text matrix at fit drew nothing on the stage (not the
  canvas surface either), once, under load.
- **The blank stage is an existing WebKit problem, on main too, more often.**
  It is Playwright's headless WebKit on Windows, not Safari; a blank run logs
  no console message and shows no stage at all. Twenty runs
  per browser in a quiet window (queue empty, no build, test, lint or knip
  process): the text matrix opened five times on PR 6 and five times on main,
  each time screenshot once on a condition (fonts ready, the renderer ready,
  all 168 items rendered, two animation frames) and again 3 s later, at zoom
  fit and at 100%, with a pixel test (pixels brighter than 60 in the stage
  area: 0 means nothing drawn).

  | Browser | PR 6: runs blank | Main: runs blank |
  | --- | --- | --- |
  | WebKit 26.0 | 1 of 5 (run 5) | 3 of 5 (runs 1 to 3) |
  | Firefox 146.0.1 | 0 of 5 | 0 of 5 |

  A run is either blank in all four screenshots or drawn in all four (WebKit
  PR 6: 843 text pixels at fit, 9,237 at 100%; main 950 and 9,248). A blank
  run has no console message. So WebKit, in Playwright's headless build on
  Windows, sometimes presents nothing of the Pixi stage for a whole page
  load, on main as on PR 6; Firefox never did. The cause was not looked for:
  it is outside A7.
- **Not checked:** Safari itself, macOS, any headed browser, interaction
  (typing, dragging) in either browser, and pixel equality with Chrome.

Screenshots: tmp/a7-browser-check/main/, tmp/a7-browser-check/pr6/ and,
for the twenty runs, tmp/a7-blank-hunt/ in the proof worktree.

## Performance

`npm run proof:perf -- --repeats 10`, three runs each, on the integrated
Intel GPU (Chromium's own choice), first in the main worktree, then in
PR 6's, under the defer rule: other authors held their builds, test runs and
captures. The numbers below are from the second quiet window, after the
probe counted the rasteriser's own canvases (`b59e2846`; the same probe
change was applied, uncommitted, to main's worktree for its run and reverted
after). Before each run, a check found the e2e queue empty (no holder,
nothing waiting) and no vitest, vite build, tsc, knip or eslint process in
any worktree: main at 07:12:01, PR 6 at 07:22:44. A first window (06:33 and
06:42) gave the same picture.

The comparison rule of `docs/spikes/0.12-text-perf-baseline.md`: a time of
12 ms or more compares at 15%, a time under 12 ms on the minimum of the
repeats at 25%. A time below is the best of its repeats in each run; the
change compares the best of the three runs.

### Memory

Text memory at rest is the texture bytes on the GPU, plus the 2D canvases
still held: the canvases behind the textures (four bytes a texel) and, on
main, the idle canvases of Pixi's pool. The median of the three runs:

| Zoom | Side | Texture bytes (GPU) | Canvases behind textures | Pixi pool | Total at rest |
| --- | --- | --- | --- | --- | --- |
| fit | main | 117.6 MB | 88.2 MB | 19.2 MB | 224.9 MB |
| fit | pr6 | 53.9 MB | 40.4 MB | 0.0 MB | 94.4 MB |
| fit | PR 6 against main | | | | -58.0% |
| 200% | main | 497.9 MB | 343.2 MB | 77.0 MB | 918.1 MB |
| 200% | pr6 | 203.0 MB | 152.2 MB | 0.0 MB | 355.2 MB |
| 200% | PR 6 against main | | | | -61.3% |
| 600% | main | 4366.0 MB | 3046.2 MB | 440.4 MB | 7852.6 MB |
| 600% | pr6 | 1697.1 MB | 1272.8 MB | 0.0 MB | 2969.9 MB |
| 600% | PR 6 against main | | | | -62.2% |

| Peak | Side | Growth of tracked memory | Lent from the pool | Own canvases (count, bytes) | Extra at the peak | Total at the peak (rest at 200% + extra) |
| --- | --- | --- | --- | --- | --- | --- |
| Keystroke, text matrix at 200% | main | 0.0 MB | 8.4 MB | 0, 0.0 MB | 0.0 MB | 918.1 MB |
| Keystroke, text matrix at 200% | pr6 | 0.2 MB | 0.0 MB | 1, 3.2 MB | 3.3 MB | 358.5 MB |
| Keystroke, text matrix at 200% | PR 6 against main | | | | | -61.0% |
| Keystroke, item alone at 200% | main | 0.0 MB | 8.4 MB | 0, 0.0 MB | 0.0 MB | (alone: extra only) |
| Keystroke, item alone at 200% | pr6 | 0.2 MB | 0.0 MB | 1, 3.2 MB | 3.3 MB | (alone: extra only) |
| Drag pile-up | main | 0.0 MB | 8.4 MB | 0, 0.0 MB | 0.0 MB | 918.1 MB |
| Drag pile-up | pr6 | 0.0 MB | 0.0 MB | 0, 0.0 MB | 0.0 MB | 355.2 MB |
| Drag pile-up | PR 6 against main | | | | | -61.3% |

**PR 6 holds less than half of main's text memory at every zoom**, and the
peaks are lower: a keystroke's re-raster makes one canvas of its own (3.2 MB)
and 0.2 MB of texture, where main borrowed 8.4 MB from a pool it already
kept; a drag redraws nothing and makes no canvas. These peak rows count the
rasteriser's own canvases (`ownCanvases`, carried by the probe since
`b59e2846`), so they stand.

**Where a full re-raster's canvases go** (a scratch check in the same quiet
window: the whole text matrix drawn again at 300%): of 208 canvases and
414 MB made, 166 are the texture canvases, one per text item, kept alive
(335.7 MB), and 42 are working canvases for outlines and shadows (78.5 MB),
which the rasteriser frees (size 0) as soon as each raster is drawn: they
exist only during the redraw. At 200%: 166 kept (152.2 MB), 42 working
(36.0 MB).

**A known option, not built:** the canvas behind each text's texture is kept
alive after its upload: 335.7 MB of the 414 MB at 300% on the stress
document. Releasing it after the upload would roughly halve text memory
again, at the price of redrawing every text when the GPU context is lost.

### Timings

**Faster:** zoom to 200% settles: the frame 85 to 48 ms (-44%), all the work
293 to 221 ms (-25%).

**Slower, past the rule: declared, not blocking** (the planning session):
- Zoom from 200% to 600% settles: on a normal document (the render
  reference) within 15% of main on every measure (frame 452 to 467 ms, +3%;
  gap 793 to 876 ms, +10%; work 918 to 735 ms, -20%); on the 168-text stress
  document (the text matrix, integrated GPU) frame 192 to 357 ms (+85%), gap
  214 to 536 ms (+151%), work 354 to 510 ms (+44%). In plain words: the
  half-second freeze (about 0.2 s before) comes only with the stress
  document, because every text is redrawn at once before the frame, each at
  6 texels per px into a canvas of its own, outline and shadow layers
  included.
- Zoom to 200% settles, gap: 106 to 138 ms (+31%), while the frame is 44%
  faster and all the work 25% less: the text is drawn in React's commit,
  before the frame. The work moved; it did not grow.
- The resize step's gap: 18.7 to 22.5 ms (+20%), the box redrawn as it wraps.
- The keystroke on a lone item: 7.3 to 7.7 ms (+5.5%) in this window, within
  the rule; 6.8 to 8.8 ms (+29%) in the first. Either way, well inside one
  frame.

**Follow-up offered to Mike, not built:** redraw the texts in view first and
spread the rest over the following frames, keeping the old texture until its
replacement is ready. It needs its own design.

**Spread:** 10 measures of main's run and 11 of PR 6's spread more across
their three runs than the rule allows (marked "!" in the table); they are
reported as measured, not re-run.

### Every measure

Before best in each run / median of the runs' medians; after the same:

| Measure | Before best (runs) | Before median | After best (runs) | After median | Change of best | Rule | Spread before / after |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `zoomSettle.frameMs` | 84.8 / 85.3 / 86.5 | 91.3 | 47.7 / 50.2 / 47.7 | 54.5 | -43.7% | 15% | 2% / 5% |
| `zoomSettle.gapMs` | 105.7 / 106.7 / 105.8 | 112.7 | 141.7 / 147.7 / 138.2 | 152.5 | 30.7% **over** | 15% | 1% / 7% |
| `zoomSettle.workMs` | 292.8 / 307.9 / 307.3 | 343.9 | 228 / 220.6 / 228.5 | 250.3 | -24.7% | 15% | 5% / 3% |
| `keystroke.frameMs` | 8.7 / 11.8 / 12.4 | 13.1 | 9.9 / 11.4 / 11.1 | 12.3 | 13.8% | 25% (min of repeats) | 31%! / 14% |
| `keystroke.gapMs` | 19.3 / 19.6 / 20.5 | 21.1 | 21.6 / 20.6 / 23 | 24.8 | 6.7% | 15% | 6% / 11% |
| `keystroke.workMs` | 94.2 / 96.8 / 107.7 | 106.8 | 88.5 / 108.3 / 97 | 114.3 | -6.1% | 15% | 14% / 20%! |
| `keystrokeItemAlone.frameMs` | 9 / 9 / 7.3 | 9.8 | 9.5 / 10.4 / 7.7 | 11.3 | 5.5% | 25% (min of repeats) | 19% / 28%! |
| `keystrokeItemAlone.gapMs` | 18.8 / 17.6 / 18.1 | 18.9 | 18.3 / 24.6 / 23.4 | 25.1 | 4.0% | 15% | 7% / 27%! |
| `keystrokeItemAlone.workMs` | 81.1 / 93.2 / 72.3 | 85 | 92.2 / 97.3 / 71.9 | 101.0 | -0.6% | 15% | 26%! / 28%! |
| `drag.frameMs` | 7.8 / 8.8 / 7.4 | 10.2 | 7.8 / 8 / 9 | 9.5 | 5.4% | 25% (min of repeats) | 18% / 15% |
| `drag.gapMs` | 18.7 / 19 / 17.4 | 20.1 | 18 / 23.5 / 20.5 | 24.6 | 3.4% | 15% | 9% / 27%! |
| `drag.workMs` | 81.7 / 89.9 / 73.9 | 85.2 | 74.3 / 76.1 / 82 | 86.3 | 0.5% | 15% | 20%! / 10% |
| `resize.frameMs` | 12 / 9.9 / 9.3 | 11.9 | 9.9 / 10.1 / 7.4 | 10.9 | -20.4% | 25% (min of repeats) | 27%! / 27%! |
| `resize.gapMs` | 19.4 / 19.1 / 18.7 | 20.8 | 24.9 / 24.2 / 22.5 | 25.3 | 20.3% **over** | 15% | 4% / 10% |
| `resize.workMs` | 101.2 / 97.6 / 83.5 | 102.0 | 87.3 / 101.5 / 79.5 | 96.8 | -4.8% | 15% | 18%! / 25%! |
| `textAtFit.textures.count` | 259 / 259 / 259 | - | 172 / 172 / 172 | - | -33.6% | equal or explained | 0% / 0% |
| `textAtFit.textures.texels` | 22.0M / 22.0M / 22.0M | - | 10.1M / 10.1M / 10.1M | - | -54.1% | equal or explained | 0% / 0% |
| `textAtFit.textures.bytes` | 117.6M / 117.6M / 117.6M | - | 53.9M / 53.9M / 53.9M | - | -54.1% | equal or explained | 0% / 0% |
| `textAtFit.textures.canvasCount` | 253 / 253 / 253 | - | 166 / 166 / 166 | - | -34.4% | equal or explained | 0% / 0% |
| `textAtFit.textures.canvasTexels` | 22.0M / 22.0M / 22.0M | - | 10.1M / 10.1M / 10.1M | - | -54.1% | equal or explained | 0% / 0% |
| `textAtFit.textures.pooledCanvases` | 24 / 24 / 24 | - | 0 / 0 / 0 | - | -100.0% | equal or explained | 0% / 0% |
| `textAtFit.textures.pooledCanvasBytes` | 19.2M / 19.2M / 19.2M | - | 0 / 0 / 0 | - | -100.0% | equal or explained | 0% / 0% |
| `textAtFit.memory.privateBytes` | 469.0M / 376.2M / 283.1M | - | 294.0M / 258.3M / 322.4M | - | -21.8% | equal or explained | 49%! / 22%! |
| `textAtFit.memory.sharedGpuBytes` | 274.2M / 276.7M / 307.9M | - | 242.8M / 243.0M / 226.5M | - | -12.2% | equal or explained | 12% / 7% |
| `textAtFit.memory.dedicatedGpuBytes` | 0 / 0 / 0 | - | 0 / 0 / 0 | - | - | equal or explained | 0% / 0% |
| `textAtZoom2.textures.count` | 391 / 391 / 391 | - | 172 / 172 / 172 | - | -56.0% | equal or explained | 0% / 0% |
| `textAtZoom2.textures.texels` | 93.4M / 93.4M / 93.4M | - | 38.1M / 38.1M / 38.1M | - | -59.2% | equal or explained | 0% / 0% |
| `textAtZoom2.textures.bytes` | 497.9M / 497.9M / 497.9M | - | 203.0M / 203.0M / 203.0M | - | -59.2% | equal or explained | 0% / 0% |
| `textAtZoom2.textures.canvasCount` | 253 / 253 / 253 | - | 166 / 166 / 166 | - | -34.4% | equal or explained | 0% / 0% |
| `textAtZoom2.textures.canvasTexels` | 85.8M / 85.8M / 85.8M | - | 38.1M / 38.1M / 38.1M | - | -55.7% | equal or explained | 0% / 0% |
| `textAtZoom2.textures.pooledCanvases` | 33 / 33 / 33 | - | 0 / 0 / 0 | - | -100.0% | equal or explained | 0% / 0% |
| `textAtZoom2.textures.pooledCanvasBytes` | 77.0M / 77.0M / 77.0M | - | 0 / 0 / 0 | - | -100.0% | equal or explained | 0% / 0% |
| `textAtZoom2.memory.privateBytes` | 803.4M / 880.9M / 760.2M | - | 634.7M / 518.3M / 512.8M | - | -35.5% | equal or explained | 15%! / 24%! |
| `textAtZoom2.memory.sharedGpuBytes` | 798.1M / 810.2M / 801.7M | - | 623.6M / 471.1M / 472.1M | - | -41.1% | equal or explained | 2% / 32%! |
| `textAtZoom2.memory.dedicatedGpuBytes` | 0 / 0 / 0 | - | 0 / 0 / 0 | - | - | equal or explained | 0% / 0% |
| `textAtZoom6.textures.count` | 596 / 596 / 596 | - | 172 / 172 / 172 | - | -71.1% | equal or explained | 0% / 0% |
| `textAtZoom6.textures.texels` | 818.6M / 818.6M / 818.6M | - | 318.2M / 318.2M / 318.2M | - | -61.1% | equal or explained | 0% / 0% |
| `textAtZoom6.textures.bytes` | 4366.0M / 4366.0M / 4366.0M | - | 1697.1M / 1697.1M / 1697.1M | - | -61.1% | equal or explained | 0% / 0% |
| `textAtZoom6.textures.canvasCount` | 253 / 253 / 253 | - | 166 / 166 / 166 | - | -34.4% | equal or explained | 0% / 0% |
| `textAtZoom6.textures.canvasTexels` | 761.6M / 761.6M / 761.6M | - | 318.2M / 318.2M / 318.2M | - | -58.2% | equal or explained | 0% / 0% |
| `textAtZoom6.textures.pooledCanvases` | 48 / 48 / 48 | - | 0 / 0 / 0 | - | -100.0% | equal or explained | 0% / 0% |
| `textAtZoom6.textures.pooledCanvasBytes` | 440.4M / 440.4M / 440.4M | - | 0 / 0 / 0 | - | -100.0% | equal or explained | 0% / 0% |
| `textAtZoom6.memory.privateBytes` | 5862.1M / 5953.2M / 5933.5M | - | 3642.2M / 3627.5M / 3954.6M | - | -38.6% | equal or explained | 2% / 9% |
| `textAtZoom6.memory.sharedGpuBytes` | 5693.4M / 5869.7M / 5691.0M | - | 3548.8M / 3552.3M / 3552.4M | - | -37.6% | equal or explained | 3% / 0% |
| `textAtZoom6.memory.dedicatedGpuBytes` | 0 / 0 / 0 | - | 0 / 0 / 0 | - | - | equal or explained | 0% / 0% |
| `perItem.alone.count` | 2 / 2 / 2 | - | 1 / 1 / 1 | - | -50.0% | equal or explained | 0% / 0% |
| `perItem.alone.texels` | 2.6M / 2.6M / 2.6M | - | 734720 / 734720 / 734720 | - | -72.0% | equal or explained | 0% / 0% |
| `perItem.alone.bytes` | 14.0M / 14.0M / 14.0M | - | 3.9M / 3.9M / 3.9M | - | -72.0% | equal or explained | 0% / 0% |
| `perItem.alone.canvasCount` | 1 / 1 / 1 | - | 1 / 1 / 1 | - | 0.0% | equal or explained | 0% / 0% |
| `perItem.alone.canvasTexels` | 2.1M / 2.1M / 2.1M | - | 734720 / 734720 / 734720 | - | -65.0% | equal or explained | 0% / 0% |
| `perItem.alone.pooledCanvases` | 2 / 2 / 2 | - | 0 / 0 / 0 | - | -100.0% | equal or explained | 0% / 0% |
| `perItem.alone.pooledCanvasBytes` | 10.5M / 10.5M / 10.5M | - | 0 / 0 / 0 | - | -100.0% | equal or explained | 0% / 0% |
| `perItem.matrixAverageBytes.fit` | 699837 / 699837 / 699837 | - | 321101 / 321101 / 321101 | - | -54.1% | equal or explained | 0% / 0% |
| `perItem.matrixAverageBytes.zoom2` | 3.0M / 3.0M / 3.0M | - | 1.2M / 1.2M / 1.2M | - | -59.2% | equal or explained | 0% / 0% |
| `perItem.matrixAverageBytes.zoom6` | 26.0M / 26.0M / 26.0M | - | 10.1M / 10.1M / 10.1M | - | -61.1% | equal or explained | 0% / 0% |
| `reRasterPeak.keystroke.growthBytes` | 0 / 0 / 0 | - | 191147 / 191147 / 191147 | - | - | equal or explained | 0% / 0% |
| `reRasterPeak.keystroke.textureGrowthBytes` | 0 / 0 / 0 | - | 191147 / 191147 / 191147 | - | - | equal or explained | 0% / 0% |
| `reRasterPeak.keystroke.lentCanvasBytes` | 8.4M / 8.4M / 8.4M | - | 0 / 0 / 0 | - | -100.0% | equal or explained | 0% / 0% |
| `reRasterPeak.keystroke.canvasLoans` | 1 / 1 / 1 | - | 0 / 0 / 0 | - | -100.0% | equal or explained | 0% / 0% |
| `reRasterPeak.keystroke.ownCanvases` | 0 / 0 / 0 | - | 1 / 1 / 1 | - | - | equal or explained | 0% / 0% |
| `reRasterPeak.keystroke.ownCanvasBytes` | 0 / 0 / 0 | - | 3.2M / 3.2M / 3.2M | - | - | equal or explained | 0% / 0% |
| `reRasterPeak.keystroke.heldAfterBytes` | 0 / 0 / 0 | - | 191147 / 191147 / 191147 | - | - | equal or explained | 0% / 0% |
| `reRasterPeak.keystrokeItemAlone.growthBytes` | 0 / 0 / 0 | - | 191147 / 191147 / 191147 | - | - | equal or explained | 0% / 0% |
| `reRasterPeak.keystrokeItemAlone.textureGrowthBytes` | 0 / 0 / 0 | - | 191147 / 191147 / 191147 | - | - | equal or explained | 0% / 0% |
| `reRasterPeak.keystrokeItemAlone.lentCanvasBytes` | 8.4M / 8.4M / 8.4M | - | 0 / 0 / 0 | - | -100.0% | equal or explained | 0% / 0% |
| `reRasterPeak.keystrokeItemAlone.canvasLoans` | 1 / 1 / 1 | - | 0 / 0 / 0 | - | -100.0% | equal or explained | 0% / 0% |
| `reRasterPeak.keystrokeItemAlone.ownCanvases` | 0 / 0 / 0 | - | 1 / 1 / 1 | - | - | equal or explained | 0% / 0% |
| `reRasterPeak.keystrokeItemAlone.ownCanvasBytes` | 0 / 0 / 0 | - | 3.2M / 3.2M / 3.2M | - | - | equal or explained | 0% / 0% |
| `reRasterPeak.keystrokeItemAlone.heldAfterBytes` | 0 / 0 / 0 | - | 191147 / 191147 / 191147 | - | - | equal or explained | 0% / 0% |
| `dragPileUp.peakGrowthBytes` | 0 / 0 / 0 | - | 0 / 0 / 0 | - | - | equal or explained | 0% / 0% |
| `dragPileUp.peakTextureGrowth` | 0 / 0 / 0 | - | 0 / 0 / 0 | - | - | equal or explained | 0% / 0% |
| `dragPileUp.rightAfterBytes` | 0 / 0 / 0 | - | 0 / 0 / 0 | - | - | equal or explained | 0% / 0% |
| `dragPileUp.rightAfterTextures` | 0 / 0 / 0 | - | 0 / 0 / 0 | - | - | equal or explained | 0% / 0% |
| `dragPileUp.settledBytes` | 0 / 0 / 0 | - | 0 / 0 / 0 | - | - | equal or explained | 0% / 0% |
| `dragPileUp.settledTextures` | 0 / 0 / 0 | - | 0 / 0 / 0 | - | - | equal or explained | 0% / 0% |
| `dragPileUp.canvasLoans` | 21 / 21 / 21 | - | 0 / 0 / 0 | - | -100.0% | equal or explained | 0% / 0% |
| `dragPileUp.lentCanvasBytes` | 8.4M / 8.4M / 8.4M | - | 0 / 0 / 0 | - | -100.0% | equal or explained | 0% / 0% |
| `dragPileUp.ownCanvases` | 0 / 0 / 0 | - | 0 / 0 / 0 | - | - | equal or explained | 0% / 0% |
| `dragPileUp.ownCanvasBytes` | 0 / 0 / 0 | - | 0 / 0 / 0 | - | - | equal or explained | 0% / 0% |
| `clamp.settle.frameMs` | 192.3 / 275.6 / 192.8 | 298.4 | 356.6 / 360.9 / 374.2 | 380.1 | 85.4% **over** | 15% | 43%! / 5% |
| `clamp.settle.gapMs` | 213.6 / 299.5 / 225.7 | 324.4 | 536.7 / 535.7 / 543.7 | 554.5 | 150.8% **over** | 15% | 38%! / 1% |
| `clamp.settle.workMs` | 353.6 / 455.7 / 354.6 | 478.6 | 521.1 / 510.3 / 522.2 | 536 | 44.3% **over** | 15% | 29%! / 2% |
| `clamp.largestTextureAtZoom6.width` | 8192 / 8192 / 8192 | - | 6288 / 6288 / 6288 | - | -23.2% | equal or explained | 0% / 0% |
| `clamp.largestTextureAtZoom6.height` | 4096 / 4096 / 4096 | - | 2576 / 2576 / 2576 | - | -37.1% | equal or explained | 0% / 0% |
| `clamp.inkAtZoom2` | 0.1 / 0.1 / 0.1 | - | 0.1 / 0.1 / 0.1 | - | 0.0% | equal or explained | 0% / 0% |
| `clamp.inkAtZoom6` | 0.2 / 0.2 / 0.2 | - | 0.2 / 0.2 / 0.2 | - | 0.0% | equal or explained | 0% / 0% |
| `renderReferenceSettle.frameMs` | 452.2 / 518.9 / 467.6 | 514.9 | 556.1 / 466.7 / 576.8 | 628.6 | 3.2% | 15% | 14% / 20%! |
| `renderReferenceSettle.gapMs` | 851.8 / 918.9 / 792.6 | 920 | 989.2 / 896 / 875.6 | 1046.0 | 10.5% | 15% | 15% / 13% |
| `renderReferenceSettle.workMs` | 918.1 / 996.5 / 947.2 | 1013.1 | 830.5 / 734.7 / 855.1 | 897.5 | -20.0% | 15% | 8% / 14% |
| `largestCanvas.alone.width` | 16384 / 16384 / 16384 | - | 16384 / 16384 / 16384 | - | 0.0% | equal or explained | 0% / 0% |
| `largestCanvas.alone.height` | 16384 / 16384 / 16384 | - | 16384 / 16384 / 16384 | - | 0.0% | equal or explained | 0% / 0% |
| `largestCanvas.alone.texels` | 268.4M / 268.4M / 268.4M | - | 268.4M / 268.4M / 268.4M | - | 0.0% | equal or explained | 0% / 0% |
| `largestCanvas.alone.frameMs` | 276.3 / 273.8 / 275.3 | - | 275.2 / 283.3 / 281.4 | - | 0.5% | 15% | 1% / 3% |
| `largestCanvas.withTwoMore.width` | 16384 / 16384 / 16384 | - | 16384 / 16384 / 16384 | - | 0.0% | equal or explained | 0% / 0% |
| `largestCanvas.withTwoMore.height` | 16384 / 16384 / 16384 | - | 16384 / 16384 / 16384 | - | 0.0% | equal or explained | 0% / 0% |
| `largestCanvas.withTwoMore.texels` | 268.4M / 268.4M / 268.4M | - | 268.4M / 268.4M / 268.4M | - | 0.0% | equal or explained | 0% / 0% |
| `largestCanvas.withTwoMore.frameMs` | 451.7 / 449.6 / 453.6 | - | 455.4 / 458.5 / 447.3 | - | -0.5% | 15% | 1% / 2% |
| `largestCanvas.withThreeMore.width` | 16384 / 16384 / 16384 | - | 16384 / 16384 / 16384 | - | 0.0% | equal or explained | 0% / 0% |
| `largestCanvas.withThreeMore.height` | 16384 / 16384 / 16384 | - | 16384 / 16384 / 16384 | - | 0.0% | equal or explained | 0% / 0% |
| `largestCanvas.withThreeMore.texels` | 268.4M / 268.4M / 268.4M | - | 268.4M / 268.4M / 268.4M | - | 0.0% | equal or explained | 0% / 0% |
| `largestCanvas.withThreeMore.frameMs` | 529.5 / 597.5 / 572.4 | - | 593.2 / 587.1 / 581.5 | - | 9.8% | 15% | 12% / 2% |
| `largestCanvas.longStallMs` | 1000 / 1000 / 1000 | - | 1000 / 1000 / 1000 | - | 0.0% | 15% | 0% / 0% |

## Screen views of the lower rows

Both sides, in the same quiet window, with three screen views added to the
kit for the run only (reverted, not committed): 50% centred on y 5600
(faked bold, effects, tagged and decorated rows), 50% centred on y 7700
(rotation, clamp, tagged alignment) and 25% centred on y 7000 (everything
from y 5000 down). Captured with `--cells` limited to the 75 cells at y 4944
and below; 1,446 comparisons, 1,001 differ. Largest difference per view and
class (cells in the view):

| View | Display | Faked bold | Tagged and decorated | Tagged alignment | Tagged shadow | Outline | Outline with shadow | Gradient | Other |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 50%, y 5600 | 1 | 77 | 77 (`tag-gradient-24`) | - | - | 25 | 58 | 20 | effect 3, shadow 1 |
| 50%, y 5600 | 1.25 | 66 | 24 | - | - | 23 | 25 | 0 | effect 2, emoji 1 |
| 50%, y 7700 | 1 | - | 8 | 40 (Barlow), 9 (serif), 6 (script) | - | 44 (`outline-thick-instrument-48`) | - | 0 | effect 5, fill 3 |
| 50%, y 7700 | 1.25 | - | 7 | 78 (Barlow), 70 (script), 8 (serif) | - | 16 | - | 0 | clamp 1, effect 2 |
| 25%, y 7000 | 1 | 96 | 64 (`tag-color-48`) | 29 (Barlow), 42 (script), 7 (serif) | 65 | 45 | 49 | 38 | effect 5, emoji 3 |
| 25%, y 7000 | 1.25 | 93 | 18 | 91 (Barlow), 42 (script), 5 (serif) | 15 | 45 | 27 | 8 | effect 3, shadow 2 |

These are the declared changes 1 (tagged lines), 2 (faked bold), 5a and 5b
(shown smaller) seen on the screen. Limits, as measured (the planning
session), each tied to its change:

| View | Limit | Declared change |
| --- | --- | --- |
| 25% of the lower rows | 96 | 2 (faked bold, `faked-bold-outline-48`), 5a and 5b; tagged lines (1) up to 91 |
| 50% of the lower rows | 78 | 1 (tagged lines, `tagged-align-barlow-pangram-right-24`), 5b (`tag-gradient-24` 77), 2 |

Outline with shadow at 50% (58) is declared change 5a seen on the screen,
and tagged alignment, Barlow, at 25% (91) is declared change 1 seen on the
screen; they are recorded as such, not as classes of their own.

The worst strip of each view (before, after, their difference times four,
enlarged as the file name says):
- `docs/reviews/a7-report/zoom0_25_low-dpr1-faked-bold-outline-48_x4.png`
  (96);
- `docs/reviews/a7-report/zoom0_5_low-dpr1-tag-gradient-24_x3.png` (77);
- `docs/reviews/a7-report/zoom0_5_lower-dpr1.25-tagged-align-barlow-pangram-right-24_x3.png`
  (78).

The whole-view difference images, largest first, are in
tmp/proof/a7-report/screen-lower-rows/ in the proof worktree.

## Per cell

Generated from the comparison report by cell. Cells that are identical in
every capture are counted in one line per class.

### Texel for texel (exported at the resolution the text is drawn at)

#### Fill-only (fill, emoji, empty, clamp; rotated, fractional and decision 9 apart): largest 255, 36 of 740 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `font-arial-220` | 255 | 3, 4, 6 | 7 of 10 |
| `font-instrument-24` | 255 | 1.5, 4, 3.75 | 5 of 10 |
| `font-instrument-48` | 255 | 2, 6, 1.875, 2.5 | 5 of 10 |
| `font-poiret-100` | 255 | 3, 4, 6, 2.5, 3.75 | 5 of 10 |
| `clamp-headline-220` | 169 | 6 | 1 of 10 |
| `font-arial-48` | 126 | 6 | 1 of 10 |
| `font-instrument-14` | 71 | 4 | 1 of 10 |
| `wrap-100` | 64 | 6 | 1 of 10 |
| `font-arial-100` | 63 | 6 | 3 of 10 |
| `bold-faked-100` | 1 | 6 | 1 of 10 |
| `bold-faked-14` | 1 | 4, 6, 3.75 | 3 of 10 |
| `emoji-48` | 1 | 6 | 1 of 10 |
| `wrap-14` | 1 | 6 | 1 of 10 |
| `wrap-9` | 1 | 6 | 1 of 10 |
| 60 other cells | 0 | - | identical in every capture |

#### Gradient: largest 1, 1 of 140 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `gradient-45-14` | 1 | 6 | 1 of 10 |
| 13 other cells | 0 | - | identical in every capture |

#### Outline: largest 255, 110 of 110 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `outline-thick-instrument-48` | 255 | 4 | 10 of 10 |
| `outline-thick-albertus-48` | 5 | 6 | 10 of 10 |
| `outline-see-through-24` | 2 | 1, 1.5, 2, 3, 4, 6, 1.25, 1.875, 2.5, 3.75 | 10 of 10 |
| `outline-see-through-48` | 2 | 1, 1.5, 2, 3, 4, 6, 1.25, 1.875, 2.5, 3.75 | 10 of 10 |
| `outline-thick-100` | 2 | 3, 4, 6, 3.75 | 10 of 10 |
| `outline-thick-48` | 2 | 6 | 10 of 10 |
| `outline-thick-9` | 2 | 1 | 10 of 10 |
| `outline-thin-48` | 2 | 6 | 10 of 10 |
| `outline-thick-14` | 1 | 1, 1.5, 2, 3, 4, 6, 1.25, 1.875, 2.5, 3.75 | 10 of 10 |
| `outline-thick-24` | 1 | 1, 1.5, 2, 3, 4, 6, 1.25, 1.875, 2.5, 3.75 | 10 of 10 |
| `outline-thin-24` | 1 | 1, 1.5, 2, 3, 4, 6, 1.25, 1.875, 2.5, 3.75 | 10 of 10 |

#### Plain blurred shadow: largest 6, 78 of 110 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `shadow-blur-14` | 6 | 1, 3, 4, 6, 2.5, 3.75 | 10 of 10 |
| `shadow-blur-24` | 4 | 2, 4, 6, 1.25, 1.875, 2.5, 3.75 | 10 of 10 |
| `shadow-blur-albertus-48` | 4 | 1.25, 2.5 | 10 of 10 |
| `shadow-blur-instrument-48` | 4 | 1.5, 3, 6, 1.25, 2.5 | 10 of 10 |
| `shadow-blur-100` | 3 | 3.75 | 10 of 10 |
| `shadow-blur-48` | 3 | 1, 1.25, 2.5 | 10 of 10 |
| `shadow-blur2-offset3-48` | 1 | 3, 6, 1.25 | 3 of 10 |
| `shadow-blur2-offset6-48` | 1 | 3, 6, 1.25, 2.5 | 4 of 10 |
| `shadow-spaced-48` | 1 | 6, 3.75 | 2 of 10 |
| `shadow-up-left-24` | 1 | 2, 4, 1.25, 1.875, 2.5, 3.75 | 6 of 10 |
| `shadow-up-left-48` | 1 | 6, 1.25, 2.5 | 3 of 10 |

#### See-through shadow, no overlapping casts: largest 3, 30 of 30 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `shadow-see-through-24` | 3 | 2, 4, 1.25, 1.875, 2.5, 3.75 | 10 of 10 |
| `shadow-blur2-see-through-up-left-48` | 2 | 1.25, 2.5, 3.75 | 10 of 10 |
| `shadow-see-through-48` | 2 | 1.5, 3, 6, 1.25, 2.5 | 10 of 10 |

#### Unblurred shadow: largest 0, 0 of 20 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| 2 other cells | 0 | - | identical in every capture |

#### Outline with shadow: largest 3, 20 of 20 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `outline-shadow-24` | 3 | 2, 4, 1.25, 1.875, 2.5, 3.75 | 10 of 10 |
| `outline-shadow-48` | 3 | 1.5, 3, 6, 1.25, 2.5 | 10 of 10 |

#### Shadow overlap: largest 5, 30 of 30 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `shadow-overlap-script-48` | 5 | 3, 6, 2.5, 3.75 | 10 of 10 |
| `shadow-overlap-lines-48` | 3 | 1.5, 3, 6, 1.25 | 10 of 10 |
| `shadow-overlap-spaced-48` | 2 | 6 | 10 of 10 |

#### Tagged shadow: largest 6, 20 of 20 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `tagged-shadow-opaque-48` | 6 | 6 | 10 of 10 |
| `tagged-shadow-see-through-48` | 6 | 6 | 10 of 10 |

#### Tagged and decorated: largest 62, 91 of 140 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `tag-decorations-48` | 62 | 1.5 | 10 of 10 |
| `tag-bold-italic-100` | 61 | 6 | 6 of 10 |
| `underline-48` | 58 | 1.5 | 10 of 10 |
| `strikethrough-24` | 44 | 1.5 | 10 of 10 |
| `tag-decorations-24` | 44 | 2 | 10 of 10 |
| `strikethrough-48` | 41 | 4 | 10 of 10 |
| `underline-24` | 40 | 2 | 10 of 10 |
| `tag-bold-italic-48` | 8 | 6 | 1 of 10 |
| `tag-gradient-48` | 8 | 6 | 10 of 10 |
| `tag-gradient-24` | 2 | 1, 1.5, 2, 4, 3.75 | 10 of 10 |
| `tag-bold-italic-14` | 1 | 4, 6, 3.75 | 3 of 10 |
| `tag-bold-italic-24` | 1 | 6 | 1 of 10 |
| 2 other cells | 0 | - | identical in every capture |

#### Tagged alignment, Barlow: largest 179, 30 of 80 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `tagged-align-barlow-pangram-center-24` | 179 | 2 | 8 of 10 |
| `tagged-align-barlow-pangram-center-48` | 179 | 1 | 6 of 10 |
| `tagged-align-barlow-pangram-right-24` | 179 | 2 | 8 of 10 |
| `tagged-align-barlow-pangram-right-48` | 179 | 1 | 6 of 10 |
| `tagged-align-barlow-italic-center-24` | 1 | 6 | 1 of 10 |
| `tagged-align-barlow-italic-right-24` | 1 | 6 | 1 of 10 |
| 2 other cells | 0 | - | identical in every capture |

#### Tagged alignment, serif: largest 55, 40 of 40 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `tagged-align-serif-center-48` | 55 | 1 | 10 of 10 |
| `tagged-align-serif-right-48` | 47 | 1 | 10 of 10 |
| `tagged-align-serif-right-24` | 44 | 4 | 10 of 10 |
| `tagged-align-serif-center-24` | 41 | 2.5, 3.75 | 10 of 10 |

#### Tagged alignment, script: largest 12, 12 of 40 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `tagged-align-script-center-48` | 12 | 6 | 4 of 10 |
| `tagged-align-script-right-48` | 12 | 6 | 4 of 10 |
| `tagged-align-script-center-24` | 1 | 6, 3.75 | 2 of 10 |
| `tagged-align-script-right-24` | 1 | 6, 3.75 | 2 of 10 |

#### Faked bold: largest 141, 20 of 40 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `faked-bold-outline-48` | 141 | 3.75 | 10 of 10 |
| `faked-bold-outline-24` | 109 | 2.5 | 10 of 10 |
| 2 other cells | 0 | - | identical in every capture |

#### Effect: opacity and item blur: largest 29, 10 of 40 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `item-blur-48` | 29 | 1.875 | 6 of 10 |
| `item-blur-24` | 19 | 1.875 | 4 of 10 |
| 2 other cells | 0 | - | identical in every capture |

#### Rotated: largest 68, 20 of 30 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `rotation-15-48` | 68 | 1 | 10 of 10 |
| `rotation--30-48` | 64 | 1 | 10 of 10 |
| 1 other cells | 0 | - | identical in every capture |

#### Fractional position: largest 73, 7 of 10 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `fractional-24` | 73 | 1 | 7 of 10 |

#### Decision 9, vertical placement: largest 1, 1 of 40 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `valign-bottom-48` | 1 | 6 | 1 of 10 |
| 3 other cells | 0 | - | identical in every capture |

### Shown smaller than the texture (exported at 0.25, or at 1 from a 1.25 display)

#### Minified, class fill: largest 77, 158 of 222 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `font-arial-220` | 77 | 0.25 from 1.25 | 3 of 3 |
| `font-barlow-100` | 71 | 0.25 from 1.25 | 3 of 3 |
| `font-arial-48` | 68 | 0.25 from 1 | 2 of 3 |
| `font-barlow-48` | 59 | 0.25 from 1 | 3 of 3 |
| `item-padding-48` | 59 | 0.25 from 1 | 3 of 3 |
| `spacing-tight-48` | 59 | 0.25 from 1 | 3 of 3 |
| `spacing-wide-48` | 59 | 0.25 from 1 | 3 of 3 |
| `font-arial-9` | 50 | 1 from 1.25 | 3 of 3 |
| `font-poiret-100` | 50 | 1 from 1.25 | 3 of 3 |
| `font-poiret-48` | 47 | 1 from 1.25 | 3 of 3 |
| `font-arial-100` | 46 | 0.25 from 1 | 3 of 3 |
| `font-barlow-24` | 37 | 0.25 from 1 | 3 of 3 |
| `item-padding-24` | 37 | 0.25 from 1 | 3 of 3 |
| `spacing-tight-24` | 37 | 0.25 from 1 | 3 of 3 |
| `spacing-wide-24` | 37 | 0.25 from 1 | 3 of 3 |
| `align-center-48` | 35 | 0.25 from 1 | 2 of 3 |
| `align-right-48` | 35 | 0.25 from 1 | 3 of 3 |
| `font-poiret-24` | 31 | 1 from 1.25 | 3 of 3 |
| `see-through-fill-48` | 31 | 0.25 from 1 | 3 of 3 |
| `font-barlow-9` | 29 | 1 from 1.25 | 3 of 3 |
| `font-instrument-48` | 29 | 0.25 from 1.25 | 3 of 3 |
| `bold-real-24` | 28 | 0.25 from 1.25 | 2 of 3 |
| `font-arial-24` | 25 | 0.25 from 1 | 3 of 3 |
| `align-center-24` | 22 | 0.25 from 1 | 3 of 3 |
| `font-instrument-24` | 22 | 0.25 from 1.25 | 3 of 3 |
| `see-through-fill-24` | 22 | 0.25 from 1 | 3 of 3 |
| `align-right-24` | 21 | 0.25 from 1 | 3 of 3 |
| `font-instrument-14` | 19 | 1 from 1.25 | 3 of 3 |
| `line-height-0.6-24` | 18 | 0.25 from 1.25 | 3 of 3 |
| `line-height-1.37-24` | 18 | 0.25 from 1.25 | 3 of 3 |
| `fractional-24` | 17 | 0.25 from 1 | 3 of 3 |
| `line-height-0-24` | 17 | 0.25 from 1.25 | 2 of 3 |
| `font-barlow-14` | 13 | 0.25 from 1 | 3 of 3 |
| `italic-faked-24` | 12 | 0.25 from 1.25 | 3 of 3 |
| `font-albertus-24` | 11 | 0.25 from 1.25 | 2 of 3 |
| `font-poiret-14` | 11 | 0.25 from 1 | 3 of 3 |
| `font-arial-14` | 10 | 1 from 1.25 | 3 of 3 |
| `font-poiret-9` | 10 | 0.25 from 1 | 3 of 3 |
| `bold-faked-48` | 8 | 0.25 from 1.25 | 1 of 3 |
| `font-albertus-14` | 8 | 0.25 from 1.25 | 3 of 3 |
| `valign-middle-24` | 8 | 0.25 from 1.25 | 1 of 3 |
| `font-albertus-220` | 7 | 0.25 from 1.25 | 2 of 3 |
| `valign-bottom-24` | 6 | 0.25 from 1 | 2 of 3 |
| `bold-faked-24` | 2 | 1 from 1.25 | 1 of 3 |
| `font-albertus-48` | 2 | 1 from 1.25 | 2 of 3 |
| `font-instrument-220` | 2 | 0.25 from 1.25 | 1 of 3 |
| `line-height-0-48` | 2 | 0.25 from 1.25 | 2 of 3 |
| `line-height-0.6-48` | 2 | 0.25 from 1.25 | 2 of 3 |
| `line-height-1.37-48` | 2 | 0.25 from 1.25 | 2 of 3 |
| `valign-bottom-48` | 2 | 1 from 1.25 | 2 of 3 |
| `wrap-48` | 2 | 0.25 from 1.25 | 1 of 3 |
| `bold-faked-100` | 1 | 0.25 from 1.25 | 1 of 3 |
| `bold-faked-14` | 1 | 0.25 from 1.25, 1 from 1.25 | 2 of 3 |
| `bold-real-48` | 1 | 1 from 1.25 | 1 of 3 |
| `font-albertus-9` | 1 | 1 from 1.25 | 1 of 3 |
| `font-barlow-220` | 1 | 0.25 from 1.25 | 1 of 3 |
| `font-instrument-100` | 1 | 1 from 1.25 | 1 of 3 |
| `font-instrument-9` | 1 | 0.25 from 1.25 | 1 of 3 |
| `font-poiret-220` | 1 | 1 from 1.25 | 1 of 3 |
| `italic-faked-48` | 1 | 0.25 from 1.25, 1 from 1.25 | 2 of 3 |
| `italic-real-24` | 1 | 1 from 1.25 | 1 of 3 |
| `italic-real-48` | 1 | 0.25 from 1, 0.25 from 1.25 | 2 of 3 |
| `italic-serif-48` | 1 | 0.25 from 1, 0.25 from 1.25 | 2 of 3 |
| `script-tails-24` | 1 | 0.25 from 1.25 | 1 of 3 |
| `script-tails-48` | 1 | 0.25 from 1.25, 1 from 1.25 | 2 of 3 |
| `trailing-newline-24` | 1 | 0.25 from 1.25 | 1 of 3 |
| `valign-middle-48` | 1 | 0.25 from 1.25, 1 from 1.25 | 2 of 3 |
| `wrap-100` | 1 | 0.25 from 1.25 | 1 of 3 |
| `wrap-14` | 1 | 0.25 from 1.25 | 1 of 3 |
| `wrap-24` | 1 | 0.25 from 1.25, 1 from 1.25 | 2 of 3 |
| `wrap-9` | 1 | 0.25 from 1.25 | 1 of 3 |
| 3 other cells | 0 | - | identical in every capture |

#### Minified, class gradient: largest 72, 42 of 42 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `gradient-45-100` | 72 | 0.25 from 1.25 | 3 of 3 |
| `gradient-0-48` | 65 | 0.25 from 1 | 3 of 3 |
| `gradient-135-48` | 65 | 0.25 from 1 | 3 of 3 |
| `gradient-45-48` | 65 | 0.25 from 1 | 3 of 3 |
| `gradient-90-48` | 65 | 0.25 from 1 | 3 of 3 |
| `gradient-see-through-45-48` | 65 | 0.25 from 1 | 3 of 3 |
| `gradient-see-through-135-48` | 63 | 0.25 from 1 | 3 of 3 |
| `gradient-0-24` | 47 | 0.25 from 1 | 3 of 3 |
| `gradient-135-24` | 47 | 0.25 from 1 | 3 of 3 |
| `gradient-45-24` | 47 | 0.25 from 1 | 3 of 3 |
| `gradient-90-24` | 47 | 0.25 from 1 | 3 of 3 |
| `gradient-see-through-45-24` | 47 | 0.25 from 1 | 3 of 3 |
| `gradient-see-through-135-24` | 43 | 0.25 from 1 | 3 of 3 |
| `gradient-45-14` | 17 | 0.25 from 1 | 3 of 3 |

#### Minified, class outline: largest 60, 33 of 33 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `outline-thin-48` | 60 | 1 from 1.25 | 3 of 3 |
| `outline-see-through-48` | 57 | 0.25 from 1 | 3 of 3 |
| `outline-thick-100` | 49 | 0.25 from 1.25 | 3 of 3 |
| `outline-thick-48` | 45 | 0.25 from 1 | 3 of 3 |
| `outline-see-through-24` | 41 | 0.25 from 1 | 3 of 3 |
| `outline-thin-24` | 41 | 1 from 1.25 | 3 of 3 |
| `outline-thick-24` | 32 | 0.25 from 1 | 3 of 3 |
| `outline-thick-instrument-48` | 23 | 1 from 1.25 | 3 of 3 |
| `outline-thick-9` | 21 | 0.25 from 1, 0.25 from 1.25, 1 from 1.25 | 3 of 3 |
| `outline-thick-14` | 20 | 0.25 from 1 | 3 of 3 |
| `outline-thick-albertus-48` | 18 | 0.25 from 1 | 3 of 3 |

#### Minified, class shadow: largest 12, 37 of 48 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `shadow-offset-48` | 12 | 0.25 from 1.25 | 1 of 3 |
| `shadow-offset-24` | 5 | 0.25 from 1.25 | 1 of 3 |
| `shadow-blur-14` | 4 | 0.25 from 1, 1 from 1.25 | 3 of 3 |
| `shadow-blur-24` | 3 | 0.25 from 1.25, 1 from 1.25 | 3 of 3 |
| `shadow-blur-48` | 3 | 1 from 1.25 | 3 of 3 |
| `shadow-blur-albertus-48` | 3 | 1 from 1.25 | 3 of 3 |
| `shadow-blur-instrument-48` | 3 | 1 from 1.25 | 3 of 3 |
| `shadow-blur2-see-through-up-left-48` | 3 | 1 from 1.25 | 3 of 3 |
| `shadow-see-through-24` | 3 | 1 from 1.25 | 3 of 3 |
| `shadow-blur-100` | 2 | 1 from 1.25 | 3 of 3 |
| `shadow-blur2-offset6-48` | 2 | 1 from 1.25 | 1 of 3 |
| `shadow-see-through-48` | 2 | 0.25 from 1.25, 1 from 1.25 | 3 of 3 |
| `shadow-spaced-48` | 2 | 0.25 from 1.25 | 2 of 3 |
| `shadow-blur2-offset3-48` | 1 | 0.25 from 1.25, 1 from 1.25 | 2 of 3 |
| `shadow-up-left-24` | 1 | 0.25 from 1.25, 1 from 1.25 | 2 of 3 |
| `shadow-up-left-48` | 1 | 1 from 1.25 | 1 of 3 |

#### Minified, class outline-shadow: largest 50, 6 of 6 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `outline-shadow-48` | 50 | 0.25 from 1 | 3 of 3 |
| `outline-shadow-24` | 35 | 0.25 from 1 | 3 of 3 |

#### Minified, class faked-bold: largest 119, 8 of 12 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `faked-bold-outline-48` | 119 | 0.25 from 1 | 3 of 3 |
| `faked-bold-outline-24` | 106 | 0.25 from 1 | 3 of 3 |
| `faked-bold-see-through-48` | 4 | 0.25 from 1.25 | 1 of 3 |
| `faked-bold-see-through-24` | 1 | 1 from 1.25 | 1 of 3 |

#### Minified, class effect: largest 59, 20 of 21 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `rotation-90-48` | 59 | 0.25 from 1 | 3 of 3 |
| `rotation--30-48` | 54 | 0.25 from 1 | 3 of 3 |
| `rotation-15-48` | 47 | 0.25 from 1 | 3 of 3 |
| `opacity-48` | 29 | 0.25 from 1 | 3 of 3 |
| `opacity-24` | 19 | 0.25 from 1 | 3 of 3 |
| `item-blur-24` | 4 | 0.25 from 1 | 3 of 3 |
| `item-blur-48` | 4 | 0.25 from 1 | 2 of 3 |

#### Minified, class rich: largest 96, 42 of 42 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `tag-gradient-48` | 96 | 0.25 from 1 | 3 of 3 |
| `tag-decorations-48` | 93 | 0.25 from 1, 0.25 from 1.25 | 3 of 3 |
| `underline-48` | 84 | 0.25 from 1.25 | 3 of 3 |
| `strikethrough-48` | 82 | 0.25 from 1 | 3 of 3 |
| `tag-color-48` | 79 | 0.25 from 1 | 3 of 3 |
| `tag-decorations-24` | 76 | 1 from 1.25 | 3 of 3 |
| `strikethrough-24` | 72 | 1 from 1.25 | 3 of 3 |
| `tag-gradient-24` | 72 | 0.25 from 1 | 3 of 3 |
| `tag-bold-italic-100` | 69 | 0.25 from 1 | 3 of 3 |
| `tag-bold-italic-48` | 68 | 0.25 from 1 | 3 of 3 |
| `underline-24` | 61 | 1 from 1.25 | 3 of 3 |
| `tag-bold-italic-24` | 55 | 0.25 from 1 | 3 of 3 |
| `tag-color-24` | 52 | 0.25 from 1 | 3 of 3 |
| `tag-bold-italic-14` | 40 | 0.25 from 1 | 3 of 3 |

#### Minified, class emoji: largest 32, 3 of 6 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `emoji-24` | 32 | 0.25 from 1 | 2 of 3 |
| `emoji-48` | 15 | 0.25 from 1.25 | 1 of 3 |

#### Minified, class empty: largest 0, 0 of 6 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| 2 other cells | 0 | - | identical in every capture |

#### Minified, class clamp: largest 1, 1 of 3 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `clamp-headline-220` | 1 | 1 from 1.25 | 1 of 3 |

#### Minified, class tagged-align-barlow: largest 82, 23 of 24 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `tagged-align-barlow-pangram-right-48` | 82 | 0.25 from 1 | 3 of 3 |
| `tagged-align-barlow-pangram-center-48` | 77 | 0.25 from 1 | 3 of 3 |
| `tagged-align-barlow-pangram-center-24` | 68 | 0.25 from 1 | 3 of 3 |
| `tagged-align-barlow-pangram-right-24` | 68 | 0.25 from 1 | 3 of 3 |
| `tagged-align-barlow-italic-right-48` | 58 | 0.25 from 1.25 | 2 of 3 |
| `tagged-align-barlow-italic-center-48` | 57 | 0.25 from 1 | 3 of 3 |
| `tagged-align-barlow-italic-center-24` | 47 | 0.25 from 1 | 3 of 3 |
| `tagged-align-barlow-italic-right-24` | 31 | 0.25 from 1 | 3 of 3 |

#### Minified, class tagged-align-serif: largest 105, 12 of 12 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `tagged-align-serif-center-24` | 105 | 1 from 1.25 | 3 of 3 |
| `tagged-align-serif-center-48` | 88 | 0.25 from 1 | 3 of 3 |
| `tagged-align-serif-right-24` | 64 | 1 from 1.25 | 3 of 3 |
| `tagged-align-serif-right-48` | 62 | 0.25 from 1 | 3 of 3 |

#### Minified, class tagged-align-script: largest 52, 11 of 12 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `tagged-align-script-right-24` | 52 | 0.25 from 1 | 3 of 3 |
| `tagged-align-script-center-24` | 47 | 0.25 from 1 | 3 of 3 |
| `tagged-align-script-right-48` | 36 | 0.25 from 1 | 3 of 3 |
| `tagged-align-script-center-48` | 27 | 0.25 from 1.25 | 2 of 3 |

#### Minified, class shadow-overlap: largest 4, 9 of 9 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `shadow-overlap-script-48` | 4 | 1 from 1.25 | 3 of 3 |
| `shadow-overlap-lines-48` | 2 | 0.25 from 1, 1 from 1.25 | 3 of 3 |
| `shadow-overlap-spaced-48` | 2 | 0.25 from 1, 0.25 from 1.25, 1 from 1.25 | 3 of 3 |

#### Minified, class tagged-shadow: largest 68, 6 of 6 captures differ

| Cell | Largest | At | Captures that differ |
| --- | --- | --- | --- |
| `tagged-shadow-see-through-48` | 68 | 0.25 from 1 | 3 of 3 |
| `tagged-shadow-opaque-48` | 67 | 0.25 from 1 | 3 of 3 |
