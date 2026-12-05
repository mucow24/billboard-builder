# Step A6: the text rasteriser against Pixi's generator, cell by cell

> **Superseded.** This proof compares the text rasteriser (step A6, PR 262) with Pixi's generator. The text switch was reverted by R1 (`docs/reviews/revert-text-switch-steps.md`, ledger `docs/reviews/progress/revert-r1.md`): Pixi's text draws text again, as at `807fe44d^`. This record is kept as it was written; the code it names is gone.

Plan: `docs/reviews/plan-to-a-2026-12-03.md`, track A, step A6. Design:
`docs/reviews/a6-rasteriser-types.md`. Tolerances: decision 8 as the planning
session set them after step 0.11.

## Verdict

**Every class is within its limit except blurred shadows cast from a
silhouette.** Measured on the route this run used (one cast per item from a
silhouette image), two cells were over: `shadow-up-left-24` and `-48` (blur
2, opacity 1, offset -6, -6) differ by up to 57/255 against a limit of 18;
`shadow-see-through-24` by 24/255 at resolution 1 (its limit is now 24, it
was 23). Unblurred shadows are identical, and fill-only text, gradients,
outlines, outline with shadow and tagged text are within their limits.

**The planning session has since changed the route** (see "Shadow"): plain
text casts its blurred shadow from the glyphs, one opaque cast per draw as
Pixi casts it, faded once; tagged and decorated text keep the silhouette
cast, as today. **Measured on that route, every shadow class is within its
limit** (see "Shadow route, measured"): plain blurred shadows at most 6/255,
outline with shadow 2, see-through without overlapping casts 3, the three
overlap cells 5 at most, tagged shadows 0 to 2 below resolution 6 and 7 at
6. The limit of 18 stands for anything still on the silhouette route.

**Export > PNG.** With the sprite's frame set to today's quad, rotated text
differs by up to 2/255 (limit 1) and minified text by up to 7/255 (limit 3),
down from 68 and 51 with our quad. Clearing every texel outside today's quad
changes nothing, so what remains is not the texels beyond the frame; its
cause stays unproven. What ships (our quad) is in "Export > PNG with our
quad".

## Method

- **Rasteriser:** `rasteriseTextLayers` (`src/editor/text/textRaster.ts`) at
  `27a3b42`, called by the plug-in `docs/reviews/a6-proof/rasteriseTextCell.ts`
  through the proof kit's text-cells command (with --ours, on PR 2's lane), over all 143 cells of
  the text matrix at its ten resolutions (1430 cell-resolutions). Real
  `TEXT_RASTER_MAX_TEXELS` (4096 x 4096) and the GPU's largest texture side.
- **Run:** a scratch worktree of this branch merged with the proof kit
  (`claude/plan-a-02-proof-kit` at `c82c534`), not committed. Two scratch
  hooks: the stage's export capture offers the page's own modules to the plug-in on
  a window property (a bundled plug-in would carry an empty copy of
  the font registry), and the text-cells spec records the plug-in's
  diagnostics (Pixi's texture rectangles, our geometry at the stage's request)
  with each cell.
- **What is compared:** what Pixi's side has, its `Text` objects. The plug-in
  leaves out underlines and strikethroughs (Pixi Graphics today), the shadow
  of tagged text and the outline from contours (sprites today); the unit tests
  cover them. It draws at the resolution Pixi's texts have, so that both are
  on one texel grid.
- **Split:** a scratch script split each cell's differing texels into those
  inside one of Pixi's textures and those outside all of them (ink Pixi's
  texture cuts off today). For outlined cells it also split those inside the
  fill's texture from those only in the outline's.
- **Machine:** Chrome 145.0.7632.6, NVIDIA GeForce RTX 5090 Laptop GPU
  (D3D11), Windows 11; 2D canvases in software, as the proof kit draws them.
  One text-cells run, 92 s.

## Per class

