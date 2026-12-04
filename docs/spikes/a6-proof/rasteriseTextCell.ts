/**
 * Step A6's proof plug-in for `npm run proof:text-cells -- --ours <this file>`
 * (see `docs/spikes/a6-proof.md`). Reference code for the proof run only:
 * nothing imports it.
 *
 * It draws one text item of the text matrix with `rasteriseTextLayers`, given
 * the page's own modules (`window.__BB_PROOF_A6__`, which the proof run's
 * scratch hook in `exportCapture` sets). A bundled plug-in has its own copy of
 * whatever it imports, and a copy of the font registry would be empty: fonts
 * drawn in a heavier weight's family would get another declaration.
 *
 * It draws what Pixi's side of the comparison has, Pixi's `Text` objects:
 * no underline or strikethrough (Pixi Graphics), no shadow of tagged text and
 * no outline from the glyphs' contours (sprites). Those are left out of the
 * comparison and counted by the unit tests.
 *
 * It rasterises at the resolution Pixi's texts have (clamped where today's
 * clamp binds), so that both are on one texel grid, and reports on
 * `window.__BB_PROOF_A6_LAST__` what the cap gives at the resolution the stage
 * asks for, and the rectangles of Pixi's textures.
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- the page's modules, typed where the proof run's hook sets them. */

interface PixiTextLike {
  text: string;
  style: { padding: number };
  x: number;
  y: number;
  resolution: number;
}

interface CellInput {
  item: any;
  requestedResolution: number;
  pixiTexts: readonly PixiTextLike[];
}

declare global {
  interface Window {
    __BB_PROOF_A6__?: Record<string, any>;
    __BB_PROOF_A6_LAST__?: unknown;
    __BB_PROOF_PIXI__?: { CanvasTextGenerator: any };
  }
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('a6 proof: no 2D context');
  return context;
}

export function rasteriseTextCell({ item, requestedResolution, pixiTexts }: CellInput) {
  const a6 = window.__BB_PROOF_A6__;
  if (!a6) throw new Error('a6 proof: window.__BB_PROOF_A6__ is not set (the proof run hook in exportCapture)');
  window.__BB_PROOF_A6_LAST__ = null;
  if (pixiTexts.length === 0) return null;
  const resolution = pixiTexts[0].resolution;

  const measure = a6.canvasTextMeasure();
  const layout = a6.layoutText(item, a6.getRenderBox(item), measure);
  let shapes: unknown[] | null = null;
  if (a6.wantsVectorOutline(item)) {
    const fonts = a6.peekFontOutlines(item);
    shapes = fonts ? a6.textOutlineShapes(item, fonts) : null;
  }
  const outline = shapes && shapes.length > 0 ? { kind: 'contours', shapes } : { kind: 'browser' };
  const full = a6.textRasterInput(item, layout, measure, outline);
  const content = { ...full, decorations: [] };
  const layers = { shadow: layout.rule === 'plain', stroke: outline.kind === 'browser', fill: true };

  const maxSide = a6.getMaxTextureSize();
  const maxTexels = a6.TEXT_RASTER_MAX_TEXELS;
  const atStage = a6.textRasterGeometry(full, { requestedResolution, maxSide, maxTexels });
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
  const geometry = a6.rasteriseTextLayers(content, { requestedResolution: resolution, maxSide, maxTexels }, context2d(canvas), env, layers);

  // Pixi's textures, in texels of the item.
  const generator = window.__BB_PROOF_PIXI__?.CanvasTextGenerator;
  const pixiRects = pixiTexts.map((text) => {
    const { canvasAndContext, frame } = generator.getCanvasAndContext({ text: text.text, style: text.style, resolution });
    generator.returnCanvasAndContext(canvasAndContext);
    return {
      left: Math.round((text.x - text.style.padding) * resolution),
      top: Math.round((text.y - text.style.padding) * resolution),
      width: frame.width,
      height: frame.height,
    };
  });

  window.__BB_PROOF_A6_LAST__ = {
    rule: layout.rule,
    outline: outline.kind,
    layers,
    decorationsLeftOut: full.decorations.length,
    pixiResolution: resolution,
    requestedResolution,
    atStage: atStage && {
      resolution: atStage.resolution,
      capped: atStage.capped,
      width: atStage.width,
      height: atStage.height,
    },
    ours: geometry && {
      resolution: geometry.resolution,
      capped: geometry.capped,
      width: geometry.width,
      height: geometry.height,
      left: Math.round(geometry.origin.x * geometry.resolution),
      top: Math.round(geometry.origin.y * geometry.resolution),
      anchor: geometry.anchor,
      todayQuad: geometry.todayQuad,
    },
    pixiRects,
  };
  if (!geometry) return null;
  return {
    canvas,
    // On the texel grid the proof kit pairs on (it rounds Pixi's origin the same way).
    x: Math.round(geometry.origin.x * geometry.resolution) / geometry.resolution,
    y: Math.round(geometry.origin.y * geometry.resolution) / geometry.resolution,
    resolution: geometry.resolution,
  };
}
