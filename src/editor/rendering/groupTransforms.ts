import type { CanvasItem, PolygonCanvasItem } from '../document/documentTypes';
import { polygonBounds } from '../document/polygonVertices';

import { scaleImageSourceTransform } from './imagePresentation';
import { getItemSelectionPoints, rotatePoint } from './selectionGeometry';
import { getRenderBox, type Point, type RenderBox } from './transformGeometry';

interface ResizeFrameAxes {
  origin: Point;
  rotation: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface SelectionFrame {
  bounds: RenderBox;
  rotation: number;
}

// Polygons carry their geometry in the vertex list, so every group transform
// maps the vertices point-by-point and re-derives the AABB.
function mapPolygonItem(
  item: PolygonCanvasItem,
  mapPoint: (point: Point) => Point,
): PolygonCanvasItem {
  const vertices = item.vertices.map((vertex) => mapPoint(vertex));
  return { ...item, vertices, ...polygonBounds(vertices), scaleX: 1, scaleY: 1 };
}

// An image draws its source through sourceTransform, which lives in the item's
// own frame, so a resize must scale it along with the box or the bounds grow
// while the graphic stays at its old size. Single-item resize does the same
// (interactionGeometry's applyShapeFrame).
function withImageSourceScaledToFrame(original: CanvasItem, resized: CanvasItem): CanvasItem {
  if (original.kind !== 'image' || resized.kind !== 'image') {
    return resized;
  }
  const before = getRenderBox(original);
  return {
    ...resized,
    sourceTransform: scaleImageSourceTransform(
      original.sourceTransform,
      resized.width / Math.max(before.width, 1),
      resized.height / Math.max(before.height, 1),
    ),
  };
}

function normalizeRect(rect: RenderBox): RenderBox {
  const x2 = rect.x + rect.width;
  const y2 = rect.y + rect.height;
  return {
    x: Math.min(rect.x, x2),
    y: Math.min(rect.y, y2),
    width: Math.max(1, Math.abs(rect.width)),
    height: Math.max(1, Math.abs(rect.height)),
  };
}

function scalePointWithinBounds(point: Point, bounds: RenderBox, nextBounds: RenderBox): Point {
  const safeWidth = Math.max(bounds.width, 1);
  const safeHeight = Math.max(bounds.height, 1);
  return {
    x: nextBounds.x + ((point.x - bounds.x) / safeWidth) * nextBounds.width,
    y: nextBounds.y + ((point.y - bounds.y) / safeHeight) * nextBounds.height,
  };
}

function stageToOriginLocal(point: Point, origin: Point, rotation: number): Point {
  const rotated = rotatePoint(point, origin, -rotation);
  return {
    x: rotated.x - origin.x,
    y: rotated.y - origin.y,
  };
}

function originLocalToStage(point: Point, origin: Point, rotation: number): Point {
  return rotatePoint(
    {
      x: origin.x + point.x,
      y: origin.y + point.y,
    },
    origin,
    rotation
  );
}

function getBaseResizeFrameAxes(bounds: RenderBox, rotation: number): ResizeFrameAxes {
  const origin = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  };
  return {
    origin,
    rotation,
    left: -bounds.width / 2,
    right: bounds.width / 2,
    top: -bounds.height / 2,
    bottom: bounds.height / 2,
  };
}

function getResizedFrameAxes(
  bounds: RenderBox,
  handle: string,
  currentPointer: Point,
  rotation: number
): ResizeFrameAxes {
  const axes = getBaseResizeFrameAxes(bounds, rotation);
  const localPointer = stageToOriginLocal(currentPointer, axes.origin, rotation);
  let { left, right, top, bottom } = axes;

  if (handle.includes('left')) {
    left = localPointer.x;
  }
  if (handle.includes('right')) {
    right = localPointer.x;
  }
  if (handle.includes('top')) {
    top = localPointer.y;
  }
  if (handle.includes('bottom')) {
    bottom = localPointer.y;
  }
  if (handle === 'top-center' || handle === 'bottom-center') {
    left = axes.left;
    right = axes.right;
  }
  if (handle === 'middle-left' || handle === 'middle-right') {
    top = axes.top;
    bottom = axes.bottom;
  }

  // A handle dragged past the opposite edge leaves the edges in reverse
  // order. Mapping the items into such a frame mirrors them, and a mirrored
  // box can only be written back as one turned a quarter or half turn, with
  // its content turned too. Put the edges back in order and keep the frame at
  // least 1 px, as normalizeRect does for an upright frame, so the items are
  // scaled into the frame on both paths.
  if (right < left) {
    [left, right] = [right, left];
  }
  if (bottom < top) {
    [top, bottom] = [bottom, top];
  }
  right = Math.max(right, left + 1);
  bottom = Math.max(bottom, top + 1);

  return {
    ...axes,
    left,
    right,
    top,
    bottom,
  };
}

