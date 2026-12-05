# A8: proof report (PR 6b)

> **Superseded.** This report describes the rasteriser's step A8 (PR 265), decision 10 included, which went with it. The text switch was reverted by R1 (`docs/reviews/revert-text-switch-steps.md`, ledger `docs/reviews/progress/revert-r1.md`): Pixi's text draws text again, as at `807fe44d^`. This record is kept as it was written; the code it names is gone.

Step A8 of `docs/reviews/plan-to-a-2026-12-03.md` on `claude/plan-a-06b`: decision 10 (the
baseline remainder), two bounded looks the planning session asked for, and the no-ink fix's
capture. Every capture here was made with `npm run proof:capture` on one machine (Chrome
145.0.7632.6, NVIDIA RTX 5090 Laptop GPU, D3D11) and compared with `npm run proof:compare`.
Strips are before on top, after below, split by a magenta line, scaled nearest-neighbour; they
are in `docs/reviews/a8-strips/`.

## Decision 10: the baseline remainder (`caf6442`)

A text's texture moves down by the baseline shift in whole texels (`TextRunFrame.shift`); the
pen (`textLinePen`) takes that back off, so every line stands on the layout's cap-centred
baseline. The canvas keeps its texel grid relative to the item (`textureFirstBaseline` and
`FONT_METRICS_TEXT` stay to anchor it, see the A6 design), so only glyphs move.

Captures of `5175f01` (the parent) and of `caf6442`, all 1863 of each:

- The render reference: unchanged in every export (5 groups of 37 regions). On the screen at
  zoom 200 only its `text-plain` region differs (883 px, up to 193/255).
- The text matrix: 340 per-cell captures differ, in 144 cells. The screen views and the exports
  at pixel ratio 0.25 follow (up to 2 to 64/255).

**The guard: one texel or less, vertical only.** Each moved line (a band of inked rows) was
matched before against after at whole-texel shifts, and its ink compared column by column. In
every capture the column sums of ink are unchanged (rotation-90 aside, whose text runs down the
page: there the move is along the page's columns, the text's vertical); no line moved across. A
line either moved by exactly one whole texel (Chrome draws cached glyphs on whole device pixels)
or was re-anti-aliased by under one texel (glyphs of about 256 device px and more, drawn as
paths, move by the remainder itself; an export at pixel ratio 1 from a 1.25 display shows a
texel as 0.8 px; a gradient or a decoration does not move with its glyphs, so the match is not
exact). No line moved by two texels.

By resolution (resolution 1 includes the exports at pixel ratio 1 from a 1.25 display):

| Resolution | Cells | Lines moved | 1 texel down | 1 texel up | Re-anti-aliased (largest move) |
| --- | --- | --- | --- | --- | --- |
| 1 | 57 | 67 | 3 | 0 | 64 (0.86 px) |
| 1.25 | 52 | 62 | 38 | 4 | 20 (1.00) |
| 1.5 | 25 | 25 | 3 | 10 | 12 (0.93) |
| 1.875 | 15 | 15 | 5 | 0 | 10 (0.51) |
| 2 | 4 | 4 | 0 | 3 | 1 (0.26) |
| 2.5 | 62 | 72 | 0 | 46 | 26 (1.00) |
| 3 | 13 | 13 | 5 | 1 | 7 (0.51) |
| 3.75 | 29 | 30 | 5 | 6 | 19 (0.78) |
| 4 | 7 | 7 | 0 | 5 | 2 (0.30) |
| 6 | 76 | 100 | 4 | 0 | 96 (0.65) |

By class, with each class's worst capture (the most pixels differing) as a strip, cropped to
where it differs:

