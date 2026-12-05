import {
  createEllipseItem,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../../document/documentDefaults';
import type { CanvasItem, CanvasTool } from '../../document/documentTypes';
import { polygonBounds, translatePolygonVertices } from '../../document/polygonVertices';
import { createStayedClick } from './slop';
import type { Point } from '../../geometry/transform2d';
import { measureWordWrappedTextHeight } from '../../text/textHeight';
import { normalizeBounds, rectFromBounds, withPolygonGeometry } from './solvers';

function centerDefaultItem<T extends CanvasItem>(item: T, pointer: Point): T {
  if (item.kind === 'polygon') {
    const bounds = polygonBounds(item.vertices);
    return withPolygonGeometry(
      item,
      translatePolygonVertices(
        item.vertices,
        pointer.x - (bounds.x + bounds.width / 2),
        pointer.y - (bounds.y + bounds.height / 2)
      )
    ) as T;
  }

  return {
    ...item,
    x: pointer.x - item.width / 2,
    y: pointer.y - item.height / 2,
  };
}

function finalizeCreatedItem<T extends CanvasItem>(item: T): T {
  if (item.kind !== 'text') {
    return item;
  }

  return {
    ...item,
    height: Math.max(item.height, measureWordWrappedTextHeight(item, item.width)),
  };
}

export function isCreateTool(
  tool: CanvasTool
): tool is Extract<CanvasTool, 'text' | 'rectangle' | 'ellipse' | 'ngon' | 'polygon' | 'line'> {
  return (
    tool === 'text' ||
    tool === 'rectangle' ||
    tool === 'ellipse' ||
    tool === 'ngon' ||
    tool === 'polygon' ||
    tool === 'line'
  );
}

export function buildCreatedItem(
  tool: Extract<CanvasTool, 'text' | 'rectangle' | 'ellipse' | 'ngon' | 'polygon' | 'line'>,
  /** The new item's id, minted once for the whole gesture. */
  itemId: string,
  startPointer: Point,
  currentPointer: Point,
  /** The viewport zoom, so that the click threshold is in screen pixels. */
  zoom: number
): CanvasItem {
  // A click drops the default-size item centred on it, not a drag-sized one.
  if (createStayedClick(startPointer, currentPointer, zoom)) {
    switch (tool) {
      case 'text':
        return finalizeCreatedItem(centerDefaultItem(createTextItem({ id: itemId }), startPointer));
      case 'rectangle':
        return centerDefaultItem(createRectangleItem({ id: itemId }), startPointer);
      case 'ellipse':
        return centerDefaultItem(createEllipseItem({ id: itemId }), startPointer);
      case 'ngon':
        return centerDefaultItem(createNgonItem({ id: itemId }), startPointer);
      case 'polygon':
        return centerDefaultItem(createPolygonItem({ id: itemId }), startPointer);
      case 'line':
        return centerDefaultItem(createLineItem({ id: itemId }), startPointer);
    }
  }

  if (tool === 'line') {
    // A line is dragged out from its first vertex to its second.
    return withPolygonGeometry(createLineItem({ id: itemId }), [
      { x: startPointer.x, y: startPointer.y },
      { x: currentPointer.x, y: currentPointer.y },
    ]);
  }

  const bounds = normalizeBounds(
    startPointer.x,
    startPointer.y,
    currentPointer.x,
    currentPointer.y
  );
  const rect = rectFromBounds(bounds);

  switch (tool) {
    case 'text':
      return finalizeCreatedItem(createTextItem({ ...rect, id: itemId }));
    case 'rectangle':
      return createRectangleItem({ ...rect, id: itemId });
    case 'ellipse':
      return createEllipseItem({ ...rect, id: itemId });
    case 'ngon':
      return createNgonItem({ ...rect, id: itemId });
    case 'polygon':
      // The factory turns the drag rect into a 4-vertex rectangle ring —
      // massimo's "start from a square", sized by the drag.
      return createPolygonItem({ ...rect, id: itemId });
  }
}

export function getCreatePreview(
  tool: Extract<CanvasTool, 'text' | 'rectangle' | 'ellipse' | 'ngon' | 'polygon' | 'line'>,
  /** The new item's id, minted once for the whole gesture. */
  itemId: string,
  startPointer: Point,
  currentPointer: Point
) {
  if (tool === 'line') {
    // A line is dragged out from its first vertex to its second.
    return withPolygonGeometry(createLineItem({ id: itemId }), [
      { x: startPointer.x, y: startPointer.y },
      { x: currentPointer.x, y: currentPointer.y },
    ]);
  }

  const bounds = normalizeBounds(
    startPointer.x,
    startPointer.y,
    currentPointer.x,
    currentPointer.y
  );
  const rect = rectFromBounds(bounds);

  switch (tool) {
    case 'text':
      return finalizeCreatedItem(createTextItem({ ...rect, id: itemId }));
    case 'rectangle':
      return createRectangleItem({ ...rect, id: itemId });
    case 'ellipse':
      return createEllipseItem({ ...rect, id: itemId });
    case 'ngon':
      return createNgonItem({ ...rect, id: itemId });
    case 'polygon':
      // The factory turns the drag rect into a 4-vertex rectangle ring —
      // massimo's "start from a square", sized by the drag.
      return createPolygonItem({ ...rect, id: itemId });
  }
}