function selectionFrameFromAxes(axes: ResizeFrameAxes): SelectionFrame {
  const width = Math.abs(axes.right - axes.left);
  const height = Math.abs(axes.bottom - axes.top);
  const localCenter = {
    x: (axes.left + axes.right) / 2,
    y: (axes.top + axes.bottom) / 2,
  };
  const stageCenter = originLocalToStage(localCenter, axes.origin, axes.rotation);
  return {
    bounds: {
      x: stageCenter.x - width / 2,
      y: stageCenter.y - height / 2,
      width: Math.max(1, width),
      height: Math.max(1, height),
    },
    rotation: axes.rotation,
  };
}

function mapPointBetweenResizeFrames(
  point: Point,
  fromAxes: ResizeFrameAxes,
  toAxes: ResizeFrameAxes
): Point {
  const local = stageToOriginLocal(point, fromAxes.origin, fromAxes.rotation);
  const normalized = {
    x: (local.x - fromAxes.left) / Math.max(fromAxes.right - fromAxes.left, 1),
    y: (local.y - fromAxes.top) / Math.max(fromAxes.bottom - fromAxes.top, 1),
  };
  return originLocalToStage(
    {
      x: toAxes.left + (toAxes.right - toAxes.left) * normalized.x,
      y: toAxes.top + (toAxes.bottom - toAxes.top) * normalized.y,
    },
    toAxes.origin,
    toAxes.rotation
  );
}

// Rebuilds a box item from where a group resize put its four corners (top-left,
// top-right, bottom-right, bottom-left).
//
// When the corners still make a rectangle (the item lines up with the frame, or
// the resize is proportional) the item is exactly that rectangle. Otherwise the
// item is turned against the frame and was stretched along one frame axis more
// than the other, which makes its outline a parallelogram, and a box item can
// only be a rectangle. No rectangle is that parallelogram, so the rule is:
// the item's turn is the mapped top edge's, its width and height are the
// lengths of the mapped top and left edges, and its centre is the
// parallelogram's centre, which is where the frame's scaling puts the item's
// own centre. Anchoring it at the mapped top-left corner instead (as this used
// to) swings the rest of the box away from the parallelogram.
function rebuildShapeItemFromCorners<T extends CanvasItem>(
  item: T,
  points: [Point, Point, Point, Point]
): T {
  const [topLeft, topRight, bottomRight, bottomLeft] = points;
  const widthVector = { x: topRight.x - topLeft.x, y: topRight.y - topLeft.y };
  const heightVector = { x: bottomLeft.x - topLeft.x, y: bottomLeft.y - topLeft.y };
  const mappedWidth = Math.hypot(widthVector.x, widthVector.y);
  const mappedHeight = Math.hypot(heightVector.x, heightVector.y);
  const width = Math.max(1, mappedWidth);
  const height = Math.max(1, mappedHeight);
  const radians = Math.atan2(widthVector.y, widthVector.x);

  const edgesProduct = mappedWidth * mappedHeight;
  const isRectangle =
    edgesProduct < 1e-9 ||
    Math.abs(widthVector.x * heightVector.x + widthVector.y * heightVector.y) / edgesProduct <= 1e-3;

  let origin = topLeft;
  if (!isRectangle) {
    const center = {
      x: (topLeft.x + topRight.x + bottomRight.x + bottomLeft.x) / 4,
      y: (topLeft.y + topRight.y + bottomRight.y + bottomLeft.y) / 4,
    };
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    origin = {
      x: center.x - (width / 2) * cos + (height / 2) * sin,
      y: center.y - (width / 2) * sin - (height / 2) * cos,
    };
  }

  return {
    ...item,
    x: origin.x,
    y: origin.y,
    width,
    height,
    rotation: (radians * 180) / Math.PI,
    scaleX: 1,
    scaleY: 1,
  };
}

export function buildGroupDragPreviews(items: CanvasItem[], deltaX: number, deltaY: number): CanvasItem[] {
  return items.map((item) => item.kind === 'polygon'
    ? mapPolygonItem(item, (point) => ({ x: point.x + deltaX, y: point.y + deltaY }))
    : {
        ...item,
        x: item.x + deltaX,
        y: item.y + deltaY,
      });
}

