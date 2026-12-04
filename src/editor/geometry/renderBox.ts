import type { CanvasItem } from '../document/documentTypes';
import { getDrawnSize } from '../document/itemScale';

export interface RenderBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type { Point } from './transform2d';

export function getRenderBox(item: CanvasItem): RenderBox {
  return {
    x: item.x,
    y: item.y,
    ...getDrawnSize(item),
  };
}
