/**
 * Where a text's canvas lies and how large it is, at the resolution a raster
 * is drawn at (`textRasterGeometry`), and where each glyph run's texture and
 * pens are on it (`textRunFrame`, `textLinePen`). `rasteriseText` draws on
 * exactly this geometry.
 *
 * The canvas is put on the texel grid of the first run's texture (for plain
 * text, its fill), so that glyphs land on the same fractions of a texel as
 * they did before the switch (step 0.11). It grows from there in whole blocks
 * of 16 texels, up and left as far as the ink (an outline, a shadow, ink past
 * the texture) needs and right and down as far as the ink or the texture
 * reaches. Turning on an outline or a shadow then never regroups the
 * mip texels under the glyphs.
 */
import { outlineBox } from './contourOutline';
import { snapOffsetToTexels } from './textBaseline';
import { shadowBlurReach, snapPaddingToTexels } from './textInkOverhang';
import { strokedTextPlacement } from './textStroke';
import type {
  TextRasterBox,
  TextRasterContent,
  TextRasterGeometry,
  TextRasterGlyphRun,
  TextRasterLine,
  TextRasterSettings,
} from './textRasterTypes';

/**
 * The most texels one text canvas may have (decision 11): 4096 x 4096 =
 * 16,777,216. Step 0.12 measured a canvas of 17 M texels at 46 to 49 ms with
 * the four canvases of the contour route's peak alive, on the integrated GPU.
 */
export const TEXT_RASTER_MAX_TEXELS = 4096 * 4096;

/** Canvas sides and growth are whole blocks of this many texels (the mip blocks of `snapPaddingToTexels`). */
const BLOCK = 16;

/** The margin kept under the GPU's largest texture side (`clampRasterResolution`). */
const SIDE_MARGIN = 256;

/**
 * Texels kept clear past the ink on each side: one for the snaps that move a
 * run by under half a texel (baseline shift, a fragment's left, a fragment's
 * texture rounded onto the canvas's grid), one always transparent.
 */
const EDGE_TEXELS = 2;

/**
 * Texels a side can have beyond its extent in px times the resolution: two
 * partial blocks (under 32), the padding of the run's texture rounded to blocks
 * (under 16 a side, 32 in all), its size rounded up twice (under one px and
 * one texel), and the edge texels on both sides. The cap solve below counts
 * this many, so that no canvas passes either cap.
 */
const SLACK_TEXELS = 100;

/**
 * Where a run's texture starts, in px of the item, and the padding and half
 * stroke its pens are placed with; `shift` is how far the texture was moved down
 * from the run's top, the baseline shift in whole texels.
 */
export interface TextRunFrame {
  x: number;
  y: number;
  padding: number;
  halfStroke: number;
  shift: number;
}

/**
 * The texture of `run` at `resolution`: of its fill, or with `strokeWidth`
 * given, of its outline. The text is placed at its left (a fragment's put on
 * whole texels) and its top moved down by the baseline shift in whole texels,
 * its padding whole blocks of texels, and an outline's
 * text moved back by half the outline with a padding that makes up for it
 * (`strokedTextPlacement`).
 */
export function textRunFrame(run: TextRasterGlyphRun, resolution: number, strokeWidth: number | null): TextRunFrame {
  const left = run.snapLeft ? snapOffsetToTexels(run.left, resolution) : run.left;
  const shift = snapOffsetToTexels(run.baselineShift, resolution);
  const top = run.top + shift;
  if (strokeWidth === null) {
    const padding = snapPaddingToTexels(run.room, resolution);
    return { x: left - padding, y: top - padding, padding, halfStroke: 0, shift };
  }
  const placement = strokedTextPlacement(run.strokeRoom ?? 0, strokeWidth, resolution);
  const x = left + placement.offset;
  const y = top + placement.offset;
  return { x: x - placement.padding, y: y - placement.padding, padding: placement.padding, halfStroke: strokeWidth / 2, shift };
}

/**
 * The pen of `line` in px of its run's texture (`frame`): across, worked out
 * in a fixed order of operations, so that it is the same number to the last bit
 * as the pens step 0.11 recorded; down, on the layout's baseline, the texture's
 * whole-texel shift taken back off.
 */
export function textLinePen(run: TextRasterGlyphRun, line: TextRasterLine, frame: TextRunFrame): { x: number; y: number } {
  let x = frame.halfStroke;
  x += line.offset;
  const y = frame.halfStroke + line.index * run.lineHeight + (run.baseline - frame.shift);
  return { x: x + frame.padding, y: y + frame.padding };
}

