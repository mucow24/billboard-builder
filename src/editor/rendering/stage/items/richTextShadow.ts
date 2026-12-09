/**
 * The drop shadow of a text layer with tags, as one image.
 *
 * Such a layer is drawn as one Pixi text per fragment (`pixiTextLayers`). A
 * shadow per fragment would be drawn over its neighbours' shadows wherever two
 * of them meet: where the outlines of two fragments overlap, and where two
 * blurred shadows run into each other. A see-through shadow is darker there.
 *
 * So the shadow is cast once, from all of the fragments together:
 *
 * 1. Every fragment is rasterised by Pixi's own text generator, opaque, with
 *    its outline and without a shadow: exactly the glyphs the layer shows.
 * 2. Those are copied into one canvas, the silhouette, each exactly where its
 *    text is placed: on whole texels at 100% and at whole zooms, between
 *    them, resampled, at other zooms, so that the shadow keeps its offset
 *    from its text (B100).
 * 3. The shadow of the silhouette is drawn into a second canvas with the
 *    2D canvas's own shadow, which is what Pixi casts a text's shadow with.
 *    It is drawn opaque; whoever shows it applies the shadow's opacity.
 *
 * The result is the shadow one text of that shape would cast: flat where
 * fragments overlap, and blurred across the gaps between them as a whole.
 */
import { CanvasTextGenerator, CanvasTextMetrics, Color, TextStyle } from 'pixi.js';
import type { TextStyleOptions } from 'pixi.js';

import { snapOffsetToTexels } from '../../../text/textBaseline';
import { shadowBlurReach } from '../../../text/textInkOverhang';
import { shadowCanvasRects } from '../../../text/textShadowCanvas';
import type { TexelRect } from '../../../text/textShadowCanvas';
import { strokedTextPlacement } from '../../../text/textStroke';
import { clampRasterResolution, getMaxTextureSize } from '../../../geometry/rasterCaps';
import { measureTextRasterPadding } from './textRasterPadding';

/** A fragment the shadow is cast from. */
export interface ShadowCaster {
  text: string;
  /**
   * The style the fragment is laid out with: its font, and its stroke where
   * the layer has an outline. No fill, no padding and no drop shadow.
   */
  style: TextStyleOptions;
  /** Where the fragment starts, in px of the item, before it is put on whole texels. */
  left: number;
  /** The top of the fragment's line box, in px of the item. */
  lineTop: number;
  /** How far the fragment is moved down from there onto the shared baseline, in px. */
  baselineShift: number;
}

/** Everything the shadow image depends on. Plain data: its JSON is its identity. */
export interface RichTextShadowInput {
  casters: ShadowCaster[];
  /**
   * The rectangles of the layer's underlines and strikethroughs, in px of the
   * item (see `textDecoration`). They cast the shadow too, outlined as the
   * fragments are.
   */
  rects: { x: number; y: number; width: number; height: number }[];
  /** The width of the layer's outline in px, 0 without one. */
  strokeWidth: number;
  /** The shadow as Pixi's text style has it. */
  shadow: { angle: number; distance: number; blur: number; color: string };
  /** The resolution the current zoom calls for, in texels per px. */
  requestedResolution: number;
  /** The grid the texts are placed on, in texels per px: that of 100% (B99, `useTextResolution`). */
  placementGrid: number;
}

export interface RichTextShadowImage {
  canvas: HTMLCanvasElement;
  /** Where the canvas goes, in px of the item. */
  x: number;
  y: number;
  /** Texels per px. */
  resolution: number;
}

/** The whole texels a rectangle at a place in texels, maybe between them, touches. */
function texelsCovering(left: number, top: number, width: number, height: number): TexelRect {
  const x = Math.floor(left);
  const y = Math.floor(top);
  return { left: x, top: y, width: Math.ceil(left + width) - x, height: Math.ceil(top + height) - y };
}

/** A paint that covers: what the silhouette is drawn with. */
const SOLID = '#000000';

/**
 * Draw the one shadow of `input`'s fragments. Null where there is nothing to
 * draw it with or from.
 */
