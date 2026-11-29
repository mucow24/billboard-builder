import type { CanvasItem } from '../document/documentTypes';
import { getDrawnSize } from '../document/itemScale';

export interface RenderBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export function getRenderBox(item: CanvasItem): RenderBox {
  return {
    x: item.x,
    y: item.y,
    ...getDrawnSize(item),
  };
}

export function translateRenderBox(bounds: RenderBox, deltaX: number, deltaY: number): RenderBox {
  return {
    ...bounds,
    x: bounds.x + deltaX,
    y: bounds.y + deltaY,
  };
}

// Re-export from split modules for backward compatibility
export {
  getItemSelectionPoints,
  getSelectionRenderBounds,
  getSelectionFrameForRotation,
  itemIntersectsSelectionRect,
} from './selectionGeometry';

export {
  buildGroupDragPreviews,
  buildGroupResizePreviews,
  buildGroupRotatePreviews,
  getGroupResizeBounds,
  getGroupResizeFrame,
  getResizedBoundsFromHandle,
} from './groupTransforms';
