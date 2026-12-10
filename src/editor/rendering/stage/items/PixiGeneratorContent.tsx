import { memo, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { CanvasSource, Sprite } from 'pixi.js';

import type { GeneratorCanvasItem } from '../../../document/documentTypes';
import { getGenerator } from '../../../generators';
import { requestFrame } from '../drawOnChange';
import { quantizeGeneratorPixelScale } from './svgRasterScale';
import { useCanvasTexture } from './useCanvasTexture';
import { lazyGeneratorAlphaMap, type LazyGeneratorAlphaMap } from './generatorAlphaMap';
import { useExportRaster } from './exportRasters';

/**
 * Draws a generator's pattern into `context` at `scale` canvas pixels per unit:
 * the screen's at its pixel scale, an export's at its resolution (B104).
 * Generators draw in logical units (canvas width by height); the transform
 * lifts that into physical pixels.
 */
function drawPattern(
  context: CanvasRenderingContext2D,
  spec: NonNullable<ReturnType<typeof getGenerator>>,
  params: GeneratorCanvasItem['generatorParams'],
  seed: number,
  width: number,
  height: number,
  scale: number,
) {
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, width, height);
  spec.draw(context, width, height, params, seed);
}

/** A generator's pattern, drawn over the whole canvas from its top left corner. */
export const PixiGeneratorContent = memo(function PixiGeneratorContent({
  item,
  canvasWidth,
  canvasHeight,
  zoom,
  alphaMapRef,
}: {
  item: GeneratorCanvasItem;
  canvasWidth: number;
  canvasHeight: number;
  /** The zoom the pattern is rasterised for (see `useSettledZoom`). */
  zoom: number;
  /** Where the alpha map of what was last drawn is kept, for the item's hit area (generatorShowsAt). */
  alphaMapRef: RefObject<LazyGeneratorAlphaMap | null>;
}) {
  const pixelScale = quantizeGeneratorPixelScale(zoom);
  // Drawn at a higher physical resolution so the bitmap stays sharp when the
  // editor zooms past 100%.
  const pixelWidth = Math.max(1, Math.round(canvasWidth * pixelScale));
  const pixelHeight = Math.max(1, Math.round(canvasHeight * pixelScale));
  const hasGenerator = Boolean(getGenerator(item.generatorParams.generatorType));

  // One canvas, and one texture, per pixel size: the pattern is drawn again
  // into the same canvas below.
  const texture = useCanvasTexture(() => {
    if (!hasGenerator) return null;
    const canvas = document.createElement('canvas');
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    return canvas;
  }, [hasGenerator, pixelWidth, pixelHeight]);

  // The pattern the alpha map is for. A drawing at another pixel scale (a zoom
  // that settled elsewhere) shows the same pattern, so it keeps a map already
  // read; one not read yet is read from the newest canvas.
  const mappedFor = useRef<{ params: unknown; seed: number; width: number; height: number } | null>(null);

  // Draws the pattern and has Pixi upload it again. In the commit that makes
  // a new texture this still sees the one just destroyed, and skips it; the
  // render the new texture sets draws into its canvas.
  useLayoutEffect(() => {
    if (!texture || texture.destroyed) return;
    const spec = getGenerator(item.generatorParams.generatorType);
    const context = ((texture.source as CanvasSource).resource as HTMLCanvasElement).getContext('2d');
    if (!spec || !context) return;
    drawPattern(context, spec, item.generatorParams, item.seed, canvasWidth, canvasHeight, pixelScale);
    const mapped = mappedFor.current;
    const samePattern =
      mapped?.params === item.generatorParams &&
      mapped.seed === item.seed &&
      mapped.width === canvasWidth &&
      mapped.height === canvasHeight;
    if (!samePattern || !alphaMapRef.current?.read) {
      // Read when a hit test first asks (lazyGeneratorAlphaMap), not here.
      alphaMapRef.current = lazyGeneratorAlphaMap(context.canvas, canvasWidth, canvasHeight);
      mappedFor.current = { params: item.generatorParams, seed: item.seed, width: canvasWidth, height: canvasHeight };
    }
    texture.source.update();
    // Pixi uploads the canvas again with the next frame, and records nothing
    // that would draw one: the sprite has the texture it had.
    requestFrame();
  }, [texture, item.generatorParams, item.seed, canvasWidth, canvasHeight, pixelScale, alphaMapRef]);

  // An export draws the pattern again at its own resolution (B104), unless
  // the screen's already is drawn at it.
  const [sprite, setSprite] = useState<Sprite | null>(null);
  useExportRaster(sprite, (resolution) => {
    const spec = getGenerator(item.generatorParams.generatorType);
    if (!spec || resolution === pixelScale) return null;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(canvasWidth * resolution));
    canvas.height = Math.max(1, Math.round(canvasHeight * resolution));
    const context = canvas.getContext('2d');
    if (!context) return null;
    drawPattern(context, spec, item.generatorParams, item.seed, canvasWidth, canvasHeight, resolution);
    return canvas;
  });

  if (!texture) return null;

  // Keyed by texture: a sprite that outlives its texture would keep the scale
  // it derived from the old one for a frame.
  return (
    <pixiSprite
      key={texture.uid}
      ref={setSprite}
      texture={texture}
      width={canvasWidth}
      height={canvasHeight}
      eventMode="none"
    />
  );
});