Largest difference in a premultiplied channel, out of 255, inside Pixi's
textures. "Cut ink" counts cell-resolutions with differing texels outside
every Pixi texture.

| Class (limit) | Cells | Cell-res. | Identical | Largest | At 1 and 1.25 | Cut ink (largest) | Within limit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Fill-only untagged: fill, effect, emoji, empty, faked-bold (fill), clamp (0 at 1 and 1.25; elsewhere only the large-canvas case and cut ink) | 86 | 860 | 858 | 64 | 0 | 27 (255) | yes |
| Gradient (0) | 14 | 140 | 140 | 0 | 0 | 0 | yes |
| Outline (1 at 1 and 1.25, 7 elsewhere) | 11 | 110 | 95 | 1 in the fill's texture; 180 cut ink | 1 | 1 (255) | yes |
| Shadow, blurred, silhouette route (18) | 8 | 80 | 0 | **57** | **57** | 0 | **no** |
| Shadow, blurred, see-through, silhouette route (24, was 23) | 2 | 20 | 0 | 24 | 24 | 0 | yes (at the limit) |
| Shadow, unblurred (measure) | 2 | 20 | 20 | 0 | 0 | 0 | measured: 0 |
| Outline with shadow (32) | 2 | 20 | 0 | 30 | 25 | 0 | yes |
| Tagged and decorated (60 at glyph edges) | 14 | 140 | 112 | 60 | 50 | 0 | yes |
| Decision 9 cells: valign-middle, valign-bottom (declared) | 4 | 40 | 20 | 255 | 255 | 0 | declared |

### Fill-only untagged

Identical inside Pixi's texture in 858 of 860 cell-resolutions, all 172 at
resolutions 1 and 1.25. The two others are the declared large-canvas case:
`wrap-100` at 6 (Pixi's pooled canvas 8192 texels wide, ours 5312; 64/255)
and `clamp-headline-220` at 6 (64/255; Pixi's pooled canvas is 8192 wide too,
and it is the clamp cell, below). 120 fill cell-resolutions grow the canvas up
or left by a block of 16 texels (ink within a texel of today's texture edge,
at 9 to 48 px) and are identical too.

Cut ink, shown now (declared change and fix), in 27 cell-resolutions, none at
1 or 1.25: `font-instrument-14` (4), `-24` (1.5, 2.5, 3, 3.75, 4),
`-48` (1.5, 1.875, 2, 2.5, 6), `font-poiret-100` (2.5, 3, 3.75, 4, 6),
`font-arial-48` (6), `-100` (3, 4, 6), `-220` (1.875, 2, 2.5, 3, 3.75, 4, 6).

### Outline

Inside the fill's texture: at most 1/255, everywhere (at 1 and 1.25:
`outline-thick-9`, 8 texels and 1 texel). In the outline's texture only:
`outline-thick-instrument-48` up to 180/255 at 1.5, 1.875, 2, 2.5 and 6 (fill
ink Pixi's fill texture cuts off today, which ours draws over the outline:
cut ink) and `outline-thick-albertus-48` 6/255 at 6. `outline-thick-instrument-48`
at 4 has cut ink outside every texture.

### Shadow

