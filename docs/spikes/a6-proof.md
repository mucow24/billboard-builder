# Step A6: the text rasteriser against Pixi's generator, cell by cell

Plan: `docs/reviews/plan-to-a-2026-12-03.md`, track A, step A6. Design:
`docs/design/a6-rasteriser-types.md`. Tolerances: decision 8 as the planning
session set them after step 0.11.

## Verdict

**Every class is within its limit except blurred shadows.** Two cells of that
class are over: `shadow-up-left-24` and `-48` (blur 2, opacity 1, offset
-6, -6) differ by up to 57/255 against a limit of 18, and
`shadow-see-through-24` by 24/255 at resolution 1 against 23. Per the rule,
the limits are not loosened: this goes back to the planning session before A7.
The rest of the blurred class is within 18/255, unblurred shadows are
identical, and fill-only text, gradients, outlines, outline with shadow and
tagged text are within their limits.

**Export > PNG with today's quad: not within the rule's limits either.** With
the sprite's frame set to Pixi's quad, rotated text differs by up to 2/255
(limit 1) and minified text by up to 7/255 (limit 3), down from step 0.11's
68 and 52 with the larger quad. Also back to the planning session.

## Method

- **Rasteriser:** `rasteriseTextLayers` (`src/editor/text/textRaster.ts`) at
  `27a3b42`, called by the plug-in `docs/spikes/a6-proof/rasteriseTextCell.ts`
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
| Shadow, blurred (18) | 8 | 80 | 0 | **57** | **57** | 0 | **no** |
| Shadow, blurred, see-through (23) | 2 | 20 | 0 | **24** | **24** | 0 | **no** |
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

The cells over the limit have the smallest blur in the matrix with an opaque
or nearly opaque shadow (`shadow-up-left`: blur 2, opacity 1;
`shadow-see-through`: blur 2, opacity 0.4 of red): the one cast from a
silhouette image is not Pixi's per-line cast from the glyphs, and a sharp,
dark shadow shows the difference most. Step 0.11's table has the same route
at 57/255 at resolutions 1 and 1.25, while its text gives "up to 18/255" for
blurred shadows, the figure the limit was taken from. Pixi's own route (each line drawn off the canvas and its
shadow cast back) brought blurred shadows to at most 6/255 in step 0.11.
Unblurred shadows, drawn as the ink again at the offset, are identical.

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

**Method.** In the scratch worktree, `PixiTextContent` showed every fill-only
item (no tags, decorations, outline or shadow) as one sprite of the
rasteriser's canvas instead of its Pixi text: drawn by `rasteriseText` at the
stage's resolution, the canvas source at resolution 1 and the sprite scaled
by 1 / resolution, and the texture's frame set to `todayQuad`, placed where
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

Against step 0.11's numbers with the larger quad (68, 73 and 52), the frame
set to today's quad brings the rotated and fractional captures to 2/255 and
the minified ones to 7/255: the larger quad was the cause of nearly all of
it. The rule's limits are still passed, by the rotated cells (2 against 1)
and the minified set (7 against 3), so this goes back to the planning session
with the numbers; A7 does not start on it. What remains is likely what the
texture holds beyond the frame: today's pooled power-of-two canvas is empty
there, ours holds ink and a canvas of other size, which bilinear sampling at
the frame edge and the mip levels (minified) read. Not proven.
