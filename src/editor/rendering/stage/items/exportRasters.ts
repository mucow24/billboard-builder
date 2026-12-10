/**
 * Pictures the stage draws for the zoom it has settled on, which Export > PNG
 * draws again at its own resolution (B104): a generator's pattern (1x, 2x or
 * 4x the canvas by the zoom) and an SVG image's raster. Without this an
 * export shrank the screen's picture to its own size, and a file exported
 * zoomed in came out different from one exported at 100%: edges alias, and
 * fine detail averages away. Text has its own route (B3, exportTextRedraw).
 *
 * Each such sprite registers here while it is shown. For the extract, each
 * one inside the export draws a picture for the export's resolution, unless
 * the one it shows already is that, shows it in place of its own, and gets
 * its own back afterwards; the export's pictures are then freed. All of it is
 * synchronous, inside the extract: nothing is drawn to the screen in between.
 * The library's preview thumbnail takes the screen's pictures as they are
 * (`screenPictures`), as it does for text.
 */
import { useLayoutEffect, useRef } from 'react';
import type { Container, Sprite, Texture } from 'pixi.js';

import { canvasTexture } from './canvasTexture';

export interface ExportRaster {
  /** The sprite that shows the screen's picture. */
  sprite: Sprite;
  /** A canvas drawn for an export at `resolution`, or null where the screen's picture already is drawn at it. */
  drawFor(resolution: number): HTMLCanvasElement | null;
}

const rasters = new Set<{ current: ExportRaster | null }>();

/**
 * Registers `sprite` while it is shown, with `drawFor` as it is at the last
 * render. A null sprite (not mounted yet) registers nothing.
 */
export function useExportRaster(sprite: Sprite | null, drawFor: ExportRaster['drawFor']): void {
  const entry = useRef<ExportRaster | null>(null);
  useLayoutEffect(() => {
    entry.current = sprite ? { sprite, drawFor } : null;
  });
  useLayoutEffect(() => {
    rasters.add(entry);
    return () => {
      rasters.delete(entry);
    };
  }, []);
}

/** Whether `node` is drawn as part of `container`: inside it, and shown along the way. */
function drawnIn(node: Container, container: Container): boolean {
  for (let at: Container | null = node; at; at = at.parent) {
    if (!at.visible || at.renderable === false) return false;
    if (at === container) return true;
  }
  return false;
}

/**
 * Runs `extract` with every registered sprite in `container` showing a
 * picture drawn at `resolution`, then puts back the screen's pictures and
 * frees the export's, whether `extract` returned or threw. A sprite keeps its
 * size: only the picture it is filled with changes.
 */
export function withRastersDrawnFor<T>(container: Container, resolution: number, extract: () => T): T {
  const swapped: { sprite: Sprite; own: Texture; scaleX: number; scaleY: number; made: Texture }[] = [];
  try {
    for (const { current } of rasters) {
      if (!current || current.sprite.destroyed || !drawnIn(current.sprite, container)) continue;
      const canvas = current.drawFor(resolution);
      if (!canvas) continue;
      const { sprite } = current;
      const { width, height } = sprite;
      const made = canvasTexture(canvas);
      swapped.push({ sprite, own: sprite.texture, scaleX: sprite.scale.x, scaleY: sprite.scale.y, made });
      sprite.texture = made;
      sprite.width = width;
      sprite.height = height;
    }
    return extract();
  } finally {
    for (const { sprite, own, scaleX, scaleY, made } of swapped) {
      sprite.texture = own;
      sprite.scale.set(scaleX, scaleY);
      const canvas = made.source.resource as HTMLCanvasElement;
      made.destroy(true);
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}
