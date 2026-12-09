import { memo, useContext, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AlphaFilter, CanvasTextMetrics, FillGradient } from 'pixi.js';
import type { Graphics, Sprite, Texture } from 'pixi.js';

import { usesBold } from '../../../document/boldWeight';
import type { TextCanvasItem } from '../../../document/documentTypes';
import { parseRichText } from '../../../document/richText';
import { getTextFontRegistrationCount, mayUseEmojiFallback } from '../../../fonts/emojiFallback';
import { subscribeToFonts } from '../../../fonts/fontRegistry';
import { getRenderBox } from '../../../geometry/renderBox';
import { fontOutlinesVersion, subscribeToFontOutlines } from '../../../text/fontOutlines';
import { hasTextDecoration } from '../../../text/textDecoration';
import type { TextDecorationRect } from '../../../text/textDecoration';
import { TEXT_STROKE_JOIN, textStrokeOf } from '../../../text/textStroke';
import type { TextStrokePaint } from '../../../text/textStroke';
import type { TextOutlineShape } from '../../../text/types';
import {
  peekFontOutlines,
  requestFontOutlines,
  textOutlineShapes,
  wantsVectorOutline,
} from '../../../text/vectorTextOutline';
import { buildRichTextFragments, buildTextLayers, NO_PAINT, plainTextShadow } from './pixiTextLayers';
import type { PixiTextLayer } from './pixiTextLayers';
import { rasteriseRichTextShadow } from './richTextShadow';
import type { RichTextShadowInput } from './richTextShadow';
import { canvasTexture } from './canvasTexture';
import { markPictureContentChanged, TextPictureContent } from './combinedTextPicture';
import { useFrameFor } from '../drawOnChange';
import { useTextResolution } from './exportTextResolution';
import {
  buildPixiGradient,
  colourStripKey,
  drawGradientStrip,
  gradientMaskTransform,
  isSeeThroughGradient,
  seeThroughColours,
  withColourStrip,
} from './textGradient';
import type { SeeThroughGradient } from './textGradient';
import { useCanvasImage, useOwned } from './useCanvasTexture';
import { useColourStrips } from './useGradientStrip';
import { rasteriseVectorOutline } from './vectorOutlineImage';
import { textContentKey } from './textContentKey';

// ---------------------------------------------------------------------------
// Underline and strikethrough
// ---------------------------------------------------------------------------

/** The paint of an underline or a strikethrough: that of the text it belongs to. */
function decorationFill(item: TextCanvasItem, { paint, paintBox }: TextDecorationRect): FillGradient | string {
  if (paint?.kind === 'color') return paint.color;
  if (paint?.kind === 'gradient') {
    // Across the box of the fragment the line starts in, as that fragment's own gradient runs.
    return (
      buildPixiGradient(
        { fill: paint.start, secondaryFill: paint.end, gradientEnabled: true, gradientAngle: paint.angle },
        paintBox.width,
        paintBox.height,
        { x: paintBox.x, y: paintBox.y },
      ) ?? paint.start
    );
  }
  const renderBox = getRenderBox(item);
  return buildPixiGradient(item, renderBox.width, renderBox.height) ?? item.fill;
}

/**
 * The underlines and strikethroughs of a text item: their rectangles (see
 * `textDecoration`), filled with `fills` (`decorationFill`, gradients with their
 * colour strips), or with `stroke` given, their outline alone: a stroke around
 * each, half of it outside, as the outline of the glyphs is.
 */
function TextDecorations({
  rects,
  fills,
  stroke,
}: {
  rects: TextDecorationRect[];
  fills?: (FillGradient | string)[];
  stroke?: TextStrokePaint;
}) {
  if (rects.length === 0) return null;

  const draw = (g: Graphics) => {
    g.clear();
    rects.forEach((rect, index) => {
      g.rect(rect.x, rect.y, rect.width, rect.height);
      if (stroke) g.stroke({ color: stroke.color, width: stroke.width, join: TEXT_STROKE_JOIN });
      else g.fill(fills?.[index] ?? NO_PAINT);
    });
  };
  return <pixiGraphics draw={draw} alpha={stroke?.alpha ?? 1} eventMode="none" />;
}

// ---------------------------------------------------------------------------
// Rich text: the one shadow of all fragments
// ---------------------------------------------------------------------------