| Class | Captures | Lines moved | Whole texel | Re-anti-aliased (largest) | Largest difference | Worst capture | Strip |
| --- | --- | --- | --- | --- | --- | --- | --- |
| clamp | 1 | 1 | 0 | 1 (0.51) | 194 | clamp-headline-220 at 1.875 | [b-clamp.png](a8-strips/b-clamp.png) |
| effect | 11 | 25 | 4 | 21 (0.79) | 178 | item-blur-48 at 6 | [b-effect.png](a8-strips/b-effect.png) |
| emoji | 4 | 4 | 2 | 2 (0.80) | 255 | emoji-48 at 6 | [b-emoji.png](a8-strips/b-emoji.png) |
| faked-bold | 6 | 6 | 2 | 4 (0.40) | 128 | faked-bold-see-through-48 at 6 | [b-faked-bold.png](a8-strips/b-faked-bold.png) |
| fill | 175 | 200 | 102 | 98 (1.00) | 255 | align-right-48 at 6 | [b-fill.png](a8-strips/b-fill.png) |
| gradient | 24 | 24 | 0 | 24 (1.00) | 255 | gradient-0-48 at 6 | [b-gradient.png](a8-strips/b-gradient.png) |
| outline | 15 | 15 | 7 | 8 (0.80) | 255 | outline-thick-albertus-48 at 6 | [b-outline.png](a8-strips/b-outline.png) |
| outline-shadow | 4 | 4 | 2 | 2 (0.80) | 255 | outline-shadow-48 at 6 | [b-outline-shadow.png](a8-strips/b-outline-shadow.png) |
| rich | 25 | 25 | 4 | 21 (1.00) | 255 | tag-bold-italic-48 at 6 | [b-rich.png](a8-strips/b-rich.png) |
| shadow | 38 | 38 | 3 | 35 (0.78) | 255 | shadow-spaced-48 at 6 | [b-shadow.png](a8-strips/b-shadow.png) |
| shadow-overlap | 9 | 9 | 0 | 9 (0.44) | 255 | shadow-overlap-lines-48 at 3.75 | [b-shadow-overlap.png](a8-strips/b-shadow-overlap.png) |
| tagged-align-barlow | 16 | 32 | 12 | 20 (0.79) | 255 | tagged-align-barlow-pangram-right-48 at 6 | [b-tagged-align-barlow.png](a8-strips/b-tagged-align-barlow.png) |
| tagged-align-script | 2 | 2 | 0 | 2 (0.45) | 185 | tagged-align-script-center-48 at 6 | [b-tagged-align-script.png](a8-strips/b-tagged-align-script.png) |
| tagged-align-serif | 8 | 8 | 0 | 8 (0.78) | 255 | tagged-align-serif-right-48 at 6 | [b-tagged-align-serif.png](a8-strips/b-tagged-align-serif.png) |
| tagged-shadow | 2 | 2 | 0 | 2 (0.34) | 154 | tagged-shadow-opaque-48 at 6 | [b-tagged-shadow.png](a8-strips/b-tagged-shadow.png) |

A largest difference of 255 is a glyph edge that moved one texel. The re-anti-aliased moves
above 0.55 are one-texel moves shown downsampled (0.8 px at pixel ratio 1 from 1.25), or glyphs
that moved a texel under a gradient or beside a decoration that did not.

## Look 1: faked-bold fill against its outline (not built)

Outlined faked-bold text (the contour route, `drawContourOutline`) shows more rim on one side of
the fill than the other. The cause, measured in the proof kit's browser by drawing `fillText` at
baseline fractions 0 to 0.9 of a device pixel against an exact path drawing of the same text:

- Chrome draws a glyph from its glyph cache with its baseline rounded to a whole device pixel
  (the offset jumps by 0.9 px between the fractions 0.4 and 0.5: rounding half up). Glyphs of
  about 256 device px and more are drawn as paths and are not rounded.
- The contour outline is a path, drawn exactly on the layout's baseline: it is never rounded.
- Faked bold adds a small offset of the fill of its own, 0.03 to 0.27 px depending on the size.
  (The page measured had not loaded the bundled faces; the rounding does not depend on the font.)

Rim above the fill against rim below, after decision 10 (resolution 6 is the truth: both exact):

| Cell | 1.5 | 1.875 | 2.5 | 4 | 6 |
| --- | --- | --- | --- | --- | --- |
| faked-bold-outline-48 | 0.75 | 0.92 | 0.97 | 1.24 | 1.08 |
| faked-bold-outline-24 | 0.76 | 0.96 | 1.06 | 0.90 | 0.88 |

Before decision 10 the 48 px cell was at 1.75 and 1.67 at 1.5 and 2.5. A prototype that moves the
outline by the fill's rounding (side branch, deleted) brought the 48 px cell to 0.98, 1.05, 1.11
and 1.08, but took the 24 px cell at 1.875 to 0.73 and moved the resolution-6 truth, where the
fill is not rounded. A real fix would need Chrome's size threshold, the faked-bold offset and a
shift per line. The planning session recorded it as a known limit (ARCHITECTURE.md) and did not
build it.

- 48 px at 1.5 (top: head, bottom: prototype): [faked-bold-outline-48-res1_5.png](a8-strips/faked-bold-outline-48-res1_5.png)
- 24 px at 1.875: [faked-bold-outline-24-res1_875.png](a8-strips/faked-bold-outline-24-res1_875.png)

## Look 2: decoration snapping (not built)

Underlines and strikethroughs are drawn into the text's texture, so they soften when the text is
shown smaller than it was drawn. The prototype (side branch
`claude/plan-a-06b-decoration-snap`, kept until the owner answers) snaps each decoration's top
and height to whole texels of the texture, at least one texel. Measured on the line's rows
(darkness over white, the median across the text):

- Zoomed out (exports at pixel ratio 0.25) it barely helps: the line's peak goes 113 to 120
  (underline), 99 to 100 (strikethrough), 91 to 93 (tagged decorations), spread as before. The
  texture is minified after it is drawn, and its texels do not line up with the output's pixels.
- One to one it is crisper and a little heavier: at resolution 1 the underline's rows go from
  172/213/213/17 to 213/213/213 (about 4% more ink); at pixel ratio 1 from a 1.25 display from
  162/205/190 to 199/213/208.

- Underline at 0.25 (top: head, bottom: prototype): [underline-48-pr0_25.png](a8-strips/underline-48-pr0_25.png)
- Underline at 1: [underline-48-res1.png](a8-strips/underline-48-res1.png)

