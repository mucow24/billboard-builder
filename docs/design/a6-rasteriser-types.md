# A6: the text rasteriser's layout and paint types

Design for step A6 of `docs/reviews/plan-to-a-2026-12-03.md`, read against
`claude/plan-a-05-text-layer` at 9d34e2d (A4 merged: `TextLayout` is plain data). Revised on
2026-12-04 to the planning session's required changes; the review's findings, with file and line
evidence, were the input. Inputs before that: big move 1, decisions 8 to 11 and 14, `TXA/T5a`,
`TXA/T5b`, `TXF/R1`, `TXF/R3` with their attack verdicts.

## Shape in one paragraph

Content and raster settings are separate. `textRasterInput(item, layout, measure, outline)` in
`src/editor/text/` turns a text item and its `TextLayout` into `TextRasterContent`: glyph runs with
pen positions, font declarations and resolved paints, decoration rectangles, the stroke, the shadow,
the measured ink box, the grid anchor and the baseline shift. It knows nothing of resolution.
`textRasterGeometry(content, raster)` decides resolution, caps, canvas size and origin.
`rasteriseText(content, raster, ctx, env)` draws into a 2D context and returns that same geometry
object. No Pixi type appears anywhere. All positions are in px of the item (the space of
`TextLayout`); only the geometry converts to texels. `textRasterInput`, like `layoutText`, reads the
font registry through `getRenderableCanvasFontDeclaration`; its tests reset the registry per test,
and the raster key covers it through the registration count.

## 1. Paints, stroke, shadow, faked bold, decorations, opacity

All names carry the `TextRaster` prefix: `RasterShadow` already exists in `text/textInkOverhang.ts`.

```ts
/** A box in px of the item. */
export type TextRasterBox = TextDecorationBox;

/** A colour as data, written for the canvas only by `rasterCss`. */
export interface TextRasterColor {
  rgb: string;     // '#rrggbb'
  alpha: number;   // 0 to 1
}

export type TextRasterPaint =
  | { kind: 'solid'; color: TextRasterColor }
  | {
      kind: 'linear';
      /** The gradient line in px of the item: the item's box, a tagged fragment's line box, or a decoration's `paintBox`. */
      from: { x: number; y: number };
      to: { x: number; y: number };
      start: TextRasterColor;
      end: TextRasterColor;
    };
```

