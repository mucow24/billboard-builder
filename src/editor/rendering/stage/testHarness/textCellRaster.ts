/**
 * The proof kit's third command (`npm run proof:text-cells`, see
 * docs/proof-kit.md): one text item drawn by Pixi's text generator and by another
 * rasteriser, as two canvases on one texel grid, so that they can be compared
 * texel by texel.
 *
 * The other rasteriser is a plug-in: a function of type `TextCellRasteriser`
 * that a module exports as `rasteriseTextCell`, given to the command with
 * `--ours <module>`. The command builds that module into the page (see
 * `proofPlugIn`), so that it imports the page's own modules: Pixi, the font
 * registry, anything in `src/`. Without one, Pixi's generator stands in for it
 * (`pixiGeneratorRasteriser`), so the command compares the generator with
 * itself, which must show no difference.
 */
import { CanvasTextGenerator, type TextStyle } from 'pixi.js';

import type { TextCanvasItem } from '../../../document/documentTypes';

/** One Pixi text of a text item, as the stage made it. */
export interface PixiTextInput {
  text: string;
  style: TextStyle;
  /** Where the text is in the item, in px: its texture starts `style.padding` up and left of it. */
  x: number;
  y: number;
  alpha: number;
  resolution: number;
}

/**
 * An image the stage drew for a text item beside its Pixi texts before step
 * A7, as part of the text: the shadow of tagged text (the stage's
 * `richTextShadow`), a sprite under all of its fragments. Since A7 there is
 * none.
 */
export interface PixiImageInput {
  canvas: HTMLCanvasElement;
  /** Where the image's top left corner is in the item, in px. */
  x: number;
  y: number;
  alpha: number;
  /** Texels per px. */
  resolution: number;
}

/** What a rasteriser is given for one text item. */
export interface TextCellInput {
  /** The item as the stage draws it. */
  item: TextCanvasItem;
  /** What the stage asks for: max(1, settled zoom) times the device pixel ratio. */
  requestedResolution: number;
  /**
   * The item's Pixi texts, lowest first, as the stage built them (resolution
   * clamp included). Pixi's side of the comparison is drawn from these.
   */
  pixiTexts: readonly PixiTextInput[];
  /** The item's images that are drawn under its Pixi texts (see `PixiImageInput`), lowest first. */
  pixiImages: readonly PixiImageInput[];
}

/** A text item drawn into a canvas. */
export interface TextCellRaster {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  /** Where the canvas's top left corner is in the item, in px. */
  x: number;
  y: number;
  /** Texels per px. */
  resolution: number;
}

/** The plug-in point: draws one text item, or null where it draws nothing. */
export type TextCellRasteriser = (input: TextCellInput) => TextCellRaster | null | Promise<TextCellRaster | null>;

/** A value closer to a whole number than this is taken as one. */
const GRID_EPSILON = 1e-6;

function onGrid(value: number): boolean {
  return Math.abs(value - Math.round(value)) < GRID_EPSILON;
}

function canvasOfSize(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  return canvas;
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('proof kit: no 2D context');
  return context;
}

/**
 * Pixi's side: every Pixi text of the item drawn by Pixi's generator, as the
 * renderer would upload it, and laid one over the other where the stage
 * places them, each with its own alpha, over the item's images (the shadow
 * of tagged text). All of an item's texts and images share one resolution in
 * the stage; a cell where they do not is refused.
 */