| Cell | 1 | 1.25 | 1.5 | 1.875 | 2 | 2.5 | 3 | 3.75 | 4 | 6 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| shadow-blur-14 | 13 | 15 | 13 | 11 | 10 | 9 | 7 | 6 | 6 | 5 |
| shadow-blur-24 | 14 | 13 | 11 | 9 | 8 | 7 | 6 | 5 | 5 | 4 |
| shadow-blur-48 | 10 | 11 | 11 | 8 | 6 | 7 | 5 | 4 | 4 | 4 |
| shadow-blur-100 | 7 | 18 | 12 | 10 | 4 | 8 | 2 | 2 | 2 | 2 |
| shadow-blur-albertus-48 | 10 | 17 | 11 | 9 | 6 | 7 | 6 | 6 | 7 | 8 |
| shadow-blur-instrument-48 | 12 | 12 | 12 | 9 | 7 | 7 | 5 | 6 | 4 | 6 |
| **shadow-up-left-24** | **57** | **48** | **28** | **52** | 16 | 13 | 11 | 17 | 9 | 6 |
| **shadow-up-left-48** | **41** | **56** | **19** | **45** | 12 | 12 | 8 | 17 | 7 | 1 |
| shadow-see-through-24 | **24** | 16 | 19 | 22 | 7 | 11 | 5 | 6 | 4 | 3 |
| shadow-see-through-48 | 17 | 16 | 19 | 20 | 5 | 11 | 4 | 5 | 3 | 2 |
| shadow-offset-24 (unblurred) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| shadow-offset-48 (unblurred) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

**Cause (diagnostic run, 2026-12-04).** It has two parts.

1. Chrome blurs the shadow of drawn text, which is what Pixi casts from,
   differently from the shadow of a drawn image, our silhouette, and the
   difference is largest at a small blur in texels with an opaque shadow:
   blur 2 at resolution 1 is a blur of 2 texels.
2. The two routes treat a shadow offset that is not a whole number of texels
   differently. `shadow-up-left-24` reads, from resolution 1 to 6, 57, 48,
   28, 52, 16, 13, 11, 17, 9, 6, and its jumps sit exactly where -6 x r is
   not a whole number of texels (1.25, 1.875, 3.75). The see-through cells
   (offset 3) mirror this at 1.5 and 2.5. The app passes the offset to the
   canvas unrounded on both routes; what the browser then does with a
   fractional offset differs between a text shadow and an image shadow.

