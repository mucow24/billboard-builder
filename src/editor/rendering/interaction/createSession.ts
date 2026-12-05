import { getShapeHandlePoints, withPolygonGeometry } from './solvers';
import {
  handleSides,
  isCornerResizeHandle,
  moveEdgesForHandle,
  type ResizeHandle,
} from '../../geometry/handles';
import { rotatePoint, type Point } from '../../geometry/transform2d';
import type { RenderBox } from '../../geometry/renderBox';
import { itemIntersectsSelectionRect } from './selectionGeometry';
import type { SnapCandidates } from '../../geometry/snapping';
import { NO_MODIFIERS } from './modifiers';
import type {
  CanvasItem,
  CanvasNode,
  CanvasTool,
  GuideLine,
  PolygonCanvasItem,
} from '../../document/documentTypes';
import { insertPolygonVertex } from '../../document/polygonVertices';
import { flattenVisibleLeafNodes } from '../../document/sceneGraph';
import type {
  CreateSession,
  DragSession,
  GroupDragSession,
  GroupResizeSession,
  GroupRotateSession,
  MarqueeSession,
  PolygonVertexSession,
  ResizeSession,
  RotateSession,
  SelectionFrame,
  ShapeItem,
} from './interactionSession';

export function normalizeRectFromPoints(start: Point, current: Point): RenderBox {
  return {
    x: Math.min(start.x, current.x),
    y: Math.min(start.y, current.y),
    width: Math.max(1, Math.abs(current.x - start.x)),
    height: Math.max(1, Math.abs(current.y - start.y)),
  };
}

/**
 * The nodes a marquee selects: for each visible, unlocked item it touches,
 * the top-level node (the item, or its outermost group) in stacking order.
 * A marquee always starts from an empty selection (the press on blank canvas
 * clears it), so this never looks at the selection, including the one the
 * marquee itself makes as it is dragged: a selected group makes its children
 * selectable, and following that would drill into any group it touched.
 */
export function getMarqueeSelection(session: MarqueeSession, nodes: CanvasNode[]): string[] {
  const rect = normalizeRectFromPoints(session.pointerStart, session.currentPointer);
  const nodeIds = flattenVisibleLeafNodes(nodes)
    // A generator covers the whole canvas, so every marquee would sweep it up
    // (and, since it can't be transformed, take the selection's handles away).
    .filter(({ item }) =>
      !item.hidden &&
      !item.locked &&
      item.kind !== 'generator' &&
      itemIntersectsSelectionRect(item, rect))
    .map((leaf) => leaf.selectableNodeId);
  return Array.from(new Set(nodeIds));
}

export function getGroupResizeRect(bounds: RenderBox, handle: ResizeHandle, pointer: Point): RenderBox {
  const edges = moveEdgesForHandle(
    {
      left: bounds.x,
      right: bounds.x + bounds.width,
      top: bounds.y,
      bottom: bounds.y + bounds.height,
    },
    handle,
    pointer
  );

  return {
    x: edges.left,
    y: edges.top,
    width: edges.right - edges.left,
    height: edges.bottom - edges.top,
  };
}

export function getGroupResizePointer(
  rect: RenderBox,
  handle: ResizeHandle,
  bounds: RenderBox
): Point {
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  const sides = handleSides(handle);

  return {
    x: sides.left ? rect.x : sides.right ? right : centerX,
    y: sides.top ? rect.y : sides.bottom ? bottom : centerY,
  };
}

/**
 * A proportional group resize builds a ratio-correct rect (via constrainToRatio)
 * but then getResizeSnappedRect snaps each edge independently, which breaks the
 * locked ratio across the snap's tolerance band. Re-derive a proportional rect:
 * turn each snapped edge into a uniform scale about the fixed anchor corner and
 * apply the gentler one, so the snapping edge still lands on its guide while
 * width and height scale together. Mirrors the constrained-corner branch of
 * solveResizeSession for single items.
 */
