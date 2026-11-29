import {
  createEllipseItem,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../document/documentDefaults';
import type {
  CanvasItem,
  CanvasTool,
  GuideLine,
  PolygonCanvasItem,
  PolygonVertex,
  SnapRect,
} from '../document/documentTypes';
import { scaleItemStyle } from '../document/itemStyleScale';
import { polygonBounds, translatePolygonVertices } from '../document/polygonVertices';
import { scaleImageSourceTransform } from './imagePresentation';
import { getItemAABB } from './selectionGeometry';
import { getRenderBox } from './transformGeometry';
import { getSnappedRect, isMultipleOf90, SNAP_THRESHOLD, type SnapCandidateCache } from './snapping';
import { measureWordWrappedTextHeight } from './textMeasurement';

export interface Point {
  x: number;
  y: number;
}

export type ResizeHandle =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'middle-left'
  | 'middle-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export type InteractionHandle = ResizeHandle | 'rotater' | 'start' | 'end';

export interface InteractionItemPreview {
  item: CanvasItem;
  guides: GuideLine[];
}

const HANDLE_SIZE = 16;
const ROTATE_HANDLE_OFFSET = 50;
// Pointer travel (screen pixels) at or below this is a click, not a drag:
// create tools drop the default-size item centered on the click instead of a
// drag-sized one. Divide by the zoom to compare with canvas-unit travel.
export const CREATE_CLICK_THRESHOLD = 4;

export const RESIZE_HANDLE_NAMES: ResizeHandle[] = [
  'top-left',
  'top-center',
  'top-right',
  'middle-left',
  'middle-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

function toRadians(rotation: number) {
  return (rotation * Math.PI) / 180;
}

/**
 * For a local edge at 90-degree-multiple rotations, returns the stage-space
 * value, snap orientation, and derivative for reverse-mapping snap deltas.
 */
function getStageEdgeInfo(
  localEdgeValue: number,
  localAxis: 'x' | 'y',
  origin: Point,
  rotation: number,
): { stageValue: number; orientation: 'vertical' | 'horizontal'; derivative: number } {
  const cos = Math.cos(toRadians(rotation));
  const sin = Math.sin(toRadians(rotation));
  if (localAxis === 'x') {
    // localToStage({localEdge, 0}, origin, rot) → {origin.x + edge*cos, origin.y + edge*sin}
    if (Math.abs(cos) > Math.abs(sin)) {
      return { stageValue: origin.x + localEdgeValue * cos, orientation: 'vertical', derivative: cos };
    }
    return { stageValue: origin.y + localEdgeValue * sin, orientation: 'horizontal', derivative: sin };
  }
  // localToStage({0, localEdge}, origin, rot) → {origin.x - edge*sin, origin.y + edge*cos}
  if (Math.abs(cos) > Math.abs(sin)) {
    return { stageValue: origin.y + localEdgeValue * cos, orientation: 'horizontal', derivative: cos };
  }
  return { stageValue: origin.x - localEdgeValue * sin, orientation: 'vertical', derivative: -sin };
}

export function rotateVector(point: Point, rotation: number): Point {
  const angle = toRadians(rotation);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  return {
    x: point.x * cos - point.y * sin,
    y: point.x * sin + point.y * cos,
  };
}

export function stageToLocal(
  point: Point,
  origin: Point,
  rotation: number
): Point {
  return rotateVector(
    {
      x: point.x - origin.x,
      y: point.y - origin.y,
    },
    -rotation
  );
}

export function localToStage(
  point: Point,
  origin: Point,
  rotation: number
): Point {
  const rotated = rotateVector(point, rotation);
  return {
    x: origin.x + rotated.x,
    y: origin.y + rotated.y,
  };
}

function normalizeBounds(
  left: number,
  top: number,
  right: number,
  bottom: number
) {
  return {
    left: Math.min(left, right),
    right: Math.max(left, right),
    top: Math.min(top, bottom),
    bottom: Math.max(top, bottom),
  };
}

function rectFromBounds(bounds: {
  left: number;
  top: number;
  right: number;
  bottom: number;
}) {
  return {
    x: bounds.left,
    y: bounds.top,
    width: Math.max(1, bounds.right - bounds.left),
    height: Math.max(1, bounds.bottom - bounds.top),
  };
}

export function getShapeHandlePoints(
  item: CanvasItem
) {
  const renderBox = getRenderBox(item);
  const origin = { x: renderBox.x, y: renderBox.y };
  const width = renderBox.width;
  const height = renderBox.height;

  const localPoints: Record<ResizeHandle | 'rotater', Point> = {
    'top-left': { x: 0, y: 0 },
    'top-center': { x: width / 2, y: 0 },
    'top-right': { x: width, y: 0 },
    'middle-left': { x: 0, y: height / 2 },
    'middle-right': { x: width, y: height / 2 },
    'bottom-left': { x: 0, y: height },
    'bottom-center': { x: width / 2, y: height },
    'bottom-right': { x: width, y: height },
    rotater: { x: width / 2, y: -ROTATE_HANDLE_OFFSET },
  };

  return Object.fromEntries(
    Object.entries(localPoints).map(([name, point]) => [
      name,
      localToStage(point, origin, item.rotation),
    ])
  ) as Record<ResizeHandle | 'rotater', Point>;
}

export function getShapeHandleRects(
  item: CanvasItem
) {
  const points = getShapeHandlePoints(item);
  return Object.fromEntries(
    Object.entries(points).map(([name, point]) => [
      name,
      {
        x: point.x - HANDLE_SIZE / 2,
        y: point.y - HANDLE_SIZE / 2,
        width: HANDLE_SIZE,
        height: HANDLE_SIZE,
      },
    ])
  ) as Record<ResizeHandle | 'rotater', SnapRect>;
}

/** One HANDLE_SIZE rect per vertex, centered on it (vertex-editing handles). */
export function getPolygonVertexHandleRects(item: PolygonCanvasItem): SnapRect[] {
  return item.vertices.map((vertex) => ({
    x: vertex.x - HANDLE_SIZE / 2,
    y: vertex.y - HANDLE_SIZE / 2,
    width: HANDLE_SIZE,
    height: HANDLE_SIZE,
  }));
}

export function getSelectionOutlinePoints(
  item: CanvasItem
) {
  const renderBox = getRenderBox(item);
  const origin = { x: renderBox.x, y: renderBox.y };
  const corners = [
    { x: 0, y: 0 },
    { x: renderBox.width, y: 0 },
    { x: renderBox.width, y: renderBox.height },
    { x: 0, y: renderBox.height },
  ].map((point) => localToStage(point, origin, item.rotation));

  return corners.flatMap((point) => [point.x, point.y]);
}

function getCenter(item: CanvasItem) {
  const renderBox = getRenderBox(item);
  return localToStage(
    {
      x: renderBox.width / 2,
      y: renderBox.height / 2,
    },
    {
      x: renderBox.x,
      y: renderBox.y,
    },
    item.rotation
  );
}

function buildSnapCandidates(
  siblingItems: CanvasItem[],
  stageRect: SnapRect
) {
  const vertical = [0, stageRect.width / 2, stageRect.width];
  const horizontal = [0, stageRect.height / 2, stageRect.height];

  for (const sibling of siblingItems) {
    const rect = getItemAABB(sibling);
    vertical.push(rect.x, rect.x + rect.width / 2, rect.x + rect.width);
    horizontal.push(rect.y, rect.y + rect.height / 2, rect.y + rect.height);
  }

  return { vertical, horizontal };
}

function snapValue(
  value: number,
  orientation: 'vertical' | 'horizontal',
  siblingItems: CanvasItem[],
  stageRect: SnapRect,
  threshold = SNAP_THRESHOLD,
  cache?: SnapCandidateCache
) {
  const candidates = cache
    ? cache[orientation]
    : buildSnapCandidates(siblingItems, stageRect)[orientation];
  let bestDelta: number | null = null;
  let bestPosition: number | null = null;

  for (const candidate of candidates) {
    const delta = candidate - value;
    if (Math.abs(delta) > threshold) {
      continue;
    }
    if (bestDelta === null || Math.abs(delta) < Math.abs(bestDelta)) {
      bestDelta = delta;
      bestPosition = candidate;
    }
  }

  if (bestDelta === null || bestPosition === null) {
    return null;
  }

  return {
    value: value + bestDelta,
    guide: {
      orientation,
      position: bestPosition,
    } as GuideLine,
  };
}

/** Map a point proportionally from one axis-aligned rect into another. */
function scaleRectPoint(
  point: Point,
  from: { x: number; y: number; width: number; height: number },
  to: { x: number; y: number; width: number; height: number }
): Point {
  const safeWidth = Math.max(from.width, 1);
  const safeHeight = Math.max(from.height, 1);
  return {
    x: to.x + ((point.x - from.x) / safeWidth) * to.width,
    y: to.y + ((point.y - from.y) / safeHeight) * to.height,
  };
}

function applyShapeFrame<T extends CanvasItem>(
  item: T,
  localRect: SnapRect
): T {
  const renderBox = getRenderBox(item);
  const stageOrigin = localToStage(
    { x: localRect.x, y: localRect.y },
    { x: item.x, y: item.y },
    item.rotation
  );

  if (item.kind === 'polygon') {
    // Polygons carry geometry in their vertex list (rotation stays 0), so a box
    // resize maps every vertex from the old AABB into the new box and re-derives
    // the AABB — mirroring how group resize handles polygons.
    const nextBox = {
      x: stageOrigin.x,
      y: stageOrigin.y,
      width: localRect.width,
      height: localRect.height,
    };
    const vertices = item.vertices.map((vertex) =>
      scaleRectPoint(vertex, renderBox, nextBox)
    );
    return withPolygonGeometry(item, vertices) as T;
  }

  const resizedItem = {
    ...item,
    x: stageOrigin.x,
    y: stageOrigin.y,
    width: localRect.width,
    height: localRect.height,
    scaleX: 1,
    scaleY: 1,
  };

  if (item.kind !== 'image') {
    return resizedItem;
  }

  const ratioX = localRect.width / Math.max(renderBox.width, 1);
  const ratioY = localRect.height / Math.max(renderBox.height, 1);

  return {
    ...resizedItem,
    sourceTransform: scaleImageSourceTransform(item.sourceTransform, ratioX, ratioY),
  };
}

/** Rebuild a polygon around a new vertex list: derived AABB refreshed, scale reset. */
export function withPolygonGeometry(
  item: PolygonCanvasItem,
  vertices: PolygonVertex[],
): PolygonCanvasItem {
  return {
    ...item,
    vertices,
    ...polygonBounds(vertices),
    scaleX: 1,
    scaleY: 1,
  };
}

export function solveDragSession(
  item: CanvasItem,
  startPointer: Point,
  currentPointer: Point,
  siblingItems: CanvasItem[],
  stageRect: SnapRect,
  snapEnabled = true,
  threshold?: number,
  cache?: SnapCandidateCache
): InteractionItemPreview {
  const deltaX = currentPointer.x - startPointer.x;
  const deltaY = currentPointer.y - startPointer.y;

  if (item.kind === 'polygon') {
    const rawVertices = translatePolygonVertices(item.vertices, deltaX, deltaY);
    const rawAABB = polygonBounds(rawVertices);
    const snapped = snapEnabled
      ? getSnappedRect(rawAABB, siblingItems, stageRect, threshold, cache)
      : { rect: rawAABB, guides: [] };

    return {
      item: withPolygonGeometry(
        item,
        translatePolygonVertices(rawVertices, snapped.rect.x - rawAABB.x, snapped.rect.y - rawAABB.y),
      ),
      guides: snapped.guides,
    };
  }

  const aabb = getItemAABB(item);
  const rawAABB = {
    x: aabb.x + deltaX,
    y: aabb.y + deltaY,
    width: aabb.width,
    height: aabb.height,
  };
  const snapped = snapEnabled ? getSnappedRect(rawAABB, siblingItems, stageRect, threshold, cache) : { rect: rawAABB, guides: [] };
  const snapDeltaX = snapped.rect.x - rawAABB.x;
  const snapDeltaY = snapped.rect.y - rawAABB.y;

  // A drag only moves the item. Its scale stays: an item is drawn
  // width * scaleX wide, so dropping the scale here would resize it.
  return {
    item: {
      ...item,
      x: item.x + deltaX + snapDeltaX,
      y: item.y + deltaY + snapDeltaY,
    },
    guides: snapped.guides,
  };
}

function applyAspectRatio(
  handle: ResizeHandle,
  rawEdges: { left: number; top: number; right: number; bottom: number },
  originalWidth: number,
  originalHeight: number
) {
  if (
    handle === 'top-center' ||
    handle === 'middle-left' ||
    handle === 'middle-right' ||
    handle === 'bottom-center'
  ) {
    return rawEdges;
  }

  const ratio = originalWidth / originalHeight;
  const movesLeft = handle.includes('left');
  const movesTop = handle.startsWith('top');
  const fixedX = movesLeft ? originalWidth : 0;
  const fixedY = movesTop ? originalHeight : 0;
  // The dragged edges, signed from the fixed corner: a corner dragged past the
  // fixed corner has spans of the opposite sign, and the box has to follow it
  // to that side the way the unconstrained resize does.
  const spanX = (movesLeft ? rawEdges.left : rawEdges.right) - fixedX;
  const spanY = (movesTop ? rawEdges.top : rawEdges.bottom) - fixedY;
  let width = Math.abs(spanX);
  let height = Math.abs(spanY);

  if (height === 0 || width / height > ratio) {
    height = width / ratio;
  } else {
    width = height * ratio;
  }

  // A span of exactly zero has no side of its own: it keeps the handle's.
  const directionX = spanX === 0 ? (movesLeft ? -1 : 1) : Math.sign(spanX);
  const directionY = spanY === 0 ? (movesTop ? -1 : 1) : Math.sign(spanY);
  const movingX = fixedX + directionX * width;
  const movingY = fixedY + directionY * height;

  // The dragged edge keeps its name even when it has crossed the fixed one
  // (left > right, top > bottom): the snapping below reads it by that name,
  // and normalizeBounds sorts the edges afterwards.
  return {
    left: movesLeft ? movingX : fixedX,
    right: movesLeft ? fixedX : movingX,
    top: movesTop ? movingY : fixedY,
    bottom: movesTop ? fixedY : movingY,
  };
}

const CORNER_RESIZE_HANDLES: ResizeHandle[] = [
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
];

export function isCornerResizeHandle(handle: ResizeHandle): boolean {
  return CORNER_RESIZE_HANDLES.includes(handle);
}

/**
 * The one factor a proportional resize scaled a box by. Width and height agree
 * on it except where a minimum size got in the way, so it is taken from the
 * area.
 */
export function getUniformScale(
  from: { width: number; height: number },
  to: { width: number; height: number }
): number {
  const fromArea = from.width * from.height;
  return fromArea > 0 ? Math.sqrt((to.width * to.height) / fromArea) : 1;
}

/**
 * Snap one local resize edge to the nearest stage guide. Returns the local
 * delta needed to land on it (reverse-mapped through the edge's stage
 * derivative) plus the guide to draw, or null when nothing is in range.
 */
function snapResizeEdge(
  localEdge: number,
  axis: 'x' | 'y',
  origin: Point,
  rotation: number,
  siblingItems: CanvasItem[],
  stageRect: SnapRect,
  threshold: number | undefined,
  cache: SnapCandidateCache | undefined
): { deltaLocal: number; guide: GuideLine } | null {
  const info = getStageEdgeInfo(localEdge, axis, origin, rotation);
  const snapped = snapValue(
    info.stageValue,
    info.orientation,
    siblingItems,
    stageRect,
    threshold,
    cache
  );
  if (!snapped) {
    return null;
  }
  return {
    deltaLocal: (snapped.value - info.stageValue) / info.derivative,
    guide: snapped.guide,
  };
}

export function solveResizeSession(
  item: CanvasItem,
  handle: ResizeHandle,
  pointer: Point,
  pointerOffset: Point,
  siblingItems: CanvasItem[],
  stageRect: SnapRect,
  snapEnabled = true,
  threshold?: number,
  cache?: SnapCandidateCache,
  shiftConstrain = false,
  // Alt on a corner handle: the resize is proportional and the item's
  // pixel-sized settings (font size, outline, shadow...) scale with the box.
  scaleContents = false
): InteractionItemPreview {
  const renderBox = getRenderBox(item);
  const scalesContents = scaleContents && isCornerResizeHandle(handle);
  const adjustedPointer = {
    x: pointer.x - pointerOffset.x,
    y: pointer.y - pointerOffset.y,
  };
  const localPoint = stageToLocal(
    adjustedPointer,
    { x: renderBox.x, y: renderBox.y },
    item.rotation
  );
  const rawEdges = {
    left: 0,
    top: 0,
    right: renderBox.width,
    bottom: renderBox.height,
  };

  if (handle.includes('left')) {
    rawEdges.left = localPoint.x;
  }
  if (handle.includes('right')) {
    rawEdges.right = localPoint.x;
  }
  if (handle.startsWith('top')) {
    rawEdges.top = localPoint.y;
  }
  if (handle.startsWith('bottom')) {
    rawEdges.bottom = localPoint.y;
  }
  if (handle === 'top-center') {
    rawEdges.top = localPoint.y;
  }
  if (handle === 'bottom-center') {
    rawEdges.bottom = localPoint.y;
  }
  if (handle === 'middle-left') {
    rawEdges.left = localPoint.x;
  }
  if (handle === 'middle-right') {
    rawEdges.right = localPoint.x;
  }

  const shouldConstrain =
    shiftConstrain || scalesContents || (item.kind === 'image' && item.preserveAspectRatio);
  const ratioEdges = shouldConstrain
    ? applyAspectRatio(handle, rawEdges, renderBox.width, renderBox.height)
    : rawEdges;

  const guides: GuideLine[] = [];
  // The guides that came from snapping the top or bottom edge.
  const topBottomGuides: GuideLine[] = [];
  if (snapEnabled && isMultipleOf90(item.rotation)) {
    const origin = { x: renderBox.x, y: renderBox.y };

    if (shouldConstrain && isCornerResizeHandle(handle)) {
      // Proportional corner resize: the aspect ratio is already baked into
      // ratioEdges, so snapping a single edge onto a guide would stretch the
      // shape across the snap's whole tolerance band. Instead, turn each moving
      // edge's snap into a uniform scale about the fixed anchor corner and apply
      // whichever moves the corner least — the snapping edge still lands on its
      // guide, but width and height scale together so the ratio stays locked.
      const movingXEdge = handle.includes('left') ? 'left' : 'right';
      const movingYEdge = handle.startsWith('top') ? 'top' : 'bottom';
      const anchorX = handle.includes('left') ? ratioEdges.right : ratioEdges.left;
      const anchorY = handle.startsWith('top') ? ratioEdges.bottom : ratioEdges.top;
      const spanX = ratioEdges[movingXEdge] - anchorX;
      const spanY = ratioEdges[movingYEdge] - anchorY;

      const snapX =
        Math.abs(spanX) > 1e-6
          ? snapResizeEdge(ratioEdges[movingXEdge], 'x', origin, item.rotation, siblingItems, stageRect, threshold, cache)
          : null;
      const snapY =
        Math.abs(spanY) > 1e-6
          ? snapResizeEdge(ratioEdges[movingYEdge], 'y', origin, item.rotation, siblingItems, stageRect, threshold, cache)
          : null;

      const options: { scale: number; guide: GuideLine }[] = [];
      if (snapX) {
        const scale = (spanX + snapX.deltaLocal) / spanX;
        if (scale > 0) {
          options.push({ scale, guide: snapX.guide });
        }
      }
      if (snapY) {
        const scale = (spanY + snapY.deltaLocal) / spanY;
        if (scale > 0) {
          options.push({ scale, guide: snapY.guide });
          topBottomGuides.push(snapY.guide);
        }
      }

      const winner = options.sort(
        (left, right) => Math.abs(left.scale - 1) - Math.abs(right.scale - 1)
      )[0];
      if (winner) {
        ratioEdges[movingXEdge] = anchorX + winner.scale * spanX;
        ratioEdges[movingYEdge] = anchorY + winner.scale * spanY;
        guides.push(winner.guide);
      }
    } else {
      if (handle.includes('left') || handle === 'middle-left') {
        const snapped = snapResizeEdge(ratioEdges.left, 'x', origin, item.rotation, siblingItems, stageRect, threshold, cache);
        if (snapped) {
          ratioEdges.left += snapped.deltaLocal;
          guides.push(snapped.guide);
        }
      }
      if (handle.includes('right') || handle === 'middle-right') {
        const snapped = snapResizeEdge(ratioEdges.right, 'x', origin, item.rotation, siblingItems, stageRect, threshold, cache);
        if (snapped) {
          ratioEdges.right += snapped.deltaLocal;
          guides.push(snapped.guide);
        }
      }
      if (handle.startsWith('top') || handle === 'top-center') {
        const snapped = snapResizeEdge(ratioEdges.top, 'y', origin, item.rotation, siblingItems, stageRect, threshold, cache);
        if (snapped) {
          ratioEdges.top += snapped.deltaLocal;
          guides.push(snapped.guide);
          topBottomGuides.push(snapped.guide);
        }
      }
      if (handle.startsWith('bottom') || handle === 'bottom-center') {
        const snapped = snapResizeEdge(ratioEdges.bottom, 'y', origin, item.rotation, siblingItems, stageRect, threshold, cache);
        if (snapped) {
          ratioEdges.bottom += snapped.deltaLocal;
          guides.push(snapped.guide);
          topBottomGuides.push(snapped.guide);
        }
      }
    }
  }

  if (item.kind === 'image' && item.preserveAspectRatio && !isCornerResizeHandle(handle)) {
    // A side handle of an image that preserves its aspect ratio: the handle
    // sets one axis (snapped above, if it snapped) and the other axis follows
    // it, growing evenly on both sides of the middle of the fixed edge. Shift
    // and Alt do not do this to other kinds: their side handles stay free.
    const ratio = renderBox.width / renderBox.height;
    if (handle === 'middle-left' || handle === 'middle-right') {
      const height = Math.abs(ratioEdges.right - ratioEdges.left) / ratio;
      ratioEdges.top = (renderBox.height - height) / 2;
      ratioEdges.bottom = (renderBox.height + height) / 2;
    } else {
      const width = Math.abs(ratioEdges.bottom - ratioEdges.top) * ratio;
      ratioEdges.left = (renderBox.width - width) / 2;
      ratioEdges.right = (renderBox.width + width) / 2;
    }
  }

  const normalized = normalizeBounds(
    ratioEdges.left,
    ratioEdges.top,
    ratioEdges.right,
    ratioEdges.bottom
  );
  const localRect = rectFromBounds(normalized);
  const resizedItem = applyShapeFrame(item, localRect);
  const previewItem = scalesContents
    ? scaleItemStyle(resizedItem, getUniformScale(renderBox, localRect))
    : resizedItem;

  if (previewItem.kind === 'text') {
    const textHeight = measureWordWrappedTextHeight(previewItem, localRect.width);
    if (textHeight > localRect.height) {
      // The box cannot be shorter than its text. The extra height goes on the
      // side of the dragged edge, so the edge opposite the handle stays where
      // it is: a top handle stops against the text (or the box grows upward
      // when a narrower box wraps it taller) instead of pushing the bottom
      // edge down. A side handle moves neither edge, and the box grows down.
      const movesTop = handle.startsWith('top');
      const movesBottom = handle.startsWith('bottom');
      const localY = movesTop ? renderBox.height - textHeight : movesBottom ? 0 : localRect.y;
      const stageOrigin = localToStage(
        { x: localRect.x, y: localY },
        { x: item.x, y: item.y },
        item.rotation
      );
      previewItem.x = stageOrigin.x;
      previewItem.y = stageOrigin.y;
      previewItem.height = textHeight;

      if (movesTop || movesBottom) {
        // The dragged edge is held by the text, not by whatever it snapped to.
        return {
          item: previewItem,
          guides: guides.filter((guide) => !topBottomGuides.includes(guide)),
        };
      }
    }
  }

  return {
    item: previewItem,
    guides,
  };
}

export function solveRotateSession(
  item: CanvasItem,
  startPointer: Point,
  currentPointer: Point,
  snapAbsolute = false
): InteractionItemPreview {
  const center = getCenter(item);
  const startAngle = Math.atan2(startPointer.y - center.y, startPointer.x - center.x);
  const nextAngle = Math.atan2(currentPointer.y - center.y, currentPointer.x - center.x);
  const rawRotation = item.rotation + ((nextAngle - startAngle) * 180) / Math.PI;
  const nextRotation = snapAbsolute ? Math.round(rawRotation / 22.5) * 22.5 : rawRotation;

  if (item.kind === 'polygon') {
    // Polygons carry geometry in their vertex list (rotation stays 0), so a box
    // rotate spins the vertices around the box center and re-derives the AABB —
    // mirroring how group rotate handles polygons. item.rotation is always 0, so
    // nextRotation is the absolute delta to apply to the original vertices.
    const rotated = item.vertices.map((vertex) => {
      const rel = rotateVector(
        { x: vertex.x - center.x, y: vertex.y - center.y },
        nextRotation
      );
      return { x: center.x + rel.x, y: center.y + rel.y };
    });
    return { item: withPolygonGeometry(item, rotated), guides: [] };
  }

  const renderBox = getRenderBox(item);
  const halfVector = rotateVector(
    {
      x: renderBox.width / 2,
      y: renderBox.height / 2,
    },
    nextRotation
  );

  return {
    item: {
      ...item,
      x: center.x - halfVector.x,
      y: center.y - halfVector.y,
      rotation: nextRotation,
    },
    guides: [],
  };
}

/**
 * Drag one polygon vertex: snap the dragged point against siblings/canvas,
 * then axis-align it to its neighbor vertices. An end of a line (an open
 * chain) has one neighbor, so a two-vertex line's endpoint aligns to its
 * opposite end.
 */
export function solvePolygonVertexSession(
  item: PolygonCanvasItem,
  vertexIndex: number,
  pointer: Point,
  pointerOffset: Point,
  siblingItems: CanvasItem[],
  stageRect: SnapRect,
  snapEnabled = true,
  threshold = SNAP_THRESHOLD,
  cache?: SnapCandidateCache
): InteractionItemPreview {
  const vertexCount = item.vertices.length;
  if (vertexIndex < 0 || vertexIndex >= vertexCount) {
    return { item, guides: [] };
  }
  const adjustedPointer = {
    x: pointer.x - pointerOffset.x,
    y: pointer.y - pointerOffset.y,
  };
  // A point, not a small box around it: a box's outer edges snap too, and
  // would land the vertex beside the guide it shows.
  const snapped = snapEnabled
    ? getSnappedRect(
        { x: adjustedPointer.x, y: adjustedPointer.y, width: 0, height: 0 },
        siblingItems,
        stageRect,
        threshold,
        cache
      )
    : { rect: { x: adjustedPointer.x, y: adjustedPointer.y, width: 0, height: 0 }, guides: [] };
  const nextPoint = {
    x: snapped.rect.x,
    y: snapped.rect.y,
  };
  const guides = [...snapped.guides];
  if (snapEnabled) {
    // A closed ring wraps around; an open chain's ends do not.
    const neighborIndices = item.closed
      ? [(vertexIndex + vertexCount - 1) % vertexCount, (vertexIndex + 1) % vertexCount]
      : [vertexIndex - 1, vertexIndex + 1].filter((index) => index >= 0 && index < vertexCount);
    const neighbors = neighborIndices.map((index) => item.vertices[index]);
    for (const anchor of neighbors) {
      if (Math.abs(nextPoint.y - anchor.y) <= threshold) {
        nextPoint.y = anchor.y;
        guides.push({ orientation: 'horizontal', position: anchor.y });
        break;
      }
    }
    for (const anchor of neighbors) {
      if (Math.abs(nextPoint.x - anchor.x) <= threshold) {
        nextPoint.x = anchor.x;
        guides.push({ orientation: 'vertical', position: anchor.x });
        break;
      }
    }
  }

  const vertices = item.vertices.slice();
  vertices[vertexIndex] = nextPoint;
  return { item: withPolygonGeometry(item, vertices), guides };
}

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
  startPointer: Point,
  currentPointer: Point,
  /** The viewport zoom, so that the click threshold is in screen pixels. */
  zoom = 1
): CanvasItem {
  const deltaX = currentPointer.x - startPointer.x;
  const deltaY = currentPointer.y - startPointer.y;
  const distance = Math.hypot(deltaX, deltaY);

  if (distance <= CREATE_CLICK_THRESHOLD / zoom) {
    switch (tool) {
      case 'text':
        return finalizeCreatedItem(centerDefaultItem(createTextItem(), startPointer));
      case 'rectangle':
        return centerDefaultItem(createRectangleItem(), startPointer);
      case 'ellipse':
        return centerDefaultItem(createEllipseItem(), startPointer);
      case 'ngon':
        return centerDefaultItem(createNgonItem(), startPointer);
      case 'polygon':
        return centerDefaultItem(createPolygonItem(), startPointer);
      case 'line':
        return centerDefaultItem(createLineItem(), startPointer);
    }
  }

  if (tool === 'line') {
    // A line is dragged out from its first vertex to its second.
    return withPolygonGeometry(createLineItem(), [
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
      return finalizeCreatedItem(createTextItem(rect));
    case 'rectangle':
      return createRectangleItem(rect);
    case 'ellipse':
      return createEllipseItem(rect);
    case 'ngon':
      return createNgonItem(rect);
    case 'polygon':
      // The factory turns the drag rect into a 4-vertex rectangle ring —
      // massimo's "start from a square", sized by the drag.
      return createPolygonItem(rect);
  }
}

export function getCreatePreview(
  tool: Extract<CanvasTool, 'text' | 'rectangle' | 'ellipse' | 'ngon' | 'polygon' | 'line'>,
  startPointer: Point,
  currentPointer: Point
) {
  if (tool === 'line') {
    // A line is dragged out from its first vertex to its second.
    return withPolygonGeometry(createLineItem(), [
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
      return finalizeCreatedItem(createTextItem(rect));
    case 'rectangle':
      return createRectangleItem(rect);
    case 'ellipse':
      return createEllipseItem(rect);
    case 'ngon':
      return createNgonItem(rect);
    case 'polygon':
      // The factory turns the drag rect into a 4-vertex rectangle ring —
      // massimo's "start from a square", sized by the drag.
      return createPolygonItem(rect);
  }
}