export function rasteriseRichTextShadow(input: RichTextShadowInput): RichTextShadowImage | null {
  const { casters, shadow, requestedResolution, placementGrid } = input;
  if (typeof document === 'undefined' || casters.length === 0) return null;

  const strokeWidth = input.strokeWidth > 0 ? input.strokeWidth : 0;
  const halfStroke = strokeWidth / 2;
  const offsetX = Math.cos(shadow.angle) * shadow.distance;
  const offsetY = Math.sin(shadow.angle) * shadow.distance;
  const reach = shadowBlurReach(shadow.blur);

  const measured = casters.map((caster) => {
    const size = CanvasTextMetrics.measureText(caster.text || ' ', new TextStyle({ ...caster.style, padding: 0 }));
    return { caster, inkRoom: measureTextRasterPadding(caster.text, caster.style), size };
  });

  // One resolution for the whole image, clamped so that it stays under the
  // GPU's MAX_TEXTURE_SIZE (see `rasterCaps`): the px it covers are those of
  // every fragment's texture and of the shadow they cast. Rounding to blocks
  // of texels adds a little, which the clamp's own margin covers.
  const boxes = [
    ...measured.map(({ caster, inkRoom, size }) => {
      const left = caster.left - halfStroke - inkRoom;
      const top = caster.lineTop + caster.baselineShift - halfStroke - inkRoom;
      return {
        left,
        top,
        right: left + Math.ceil(Math.max(1, size.width)) + (inkRoom + halfStroke) * 2,
        bottom: top + Math.ceil(Math.max(1, size.height)) + (inkRoom + halfStroke) * 2,
      };
    }),
    ...input.rects.map((rect) => ({
      left: rect.x - halfStroke,
      top: rect.y - halfStroke,
      right: rect.x + rect.width + halfStroke,
      bottom: rect.y + rect.height + halfStroke,
    })),
  ];
  const span = (low: number[], high: number[], offset: number) =>
    Math.max(...high) - Math.min(...low) + Math.abs(offset) + reach * 2;
  const resolution = clampRasterResolution(
    requestedResolution,
    Math.max(
      span(boxes.map((box) => box.left), boxes.map((box) => box.right), offsetX),
      span(boxes.map((box) => box.top), boxes.map((box) => box.bottom), offsetY),
    ),
    getMaxTextureSize(),
  );

  // Texels are counted from the item's left edge and from the top of the first
  // line. Every fragment is placed as its texts are, on the grid of 100%
  // (B99), and drawn exactly there, between texels wherever the resolution is
  // not a whole multiple of that grid's or the line height not a whole number
  // of texels (B100).
  const originY = casters[0].lineTop;

  const pieces = measured.map(({ caster, inkRoom }) => {
    // Padding and position as the fragment's own stroke text has them (see
    // `strokedTextPlacement`): the glyphs land on the texels its fill is on.
    const placement = strokedTextPlacement(inkRoom, strokeWidth, resolution);
    const x = snapOffsetToTexels(caster.left, placementGrid) + placement.offset - placement.padding;
    const y =
      caster.lineTop +
      snapOffsetToTexels(caster.baselineShift, placementGrid) +
      placement.offset -
      placement.padding;
    const { canvasAndContext, frame } = CanvasTextGenerator.getCanvasAndContext({
      text: caster.text,
      style: new TextStyle({ ...caster.style, fill: SOLID, padding: placement.padding }),
      resolution,
    });
    // Where the piece goes, in texels of the image: a fraction of a texel off
    // the image's grid wherever the resolution is not a whole multiple of the
    // grid the texts are placed on. It is drawn there, not on the nearest
    // texel, so that the shadow keeps its offset from its text (B100).
    const at = { left: x * resolution, top: (y - originY) * resolution };
    const rect: TexelRect = texelsCovering(at.left, at.top, frame.width, frame.height);
    return { canvasAndContext, at, width: frame.width, height: frame.height, rect };
  });

  const release = () => {
    for (const piece of pieces) CanvasTextGenerator.returnCanvasAndContext(piece.canvasAndContext);
  };

  // The underlines and strikethroughs, in texels: not whole ones, and drawn
  // where they are. `lineTexels` are the whole texels each of them touches.
  const lines = input.rects.map((rect) => ({
    left: rect.x * resolution,
    top: (rect.y - originY) * resolution,
    width: rect.width * resolution,
    height: rect.height * resolution,
  }));
  const strokeTexels = halfStroke * resolution;
  const lineTexels = lines.map((line) =>
    texelsCovering(line.left - strokeTexels, line.top - strokeTexels, line.width + strokeTexels * 2, line.height + strokeTexels * 2),
  );

  const rects = shadowCanvasRects(
    [...pieces.map((piece) => piece.rect), ...lineTexels],
    offsetX * resolution,
    offsetY * resolution,
    reach * resolution,
  );
  if (!rects) {
    release();
    return null;
  }

  const silhouette = document.createElement('canvas');
  silhouette.width = rects.silhouette.width;
  silhouette.height = rects.silhouette.height;
  const canvas = document.createElement('canvas');
  canvas.width = rects.shadow.width;
  canvas.height = rects.shadow.height;
  const silhouetteContext = silhouette.getContext('2d');
  const context = canvas.getContext('2d');
  if (!silhouetteContext || !context) {
    release();
    return null;
  }

  for (const { canvasAndContext, at, width, height } of pieces) {
    silhouetteContext.drawImage(
      canvasAndContext.canvas as CanvasImageSource,
      0,
      0,
      width,
      height,
      at.left - rects.silhouette.left,
      at.top - rects.silhouette.top,
      width,
      height,
    );
  }
  release();

  silhouetteContext.fillStyle = SOLID;
  silhouetteContext.strokeStyle = SOLID;
  silhouetteContext.lineWidth = strokeTexels * 2;
  silhouetteContext.lineJoin = 'round';
  for (const line of lines) {
    const x = line.left - rects.silhouette.left;
    const y = line.top - rects.silhouette.top;
    silhouetteContext.fillRect(x, y, line.width, line.height);
    if (strokeTexels > 0) silhouetteContext.strokeRect(x, y, line.width, line.height);
  }

  // The silhouette is drawn past the left edge of the canvas and its shadow is
  // moved back by as much, so that only the shadow shows: how Pixi draws the
  // shadow of a text (`CanvasTextGenerator`), with the same blur and offset.
  // Shadow offsets and blur are in texels whatever the transform.
  const away = rects.shadow.width + rects.silhouette.width + 1;
  context.shadowColor = Color.shared.setValue(shadow.color).setAlpha(1).toRgbaString();
  context.shadowBlur = shadow.blur * resolution;
  context.shadowOffsetX = offsetX * resolution + away;
  context.shadowOffsetY = offsetY * resolution;
  context.drawImage(
    silhouette,
    rects.silhouette.left - rects.shadow.left - away,
    rects.silhouette.top - rects.shadow.top,
  );
  // Give the silhouette's memory back now, not when it is collected.
  silhouette.width = 0;
  silhouette.height = 0;

  return {
    canvas,
    x: rects.shadow.left / resolution,
    y: originY + rects.shadow.top / resolution,
    resolution,
  };
}