export function constrainSnappedRectToRatio(
  rawRect: RenderBox,
  snapped: { rect: RenderBox; guides: GuideLine[] },
  handle: ResizeHandle,
): { rect: RenderBox; guides: GuideLine[] } {
  if (rawRect.width <= 0 || rawRect.height <= 0) {
    return snapped;
  }
  const scaleW = snapped.rect.width / rawRect.width;
  const scaleH = snapped.rect.height / rawRect.height;

  const options = snapped.guides
    .map((guide) => ({
      scale: guide.orientation === 'vertical' ? scaleW : scaleH,
      guide,
    }))
    .filter((option) => option.scale > 0)
    .sort((left, right) => Math.abs(left.scale - 1) - Math.abs(right.scale - 1));
  const winner = options[0];
  if (!winner) {
    return snapped;
  }

  const width = rawRect.width * winner.scale;
  const height = rawRect.height * winner.scale;
  // getResizeSnappedRect leaves the anchor edges (opposite the dragged handle)
  // fixed, so rawRect's anchor corner is authoritative; only the moving edges
  // scale away from it.
  const sides = handleSides(handle);
  const anchorX = sides.left ? rawRect.x + rawRect.width : rawRect.x;
  const anchorY = sides.top ? rawRect.y + rawRect.height : rawRect.y;
  return {
    rect: {
      x: sides.left ? anchorX - width : anchorX,
      y: sides.top ? anchorY - height : anchorY,
      width,
      height,
    },
    guides: [winner.guide],
  };
}

export function createCreateSession(
  tool: Extract<CanvasTool, 'text' | 'rectangle' | 'ellipse' | 'ngon' | 'polygon' | 'line'>,
  pointer: Point,
  snap: SnapCandidates,
  itemId: string,
): CreateSession {
  return {
    kind: 'create',
    tool,
    itemId,
    pointerStart: pointer,
    previewItem: null,
    snap,
    guides: [],
    modifiers: NO_MODIFIERS,
  };
}

export function createDragSession(
  item: CanvasItem,
  pointer: Point,
  snap: SnapCandidates,
): DragSession {
  return {
    kind: 'drag',
    itemId: item.id,
    originalItem: item,
    previewItem: item,
    snap,
    pointerStart: pointer,
    guides: [],
    modifiers: NO_MODIFIERS,
    axisLock: null,
    leftClickSlop: false,
    pickup: false,
  };
}

export function createResizeSession(
  item: ShapeItem,
  handle: ResizeHandle,
  pointer: Point,
  snap: SnapCandidates,
): ResizeSession {
  const handlePoint = getShapeHandlePoints(item)[handle];
  return {
    kind: 'resize',
    itemId: item.id,
    originalItem: item,
    previewItem: item,
    snap,
    pointerStart: pointer,
    pointerOffset: { x: pointer.x - handlePoint.x, y: pointer.y - handlePoint.y },
    handle,
    guides: [],
    modifiers: NO_MODIFIERS,
  };
}

export function createRotateSession(
  item: ShapeItem,
  pointer: Point,
): RotateSession {
  return {
    kind: 'rotate',
    itemId: item.id,
    originalItem: item,
    previewItem: item,
    pointerStart: pointer,
    handle: 'rotater',
    guides: [],
    modifiers: NO_MODIFIERS,
  };
}

export function createPolygonVertexSession(
  item: PolygonCanvasItem,
  vertexIndex: number,
  pointer: Point,
  snap: SnapCandidates,
): PolygonVertexSession | null {
  const vertex = item.vertices[vertexIndex];
  if (!vertex) return null;
  return {
    kind: 'polygon-vertex',
    itemId: item.id,
    originalItem: item,
    previewItem: item,
    snap,
    pointerStart: pointer,
    pointerOffset: { x: pointer.x - vertex.x, y: pointer.y - vertex.y },
    vertexIndex,
    insertedVertex: false,
    edgeLock: null,
    guides: [],
    modifiers: NO_MODIFIERS,
  };
}

/**
 * Edge "+" gesture: split the edge at its midpoint and immediately drag the
 * new vertex. The inserted vertex lives only in the session preview until
 * commit, so even a no-move tap persists it (via getCommitChanges) while an
 * abandoned gesture leaves the document untouched.
 */
export function createPolygonEdgeInsertSession(
  item: PolygonCanvasItem,
  edgeIndex: number,
  pointer: Point,
  snap: SnapCandidates,
): PolygonVertexSession | null {
  const vertices = insertPolygonVertex(item.vertices, edgeIndex);
  if (vertices === item.vertices) return null;
  const inserted = withPolygonGeometry(item, vertices);
  const vertexIndex = edgeIndex + 1;
  const vertex = inserted.vertices[vertexIndex];
  return {
    kind: 'polygon-vertex',
    itemId: item.id,
    originalItem: inserted,
    previewItem: inserted,
    snap,
    pointerStart: pointer,
    pointerOffset: { x: pointer.x - vertex.x, y: pointer.y - vertex.y },
    vertexIndex,
    insertedVertex: true,
    edgeLock: null,
    guides: [],
    modifiers: NO_MODIFIERS,
  };
}

