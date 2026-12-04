# A6: the text rasteriser's layout and paint types

> **Superseded.** This is the design of the text rasteriser (steps A6 to A8, PRs 262 and 265). The text switch was reverted by R1 (`docs/reviews/revert-text-switch-steps.md`, ledger `docs/reviews/progress/revert-r1.md`): Pixi's text draws text again, as at `807fe44d^`. This record is kept as it was written; the code it names is gone.

Design for step A6 of `docs/reviews/plan-to-a-2026-12-03.md`, read against
`claude/plan-a-05-text-layer` at 9d34e2d (A4 merged: `TextLayout` is plain data). Revised on
2026-12-04 to the planning session's required changes, then kept true as A6 was built on
`claude/plan-a-06-text-switch` (PR 5's lane with A9). The planning session's decisions taken after
step 0.11 (canvas sides, placement, shadows, tolerances, the area cap) override the approved text
where they differ; each such place says so. The proof run is in `docs/reviews/a6-proof.md`.

## Shape in one paragraph

Content and raster settings are separate. `textRasterInput(item, layout, measure, outline)` in
`src/editor/text/` turns a text item and its `TextLayout` into `TextRasterContent`: one glyph run
per Pixi text the stage draws today (all of plain text, or one fragment of tagged text), with
everything Pixi works out for that text worked out the way Pixi does it, the resolved paints,
decoration rectangles, the stroke, the shadow and the ink. It knows nothing of resolution.
`textRasterGeometry(content, raster)` decides resolution, caps, canvas size and origin.
`rasteriseText(content, raster, ctx, env)` draws into a 2D context and returns that same geometry
object. No Pixi type appears anywhere. The types are in `textRasterTypes.ts`. `textRasterInput`,
like `layoutText`, reads the font registry through `getRenderableCanvasFontDeclaration`; the
registry is emptied after every test (`src/test/setup.ts`), and the raster key covers it through
the registration count.

## 1. Paints, stroke, shadow, faked bold, decorations, opacity

All names carry the TextRaster prefix: `RasterShadow` already exists in `text/textInkOverhang.ts`.

```ts
export type TextRasterBox = TextDecorationBox;   // px of the item

export interface TextRasterColor {
  rgb: string;     // '#rrggbb' (a colour stored in another form is kept as it is)
  alpha: number;   // 0 to 1
}

export type TextRasterPaint =
  | { kind: 'solid'; color: TextRasterColor }
  | { kind: 'linear'; from: { x: number; y: number }; to: { x: number; y: number };
      start: TextRasterColor; end: TextRasterColor };   // the line in px of the item
```

- Colours are `{ rgb, alpha }`, not CSS strings. `rasterCss(color)` writes a paint or a gradient
  stop as `#rrggbb` where it is opaque and `#rrggbbaa` (alpha `Math.round(alpha * 255)`) where it
  is not (A8; a solid paint was `#rrggbbaa` and the shadow `#rrggbbff` before, the same pixels).
  The shadow and the stroke layer are written opaque (their alpha goes to the layer). A table of expected strings pins it (`textRaster.test.ts`).
- **Gradient stops keep their alpha (decision 14, taken in A8).** Built first as today, glyph-run
  stops opaque (Pixi's text gradients dropped the stops' alpha) and decoration stops with their
  alpha, behind a switch. A8 took the switch out: glyph and decoration stops alike keep their
  alpha, as shapes and the SVG export do. Stored colours are read as they are.
- **Endpoints come from one resolved-paint function in `text/`,** `resolveTextPaint(item, paint, box)`
  (A9's `textPaint.ts`), which the SVG serializer uses too: the item's box, a tagged fragment's
  line box, or a decoration's `paintBox`. Only `textRasterInput` applies the switch above. The
  rasteriser never sees an angle. A glyph run's gradient is laid in px of the run's texture (the
  line less where the texture starts), as Pixi lays it.
- **Glyph fills are painted with their alpha in place,** as Pixi does. Stroke and shadow are painted
  opaque, and each is faded once as a layer.

```ts
export type TextRasterOutline =
  | { kind: 'browser' }                                                   // strokeText
  | { kind: 'contours'; shapes: readonly [TextOutlineShape, ...TextOutlineShape[]] };

export interface TextRasterStroke { width: number; rgb: string; alpha: number; outline: TextRasterOutline }
export interface TextRasterShadow { color: TextRasterColor; offsetX: number; offsetY: number; blur: number }
```

**Glyph runs (changed by the placement decision).** The approved design had each run carry its
draws in px of the item, drawn under one transform for the canvas. Step 0.11 showed that glyphs
drawn that way, or anywhere other than where today's texture puts them, land on other fractions
of a texel (up to 10/255, and 60/255 for tagged text). The planning session decided: pens are
computed in the texture's own px, in Pixi's order of operations, under a transform of only the
resolution and whole texels. So a run is one of today's Pixi texts, with what places it:

```ts
export interface TextRasterGlyphRun {
  font: string;            // CSS declaration of the run's item (getRenderableCanvasFontDeclaration)
  left: number;            // where the text is placed across, px of the item
  snapLeft: boolean;       // a tagged fragment's left is put on whole texels first, as today
  top: number;             // the top of its first line box
  baselineShift: number;   // the layout's first baseline minus the texture's (textureFirstBaseline)
  room: number;            // the padding today's texture gets, px before it is put on blocks
  strokeRoom: number | null;  // the same for the run's outline text
  baseline: number; lineHeight: number;   // the layout's first baseline below top (A8; was Pixi's ascent and lineShift)
  lines: readonly { index: number; offset: number; draws: readonly { text: string; advance: number }[] }[];
  ink: TextRasterBox | null;  // measured ink of its draws, px from where it is placed
  paint: TextRasterPaint;
}
```

`textRunFrame(run, resolution, strokeWidth)` gives where its texture starts at a resolution (the
left snapped for fragments, the top moved down by the snapped baseline shift, the padding in whole
blocks of 16 texels, an outline's text moved back by half the outline with `strokedTextPlacement`),
and `textLinePen` the pen of each line in that texture's px, both in Pixi's arithmetic to the last
bit. A unit test pins them to values recorded from the 0.11 prototype for nine items (plain, wrapped
and centred, right-aligned and letter-spaced, outlined, shadowed, line height 0.6 with padding,
negative spacing at resolution 6, line height 0, tagged) at resolutions 1 to 6.

**Decision 10 (A8, a deviation from the approved text).** The design's move `TXF/C1` deleted
the texture's own first baseline and the measurement of "|ÉqÅM" with the remainder. A8 keeps
both, `textureFirstBaseline` and `FONT_METRICS_TEXT`: they anchor the canvas's texel grid (the
first run's texture, moved by the baseline shift in whole texels, `TextRunFrame.shift`), and
without them every canvas would move by whole texels against its glyphs, which regroups the mip
texels zoomed out. The remainder comes off in `textLinePen` instead: the pen is the layout's
baseline (`TextRasterGlyphRun.baseline`) less the texture's whole-texel shift, so every line
stands on the layout's baseline exactly and only glyphs move, vertically, by one texel or less
(`docs/reviews/a8-report.md`). The pens across stay pinned to the 0.11 prototype to the last bit;
down they are pinned less the remainder.

- **Faked bold.** On the fill side the browser fakes bold (and italic) inside `fillText` from the
  font declaration, as today. Faked bold matters only for the outline, through the contour route:
  the drawing code of the stage's outline sprite moved, unchanged, into `text/contourOutline.ts`
  (`drawContourOutline`, with `outlineBox`), which the stage's sprite called too until A7 deleted
  that sprite.
- **Pen positions.** A letter-spaced line is drawn one grapheme at a time; `draws` come from
  `graphemePenOffsets(text, letterSpacing, widthOf)` in `text/graphemes.ts`, whose advances are
  Pixi's steps (the width of the rest of the line, then the spacing) and which the drawing adds
  one by one from the pen, as Pixi does. Tagged fragments step over the fragment in its own font.
  The SVG export keeps placing glyphs per code point (`outlineText`): moving it to graphemes would
  change SVG bytes inside multi-code-point graphemes. A test checks that the canvas pens equal the
  SVG's glyph x at the start of every grapheme. The rasteriser never measures: the recording
  context throws on `measureText`.
- **Decorations** are rectangles with resolved paints. Their fills join the glyph fills and their
  outlines join the stroke layer.
- **Item opacity and item blur are not content.** They stay on the container, out of the key.

## 2. Content, settings, geometry, signatures

```ts
export interface TextRasterContent {
  runs: readonly TextRasterGlyphRun[];        // layout order; the first places the canvas
  decorations: readonly TextRasterRect[];
  stroke: TextRasterStroke | null;
  shadow: TextRasterShadow | null;
  shadowCast: 'glyphs' | 'silhouette';         // blurred shadow: plain text from the glyphs, tagged once
  ink: TextRasterBox | null;                   // all ink with today's margin; null: nothing to draw
  texture: { width: number; height: number } | null;   // today's texture of plain text (Pixi's measured size)
}

export interface TextRasterSettings { requestedResolution: number; maxSide: number; maxTexels: number }

export interface TextRasterGeometry {
  width: number; height: number;               // canvas texels, multiples of 16
  origin: { x: number; y: number };            // px of the item at texel (0, 0)
  resolution: number;
  capped: null | 'side' | 'area';
  anchor: { x: number; y: number };            // texel where the first run's texture starts
  inkBounds: TextRasterBox;                    // content.ink grown by the shadow's reach
  textureQuad: TexelRect | null;               // the texture of plain text, in this canvas's texels
}

export function textRasterInput(item: TextCanvasItem, layout: TextLayout, measure: TextMeasure, outline: TextRasterOutline): TextRasterContent;
export function textRasterGeometry(content: TextRasterContent, raster: TextRasterSettings): TextRasterGeometry | null;
export function rasteriseText(content, raster, ctx: TextRasterContext, env: TextRasterEnv): TextRasterGeometry | null;
export function rasteriseTextLayers(content, raster, ctx, env, layers: TextRasterLayers): TextRasterGeometry | null;
```

`TextRasterContext` lists the members drawn with (`canvas: HTMLCanvasElement`,
`drawImage(image: HTMLCanvasElement, dx, dy)`, the text, rect, path and gradient calls, and the
state properties). `TextRasterEnv` has `scratch(width, height)`, never null (it throws where no
canvas can be had), and `path(d)`. A test holds
`const _check: TextRasterContext | null = document.createElement('canvas').getContext('2d')`, so
the compiler checks that a real context is one. `null` from geometry and drawing means only
"nothing to draw".

**Measuring (`TextMeasure`).** It gains one required member, `measureInk(item, text): TextInk`
(the four actualBoundingBox values of the canvas's `measureText`), implemented in `canvasTextMeasurer` and the fake.
From it come Pixi's ascent and descent of `FONT_METRICS_TEXT` (`|ÉqÅM`), the cap height, the ink of
every draw, and the overhangs that give today's padding (`measureInkOverhang`,
`rasterPaddingForOverhang`). `canvasTextMeasurer` keeps no cache of it, so there is nothing to
invalidate; the stage's subscription that cleared Pixi's metrics was deleted in A7.

**Ink.** Each run keeps the measured ink of its draws (grown by half the outline on the browser
route), from where the run is placed. `content.ink` is the union of the runs' ink, the decorations
(grown by half the outline), and `outlineBox` of each contour shape, grown by today's margin
(`INK_MARGIN_PX` plus `INK_MARGIN_PER_FONT_SIZE` times the font size). Faked bold on the browser
route is not in the measured ink: today's margin covers it on the right and below, as it does for
Pixi's padding today.

**Geometry (changed by the placement decision).** The canvas is put on the texel grid of the
first run's texture (for plain text, today's fill texture), at the resolution `r`. It grows from
there in whole blocks of 16 texels: up and left only as far as the ink needs (each run's ink where
it is drawn, the decorations, the contour outline and the shadow of all of these, plus one texel),
so fill-only text whose ink fits today's texture starts exactly where that texture does; right and
down as far as the ink with today's margin (plus two texels) and today's texture. Each side is a
whole number of blocks. There is no power-of-two rule. Ink that Pixi's texture cuts off today is
shown (a declared change and a fix).

**Cap solve.** Let `W` and `H` be the extent in px (the ink with the shadow's reach, and today's
texture and padding), and `K = 100` texels the most a side can have beyond `E * r` (two partial
blocks, today's padding rounded to blocks on both sides, its size rounded up twice, the edge
texels). The side cap is `maxSide - 256` (today's margin), the area cap `maxTexels`. The
resolution is the least of the request, `(maxSide - 256 - K) / max(W, H)`, and the area's resolution, the
positive root of `(W r + K)(H r + K) = maxTexels`, and `capped` names the bound that won. Should
rounding still pass a cap, the resolution drops by 2% until it does not. There is no floor. A
property test over 500 random extents, strokes, shadows and requests asserts `width` and `height`
under the side cap, `width * height <= maxTexels`, and sides in blocks of 16. One resolution
covers the whole canvas.

**Decision 11 (changed): the area cap is per canvas.** `TEXT_RASTER_MAX_TEXELS = 4096 * 4096`
(16,777,216), set by the planning session from step 0.12's follow-up: a canvas of 17 M texels cost
46 to 49 ms with the four canvases of the contour route's peak alive. The constant counts one
canvas, the peak already measured; the approved design's peak factor `P` (dividing the cap by the
canvases alive) is not applied. No cell of the text matrix is capped at any of its resolutions.

**Draw order and scratch canvases.** `rasteriseTextLayers` draws:
1. **The stroke layer `S`** (scratch 1), opaque in `#rrggbb`. On the browser route: every run's
   `strokeText` in its own outline texture's px, as Pixi's outline text is placed, then
   `strokeRect` for every decoration. On the contour route: `drawContourOutline` with its own
   `piece` and `inside` (scratches 2 and 3), freed before returning, then the decoration strokes.
2. **The shadow (changed by the shadow decisions).** One shadow layer per item, the working
   canvas `B`, laid onto the main canvas once at `globalAlpha = color.alpha`. Which route casts a
   blurred shadow is `TextRasterContent.shadowCast`, set from the layout's rule:
   - **Plain (untagged) text, 'glyphs':** cast from the glyphs as Pixi casts it, one cast per
     `strokeText` and `fillText` (per grapheme where letter-spaced), drawn off the canvas onto
     `B` with `shadowColor` `#rrggbb` (opaque), `shadowBlur = blur * r` and offsets `* r`.
     Casts that overlap merge opaque on `B` before the one fade: today's path for outlined plain
     text. The outline casts from the browser's stroke, also where faked bold draws the outline
     itself from contours (as today's shadow text does).
   - **Tagged and decorated text, 'silhouette':** `B` gets `S` and every glyph and decoration fill
     in opaque black, and is drawn off the canvas into the main one with the shadow set: one cast
     from all ink, as today's `richTextShadow` does.
   - **Unblurred, either route:** not resampled from an image: the ink is drawn again on `B`,
     moved by the offset in the transform (the outline stroked again on the browser route; `S`
     drawn moved on the contour route), recoloured to the shadow's colour (`source-in`).

   `B` is freed. The shadow is cast from all ink whichever layers are drawn. Step A6's proof
   measured the silhouette route at up to 57/255 against Pixi's per-line cast on plain text at a
   small blur (`docs/reviews/a6-proof.md`), which is why plain text now casts from the glyphs.
3. **`S` composited** at `globalAlpha = stroke.alpha`, then freed.
4. **Glyph fills,** then **decoration fills**.

Scratch canvases are freed with `width = height = 0`. At most two are alive at once on the browser
route (`S` and `B`) and three on the contour route; the recording test counts them. Every state
property the drawing relies on is set: `textBaseline = 'alphabetic'`, `letterSpacing = '0px'`,
round joins and caps, `miterLimit` 10, no shadow. The canvas is sized (only where its size
differs) and cleared before anything is drawn.

**Transforms.** Glyph runs (fills, browser strokes, their silhouette) are drawn under the
resolution and a whole number of texels: their texture's start rounded onto the canvas, as the
proof kit lays Pixi's textures. Decorations and contour paths are drawn in px of the item, under
the resolution and the canvas origin, without the baseline shift, as today (Pixi Graphics at the
layout's coordinates; contour path data on the layout's baselines). The recording test checks the
transform at every call.

**Unit tests for the geometry.** The canvas starts on the first run's texture when the ink fits;
growth up and left is in whole blocks and keeps the first run's texture on its texels; under a cap
the origin is a whole number of texels from the line box top plus the snapped baseline shift;
`rasteriseText` returns a geometry deep-equal to `textRasterGeometry`'s over the fixture table;
side and area caps are named; the property test above.

## 3. Layering and the raster key

`textRasterKey(item)` is built in the stage (`rendering/stage/items/textRasterKey.ts`), where
`fontOutlinesVersion()` is reachable. It is the content key; resolution is not in it. Its fields
come from an allowlist:

| Field | Why |
| --- | --- |
| `text`, `fontFamily`, `fontSize`, `fontStyle`, `fontWeight`, `underline`, `strikethrough`, `align`, `verticalAlign`, `lineHeight`, `letterSpacing`, `padding` | Layout and glyphs. |
| render box `width`, `height` (`getRenderBox`, so `scaleX` and `scaleY` count) | Wrap width, alignment, gradient lines. |
| `fill`, `secondaryFill`, `gradientEnabled`, `gradientAngle`, `stroke`, `strokeWidth` | Paints. |
| `shadow` (`color`, `opacity`, `blur`, `offsetX`, `offsetY`) | Drawn inside the canvas now. |
| `getTextFontRegistrationCount(fontFamily, usesBold(item))` | A late font changes glyphs, metrics and faked bold. |
| `fontOutlinesVersion()` where `wantsVectorOutline`, else 0 | The contours arrive after the first raster. |

Left out: `id`, `name`, `x`, `y`, `rotation`, `zIndex`, `locked`, `lockAspectRatio`, `hidden`,
`opacity`, `blurRadius`, and the document's font count.

**Deferred to A7:** `wantsVectorOutline`, `hasFakedBold` and `hasSeeThroughFill` stayed in
the stage's `vectorTextOutline.ts` for A6; A7 moved them to `text/vectorTextOutline.ts`. Nothing in `text/` needs them yet: the caller (A7's
sprite, in rendering) decides the outline and passes it in as data, and the key builder is in the
stage beside them.

## 4. How A7's sprite consumes it

A7's text sprite memoises the layout and `textRasterInput` on the content key. On each settled zoom it
computes `textRasterGeometry`, which is cheap and involves no layout. It redraws only when the content
key, the effective resolution or the geometry changes, so a capped item costs nothing on further
zoom-in.

A redraw runs in this order: take the geometry; create a fresh canvas at exactly `width` by
`height`; construct the canvas source; draw with `rasteriseText`, which assigns a size only if the
canvas's differs (a test checks it assigns none to a canvas that has it); update the source; wrap
it in a texture. Pixi's `CanvasSource` given a resolution reassigns the canvas's width when
`width / resolution * resolution` is not exactly `width`, which wipes a drawn bitmap, so the canvas
is drawn after the source is made (or the source is given resolution 1 and the sprite scaled, which
is what A7's `drawTextRaster` does).

**The quad.** The texture can show the whole canvas (all ink, nothing cut at the old texture's
edge) or, for plain text, exactly today's quad: `textureQuad` is today's texture in the canvas's
texels, a frame for the texture. Which one the stage shows was to be decided by the Export > PNG
check in `docs/reviews/a6-proof.md`; the planning session chose the whole canvas, and A7 shows it.

Mipmaps on canvases that are not powers of two assume WebGL2 (`TextureSource.defaultOptions` has
`autoGenerateMipmaps` on in `PixiCanvasScene`).

## 5. Where the types encode a decision

- **8, declared changes.** One `TextRasterShadow` layer per item; the stroke layer composited in the
  canvas; decoration outlines in the stroke layer; opacity and blur outside the content. Accepted
  provisionally, each with its class (the proof report gives cells and numbers):
  - a see-through blurred shadow of plain text where separate casts overlap (lines close
    together, letter-spaced graphemes, the outline under the fill): today each cast carries the
    shadow's alpha, so overlaps are darker; now the casts merge opaque before one fade, as today's
    outlined plain text already does;
  - underline and strikethrough fills drawn into the text texture instead of Pixi Graphics;
  - the resolution clamp's basis moving from `item.width` to the canvas (the clamp cell is drawn at
    6 where today's clamp gives 5.98);
  - the faked-bold contour outline moving from `floor(left), floor(top)` onto the text's texel grid;
  - tagged fragments' textures rounded onto the canvas's texel grid down the lines (today a line
    after the first is shown between texels);
  - ink that today's texture cuts off, now shown;
  - very large text at high zoom: glyph-edge anti-aliasing differs by up to 64/255 where today's
    pooled canvas is wider than 4096 texels.
- **9, block height.** Not in these types: the content takes `lines[].top` from `layoutText`,
  which uses the exact block height, as the SVG export does (the planning session's decision).
- **10, baseline remainder.** Removed in A8: the texture still moves by `TextRasterGlyphRun.baselineShift` in whole texels (`TextRunFrame.shift`), and `textLinePen` takes that back off, so every line's glyphs stand on the layout's baseline (`TextRasterGlyphRun.baseline`).
- **11, area cap.** `TEXT_RASTER_MAX_TEXELS`, per canvas (above).
- **14, gradient alpha.** Taken in A8: every gradient stop keeps its alpha (`rasterPaint` in `textRasterInput`).

## 6. Test kit

- `src/test/rasterRecorder.ts`: every call on every canvas with the transform active at it; size
  assignments of every canvas, the frees to 0 included; a count of live working canvases; a
  context that throws on `measureText`; `path(d)` as a recorded token.
- The fake context's `createLinearGradient` returns a `FakeCanvasGradient` that keeps its line and
  stops.
- `rasterCss` is pinned by a table of expected strings.

## 7. Open points

1. Settled by the planning session: the see-through test is a pure function of the item;
   `wantsVectorOutline` and `hasFakedBold` depend on the item, the measure and the registry; the
   raster key carries the registry's part. They move to `text/` in A7 (section 3).
2. `measureInk` takes the ascent of `|ÉqÅM` under our font declaration, Pixi under its own font
   string. The proof run finds no cell where that differs.
3. **Done in A7: the rasteriser's canvases are registered with the stats tracker.** PR 2's
   `registerRasteriserCanvas` (rendererStats.ts in the stage) is called for the main canvas and every
   `TextRasterEnv.scratch` canvas, in A7's `createTextRasterCanvas`, so that A7's memory measures
   see them.
4. **Two results with the planning session** (`docs/reviews/a6-proof.md`). The silhouette cast
   was over its limit on `shadow-up-left` (57/255 against 18; see-through 24, its limit now 24):
   Chrome blurs a text shadow differently from an image shadow at a small blur, and the two treat
   a fractional offset differently. Decided: plain text casts from the glyphs (above); the limit
   of 18 stands for the silhouette route. Measured on the new route, every shadow class is within its limit
   (plain blurred 6, outline with shadow 2, see-through 3, overlap 5, tagged 7 at resolution 6). Export with the frame set to `textureQuad` is within 2/255 rotated and 7/255
   minified (limits 1 and 3), with or without the texels outside the quad cleared; with our quad,
   which ships, up to 73/255 at quad edges and 51 minified.
5. **The area cap is per canvas**, confirmed by the planning session: no working canvas is larger
   than the canvas it serves, which a unit test checks.