/**
 * The drop shadow of a text item with tags, or of plain text where it is
 * see-through (`plainTextShadow`): one sprite under all of its
 * fragments, see-through as a whole.
 *
 * `fontsKey` changes when a font the item is drawn with arrives: the image is
 * drawn anew then, as the fragments are. The image's texture is made and
 * freed by `useCanvasImage`, never in render.
 */
function RichTextShadow({
  input,
  alpha,
  fontsKey,
}: {
  input: RichTextShadowInput;
  alpha: number;
  fontsKey: string;
}) {
  // `input` is built anew on every render; its JSON says whether it changed.
  const inputKey = JSON.stringify(input);
  const shadow = useCanvasImage(
    () => rasteriseRichTextShadow(JSON.parse(inputKey) as RichTextShadowInput),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fontsKey: the same input draws differently once its font is in.
    [inputKey, fontsKey],
  );

  if (!shadow) return null;
  // Keyed by texture: a sprite takes its size from its texture only when it
  // is given one, and each image has a size of its own. As large in px as the
  // image is, at its resolution.
  return (
    <pixiSprite
      key={shadow.texture.uid}
      texture={shadow.texture}
      x={shadow.image.x}
      y={shadow.image.y}
      scale={1 / shadow.image.resolution}
      alpha={alpha}
      eventMode="none"
    />
  );
}

// ---------------------------------------------------------------------------
// The outline of faked bold, from the glyphs' contours
// ---------------------------------------------------------------------------

/** Whether a layer of a text item is one of its outline's Pixi texts (`buildTextLayers`, `buildRichTextFragments`). */
const isStrokeLayer = (layer: PixiTextLayer) => layer.key === 'stroke' || layer.key.startsWith('stroke:');

/**
 * The pieces of `item`'s outline where it is drawn from the glyphs' contours
 * (`wantsVectorOutline`). Null everywhere else, and until the contours of its
 * fonts have been read; the outline is then the browser's stroke.
 */
function useVectorOutlineShapes(item: TextCanvasItem, fontRegistrations: number): TextOutlineShape[] | null {
  const wanted = wantsVectorOutline(item);
  // What has been read of the fonts' contours: nothing to an item that wants none.
  const read = useSyncExternalStore(subscribeToFontOutlines, () => (wanted ? fontOutlinesVersion() : 0));
  useEffect(() => {
    if (wanted) requestFontOutlines(item);
  });
  // Where the item is plays no part in its outline: a move lays nothing out anew.
  const itemKey = wanted ? textContentKey(item) : null;
  return useMemo(() => {
    if (itemKey === null) return null;
    const fontOutlines = peekFontOutlines(item);
    return fontOutlines ? textOutlineShapes(item, fontOutlines) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- itemKey stands for item; read and fontRegistrations: the same item is laid out differently once its fonts are in.
  }, [itemKey, read, fontRegistrations]);
}

/**
 * The outline of a text item drawn from its glyphs' contours: one sprite, in
 * place of the outline's Pixi texts. The image is white and tinted with the
 * outline's colour, and see-through as a whole. Its texture is made and freed
 * by `useCanvasImage`, never in render.
 */
function VectorTextOutline({
  shapes,
  stroke,
  fill,
}: {
  shapes: TextOutlineShape[];
  stroke: TextStrokePaint;
  /** The first of the item's fill texts, whose texels the outline is drawn on. */
  fill: PixiTextLayer;
}) {
  const { x, y, resolution } = fill;
  const padding = Number(fill.style.padding ?? 0);
  const image = useCanvasImage(
    () => rasteriseVectorOutline(shapes, stroke.width, { x, y, resolution, padding }),
    [shapes, stroke.width, x, y, resolution, padding],
  );

  if (!image) return null;
  // Keyed by texture: a sprite takes its size from its texture only when it is given one.
  return (
    <pixiSprite
      key={image.texture.uid}
      texture={image.texture}
      x={image.image.x}
      y={image.image.y}
      scale={1 / image.image.resolution}
      tint={stroke.color}
      alpha={stroke.alpha}
      eventMode="none"
    />
  );
}

// ---------------------------------------------------------------------------
// See-through gradients: the strips their masks are drawn from
// ---------------------------------------------------------------------------