With the shadow cast from the glyphs themselves instead (a scratch build:
the fills drawn off the canvas with the shadow set, one cast per `fillText`
as Pixi does), every shadow cell is within 6/255 and `shadow-up-left-24` and
`-48` within 1/255. The other two candidates are ruled out: the canvas does
not grow in these cells (our canvas starts on Pixi's texture, anchor (0, 0),
at both resolutions), and no shadow texel is cut (every differing texel is
inside Pixi's texture).

The matrix could not tell "a small, opaque blur" apart from "a shadow up and
left": only the two `shadow-up-left` cells have blur 2 at opacity 1, so the
direction of the offset is not shown to play no part. The new shadow cells
will tell.

**The route since.** Plain (untagged) text casts its blurred shadow from the
glyphs, one cast per `strokeText` and `fillText` (per grapheme where
letter-spaced), with an opaque shadow colour, onto the shadow's working
canvas, which is laid onto the canvas once at the shadow's alpha: today's
path for outlined plain text, where overlapping casts merge opaque before the
one fade. Faked bold casts from the browser's stroke, as today, not from the
contour outline. Tagged and decorated text keep the one silhouette cast
(today's `richTextShadow`). The choice is `TextRasterContent.shadowCast`,
'glyphs' or 'silhouette', set from the layout's rule. What remains declared
is a see-through blurred shadow of plain text where separate casts overlap:
today each cast carries the shadow's alpha, so overlaps are darker; now they
merge before one fade.

| Cell, cast from the glyphs (diagnostic) | 1 | 1.25 | 1.5 | 1.875 | 2 | 2.5 | 3 | 3.75 | 4 | 6 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| shadow-up-left-24 | 0 | 0 | 1 | 0 | 0 | 0 | 1 | 0 | 0 | 1 |
| shadow-up-left-48 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| shadow-see-through-24 | 0 | 0 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 |
| shadow-blur-14 | 4 | 0 | 0 | 5 | 6 | 5 | 0 | 5 | 5 | 0 |
| every other shadow cell | at most 4 | | | | | | | | | |

Crops, four times, today's against ours and their difference times 8, in the
proof worktree's `tmp`: a6-shadow-up-left-24-r1-x4.png (resolution 1),
a6-shadow-up-left-48-r1_25-x4.png (1.25) and
a6-shadow-up-left-24-r1-glyphcast-x4.png (the diagnostic). Ours is softer
and lighter than today's.

Step 0.11's table has the silhouette route at 57/255 at resolutions 1 and
1.25, while its text gives "up to 18/255" for blurred shadows, the figure
the limit was taken from (see "Erratum" below). Unblurred shadows, drawn as
the ink again at the offset, are identical.

### Shadow route, measured

One text-cells run at `e96526d` with the kit of `7e3691c` (which draws tagged
text's shadow sprite on Pixi's side), the plug-in
`docs/reviews/a6-proof/rasteriseTextCell.ts`, over the 23 cells of the shadow,
shadow-overlap, tagged-shadow and outline-with-shadow classes at all ten
resolutions (230 cell-resolutions, none missing; same machine). Largest
difference out of 255:

| Class (limit) | Cell | 1 | 1.25 | 1.5 | 1.875 | 2 | 2.5 | 3 | 3.75 | 4 | 6 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Plain blurred (6) | shadow-blur-14 | 6 | 5 | 5 | 5 | 5 | 6 | 6 | 6 | 6 | 6 |
| | shadow-blur-24 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 |
| | shadow-blur-48 | 3 | 3 | 2 | 2 | 2 | 3 | 2 | 2 | 2 | 2 |
| | shadow-blur-100 | 1 | 3 | 3 | 1 | 1 | 3 | 3 | 3 | 1 | 3 |
| | shadow-blur-albertus-48 | 3 | 4 | 3 | 3 | 3 | 4 | 3 | 3 | 3 | 3 |
| | shadow-blur-instrument-48 | 3 | 4 | 4 | 3 | 3 | 4 | 4 | 3 | 3 | 4 |
| | shadow-up-left-24 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 |
| | shadow-up-left-48 | 0 | 1 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 1 |
| | shadow-blur2-offset6-48 | 0 | 1 | 0 | 0 | 0 | 1 | 1 | 0 | 0 | 1 |
| | shadow-blur2-offset3-48 | 0 | 1 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 1 |
| | shadow-spaced-48 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| See-through, no overlapping casts (3) | shadow-see-through-24 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 3 |
| | shadow-see-through-48 | 1 | 2 | 2 | 1 | 1 | 2 | 2 | 1 | 1 | 2 |
| | shadow-blur2-see-through-up-left-48 | 1 | 2 | 1 | 1 | 1 | 2 | 1 | 1 | 1 | 1 |
| Unblurred | shadow-offset-24, -48 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Outline with shadow (about 2) | outline-shadow-24 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 |
| | outline-shadow-48 | 0 | 2 | 2 | 0 | 0 | 2 | 2 | 0 | 0 | 2 |
| Shadow overlap (declared, measured) | shadow-overlap-lines-48 | 2 | 3 | 3 | 1 | 1 | 2 | 3 | 1 | 1 | 3 |
| | shadow-overlap-spaced-48 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 |
| | shadow-overlap-script-48 | 4 | 4 | 4 | 4 | 4 | 5 | 5 | 5 | 4 | 5 |
| Tagged, silhouette route (near 0) | tagged-shadow-opaque-48 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 7 |
| | tagged-shadow-see-through-48 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 2 | 1 | 6 |

The declared change, a see-through shadow of plain text where separate casts
overlap, measures at most 5/255 in the matrix's three overlap cells (lines
at line height 0.8, letter spacing 12 at opacity 0.5, a script face with
swashes at 0.5). The tagged shadows are 0 to 2 up to resolution 4 and 6 and 7
at resolution 6, where today's shadow image and ours are both cast from a
silhouette but the fragments in today's are Pixi's own textures put on whole
texels.

### Outline with shadow, tagged

`outline-shadow-24` and `-48`: 18 to 30/255. Tagged: `tag-bold-italic-100`
60/255 at 6 and 50 at 1.25 and 1.875, `tag-bold-italic-48` and
`tag-gradient-48` 8 at 6, gradients 1 to 2 elsewhere, decorated cells 0 to 2
(their lines left out, as above).

### Decision 9

`valign-middle-24`, `-48`, `valign-bottom-24`, `-48`: the layout's exact block
height moves the text by under a px (step 0.11's numbers); identical in 20 of
40 cell-resolutions, the glyphs moved by a texel or re-rasterised in the
others. Declared by decision 9, not a rasteriser difference.

## Capped cells

None. At the resolution the stage asks for, no cell of the matrix passes
4096 x 4096 texels or the side cap at any of the ten resolutions. The
largest canvases: `wrap-100` at 6, 5312 x 2160 (11.5 M texels);
`clamp-headline-220` at 6, 4144 x 1568 (6.5 M); `font-poiret-220` at 6,
3120 x 1680 (5.2 M). Over all cell-resolutions our canvases have 0.989 times
the texels of Pixi's textures.

The clamp cell, `clamp-headline-220` at 6: today's clamp (on `item.width`)
draws it at 5.98; ours does not cap it and draws at 6 (the declared change of
the clamp's basis). Compared here at Pixi's 5.98.

## Export > PNG with today's quad

Step 0.11's export check showed fill-only text swapped to the rasteriser's
sprite differing by up to 73/255 where the GPU samples between texels
(rotated cells up to 68 at resolution 1, `fractional-24` up to 73, the
minified set up to 52), suspected to be because the sprite's quad is larger
than Pixi's. The planning session's rule: capture with the texture's frame set
to Pixi's quad; within 1/255 on the rotated cells and `fractional-24` (3/255
minified), the cause is proven; otherwise stop and report.

**Method.** In the scratch worktree, the stage's text component of the time (which A7 replaced
with `PixiTextSprite`) showed every fill-only
item (no tags, decorations, outline or shadow) as one sprite of the
rasteriser's canvas instead of its Pixi text: drawn by `rasteriseText` at the
stage's resolution, the canvas source at resolution 1 and the sprite scaled
by 1 / resolution, and the texture's frame set to `textureQuad` (then named todayQuad), placed where
today's texture starts. The proof kit's capture before (the scratch build
without the swap) and after, the text matrix's 100 fill-only cells (fill,
gradient, effect, emoji, empty, clamp), both device pixel ratios and all ten
text resolutions, compared capture by capture: 1102 captures. The after
capture's screen part failed (the render reference's 200% view at device
pixel ratio 1 did not settle its raster zoom in 10 s), so screens are not
compared; the cell captures were all written.

