import type { GeneratorCanvasItem } from '../../document/documentTypes';
import { getGenerator, type GeneratorParams } from '../../generators';
import type { NodeRasterizer } from './svgExportTypes';

interface GeneratorSpecLike {
  draw(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    params: GeneratorParams,
    seed: number,
  ): void;
}

interface RasterizerDeps {
  /** Canvas factory — injected so tests can supply a fake (jsdom has no real 2D context). */
  createCanvas?: () => HTMLCanvasElement;
  /** Generator lookup — defaults to the real registry. */
  getGeneratorSpec?: (type: string) => GeneratorSpecLike | undefined;
  /** Supersample factor so embedded bitmaps stay sharp when the SVG is scaled up. */
  pixelRatio?: number;
}

/**
 * The most pixels a canvas may have in Chromium (16384 squared): a canvas past
 * it gives no picture (`toDataURL` answers "data:,"). At the export's 2x a
 * canvas of about 8,200 px square passes it.
 */
const MAX_RASTER_AREA = 16_384 * 16_384;

/** The scale a generator of this size is drawn at: `pixelRatio`, less where the raster would pass the limit (B87). */
export function generatorRasterScale(width: number, height: number, pixelRatio: number): number {
  return Math.min(pixelRatio, Math.sqrt(MAX_RASTER_AREA / Math.max(1, width * height)));
}

/**
 * Rasterize a generator by replaying the SAME pure `draw(ctx, …)` the editor uses
 * (so the embedded bitmap matches what's on screen), then exporting a PNG data URL.
 * Mirrors the canvas's physical-pixel scaling (`PixiGeneratorContent`),
 * at a lower scale on a canvas too large for it. An empty string says the
 * picture could not be drawn: the export refuses it then, with the reason.
 */
export function createGeneratorRasterizer(deps: RasterizerDeps = {}): NodeRasterizer {
  const createCanvas = deps.createCanvas ?? (() => document.createElement('canvas'));
  const getGeneratorSpec = deps.getGeneratorSpec ?? getGenerator;
  const pixelRatio = deps.pixelRatio ?? 2;

  return {
    rasterizeGenerator(item: GeneratorCanvasItem, canvasWidth: number, canvasHeight: number): string {
      const spec = getGeneratorSpec(item.generatorParams.generatorType);
      if (!spec) return '';

      const scale = generatorRasterScale(canvasWidth, canvasHeight, pixelRatio);
      const canvas = createCanvas();
      canvas.width = Math.max(1, Math.floor(canvasWidth * scale));
      canvas.height = Math.max(1, Math.floor(canvasHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';

      // Draw in logical units; the transform lifts into physical pixels.
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, canvasWidth, canvasHeight);
      spec.draw(ctx, canvasWidth, canvasHeight, item.generatorParams, item.seed);

      const dataUrl = canvas.toDataURL('image/png');
      // What a browser gives for a canvas it could not make.
      return dataUrl === 'data:,' ? '' : dataUrl;
    },
  };
}
