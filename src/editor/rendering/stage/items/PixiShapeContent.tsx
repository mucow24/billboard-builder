import { memo, useCallback } from 'react';
import type { Graphics } from 'pixi.js';

import { bakeItemScale } from '../../../document/itemScale';
import { buildShapeDrawing, type ShapeItem } from '../../../geometry/shapeDrawing';
import { drawShape } from './shapeDrawing';
import { useGradientStrip } from './useGradientStrip';

/** A rectangle, ellipse, n-gon or polygon (a line included), drawn from the item's own box. */
export const PixiShapeContent = memo(function PixiShapeContent({ item }: { item: ShapeItem }) {
  const strip = useGradientStrip(item.gradientEnabled ? item.fill : null, item.secondaryFill);
  // The drawing works from width and height, so it gets the item with its
  // scale folded in: the box the frame and the hit area have. Keyed on the
  // whole item: redrawing Graphics is cheap (a single clear, path, fill); the
  // costly memos are the item's filters and hit area (PixiItemView).
  const draw = useCallback(
    (g: Graphics) => drawShape(g, buildShapeDrawing(bakeItemScale(item)), strip),
    [item, strip],
  );

  return <pixiGraphics draw={draw} eventMode="none" />;
});