## No-ink characters: the joiner cell

`faked-bold-outline-joiner-48` (class `faked-bold-joiner`, `b229528`): "Ham" ZWJ "burg" in
Albertus MT Std, faked bold, a see-through fill and a 2 px outline. Captured on `ff22e11` (the
parent of the fix, with the new documents) and on `b229528` (with the fix, `0548f9d`), that cell
only (`--cells`): before, the contour outline drew the font's .notdef box (a rectangle with a
cross) at the joiner, over the "b"; after, the box is gone and nothing else moved. The cell's
exports differ in 800 px at resolution 1 up to 14,837 px at 6 (largest difference 255, the box's
own strokes); at pixel ratio 0.25 in about 100 px (up to 140). Every other capture of the run is
unchanged.

- At 1.5 (top: before the fix, bottom: after): [faked-bold-outline-joiner-48-res1_5.png](a8-strips/faked-bold-outline-joiner-48-res1_5.png)

## Decision 14: gradient alpha on text (`1af42cf`)

**Confirmed by Mike, 2026-12-04.**

**What a user sees change.** Text whose gradient fades to transparent, or runs between
see-through colours, now fades on screen and in a PNG export, as it already did in an SVG export
and as a shape with the same gradient always did. Text whose gradient colours are opaque looks
exactly as before. Nothing in saved documents changes: stored colours are read as they are. The
way back is reverting that one commit.

**The reproduction** (by the A7 author, on main and on PR 6, which drew identically): a text
gradient from opaque red to transparent blue, and a rectangle with the same gradient. The text
was opaque on the canvas and in Export > PNG and see-through in Export > SVG; the rectangle was
see-through everywhere. Text against rectangle, largest difference: PNG alpha 175, canvas 139,
SVG 0. Crops, the same on main and PR 6 (canvas, PNG, SVG; text, then rectangle):

| | Canvas | PNG | SVG |
| --- | --- | --- | --- |
| Text, main | [canvas-text-a](a8-strips/decision14/main/canvas-text-a.png) | [png-text-a](a8-strips/decision14/main/png-text-a.png) | [svg-text-a](a8-strips/decision14/main/svg-text-a.png) |
| Rectangle, main | [canvas-rect-a](a8-strips/decision14/main/canvas-rect-a.png) | [png-rect-a](a8-strips/decision14/main/png-rect-a.png) | [svg-rect-a](a8-strips/decision14/main/svg-rect-a.png) |
| Text, PR 6 | [canvas-text-a](a8-strips/decision14/pr6/canvas-text-a.png) | [png-text-a](a8-strips/decision14/pr6/png-text-a.png) | [svg-text-a](a8-strips/decision14/pr6/svg-text-a.png) |
| Rectangle, PR 6 | [canvas-rect-a](a8-strips/decision14/pr6/canvas-rect-a.png) | [png-rect-a](a8-strips/decision14/pr6/png-rect-a.png) | [svg-rect-a](a8-strips/decision14/pr6/svg-rect-a.png) |

**Proof.** `proof:capture` of `3d71c34` (the parent, which adds the cell
`tag-gradient-see-through-48`, a tagged gradient from opaque blue to transparent amber) and of
`1af42cf`, then `proof:compare`: at every resolution exactly five text-cell captures differ, the
cells with a see-through stop (`gradient-see-through-45-24`, `-45-48`, `-135-24`, `-135-48` and
`tag-gradient-see-through-48`). Every cell whose gradient stops are all opaque, and the whole
render reference, differs by 0. The screen views and the exports at 0.25 differ only in those
five cells' regions.

**Agreement of canvas, PNG and SVG** (a scratch run in the proof kit's browser, not committed:
the cells alone on a white canvas, the screen at zoom 1, Export > PNG and Export > SVG at pixel
ratio 1, compared on the pixels inside the glyphs, those whose eight neighbours are ink in both
pictures; glyph edges differ between the canvas's text and the SVG's outlines whatever the
paint):

| Cell | Canvas vs PNG | PNG vs SVG before | PNG vs SVG after |
| --- | --- | --- | --- |
| tag-gradient-see-through-48 | 0 (after) | mean 33.6, max 178 | mean 2.6, max 151 * |
| gradient-see-through-45-48 | 0 (before and after) | mean 105.3, max 152 | mean 0.8, max 2 |
| gradient-see-through-135-48 | 0 (before and after) | mean 83.9, max 108 | mean 1.0, max 16 |
| gradient-45-48 (opaque, unchanged) | 0 | mean 1.3, max 51 | mean 1.3, max 51 |

The canvas and Export > PNG are the same pixels. Before decision 14 the SVG disagreed with both
on every see-through gradient; after it, the see-through cells agree with the SVG as closely as
the opaque control does. \* The 31 pixels over 16 in the tagged cell are in its untagged dark
words ("A", "tag"), at the edges of thin stems, as in the control; none is in the gradient. The
tagged cell's canvas was not measured before (the scratch run's screen view missed it then).