**Result: the large differences are gone, but not within the limits.**

| Captures | Compared | Differ | Largest | Limit |
| --- | --- | --- | --- | --- |
| `rotation-15-48`, `rotation--30-48`, every resolution | 22 | 22 | 2 (1 at 1, 1.5, 1.875, 2 and 4; 2 at 2.5, 3, 3.75 and 6, and `rotation-15-48` exported at 1.25) | 1 |
| `rotation-90-48`, every resolution | 11 | 0 | 0 | 1 |
| `fractional-24`, every resolution | 11 | 2 (at 4 and 6) | 1 | 1 |
| Minified: text at 1.25 exported at pixel ratio 1, decision 9 and clamp cells apart | 95 | 29 | 7 (`font-arial-9`; 5 `font-barlow-9`; 4 `font-albertus-14`, `font-instrument-14`, `font-poiret-14`; 3 in four more) | 3 |
| The whole matrix at pixel ratio 0.25 (dpr 1, 1.25) | 2 | 2 | 15, 19 | (not set) |
| All other captures shown texel for texel, decision 9 and clamp cells apart | 910 | 12 | 64 (`wrap-100` at 6, the large-canvas case); else 1 (`item-blur-24`, `-48` at 1.25 to 3.75, `wrap-9`, `wrap-14` and `bold-faked-14` at 4 and 6) | |