- Colours are `{ rgb, alpha }`, not CSS strings, because the canvas quantises `rgba(..,0.5)` and
  `#ff000080` differently. `rasterCss` writes what Pixi writes today. It writes `#rrggbbaa` (Pixi's
  `toHexa`: alpha `Math.round(alpha * 255)`) for solid fills of glyphs and decorations and for
  decoration gradient stops. It writes `#rrggbb` (Pixi's `toHex`) for glyph-run gradient stops. The
  shadow uses `#rrggbbaa` as one canonical form. A table of expected strings pins all of it.
- **Gradient alpha is per kind, as today (decision 14 off).** Glyph-run stops are opaque
  (`getCanvasFillStyle.mjs` adds stops with `toHex`). Decoration stops keep their alpha
  (`FillGradient.addColorStop` stores `toHexa`). The switch is one constant in `textRasterInput`,
  `TEXT_GRADIENT_STOP_ALPHA = false`, which is Mike's to flip. When on, glyph stops keep their alpha
  and are written `#rrggbbaa`. The proof matrix has one glyph gradient and one decoration gradient
  with see-through colours.
- **Endpoints come from one resolved-paint function in `text/`,** `resolveTextPaint(item, paint, box)`.
  The SVG serializer and `textRasterInput` both use it. It applies `computeGradientEndpoints` over
  the render box, a tagged fragment's line box, or a decoration's `paintBox`, and it keeps alpha;
  only `textRasterInput` applies the switch above. The rasteriser never sees an angle.
- **Glyph fills are painted with their alpha in place,** as Pixi does. Stroke and shadow are painted
  opaque, and each is faded once as a layer.

```ts
/** Where the glyph part of the outline comes from; decided by the caller in rendering (section 3). */
export type TextRasterOutline =
  | { kind: 'browser' }                                                   // strokeText
  | { kind: 'contours'; shapes: readonly [TextOutlineShape, ...TextOutlineShape[]] };

export interface TextRasterStroke {
  width: number;    // px, centred on the glyph edge; joins and caps round (TEXT_STROKE_JOIN)
  rgb: string;      // painted opaque
  alpha: number;    // the stroke layer is composited once with this (declared change, decision 8)
  outline: TextRasterOutline;
}

export interface TextRasterShadow {
  color: TextRasterColor;   // drawn with alpha 1; the cast is composited with color.alpha
  offsetX: number;          // px of the item; the geometry multiplies offsets and blur by the resolution
  offsetY: number;
  blur: number;
}

export interface TextRasterGlyphRun {
  /** CSS font declaration of the run's item: families with the emoji fallback, weight, style, size. */
  font: string;
  /** The layout's baseline, px of the item. The baseline remainder is applied at draw time (section 2). */
  baseline: number;
  /** One fillText/strokeText call each: the whole fragment, or one grapheme each when letter spacing is not 0. */
  draws: readonly { text: string; x: number }[];
  paint: TextRasterPaint;
}

export interface TextRasterRect extends TextRasterBox { paint: TextRasterPaint }
```

- **Faked bold.** On the fill side the browser fakes bold (and italic) inside `fillText` from the
  font declaration, as it does today. Faked bold matters only for the outline, through
  `TextOutlineShape.bold` (`{ kind: 'stroke'; width }` for Chromium and WebKit, `{ kind: 'smear';
  offsets }` for Firefox). The contour route is `rasteriseVectorOutline`'s drawing code, moved as it
  is: grown bold strokes at `width + growth` and takes out the glyphs grown by `growth - width`
  (mitered) or less a rim of `width - growth` (round); smeared bold strokes every copy and takes out
  the unsmeared inside at each offset.
- **Pen positions.** `draws` comes from one `graphemePenOffsets(item, text, measure)` in `text/`, used
  by the SVG serializer too, with a test that the canvas draws' x equal the SVG's glyph x. It steps the
  way Pixi steps letter-spaced text: the width of the rest of the text, then the spacing. Tagged
  fragments step over the fragment, in the fragment's own font, not over the line, because each
  fragment is its own Pixi text today. The rasteriser never measures: the recording context throws on
  `measureText`, and a test pins that.
- **Decorations** are rectangles with resolved paints. Their fills join the glyph fills and their
  outlines join the stroke layer.
- **Item opacity and item blur are not content.** Opacity stays the container's alpha, now on one
  sprite, so it applies to the text as a whole. Blur stays the container's filter, whose area now
  follows the canvas. Leaving both out keeps them out of the key, so an opacity or blur drag never
  re-rasterises.

## 2. Content, settings, geometry, signatures

```ts
export interface TextRasterContent {
  runs: readonly TextRasterGlyphRun[];        // layout order: lines, then fragments
  decorations: readonly TextRasterRect[];
  stroke: TextRasterStroke | null;
  shadow: TextRasterShadow | null;
  /** All glyph, stroke, bold and decoration ink with today's margin, px of the item. Null: nothing to draw. */
  ink: TextRasterBox | null;
  /** Pure layout, no snap: (item.padding.left, lines[0].top). */
  anchor: { x: number; y: number };
  /** Our first baseline minus Pixi's, px: what `measureTextBaselineShift` returns today. 0 drops the remainder (decision 10). */
  baselineShift: number;
}

export interface TextRasterSettings {
  requestedResolution: number;  // max(1, settled zoom) x device pixel ratio
  maxSide: number;              // the GPU's MAX_TEXTURE_SIZE
  maxTexels: number;            // TEXT_RASTER_MAX_TEXELS, from step 0.12 (decision 11): counts the peak
}

export interface TextRasterGeometry {
  width: number;                // canvas texels, a multiple of 16
  height: number;
  origin: { x: number; y: number };  // px of the item at texel (0, 0)
  resolution: number;           // texels per px used
  capped: null | 'side' | 'area';
  glyphBaselineOffset: number;  // snap(shift) - shift, px: how much lower glyph runs are drawn than the layout's baselines
  inkBounds: TextRasterBox;     // content.ink grown by the shadow's reach
}

export function textRasterInput(item: TextCanvasItem, layout: TextLayout, measure: TextMeasure, outline: TextRasterOutline): TextRasterContent;
export function textRasterGeometry(content: TextRasterContent, raster: TextRasterSettings): TextRasterGeometry | null;
export function rasteriseText(content: TextRasterContent, raster: TextRasterSettings, ctx: TextRasterContext, env: TextRasterEnv): TextRasterGeometry | null;
/** For the proof kit: one or more layers alone. `rasteriseText` calls it with all three. */
export function rasteriseTextLayers(content: TextRasterContent, raster: TextRasterSettings, ctx: TextRasterContext,
  env: TextRasterEnv, layers: { shadow: boolean; stroke: boolean; fill: boolean }): TextRasterGeometry | null;

export interface TextRasterContext {
  readonly canvas: HTMLCanvasElement;
  drawImage(image: HTMLCanvasElement, dx: number, dy: number): void;
  /* save/restore, setTransform, fillText, strokeText, fillRect, strokeRect, fill, stroke, clearRect,
     createLinearGradient, and font, textBaseline, fillStyle, strokeStyle, lineWidth, lineJoin, lineCap,
     miterLimit, globalAlpha, globalCompositeOperation, shadowColor, shadowBlur, shadowOffsetX, shadowOffsetY */
}
export interface TextRasterEnv {
  /** A cleared working canvas, created exactly as the main one. Never null: throws where none can be had. */
  scratch(width: number, height: number): TextRasterContext;
  path(d: string): Path2D;      // new Path2D(d) in the app; a recorded token in tests
}
```

`null` from geometry and drawing means only "nothing to draw" (empty text, `ink` null). A test holds
`const _check: TextRasterContext = document.createElement('canvas').getContext('2d')!`, so the compiler
checks that a real context satisfies the interface. Test fakes cast plain objects, as
`createFakeContext2D` does.

**Measuring (`TextMeasure`).** It gains one required member, `measureInk(item, text): { left, right,
ascent, descent }` (the canvas's `actualBoundingBox*`), implemented in `canvasTextMeasure` and the
fake. Two things come from it. The baseline shift is `capCentredBaseline(lineHeight, capHeight) -
pixiFirstBaseline(ascent, descent, lineHeight)`, with ascent and descent of `|ÉqÅM` as Pixi's
`measureFont` takes them. The ink box comes from it too. Any cache of it is invalidated by the
per-font registration version, with a test; Pixi's `clearMetrics` subscription disappears in A7.

**Ink box.** It is the union of five parts:
- every draw's measured ink at its pen and baseline;
- half the stroke width around glyphs and around each decoration rectangle;
- the faked-bold growth (half the stroke `width`, or the furthest smear offset);
- the decoration rectangles;
- `outlineBox` of each contour shape.

The union is then grown by today's margin, `INK_MARGIN_PX + INK_MARGIN_PER_FONT_SIZE * fontSize`
(3 px plus 2 percent; exported from `textInkOverhang`). The geometry adds the shadow's reach (offset
plus `shadowBlurReach(blur)`) and keeps at least one transparent texel at every canvas edge.

**Geometry.** Let `snap(v) = Math.round(v * r) / r`, the same rounding as `snapOffsetToTexels`, at
the final resolution `r`. The grid's origin row is `anchor.y + snap(baselineShift)`, as Pixi's texture
origin is today (`PixiItemLayer.tsx:304`). The canvas origin is that point (and `anchor.x`) less
whole blocks of 16 texels. Each side has the fewest blocks that hold `inkBounds` plus one edge texel.
The 16-texel rule stays for good: turning on a shadow or outline must not regroup mip texels under
the glyphs. `glyphBaselineOffset = snap(baselineShift) - baselineShift`.

**Cap solve, closed with a bound.** Let `W` and `H` be the extent of `inkBounds` in px, `Sc` the
side cap and `P` the peak factor. Then:
- **The bound.** A side is at most `E * r + 35` texels: two partial blocks (under 32), one texel of
  anchor snap, and two edge texels.
- **`Sc`** is `maxSide - 256`, keeping today's margin.
- **`P` counts the canvases alive at once** (section 4): 1 with neither stroke nor shadow; 2 with
  one of them; 3 with both; 4 for the contour route.
- **`r_side`** `= (Sc - 35) / max(W, H)`.
- **`r_area`** is the positive root of `(W r + 35)(H r + 35) = maxTexels / P`, written in closed form.
- **`r`** `= min(requestedResolution, r_side, r_area)`. `capped` names the bound that won.

There is no floor. `clampRasterResolution`'s 1/64 floor is not reused, since it can return a value
above the cap. A positive root exists whenever `Sc > 35` and `maxTexels / P > 35 * 35`. A property test
draws random extents and requests and asserts `width <= Sc`, `height <= Sc` and
`width * height * P <= maxTexels`. One resolution covers the whole canvas: past a cap, all of it goes
soft, never part of it.

**Draw order and scratch canvases.** `rasteriseTextLayers` draws in this order:
1. **The stroke layer `S`** (scratch 1), drawn opaque. On the browser route: `strokeText` for every
   draw, then `strokeRect` for every decoration. On the contour route: the moved code, with its own
   `piece` and `inside` (scratches 2 and 3), which it frees before returning, then the decoration
   strokes.
2. **The shadow, when there is one.** A silhouette `B` (scratch) gets `S` (when stroked) and every
   glyph and decoration fill, all in opaque black whatever their alpha, as Pixi's shadow pass and
   `richTextShadow.ts` do. `B` is drawn off-canvas into the main canvas with `shadowColor` at
   alpha 1, `shadowBlur = blur * r`, and offsets `* r` (plus the off-canvas distance), at
   `globalAlpha = color.alpha`. Then `B` is freed. The silhouette always holds all ink, even when
   `layers` leaves the stroke or fill out.
3. **`S` composited** at `globalAlpha = stroke.alpha`, then freed.
4. **Glyph fills,** then **decoration fills**.

Scratch canvases are freed with `width = height = 0`. At most two are alive at once (`S` and `B`),
or three on the contour route (`S`, `piece`, `inside`). With the main canvas the peak is four
canvases for contour items. `rasteriseText` sets every state property it relies on: Pixi's
`textBaseline = 'alphabetic'`, round joins and caps, and `miterLimit`.

**The baseline shift at draw time.** Each item below gets its shift as today, and the recording test
checks the transform active at each call:
- Glyph runs (fills, browser strokes and their silhouette) are drawn under `scale(r)`,
  `translate(-origin)`, `translate(0, glyphBaselineOffset)`.
- Decoration rectangles are drawn without the last translate, at the layout's coordinates. Today
  they are Pixi Graphics at layout coordinates (`PixiItemLayer.tsx:593-598`).
- Contour paths are drawn without it too. Today their path data sits on the layout's baselines
  (`outlineText.ts:96,117`) with no offset (`vectorTextOutline.ts`, `new Path2D(shape.d)`).

So the recording test expects the shifted transform at `fillText` and `strokeText`, and the unshifted
one at `stroke(path)` and `fillRect`.

**Unit tests for the geometry.**
- **Against today's numbers.** For a fake font on each side of zero (`baselineShift` > 0 and < 0),
  `origin.y + 16k / r` equals today's `textY` and padding (`buildTextLayers`). The first drawn baseline
  equals `textY + pixiFirstBaseline`.
- **With a cap binding.** `(origin.y - lines[0].top) * r` is a whole number of texels at
  `result.resolution`.
- **One geometry object.** `rasteriseText` returns the very object `textRasterGeometry` computes,
  checked by deep equality over the fixture table.

## 3. Layering and the raster key

`wantsVectorOutline` and the see-through test (`hasSeeThroughFill`) move to `src/editor/text` as
functions of the item and the measure. The caller in rendering decides the outline: it reads the
contours (`peekFontOutlines`, `outlineShapes`) and passes the result in as data, `{ kind: 'contours',
shapes }` (never empty), or `{ kind: 'browser' }` until the contours arrive.

`textRasterKey` is built in the stage, where `fontOutlinesVersion()` is reachable. It is the content
key; resolution is not in it. Its fields come from an allowlist, never from the item's JSON minus a
denylist (`selectableNodeId` and `groupPath` change on drill-in):

| Field | Why |
| --- | --- |
| `text`, `fontFamily`, `fontSize`, `fontStyle`, `fontWeight`, `underline`, `strikethrough`, `align`, `verticalAlign`, `lineHeight`, `letterSpacing`, `padding` | Layout and glyphs. |
| render box `width`, `height` (`getRenderBox`, so `scaleX` and `scaleY` count) | Wrap width, alignment, gradient lines. |
| `fill`, `secondaryFill`, `gradientEnabled`, `gradientAngle`, `stroke`, `strokeWidth` | Paints. |
| `shadow` (`color`, `opacity`, `blur`, `offsetX`, `offsetY`) | Drawn inside the canvas now. |
| `getTextFontRegistrationCount(fontFamily, usesBold(item))` | A late font changes glyphs, metrics and faked bold; counted per typeface (A2). |
| `fontOutlinesVersion()` where `wantsVectorOutline`, else 0 | The contours arrive after the first raster; other items must not redraw for them. |

Left out: `id`, `name`, `x`, `y`, `rotation`, `zIndex`, `locked`, `lockAspectRatio`, `hidden`,
`opacity`, `blurRadius`, and `document.fonts.size` (not keyed, as decided).

## 4. How A7's sprite consumes it

`PixiTextSprite` memoises the layout and `textRasterInput` on the content key. On each settled zoom it
computes `textRasterGeometry`, which is cheap and involves no layout. It redraws only when the content
key, the effective resolution or the geometry changes, so a capped item costs nothing on further
zoom-in.

A redraw runs in this order:
1. Take the geometry.
2. Create a fresh canvas at exactly `width` by `height` and get its context the same way scratch
   canvases are made.
3. Construct `new CanvasSource({ resource: canvas, resolution })`.
4. Draw with `rasteriseText`, which assigns a size only if the canvas's differs.
5. Call `source.update()`.
6. Wrap the source in a `Texture`.

The order matters because the constructor sets `pixelWidth = (width / resolution) * resolution`
unrounded, and when that is not exactly `width` it reassigns the canvas's width, which wipes a drawn
bitmap (and can lose a texel: 975.9999 becomes 975). Drawn after construction, the canvas is whole.
`update()` re-rounds through `resize` (`Math.round`) to the canvas's own size without assigning it
again. A test runs block-16 sizes at fractional resolutions (1.375, 1.875, 3.125) and asserts that no
size is assigned after the first draw call.

The texture is `width / resolution` px wide, so the sprite needs no scale. One `pixiSprite`, keyed by
the texture's uid, sits at `origin` in the item's local space. The item container keeps applying
position, rotation, opacity and the blur filter. A canvas is never reused behind a texture. On
destroy, `useDestroyedWhenUnused` calls `texture.destroy(true)` and then sets the canvas's width and
height to 0. A `null` geometry mounts no sprite.

Mipmaps on canvases that are not powers of two assume WebGL2. Pixi generates them only when
`supports.nonPowOf2mipmaps` holds or the source is a power of two. On WebGL1, block-16 canvases would
get no mipmaps and alias when zoomed out; the app assumes WebGL2.

**Step 0.12 measures three numbers:**
- steady state per item (canvas plus texture with mipmaps);
- the peak of one re-raster: main, scratches, and the previous canvas and texture until the deferred
  destroy (four canvases on the contour route);
- what a drag piles up.

`TEXT_RASTER_MAX_TEXELS` lands in A6 from those numbers. The proof run uses the real constant and
lists every capped cell.

## 5. Where the types encode a decision

- **8, declared changes.** These classes are encoded by the types: one `TextRasterShadow` cast from the
  silhouette of all ink; the stroke layer composited in the canvas; decoration outlines in the stroke
  layer; opacity and blur outside the content. The planning session added more (accepted
  provisionally), each with its class:
  - every shadowed untagged cell, single-line fill-only included (cast from a silhouette and faded as
    a layer), at the tolerance 0.11 measures;
  - underline and strikethrough fills drawn into the text texture instead of Pixi Graphics;
  - the resolution clamp's basis moving from `item.width` to the canvas's longer side;
  - the faked-bold contour outline moving from `floor(left), floor(top)` onto the text's texel grid,
    in the tagged class (ink bounds within 1 device px);
  - tagged and decorated fragments no longer snapped to whole texels across (`PixiItemLayer.tsx:471`;
    T5b's risk).

  The A7 report gives each class its cells and its measured largest difference. A class over its
  limit stops A7.
- **9, block height.** It is not in these types. The content takes `lines[].top` from the layout, so
  the rule is one line in `layoutText` (`blockHeight` exact, or `ceil(vpad + n * lh) - vpad`), and
  canvas and SVG follow it together. The proof kit compares canvas contents, which the block top does
  not touch.
- **10, baseline remainder.** `baselineShift`, our first baseline minus Pixi's, measured by
  `measureInk` of `|ÉqÅM`. Dropping the remainder is passing 0: the origin row becomes
  `lines[0].top`, `glyphBaselineOffset` becomes 0, and each line moves by at most one texel.
- **11, area cap.** `TextRasterSettings.maxTexels`, counting the peak through `P`. The constant comes
  from 0.12 and lands in A6.
- **14, gradient alpha.** `TEXT_GRADIENT_STOP_ALPHA`, off: glyph stops are opaque and decoration stops
  keep their alpha, exactly as today. Turning it on changes saved documents with see-through glyph
  gradients, and makes them count as see-through for `wantsVectorOutline`, which already reads both
  gradient colours.
- **The power-of-two fallback is not in the types.** If 0.11 finds that block-16 sides miss 1/255,
  that is the plan's stop, and the fallback is designed then.

## 6. Test kit

- The recording context records every call with the transform active at it, and throws on
  `measureText`.
- Its `createLinearGradient` returns a recorded gradient, so stops and their strings are visible.
- Scratch canvases log every size assignment, including the frees to 0.
- `rasterCss` is pinned by a table of expected strings.

## 7. Open points for the reviewer

1. Settled by the planning session: the see-through test is a pure function of the item;
   `wantsVectorOutline` and `hasFakedBold` depend on the item, the measure and the font registry's
   state, read through `fonts/` as `layoutText` and `canvasTextMeasurer` already do, and the raster
   key carries the registry's part (the typeface's registration count). No new `TextMeasure` member.
2. `measureInk` takes the ascent of `|ÉqÅM` under our font declaration. Pixi takes it under
   `fontStringFromTextStyle`. Where the two strings differ, the baseline shift differs. The proof kit
   catches it cell by cell; a unit test could compare the two strings for the matrix's fonts first.