/** `ink` together with its shadow: moved by the offset and grown by the blur's reach. */
function withShadow(ink: TextRasterBox, shadow: TextRasterContent['shadow']): TextRasterBox {
  if (!shadow) return ink;
  const reach = shadowBlurReach(shadow.blur);
  const left = Math.min(ink.x, ink.x + shadow.offsetX - reach);
  const top = Math.min(ink.y, ink.y + shadow.offsetY - reach);
  const right = Math.max(ink.x + ink.width, ink.x + ink.width + shadow.offsetX + reach);
  const bottom = Math.max(ink.y + ink.height, ink.y + ink.height + shadow.offsetY + reach);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The extent, in px, the canvas covers at any resolution, give or take `SLACK_TEXELS`. */
function extentPx(content: TextRasterContent, inkBounds: TextRasterBox): { width: number; height: number } {
  const run = content.runs[0];
  let left = Math.min(inkBounds.x, run.left - run.room);
  let top = Math.min(inkBounds.y, run.top + run.baselineShift - run.room);
  let right = inkBounds.x + inkBounds.width;
  let bottom = inkBounds.y + inkBounds.height;
  if (content.texture) {
    right = Math.max(right, run.left + content.texture.width + run.room + 1);
    bottom = Math.max(bottom, run.top + run.baselineShift + content.texture.height + run.room + 1);
  }
  left = Math.min(left, right);
  top = Math.min(top, bottom);
  return { width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}

/** A box in texels. */
interface TexelBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * The ink the canvas must hold, in texels from where the first run's texture
 * starts, with a texel to spare on every side: each run's glyphs where they
 * are drawn (`textRunFrame`, as `rasteriseText` puts them), the decorations,
 * the contour outline, and the shadow of all of these.
 */
function inkTexels(content: TextRasterContent, resolution: number, anchorX: number, anchorY: number): TexelBox[] {
  const boxes: TexelBox[] = [];
  const itemBox = (left: number, top: number, right: number, bottom: number): TexelBox => ({
    left: Math.floor(left * resolution - anchorX) - 1,
    top: Math.floor(top * resolution - anchorY) - 1,
    right: Math.ceil(right * resolution - anchorX) + 1,
    bottom: Math.ceil(bottom * resolution - anchorY) + 1,
  });
  for (const run of content.runs) {
    if (!run.ink) continue;
    const frame = textRunFrame(run, resolution, null);
    const left = Math.round(frame.x * resolution - anchorX);
    const top = Math.round(frame.y * resolution - anchorY);
    const ink = run.ink;
    // The texture moved by the shift in whole texels; the pens take the rest
    // back off (decision 10), so the glyphs are drawn this much off it.
    const inkY = ink.y + (run.baselineShift - frame.shift);
    boxes.push({
      left: left + Math.floor((frame.padding + ink.x) * resolution) - 1,
      top: top + Math.floor((frame.padding + inkY) * resolution) - 1,
      right: left + Math.ceil((frame.padding + ink.x + ink.width) * resolution) + 1,
      bottom: top + Math.ceil((frame.padding + inkY + ink.height) * resolution) + 1,
    });
  }
  const halfStroke = (content.stroke?.width ?? 0) / 2;
  for (const rect of content.decorations) {
    boxes.push(itemBox(rect.x - halfStroke, rect.y - halfStroke, rect.x + rect.width + halfStroke, rect.y + rect.height + halfStroke));
  }
  if (content.stroke?.outline.kind === 'contours') {
    for (const shape of content.stroke.outline.shapes) {
      const box = outlineBox(shape, content.stroke.width);
      boxes.push(itemBox(box.left, box.top, box.right, box.bottom));
    }
  }
  const { shadow } = content;
  if (!shadow) return boxes;
  const reach = shadowBlurReach(shadow.blur) * resolution;
  const dx = shadow.offsetX * resolution;
  const dy = shadow.offsetY * resolution;
  const cast = boxes.map((box) => ({
    left: Math.floor(box.left + dx - reach),
    top: Math.floor(box.top + dy - reach),
    right: Math.ceil(box.right + dx + reach),
    bottom: Math.ceil(box.bottom + dy + reach),
  }));
  return boxes.concat(cast);
}

/** The canvas at `resolution`. */
function geometryAt(
  content: TextRasterContent,
  inkBounds: TextRasterBox,
  resolution: number,
  capped: TextRasterGeometry['capped'],
): TextRasterGeometry {
  const run = content.runs[0];
  const frame = textRunFrame(run, resolution, null);
  // Texels from where the first run's texture starts.
  const anchorX = frame.x * resolution;
  const anchorY = frame.y * resolution;
  const ink = inkTexels(content, resolution, anchorX, anchorY);

  // Up and left only as far as the ink needs, in whole blocks: text whose ink
  // fits its texture starts exactly where that texture does.
  const inkLeft = Math.min(0, ...ink.map((box) => box.left));
  const inkTop = Math.min(0, ...ink.map((box) => box.top));
  const anchor = { x: Math.max(0, Math.ceil(-inkLeft / BLOCK) * BLOCK), y: Math.max(0, Math.ceil(-inkTop / BLOCK) * BLOCK) };

  // Right and down as far as the ink with its margin, and the texture.
  let right = Math.max(
    (inkBounds.x + inkBounds.width) * resolution - anchorX + EDGE_TEXELS,
    ...ink.map((box) => box.right),
  );
  let bottom = Math.max(
    (inkBounds.y + inkBounds.height) * resolution - anchorY + EDGE_TEXELS,
    ...ink.map((box) => box.bottom),
  );

  let textureQuad: TextRasterGeometry['textureQuad'] = null;
  if (content.texture) {
    // The texture's size in texels: its padded size rounded up to px, then to texels.
    const width = Math.ceil(Math.ceil(Math.max(1, content.texture.width) + frame.padding * 2) * resolution);
    const height = Math.ceil(Math.ceil(Math.max(1, content.texture.height) + frame.padding * 2) * resolution);
    textureQuad = { x: anchor.x, y: anchor.y, width, height };
    right = Math.max(right, width);
    bottom = Math.max(bottom, height);
  }

  return {
    width: Math.max(1, Math.ceil((right + anchor.x) / BLOCK - 1e-9)) * BLOCK,
    height: Math.max(1, Math.ceil((bottom + anchor.y) / BLOCK - 1e-9)) * BLOCK,
    origin: { x: (anchorX - anchor.x) / resolution, y: (anchorY - anchor.y) / resolution },
    resolution,
    capped,
    anchor,
    inkBounds,
    textureQuad,
  };
}

/** Whether `geometry` passes a cap. */
function overCap(geometry: TextRasterGeometry, maxSideTexels: number, maxTexels: number): boolean {
  return (
    geometry.width > maxSideTexels || geometry.height > maxSideTexels || geometry.width * geometry.height > maxTexels
  );
}

/**
 * The canvas `content` is drawn on with `raster`, or null where there is
 * nothing to draw.
 *
 * The resolution is the request, or less where a cap binds: the longest side
 * stays `SIDE_MARGIN` under the GPU's largest texture, and the area at most
 * `raster.maxTexels`. One resolution covers the whole canvas: past a cap, all
 * of it goes soft, never part of it. With `E` the extent in px and `K` the
 * slack in texels, a side is at most `E r + K`, so the caps hold at
 *
 * - the side cap's resolution `(maxSide - SIDE_MARGIN - K) / max(W, H)`, and
 * - the area cap's, the positive root of `(W r + K)(H r + K) = maxTexels`.
 *
 * Should rounding still pass a cap, the resolution is lowered by 2% until it
 * does not.
 */
export function textRasterGeometry(content: TextRasterContent, raster: TextRasterSettings): TextRasterGeometry | null {
  if (!content.ink || content.runs.length === 0) return null;
  const inkBounds = withShadow(content.ink, content.shadow);
  const { width: w, height: h } = extentPx(content, inkBounds);
  const maxSideTexels = raster.maxSide - SIDE_MARGIN;
  const k = SLACK_TEXELS;

  const sideResolution = (maxSideTexels - k) / Math.max(w, h);
  // w h r^2 + k (w + h) r + k^2 - maxTexels = 0.
  const b = k * (w + h);
  const c = k * k - raster.maxTexels;
  const areaResolution = (-b + Math.sqrt(b * b - 4 * w * h * c)) / (2 * w * h);
  let resolution = Math.min(raster.requestedResolution, sideResolution, areaResolution);
  if (!(resolution > 0) || !Number.isFinite(resolution)) {
    throw new Error(`No resolution fits text of ${w} by ${h} px under the caps (${raster.maxSide}, ${raster.maxTexels}).`);
  }
  let capped: TextRasterGeometry['capped'] =
    resolution === raster.requestedResolution ? null : resolution === sideResolution ? 'side' : 'area';

  let geometry = geometryAt(content, inkBounds, resolution, capped);
  while (overCap(geometry, maxSideTexels, raster.maxTexels)) {
    resolution *= 0.98;
    capped ??= geometry.width * geometry.height > raster.maxTexels ? 'area' : 'side';
    geometry = geometryAt(content, inkBounds, resolution, capped);
  }
  return geometry;
}