export function getResizedBoundsFromHandle(bounds: RenderBox, handle: string, currentPointer: Point): RenderBox {
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  let nextX = bounds.x;
  let nextY = bounds.y;
  let nextRight = right;
  let nextBottom = bottom;
  if (handle.includes('left')) nextX = currentPointer.x;
  if (handle.includes('right')) nextRight = currentPointer.x;
  if (handle.includes('top')) nextY = currentPointer.y;
  if (handle.includes('bottom')) nextBottom = currentPointer.y;
  if (handle === 'top-center' || handle === 'bottom-center') {
    nextX = bounds.x;
    nextRight = right;
  }
  if (handle === 'middle-left' || handle === 'middle-right') {
    nextY = bounds.y;
    nextBottom = bottom;
  }
  return normalizeRect({ x: nextX, y: nextY, width: nextRight - nextX, height: nextBottom - nextY });
}

export function getGroupResizeBounds(
  bounds: RenderBox,
  handle: string,
  currentPointer: Point,
  frameRotation = 0
): RenderBox {
  if (frameRotation === 0) {
    return getResizedBoundsFromHandle(bounds, handle, currentPointer);
  }

  return selectionFrameFromAxes(
    getResizedFrameAxes(bounds, handle, currentPointer, frameRotation)
  ).bounds;
}

export function getGroupResizeFrame(
  bounds: RenderBox,
  handle: string,
  currentPointer: Point,
  frameRotation = 0
): SelectionFrame {
  if (frameRotation === 0) {
    return {
      bounds: getResizedBoundsFromHandle(bounds, handle, currentPointer),
      rotation: 0,
    };
  }

  return selectionFrameFromAxes(
    getResizedFrameAxes(bounds, handle, currentPointer, frameRotation)
  );
}

function buildAxisAlignedGroupResizePreviews(
  items: CanvasItem[],
  bounds: RenderBox,
  handle: string,
  currentPointer: Point
): CanvasItem[] {
  const nextBounds = getResizedBoundsFromHandle(bounds, handle, currentPointer);
  return items.map((item) => {
    if (item.kind === 'polygon') {
      return mapPolygonItem(item, (point) => scalePointWithinBounds(point, bounds, nextBounds));
    }
    const mappedPoints = getItemSelectionPoints(item).map((point) =>
      scalePointWithinBounds(point, bounds, nextBounds)
    ) as [Point, Point, Point, Point];
    return withImageSourceScaledToFrame(item, rebuildShapeItemFromCorners(item, mappedPoints));
  });
}

export function buildGroupResizePreviews(
  items: CanvasItem[],
  bounds: RenderBox,
  handle: string,
  currentPointer: Point,
  frameRotation = 0
): CanvasItem[] {
  if (frameRotation === 0) {
    return buildAxisAlignedGroupResizePreviews(items, bounds, handle, currentPointer);
  }

  const fromAxes = getBaseResizeFrameAxes(bounds, frameRotation);
  const toAxes = getResizedFrameAxes(bounds, handle, currentPointer, frameRotation);

  return items.map((item) => {
    if (item.kind === 'polygon') {
      return mapPolygonItem(item, (point) => mapPointBetweenResizeFrames(point, fromAxes, toAxes));
    }

    const mappedPoints = getItemSelectionPoints(item).map((point) =>
      mapPointBetweenResizeFrames(point, fromAxes, toAxes)
    ) as [Point, Point, Point, Point];
    return withImageSourceScaledToFrame(item, rebuildShapeItemFromCorners(item, mappedPoints));
  });
}

export function buildGroupRotatePreviews(items: CanvasItem[], bounds: RenderBox, startPointer: Point, currentPointer: Point, snap = false): CanvasItem[] {
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const startAngle = Math.atan2(startPointer.y - center.y, startPointer.x - center.x);
  const currentAngle = Math.atan2(currentPointer.y - center.y, currentPointer.x - center.x);
  let deltaDegrees = ((currentAngle - startAngle) * 180) / Math.PI;
  if (snap) {
    deltaDegrees = Math.round(deltaDegrees / 15) * 15;
  }
  return items.map((item) => {
    if (item.kind === 'polygon') {
      return mapPolygonItem(item, (point) => rotatePoint(point, center, deltaDegrees));
    }
    const origin = rotatePoint({ x: item.x, y: item.y }, center, deltaDegrees);
    return {
      ...item,
      x: origin.x,
      y: origin.y,
      rotation: item.rotation + deltaDegrees,
    };
  });
}