Against the larger quad (68, 73 and 51 below), the frame set to today's
quad brings the rotated and fractional captures to 2/255 and the minified
ones to 7/255: the larger quad was the cause of nearly all of it. The rule's
limits are still passed, by the rotated cells (2 against 1) and the minified
set (7 against 3).

**Second capture: the texels outside today's quad cleared.** The same, with
every texel of the canvas outside `textureQuad` cleared to transparent before
the texture is made. Every number is the same as above, capture for capture
(rotated 2, `fractional-24` 1, minified 7 with the same histogram, the whole
matrix 15 and 19). So the remainder is not what the texture holds beyond the
frame. Its cause stays unproven; what still differs is the texture itself
(its size, block-16 against Pixi's pooled power of two, and so the texture
coordinates of the frame and the mip chain the GPU builds).

## Export > PNG with our quad (what ships)

A third capture with the sprite showing the whole canvas (all ink, nothing
cut at today's texture edge), placed at the geometry's origin: the stage as
A7 would ship it, against today's.

| Captures | Compared | Differ | Largest |
| --- | --- | --- | --- |
| Fill-only, shown texel for texel, decision 9 and clamp cells apart | 910 | 46 | 255 only in the 27 cut-ink captures (ink today's texture cuts off, now shown); else 64 (`wrap-100` at 6), 29 and 19 (`item-blur-48`, `-24` at 1.875: the blur filter's area follows the larger sprite), at most 2 elsewhere |
| Rotated (`rotation-15-48`, `rotation--30-48`) | 22 | 22 | 68 at resolution 1 (64 for -30), 4 and 5 at 1.25 exported at pixel ratio 1, at most 3 elsewhere |
| `rotation-90-48` | 11 | 1 | 3 |
| `fractional-24` | 11 | 8 | 73 at 1, 42 at 2, 67 at 2.5, 6 at 1.25 exported at 1, 1 elsewhere |
| Minified (text at 1.25 exported at pixel ratio 1) | 95 | 69 | 51 (`font-arial-220`, `font-barlow-100`, `gradient-45-100`), 50 (`font-arial-9`, `font-poiret-100`), 47, 31, 29, 28, 21, 19; 3 to 10 in 39 more |
| The whole matrix at pixel ratio 0.25 (dpr 1, 1.25) | 2 | 2 | 72, 77 |

All three captures and the before capture are in the proof worktree's
`tmp/proof` (`before`, `after` with today's quad, `cleared`, `ours`), with
the comparisons in tmp/export.json, tmp/export-cleared.json and
tmp/export-ours.json. The screen part of the `after` capture failed once
(the render reference's 200% view at device pixel ratio 1 did not settle its
raster zoom in 10 s); the `cleared` and `ours` captures passed it.

## Erratum: step 0.11's report

Step 0.11's report (docs/spikes/0.11-text-spike.md, on PR 2's lane, not on
this one) says in two places that a blurred shadow cast once from a
silhouette differs by "up to 18/255 (up to 23 for a see-through one)". Its
own table gives 57/255 at resolutions 1 and 1.25 for that route. The two
sentences should read, in "Why the failing classes fail":

> **shadow.** The design's one cast from a silhouette image is not Pixi's
> per-line cast from the glyphs: a blurred shadow differs by up to 57/255
> (`shadow-up-left`, blur 2, opacity 1, at resolution 1; 52 at 1.875; 24
> for the see-through one). Two causes: Chrome blurs a text shadow
> differently from an image shadow at a small blur, and the two treat an
> offset that is not a whole number of texels differently (step A6's
> diagnostic). Cast from the glyphs, every shadow cell is within 6/255; ...

and in "Numbers for decisions 8 to 11": "Shadowed, design route (one cast
from a silhouette): up to 57/255 blurred, 24 see-through, ...". Both are applied to the report on this branch (it came with main).