export function pixiGeneratorRasteriser({ pixiTexts, pixiImages }: TextCellInput): TextCellRaster | null {
  if (pixiTexts.length === 0) return null;
  const resolution = pixiTexts[0].resolution;
  if ([...pixiTexts, ...pixiImages].some((text) => text.resolution !== resolution)) {
    throw new Error(
      `proof kit: the item's texts and images have different resolutions (${[...pixiTexts, ...pixiImages].map((t) => t.resolution).join(', ')})`,
    );
  }

  // The images go under the texts, as the stage draws them, on whole texels.
  const images = pixiImages.map((image) => ({
    canvas: image.canvas,
    left: Math.round(image.x * resolution),
    top: Math.round(image.y * resolution),
    alpha: image.alpha,
  }));
  const texts = pixiTexts.map((text) => {
    const { canvasAndContext, frame } = CanvasTextGenerator.getCanvasAndContext({
      text: text.text,
      style: text.style,
      resolution,
    });
    // The generator's canvas goes back to Pixi's pool: keep a copy of the part it drew.
    const copy = canvasOfSize(frame.width, frame.height);
    context2d(copy).drawImage(canvasAndContext.canvas as CanvasImageSource, 0, 0);
    CanvasTextGenerator.returnCanvasAndContext(canvasAndContext);
    const padding = text.style.padding;
    return {
      canvas: copy,
      left: Math.round((text.x - padding) * resolution),
      top: Math.round((text.y - padding) * resolution),
      alpha: text.alpha,
    };
  });

  const pieces = [...images, ...texts];
  const left = Math.min(...pieces.map((piece) => piece.left));
  const top = Math.min(...pieces.map((piece) => piece.top));
  const right = Math.max(...pieces.map((piece) => piece.left + piece.canvas.width));
  const bottom = Math.max(...pieces.map((piece) => piece.top + piece.canvas.height));
  const canvas = canvasOfSize(right - left, bottom - top);
  const context = context2d(canvas);
  for (const piece of pieces) {
    context.globalAlpha = piece.alpha;
    context.drawImage(piece.canvas, piece.left - left, piece.top - top);
  }
  return { canvas, x: left / resolution, y: top / resolution, resolution };
}

/** Two rasters of one item on one texel grid, as PNG data URLs, or why they cannot be. */
export interface TextCellPair {
  /** Texels of the area both PNGs cover, in the item's texel grid. */
  left: number;
  top: number;
  width: number;
  height: number;
  pixi: string | null;
  ours: string | null;
  /** Why the two cannot be laid on one grid; empty when they can. */
  problems: string[];
}

/**
 * Both rasters copied, texel for texel, into canvases that cover the area of
 * both: a texel of one is then the same texel of the other. Nothing is scaled.
 */
export function pairOnOneGrid(pixi: TextCellRaster | null, ours: TextCellRaster | null): TextCellPair {
  const problems: string[] = [];
  const rasters = [pixi, ours].filter((raster): raster is TextCellRaster => raster !== null);
  if (rasters.length === 0) return { left: 0, top: 0, width: 0, height: 0, pixi: null, ours: null, problems };
  const resolution = rasters[0].resolution;
  if (rasters.some((raster) => raster.resolution !== resolution)) {
    problems.push(`resolutions differ: Pixi ${pixi?.resolution}, ours ${ours?.resolution}`);
  }
  const placed = rasters.map((raster) => {
    const left = raster.x * resolution;
    const top = raster.y * resolution;
    if (!onGrid(left) || !onGrid(top)) {
      problems.push(`a canvas starts between texels: ${left}, ${top}`);
    }
    return { raster, left: Math.round(left), top: Math.round(top) };
  });
  if (problems.length > 0) return { left: 0, top: 0, width: 0, height: 0, pixi: null, ours: null, problems };

  const left = Math.min(...placed.map((p) => p.left));
  const top = Math.min(...placed.map((p) => p.top));
  const width = Math.max(...placed.map((p) => p.left + p.raster.canvas.width)) - left;
  const height = Math.max(...placed.map((p) => p.top + p.raster.canvas.height)) - top;
  const pngOf = (raster: TextCellRaster | null): string => {
    const canvas = canvasOfSize(width, height);
    const at = placed.find((p) => p.raster === raster);
    if (at) context2d(canvas).drawImage(at.raster.canvas, at.left - left, at.top - top);
    return canvas.toDataURL('image/png');
  };
  return { left, top, width, height, pixi: pngOf(pixi), ours: pngOf(ours), problems };
}