/**
 * The strips of the see-through gradients among `layers`' fills
 * (`SeeThroughGradient`), by the JSON of the gradient; null until they are
 * made. One map for all of an item's texts: made in a layout effect when the
 * gradients change and destroyed, with their canvases' memory, by its
 * cleanup, as `useCanvasTexture` does. A text destroyed by @pixi/react
 * leaves its mask's texture alone.
 */
function useGradientStrips(layers: PixiTextLayer[]): Map<string, Texture> | null {
  const key = JSON.stringify(layers.flatMap((layer) => (isSeeThroughGradient(layer.style.fill) ? [layer.style.fill] : [])));
  return useOwned(
    () => {
      const gradients = JSON.parse(key) as SeeThroughGradient[];
      // Most texts have none.
      if (gradients.length === 0) return null;
      const strips = new Map<string, Texture>();
      for (const gradient of gradients) {
        const id = JSON.stringify(gradient);
        const canvas = strips.has(id) ? null : drawGradientStrip(gradient);
        if (canvas) strips.set(id, canvasTexture(canvas));
      }
      return strips;
    },
    [key],
    (strips) => {
      for (const strip of strips.values()) {
        const canvas = strip.source.resource as HTMLCanvasElement;
        // Unloaded, not destroyed: Pixi's pooled mask filter keeps listening to
        // the last mask texture it drew with, and a destroyed one breaks it for
        // every mask after.
        strip.source.unload();
        strip.destroy(false);
        canvas.width = 0;
        canvas.height = 0;
      }
    },
  );
}

/** One Pixi text of a text layer, with `style` and, where it is faded by one, its alpha `mask`. */
function PixiTextOf({ layer, style, mask }: { layer: PixiTextLayer; style: Record<string, unknown>; mask: Sprite | null }) {
  return (
    <pixiText
      text={layer.text}
      style={style}
      x={layer.x}
      y={layer.y}
      alpha={layer.alpha}
      resolution={layer.resolution}
      mask={mask}
      eventMode="none"
    />
  );
}

/**
 * A text filled with a see-through gradient: its colours opaque (`colours`,
 * `seeThroughColours` with its colour strip), faded by an alpha mask of
 * `strip` laid along the gradient's line (`textGradient`). Only
 * the fill is masked: a drop shadow the layer casts goes into a text of its
 * own, unmasked, as do the outline and the lines, which are other layers.
 */