interface GroupSessionArgs {
  selectedItems: CanvasItem[];
  activeSelectionFrame: SelectionFrame | null;
}

interface SnappingGroupSessionArgs extends GroupSessionArgs {
  snap: SnapCandidates;
}

export function createGroupDragSession(
  pointer: Point,
  args: SnappingGroupSessionArgs,
): GroupDragSession | null {
  const { activeSelectionFrame, selectedItems, snap } = args;
  if (!activeSelectionFrame || selectedItems.length <= 1) {
    return null;
  }
  return {
    kind: 'group-drag',
    itemIds: selectedItems.map((item) => item.id),
    originalItems: selectedItems,
    previewItems: selectedItems,
    snap,
    bounds: activeSelectionFrame.bounds,
    frameRotation: activeSelectionFrame.rotation,
    pointerStart: pointer,
    currentPointer: pointer,
    guides: [],
    modifiers: NO_MODIFIERS,
    axisLock: null,
    leftClickSlop: false,
    pickup: false,
  };
}

export function createGroupResizeSession(
  handle: ResizeHandle,
  pointer: Point,
  args: SnappingGroupSessionArgs,
): GroupResizeSession | null {
  const { activeSelectionFrame, selectedItems, snap } = args;
  if (!activeSelectionFrame || selectedItems.length <= 1) {
    return null;
  }
  const { bounds, rotation } = activeSelectionFrame;
  const handlePoint = rotatePoint(
    getGroupResizePointer(bounds, handle, bounds),
    { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
    rotation
  );
  return {
    kind: 'group-resize',
    itemIds: selectedItems.map((item) => item.id),
    originalItems: selectedItems,
    previewItems: selectedItems,
    snap,
    bounds,
    frameRotation: rotation,
    pointerStart: pointer,
    pointerOffset: { x: pointer.x - handlePoint.x, y: pointer.y - handlePoint.y },
    // The handle itself, so the frame drawn before the first move is the
    // frame that was grabbed.
    currentPointer: handlePoint,
    lockRatio: selectedItems.some((item) => item.kind === 'image' && item.preserveAspectRatio),
    handle,
    guides: [],
    modifiers: NO_MODIFIERS,
  };
}

export function createGroupRotateSession(
  pointer: Point,
  args: GroupSessionArgs,
): GroupRotateSession | null {
  const { activeSelectionFrame, selectedItems } = args;
  if (!activeSelectionFrame || selectedItems.length <= 1) {
    return null;
  }
  return {
    kind: 'group-rotate',
    itemIds: selectedItems.map((item) => item.id),
    originalItems: selectedItems,
    previewItems: selectedItems,
    bounds: activeSelectionFrame.bounds,
    frameRotation: activeSelectionFrame.rotation,
    pointerStart: pointer,
    currentPointer: pointer,
    handle: 'rotater',
    guides: [],
    modifiers: NO_MODIFIERS,
  };
}

/** A marquee from where the canvas was pressed; its first move gives it a size. */
export function createMarqueeSession(pointer: Point): MarqueeSession {
  return { kind: 'marquee', pointerStart: pointer, currentPointer: pointer, guides: [], modifiers: NO_MODIFIERS };
}

export function constrainToSquare(start: Point, current: Point): Point {
  const dx = current.x - start.x;
  const dy = current.y - start.y;
  const size = Math.max(Math.abs(dx), Math.abs(dy));
  return {
    x: start.x + size * (Math.sign(dx) || 1),
    y: start.y + size * (Math.sign(dy) || 1),
  };
}

export function constrainToRatio(anchor: Point, current: Point, ratio: number): Point {
  const dx = current.x - anchor.x;
  const dy = current.y - anchor.y;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  if (absDy === 0 || absDx / absDy > ratio) {
    return { x: current.x, y: anchor.y + (absDx / ratio) * (Math.sign(dy) || 1) };
  } else {
    return { x: anchor.x + absDy * ratio * (Math.sign(dx) || 1), y: current.y };
  }
}

export function getGroupResizeAnchor(bounds: RenderBox, handle: ResizeHandle): Point | null {
  if (!isCornerResizeHandle(handle)) {
    return null;
  }
  const sides = handleSides(handle);
  return {
    x: sides.left ? bounds.x + bounds.width : bounds.x,
    y: sides.top ? bounds.y + bounds.height : bounds.y,
  };
}
