import { memo, useLayoutEffect, useRef, type RefObject } from 'react';
import type { CanvasSource } from 'pixi.js';

import type { GeneratorCanvasItem } from '../../../document/documentTypes';
import { getGenerator } from '../../../generators';
import { requestFrame } from '../drawOnChange';
import { quantizeGeneratorPixelScale } from './svgRasterScale';
import { useCanvasTexture } from './useCanvasTexture';
import type { GeneratorAlphaMap } from '../../interaction/generatorHitMap';
import { readGeneratorAlphaMap } from './generatorAlphaMap';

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
  alphaMapRef: RefObject<GeneratorAlphaMap | null>;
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

  // What the alpha map was read from: a drawing at another pixel scale (a zoom
  // that settled elsewhere) shows the same pattern, and reading the map from a
  // larger canvas costs more (about 3, 15 and 73 ms at 2048 x 1024 drawn at
  // 1, 2 and 4 times, on a 4-core cloud machine's software canvas).
  const mappedFor = useRef<readonly unknown[] | null>(null);

  // Draws the pattern and has Pixi upload it again. In the commit that makes
  // a new texture this still sees the one just destroyed, and skips it; the
  // render the new texture sets draws into its canvas.
  useLayoutEffect(() => {
    if (!texture || texture.destroyed) return;
    const spec = getGenerator(item.generatorParams.generatorType);
    const context = ((texture.source as CanvasSource).resource as HTMLCanvasElement).getContext('2d');
    if (!spec || !context) return;
    // Generators draw in logical units (canvas width by height); the
    // transform lifts that into physical pixels.
    context.setTransform(pixelScale, 0, 0, pixelScale, 0, 0);
    context.clearRect(0, 0, canvasWidth, canvasHeight);
    spec.draw(context, canvasWidth, canvasHeight, item.generatorParams, item.seed);
    const drawn = [item.generatorParams, item.seed, canvasWidth, canvasHeight];
    if (!mappedFor.current || drawn.some((value, index) => value !== mappedFor.current?.[index])) {
      alphaMapRef.current = readGeneratorAlphaMap(context.canvas, canvasWidth, canvasHeight);
      mappedFor.current = drawn;
    }
    texture.source.update();
    // Pixi uploads the canvas again with the next frame, and records nothing
    // that would draw one: the sprite has the texture it had.
    requestFrame();
  }, [texture, item.generatorParams, item.seed, canvasWidth, canvasHeight, pixelScale, alphaMapRef]);

  if (!texture) return null;

  // Keyed by texture: a sprite that outlives its texture would keep the scale
  // it derived from the old one for a frame.
  return <pixiSprite key={texture.uid} texture={texture} width={canvasWidth} height={canvasHeight} eventMode="none" />;
});
