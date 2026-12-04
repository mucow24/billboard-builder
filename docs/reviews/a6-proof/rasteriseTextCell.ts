/**
 * Step A6's proof plug-in for `npm run proof:text-cells -- --ours <this file>`
 * (see `docs/reviews/a6-proof.md` and `docs/proof-kit.md`). Reference code for
 * the proof runs only: nothing in the app imports it.
 *
 * The run builds it into the page under test (`proofPlugIn` in
 * `vite.config.ts`), so the modules it imports are the page's own, the font
 * registry in the state the page left it.
 *
 * It draws one text item of the text matrix with `rasteriseTextLayers`, and
 * only what Pixi's side of the comparison has: its Pixi texts and the sprite
 * of tagged text's shadow. Underlines and strikethroughs (Pixi Graphics) and
 * the outline drawn from contours (a sprite of its own) are left out; the unit
 * tests cover them. It rasterises at the resolution Pixi's texts have, so that
 * both are on one texel grid.
 */
import type { TextCellInput, TextCellRaster } from '../../../src/editor/rendering/stage/textCellRaster';
import { peekFontOutlines, textOutlineShapes, wantsVectorOutline } from '../../../src/editor/rendering/stage/vectorTextOutline';
import { getMaxTextureSize } from '../../../src/editor/geometry/rasterCaps';
import { getRenderBox } from '../../../src/editor/geometry/renderBox';
import { canvasTextMeasure } from '../../../src/editor/text/canvasTextMeasurer';
import { layoutText } from '../../../src/editor/text/layoutText';
import { rasteriseTextLayers } from '../../../src/editor/text/textRaster';
import { TEXT_RASTER_MAX_TEXELS } from '../../../src/editor/text/textRasterGeometry';
import { textRasterInput } from '../../../src/editor/text/textRasterInput';
import type { TextRasterContext, TextRasterOutline } from '../../../src/editor/text/textRasterTypes';

function context2d(canvas: HTMLCanvasElement): TextRasterContext {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('a6 proof: no 2D context');
  return context;
}

export function rasteriseTextCell({ item, pixiTexts }: TextCellInput): TextCellRaster | null {
  if (pixiTexts.length === 0) return null;
  const resolution = pixiTexts[0].resolution;

  const measure = canvasTextMeasure();
  const layout = layoutText(item, getRenderBox(item), measure);
  let outline: TextRasterOutline = { kind: 'browser' };
  if (wantsVectorOutline(item)) {
    const fonts = peekFontOutlines(item);
    const shapes = fonts ? textOutlineShapes(item, fonts) : null;
    if (shapes && shapes.length > 0) outline = { kind: 'contours', shapes: [shapes[0], ...shapes.slice(1)] };
  }
  const content = { ...textRasterInput(item, layout, measure, outline), decorations: [] };
  const layers = { shadow: true, stroke: outline.kind === 'browser', fill: true };

  const canvas = document.createElement('canvas');
  const env = {
    scratch(width: number, height: number) {
      const scratch = document.createElement('canvas');
      scratch.width = width;
      scratch.height = height;
      return context2d(scratch);
    },
    path: (d: string) => new Path2D(d),
  };
  const raster = { requestedResolution: resolution, maxSide: getMaxTextureSize(), maxTexels: TEXT_RASTER_MAX_TEXELS };
  const geometry = rasteriseTextLayers(content, raster, context2d(canvas), env, layers);
  if (!geometry) return null;
  return {
    canvas,
    // On the texel grid the proof kit pairs on (it rounds Pixi's origin the same way).
    x: Math.round(geometry.origin.x * geometry.resolution) / geometry.resolution,
    y: Math.round(geometry.origin.y * geometry.resolution) / geometry.resolution,
    resolution: geometry.resolution,
  };
}
