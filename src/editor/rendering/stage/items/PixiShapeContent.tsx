import { memo, useCallback } from 'react';
import type { Graphics } from 'pixi.js';

import { bakeItemScale } from '../../../document/itemScale';
import type { RenderableCanvasItem } from '../../interaction/renderAdapter';
import { drawEllipse, drawNgon, drawPolygon, drawRectangle } from './shapeDrawing';

/** A rectangle, ellipse, n-gon or polygon (a line included), drawn from the item's own box. */
export const PixiShapeContent = memo(function PixiShapeContent({ item }: { item: RenderableCanvasItem }) {
  const draw = useCallback(
    (g: Graphics) => {
      // The draw functions work from width and height, so they get the item
      // with its scale folded in: the box the frame and the hit area have.
      const drawn = bakeItemScale(item);
      switch (drawn.kind) {
        case 'rectangle':
          drawRectangle(g, drawn);
          break;
        case 'ellipse':
          drawEllipse(g, drawn);
          break;
        case 'ngon':
          drawNgon(g, drawn);
          break;
        case 'polygon':
          drawPolygon(g, drawn);
          break;
        case 'text':
        case 'image':
          // Handled by dedicated components below, not via Graphics draw.
          break;
        case 'generator':
          // Handled by dedicated component below, not via Graphics draw.
          break;
      }
    },
    [item], // Intentionally keyed on whole item: shape drawers read many variant-specific fields.
    // Redrawing Graphics is cheap (a single clear+path+fill); the perf-critical memos are
    // itemFilters (expensive filter construction) and hitArea (triggers PixiJS prop diffs).
  );

  return <pixiGraphics draw={draw} eventMode="none" />;
});
