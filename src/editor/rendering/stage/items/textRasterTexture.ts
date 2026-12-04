/**
 * A text item's raster as a Pixi texture: its content (`textRasterContent`),
 * drawn by the text rasteriser (`rasteriseText`) into a canvas of its own and
 * wrapped in one texture (`drawTextRaster`). `PixiTextSprite` shows it. See
 * `docs/design/a6-rasteriser-types.md`, "How A7's sprite consumes it".
 */
import { CanvasSource, Texture } from 'pixi.js';

import type { TextCanvasItem } from '../../../document/documentTypes';
import { getMaxTextureSize } from '../../../geometry/rasterCaps';
import { getRenderBox } from '../../../geometry/renderBox';
import { canvasTextMeasure } from '../../../text/canvasTextMeasurer';
import { layoutText } from '../../../text/layoutText';
import { rasteriseText } from '../../../text/textRaster';
import { TEXT_RASTER_MAX_TEXELS, textRasterGeometry } from '../../../text/textRasterGeometry';
import { textRasterInput } from '../../../text/textRasterInput';
import { registerRasteriserCanvas } from '../testHarness/rendererStats';
import type {
  TextRasterContent,
  TextRasterContext,
  TextRasterEnv,
  TextRasterGeometry,
  TextRasterOutline,
  TextRasterSettings,
} from '../../../text/textRasterTypes';
import { peekFontOutlines, textOutlineShapes, wantsVectorOutline } from '../../../text/vectorTextOutline';

const BROWSER_OUTLINE: TextRasterOutline = { kind: 'browser' };

/**
 * Where the glyph part of `item`'s outline comes from: its glyphs' contours
 * where it wants them (`wantsVectorOutline`) and they have been read, the
 * browser's stroke otherwise.
 */
function rasterOutline(item: TextCanvasItem): TextRasterOutline {
  if (!wantsVectorOutline(item)) return BROWSER_OUTLINE;
  const fonts = peekFontOutlines(item);
  const shapes = fonts ? textOutlineShapes(item, fonts) : null;
  if (!shapes || shapes.length === 0) return BROWSER_OUTLINE;
  const [first, ...rest] = shapes;
  return { kind: 'contours', shapes: [first, ...rest] };
}

/** What `item` draws, as its fonts and their contours are now: laid out once, at no resolution. */
export function textRasterContent(item: TextCanvasItem): TextRasterContent {
  const measure = canvasTextMeasure();
  return textRasterInput(item, layoutText(item, getRenderBox(item), measure), measure, rasterOutline(item));
}

/** The settings a text is drawn at for `requestedResolution`: the GPU's largest side and the area cap. */
export function textRasterSettings(requestedResolution: number): TextRasterSettings {
  return { requestedResolution, maxSide: getMaxTextureSize(), maxTexels: TEXT_RASTER_MAX_TEXELS };
}

/**
 * Every canvas the text rasteriser draws on, the texture's and its working
 * canvases, is made here, at `width` by `height` texels.
 */
function createTextRasterCanvas(width: number, height: number): { canvas: HTMLCanvasElement; context: TextRasterContext } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  // Counted apart by the stats tracker's peak: Pixi's pool does not lend it.
  registerRasteriserCanvas(canvas);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A text raster has no 2D context.');
  return { canvas, context };
}

const TEXT_RASTER_ENV: TextRasterEnv = {
  scratch: (width, height) => createTextRasterCanvas(width, height).context,
  path: (d) => new Path2D(d),
};

export interface TextRaster {
  /** The whole canvas, one texel to one unit of the texture: the sprite is scaled by `1 / geometry.resolution`. */
  texture: Texture;
  canvas: HTMLCanvasElement;
  geometry: TextRasterGeometry;
}

/**
 * `content` drawn at `raster` into a canvas of its own, as one texture, or
 * null where there is nothing to draw.
 *
 * The canvas is made at its final size and its source before anything is
 * drawn: a source given a resolution may give the canvas a size of its own,
 * which would wipe a drawn bitmap. The source has resolution 1, so it never
 * does; the sprite carries the resolution as its scale.
 */
export function drawTextRaster(content: TextRasterContent, raster: TextRasterSettings): TextRaster | null {
  // Cheap, and the canvas is made at exactly this size.
  const planned = textRasterGeometry(content, raster);
  if (!planned) return null;
  const { canvas, context } = createTextRasterCanvas(planned.width, planned.height);
  const source = new CanvasSource({ resource: canvas, resolution: 1 });
  const geometry = rasteriseText(content, raster, context, TEXT_RASTER_ENV);
  if (!geometry) {
    source.destroy();
    freeCanvas(canvas);
    return null;
  }
  source.update();
  return { texture: new Texture({ source }), canvas, geometry };
}

/** Give a canvas's memory back now, not when it is collected. */
function freeCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** Destroy `raster`'s texture and give its canvas's memory back. */
export function freeTextRaster(raster: TextRaster): void {
  raster.texture.destroy(true);
  freeCanvas(raster.canvas);
}
