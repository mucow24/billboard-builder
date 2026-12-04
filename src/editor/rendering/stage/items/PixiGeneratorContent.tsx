import { memo, useEffect, useMemo } from 'react';
import { CanvasSource, Texture } from 'pixi.js';

import type { GeneratorCanvasItem } from '../../../document/documentTypes';
import { useGeneratorCanvas } from './useGeneratorCanvas';

// ---------------------------------------------------------------------------
// Generator content component (renders full-canvas pattern via Canvas2D texture)
// ---------------------------------------------------------------------------

// Quantize the zoom-driven pixel scale to powers of two so we don't
// re-rasterize the generator on every zoom tick. Caps at 4× to bound
// memory (a 2048² canvas at 4× is 8192² — ~256 MB at RGBA8).
function quantizeGeneratorPixelScale(zoom: number): number {
  if (zoom <= 1) return 1;
  if (zoom <= 2) return 2;
  return 4;
}

export const PixiGeneratorContent = memo(function PixiGeneratorContent({
  item,
  canvasWidth,
  canvasHeight,
  zoom,
}: {
  item: GeneratorCanvasItem;
  canvasWidth: number;
  canvasHeight: number;
  /** The zoom the pattern is rasterised for (see `useSettledZoom`). */
  zoom: number;
}) {
  const pixelScale = quantizeGeneratorPixelScale(zoom);
  const generatorCanvas = useGeneratorCanvas(item, canvasWidth, canvasHeight, pixelScale);

  // useGeneratorCanvas hands back a new canvas whenever its pixel size
  // changes, so the texture changes with it and the sprite below re-derives
  // its scale. Each canvas is private, so build its texture directly instead
  // of going through Texture.from's global cache.
  const texture = useMemo(
    () =>
      generatorCanvas
        ? new Texture({ source: new CanvasSource({ resource: generatorCanvas }) })
        : Texture.EMPTY,
    [generatorCanvas],
  );

  // Destroy superseded textures or their GPU memory accumulates.
  useEffect(() => {
    if (texture === Texture.EMPTY) return;
    return () => {
      texture.destroy(true);
    };
  }, [texture]);

  // Between size changes the canvas element is reused — tell PixiJS to
  // re-upload its pixels when the pattern changes.
  useEffect(() => {
    if (texture !== Texture.EMPTY) {
      texture.source.update();
    }
  }, [texture, item.generatorParams, item.seed]);

  if (!generatorCanvas) return null;

  // Keyed by texture: a sprite that outlives its texture would keep the scale
  // it derived from the old one for a frame.
  return (
    <pixiSprite
      key={texture.uid}
      texture={texture}
      width={canvasWidth}
      height={canvasHeight}
      eventMode="none"
    />
  );
});