function MaskedGradientText({
  layer,
  gradient,
  colours,
  strip,
}: {
  layer: PixiTextLayer;
  gradient: SeeThroughGradient;
  colours: FillGradient;
  strip: Texture;
}) {
  const [mask, setMask] = useState<Sprite | null>(null);
  const { dropShadow, ...style } = layer.style;
  const padding = Number(layer.style.padding ?? 0);
  const place = gradientMaskTransform(gradient);
  return (
    <>
      {dropShadow ? <PixiTextOf layer={layer} style={{ ...layer.style, fill: NO_PAINT }} mask={null} /> : null}
      <pixiSprite
        ref={setMask}
        texture={strip}
        x={layer.x - padding + place.x}
        y={layer.y - padding + place.y}
        rotation={place.rotation}
        scale={{ x: place.scaleX, y: place.scaleY }}
        eventMode="none"
      />
      <PixiTextOf layer={layer} style={{ ...style, fill: colours }} mask={mask} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Text content component (redraws when the text's font arrives)
// ---------------------------------------------------------------------------

// Pixi measures the ascent and descent of a font declaration once and keeps the
// answer. Measured before the declaration's font was registered, it describes a
// fallback font, so it is dropped whenever a font is registered, while any text
// is shown: one listener for all of them, added by the first text mounted and
// removed with the last, which drops the metrics too, since fonts may register
// while no text is shown. Listeners run before React re-renders the text layers
// that follow the registration.
let shownTexts = 0;
let stopClearingMetrics: (() => void) | null = null;
function useTextMetricsFollowFonts() {
  useLayoutEffect(() => {
    shownTexts += 1;
    stopClearingMetrics ??= subscribeToFonts(() => CanvasTextMetrics.clearMetrics());
    return () => {
      shownTexts -= 1;
      if (shownTexts > 0) return;
      stopClearingMetrics?.();
      stopClearingMetrics = null;
      CanvasTextMetrics.clearMetrics();
    };
  }, []);
}

// Memoised: every render gives each Pixi text a new style object, which Pixi
// takes as a new style and rasterises the text for again. So this renders only
// for a change to what the item draws, to the zoom it is rasterised for, to
// the device pixel ratio or to an export's resolution (`useTextResolution`),
// not whenever the item view does (a drag or a turn of
// this item, a pointer handler changing during a drag of another, the space
// bar, a zoom step that leaves `zoom` here as it was).
export const PixiTextContent = memo(function PixiTextContent({
  item,
  zoom,
  devicePixelRatio,
}: {
  item: TextCanvasItem;
  /** The zoom the text is rasterised for (see `useSettledZoom`). */
  zoom: number;
  /** The window's current device pixel ratio (see `useDevicePixelRatio`). */
  devicePixelRatio: number;
}) {
  // The text is rasterised with whatever the browser has for its family at that
  // moment: a fallback font, if the family's file has not been registered yet
  // (bundled fonts still loading at startup, an uploaded font restored after
  // the saved canvas is shown, a missing font imported later). Nothing about
  // the item changes when the file arrives, so follow the family instead: a
  // registration re-renders this layer, and every render measures, lays out
  // and rasterises the text anew. Layers in other typefaces are left alone.
  // For an item with bold text every weight of its typeface counts as its
  // family, since the bold is drawn in a heavier one (see `boldWeight`). The
  // emoji fallback counts for an item whose text has a character in its range,
  // which only the fallback may have; ASCII text is not drawn anew when the
  // fallback arrives in the background at start-up.
  useTextMetricsFollowFonts();
  const hasBold = usesBold(item);
  const usesEmojiFallback = mayUseEmojiFallback(item.text);
  const fontRegistrations = useSyncExternalStore(subscribeToFonts, () =>
    getTextFontRegistrationCount(item.fontFamily, hasBold, usesEmojiFallback),
  );

  // Pixi rasterizes Text to a texture at `resolution * devicePixelRatio`.
  // When zoom > 1 the texture is magnified and turns blurry, so scale
  // resolution with zoom to keep glyphs sharp on zoom-in. The ratio is a prop,
  // not read from the window, so that a browser zoom or a move to another
  // monitor rasterises the text anew. While Export > PNG draws a file, the
  // text is drawn at the export's resolution instead (B3, `exportTextResolution`).
  // It is placed on the pixels of 100%, whatever the zoom: drawn again for a
  // new zoom, the text stays where its old picture, scaled, showed it (B99).
  const { resolution: requestedResolution, placementGrid } = useTextResolution(
    Math.max(1, zoom) * devicePixelRatio,
    devicePixelRatio,
  );

  // Text with tags is drawn fragment by fragment, and so is text with an
  // underline or a strikethrough, whose lines are placed by its fragments;
  // other text is untouched by them.
  const rich = parseRichText(item.text);
  const fragments =
    rich.hasMarkup || hasTextDecoration(item)
      ? buildRichTextFragments(item, rich.runs, requestedResolution, placementGrid)
      : null;
  const layers = fragments?.texts ?? buildTextLayers(item, requestedResolution, placementGrid);
  // The one image of a shadow: tagged text's, or plain text's where see-through.
  const shadow = fragments ? fragments.shadow : plainTextShadow(item, requestedResolution, placementGrid);

  // Where the browser fakes bold, its stroke runs inside the glyphs too, which
  // a see-through fill shows: the outline is then drawn from the glyphs'
  // contours instead, in the place of the outline's Pixi texts (above the
  // shadow, under every fill).
  const stroke = textStrokeOf(item);
  const decorations = fragments?.decorations ?? [];
  // A see-through outline of glyphs and of lines is drawn opaque and faded
  // once, as a whole, so that it is no darker where the two cross (B22).
  const fadedOutline = stroke && stroke.alpha < 1 && decorations.length > 0 ? stroke.alpha : null;
  const outlineFade = useMemo(
    () => (fadedOutline === null ? null : [new AlphaFilter({ alpha: fadedOutline, resolution: 'inherit', antialias: 'inherit' })]),
    [fadedOutline],
  );
  // Pixi does not record one list of filters given in place of another.
  useFrameFor(outlineFade);
  const outlineStroke = stroke && outlineFade ? { ...stroke, alpha: 1 } : stroke;
  const outlineShapes = useVectorOutlineShapes(item, fontRegistrations);
  const fontsKey = `${fontRegistrations}:${document.fonts?.size ?? 0}`;
  // What the text draws changed, for any reason but the resolution an export
  // draws it at: below 100% its one picture is drawn again (review 1 of #289, finding 2).
  const pictureContent = useContext(TextPictureContent);
  const contentKey = textContentKey(item);
  useLayoutEffect(() => {
    if (pictureContent) markPictureContentChanged(pictureContent);
  }, [pictureContent, contentKey, zoom, devicePixelRatio, fontsKey, outlineShapes]);
  const firstFill = layers.find((layer) => layer.key === 'fill' || layer.key.startsWith('fill:'));
  const vectorOutline =
    outlineStroke && outlineShapes && firstFill ? (
      <VectorTextOutline key="vector-outline" shapes={outlineShapes} stroke={outlineStroke} fill={firstFill} />
    ) : null;
  const firstStroke = layers.findIndex(isStrokeLayer);
  const shown = vectorOutline ? layers.filter((layer) => !isStrokeLayer(layer)) : layers;
  // How many of the layers shown are under the outline: with the outline in
  // Pixi texts of its own, those texts and whatever is under them.
  const under = vectorOutline
    ? Math.max(0, firstStroke)
    : shown.reduce((count, layer, index) => (isStrokeLayer(layer) ? index + 1 : count), 0);

  // A see-through gradient is faded by a mask of its own strip; a text whose
  // strip is not made yet (the render before the layout effect, never
  // painted) is left out.
  const strips = useGradientStrips(layers);
  // Every gradient borrows the colour strip of its two colours (B29); one not
  // made yet is left out, as above.
  const fills = new Map(
    layers.map((layer) => {
      const { fill } = layer.style;
      return [layer.key, isSeeThroughGradient(fill) ? seeThroughColours(fill) : fill] as const;
    }),
  );
  const decorationFills = decorations.map((rect) => decorationFill(item, rect));
  const gradients = [...fills.values(), ...decorationFills].filter((fill) => fill instanceof FillGradient);
  const colourStrips = useColourStrips(gradients.map(colourStripKey));
  const lent = new Map(gradients.map((gradient) => [gradient, withColourStrip(gradient, colourStrips)]));
  const pixiTextOf = (layer: PixiTextLayer) => {
    const { fill } = layer.style;
    const colours = fills.get(layer.key);
    if (colours instanceof FillGradient && !lent.get(colours)) return null;
    if (isSeeThroughGradient(fill)) {
      const strip = strips?.get(JSON.stringify(fill));
      // Keyed by the strip: Pixi's mask keeps the texture its sprite had when
      // the mask was set, so a new strip needs a new sprite and a new mask.
      return strip ? (
        <MaskedGradientText
          key={`${layer.key}:${strip.uid}`}
          layer={layer}
          gradient={fill}
          colours={colours as FillGradient}
          strip={strip}
        />
      ) : null;
    }
    return <PixiTextOf key={layer.key} layer={layer} style={layer.style} mask={null} />;
  };
  const outline = [
    ...shown.slice(0, under).map((layer) => pixiTextOf(outlineFade ? { ...layer, alpha: 1 } : layer)),
    vectorOutline,
    outlineStroke ? <TextDecorations key="outline-lines" rects={decorations} stroke={outlineStroke} /> : null,
  ];
  return (
    <>
      {shadow ? (
        <RichTextShadow
          input={shadow.input}
          alpha={shadow.alpha}
          fontsKey={fontsKey}
        />
      ) : null}
      {outlineFade ? <pixiContainer filters={outlineFade}>{outline}</pixiContainer> : outline}
      {shown.slice(under).map(pixiTextOf)}
      {decorationFills.every((fill) => !(fill instanceof FillGradient) || lent.get(fill)) ? (
        <TextDecorations rects={decorations} fills={decorationFills} />
      ) : null}
    </>
  );
}, (before, after) =>
  before.zoom === after.zoom &&
  before.devicePixelRatio === after.devicePixelRatio &&
  (before.item === after.item || textContentKey(before.item) === textContentKey(after.item)));
