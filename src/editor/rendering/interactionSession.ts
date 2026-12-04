import {
  buildCreatedItem,
  CREATE_CLICK_THRESHOLD,
  getCreatePreview,
  getShapeHandlePoints,
  getUniformScale,
  isCornerResizeHandle,
  solveDragSession,
  solvePolygonVertexSession,
  solveResizeSession,
  solveRotateSession,
  withPolygonGeometry,
  type Point,
  type ResizeHandle,
} from './interactionGeometry';
import {
  buildGroupDragPreviews,
  buildGroupResizePreviews,
  buildGroupRotatePreviews,
  getGroupResizeFrame,
} from './groupTransforms';
import type { RenderBox } from './transformGeometry';
import {
  getItemSelectionPoints,
  getRigidTurn,
  getSelectionFrameForRotation,
  getSelectionRenderBounds,
  itemIntersectsSelectionRect,
  rotatePoint,
} from './selectionGeometry';
import { buildCandidateCache, getResizeSnappedRect, getSnappedRect, SNAP_THRESHOLD, type SnapCandidateCache } from './snapping';
import type { RenderableCanvasItem } from './renderAdapter';
import type {
  CanvasItem,
  CanvasNode,
  CanvasTool,
  GeneratorCanvasItem,
  GuideLine,
  PolygonCanvasItem,
} from '../document/documentTypes';
import { getScalableStyle } from '../document/itemStyleScale';
import { insertPolygonVertex, isLineItem } from '../document/polygonVertices';
import { flattenVisibleLeafNodes } from '../document/sceneGraph';

export type ShapeItem = Exclude<CanvasItem, GeneratorCanvasItem>;
export type PointerGestureSource = 'stage' | 'overlay';

export interface SelectionFrame {
  bounds: RenderBox;
  rotation: number;
}

interface InteractionSessionBase {
  kind:
    | 'create'
    | 'drag'
    | 'resize'
    | 'rotate'
    | 'polygon-vertex'
    | 'marquee'
    | 'group-drag'
    | 'group-resize'
    | 'group-rotate';
  pointerStart: Point;
  pointerSource: PointerGestureSource;
  guides: GuideLine[];
  snapDisabled?: boolean;
  snapCache?: SnapCandidateCache;
}

export interface CreateSession extends InteractionSessionBase {
  kind: 'create';
  tool: Extract<CanvasTool, 'text' | 'rectangle' | 'ellipse' | 'ngon' | 'polygon' | 'line'>;
  previewItem: CanvasItem | null;
  siblingItems: CanvasItem[];
}

interface ItemSession extends InteractionSessionBase {
  kind: 'drag' | 'resize' | 'rotate' | 'polygon-vertex';
  itemId: string;
  originalItem: CanvasItem;
  previewItem: CanvasItem;
  siblingItems: CanvasItem[];
}

export interface DragSession extends ItemSession {
  kind: 'drag';
  axisLock?: 'x' | 'y';
  /** Set once the pointer has left the click slop; see `withinClickSlop`. */
  leftClickSlop?: boolean;
}

export interface ResizeSession extends ItemSession {
  kind: 'resize';
  handle: ResizeHandle;
  pointerOffset: Point;
}

export interface RotateSession extends ItemSession {
  kind: 'rotate';
  handle: 'rotater';
}

export interface PolygonVertexSession extends ItemSession {
  kind: 'polygon-vertex';
  vertexIndex: number;
  pointerOffset: Point;
  // Set when the gesture began on an edge "+" handle: the session starts from
  // a preview that already contains the inserted midpoint vertex, so even a
  // no-move tap commits the insert (and the new vertex ends up selected).
  insertedVertex: boolean;
}

export interface MarqueeSession extends InteractionSessionBase {
  kind: 'marquee';
  currentPointer: Point;
}

interface GroupSessionBase extends InteractionSessionBase {
  kind: 'group-drag' | 'group-resize' | 'group-rotate';
  itemIds: string[];
  originalItems: CanvasItem[];
  previewItems: CanvasItem[];
  siblingItems: CanvasItem[];
  bounds: RenderBox;
  frameRotation: number;
}

export interface GroupDragSession extends GroupSessionBase {
  kind: 'group-drag';
  currentPointer: Point;
  /** Set once the pointer has left the click slop; see `withinClickSlop`. */
  leftClickSlop?: boolean;
  axisLock?: 'x' | 'y';
}

export interface GroupResizeSession extends GroupSessionBase {
  kind: 'group-resize';
  handle: ResizeHandle;
  // The press point less the centre of the pressed handle. A press rarely
  // lands on the exact centre, so the offset is kept for the whole drag and
  // the frame's edge moves by the pointer's travel instead of jumping onto
  // the pointer (single-item resize does the same).
  pointerOffset: Point;
  // Where the dragged handle is: the pointer less pointerOffset, then
  // constrained and snapped.
  currentPointer: Point;
  // The selection holds an image set to preserve its aspect ratio. Such an
  // image may not be stretched, so the whole frame keeps its proportions on
  // every handle, with or without Shift: the same rule the image follows when
  // it is resized on its own.
  lockRatio: boolean;
}

export interface GroupRotateSession extends GroupSessionBase {
  kind: 'group-rotate';
  handle: 'rotater';
  currentPointer: Point;
}

export type InteractionSession =
  | CreateSession
  | DragSession
  | ResizeSession
  | RotateSession
  | PolygonVertexSession
  | MarqueeSession
  | GroupDragSession
  | GroupResizeSession
  | GroupRotateSession;

export type SessionWithModifiers = InteractionSession & {
  shiftConstrain?: boolean;
  // Alt held. On a corner handle of a resize it makes the resize proportional
  // and scales what is inside the boxes with them (see isScalingResize).
  scaleContents?: boolean;
};

/**
 * A resize that scales the selection like a picture of itself: proportional,
 * with every item's pixel-sized settings (font size, letter spacing, outline,
 * shadow...) multiplied by the same factor as its box. Alt-drag on a corner
 * handle. Side handles stretch one axis, which no font size matches, so Alt
 * does nothing there, the same as Shift.
 */
function isScalingResize(session: InteractionSession): boolean {
  return (
    (session.kind === 'resize' || session.kind === 'group-resize') &&
    Boolean((session as SessionWithModifiers).scaleContents) &&
    isCornerResizeHandle(session.handle)
  );
}

// Pointer travel (screen pixels) up to which a press-and-release on an item or
// handle is a click rather than a drag. Divide by the zoom to compare it with
// canvas-unit travel.
export const PICKUP_DRAG_THRESHOLD = 3;

// Pointer travel (screen pixels) after which a Shift-drag locks to its axis.
const SHIFT_AXIS_LOCK_DISTANCE = 6;

export type InteractionCommit =
  // The gesture changes nothing (a click on an item, a tap on a line's "+").
  | { kind: 'none' }
  | { kind: 'create'; item: CanvasItem; nextTool: 'select' }
  | { kind: 'marquee'; nodeIds: string[] }
  | { kind: 'single-item'; itemId: string; changes: Partial<CanvasItem> }
  | {
      kind: 'group';
      updates: Array<{ itemId: string; changes: Partial<CanvasItem> }>;
      selectionFrame: SelectionFrame | null;
    };

export function currentSelectionSetSignature(itemIds: string[]): string {
  return [...itemIds].sort().join('\u0000');
}

/**
 * A selection frame together with the set of items it was made for (their
 * `currentSelectionSetSignature`) and how those items lay (`outline`,
 * `itemRotations`). A frame's rotation says how that one set was turned as a
 * whole; it means nothing for any other selection, or once the items have
 * been turned some other way.
 */
export interface OwnedSelectionFrame {
  frame: SelectionFrame;
  selectionSignature: string;
  /** The items' `selectionOutline` as the frame was fitted to them. */
  outline: Point[];
  /** The items' `selectionItemRotations` as the frame was fitted to them. */
  itemRotations: number[];
  /**
   * On the frame a gesture's commit leaves behind, until it has been compared
   * with the document once: the commit's items may reach the document only
   * with the next change.
   */
  awaitsCommit?: boolean;
}

/**
 * The corner or vertex points of every item, item by item in an order that
 * depends only on the items' ids: comparable between two states of the same
 * selection.
 */
export function selectionOutline(items: CanvasItem[]): Point[] {
  return inIdOrder(items).flatMap((item) => getItemSelectionPoints(item));
}

/**
 * The rotation of every item that has one of its own, in the same order as
 * `selectionOutline`. Polygons and lines are left out: they turn by their
 * points.
 */
export function selectionItemRotations(items: CanvasItem[]): number[] {
  return inIdOrder(items)
    .filter((item) => item.kind !== 'polygon')
    .map((item) => item.rotation);
}

function inIdOrder(items: CanvasItem[]): CanvasItem[] {
  return [...items].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

// Angles closer than this (degrees) are the same angle.
const FRAME_ANGLE_EPSILON = 1e-6;

/**
 * The frame for the items selected now, given the frame kept so far.
 *
 * The kept frame's rotation carries over only while it still describes the
 * same items. If they have moved or turned together since the frame was
 * fitted to them (a nudge, or an undo or redo of a move or a group rotation),
 * the frame turns with them. If they changed some other way but no item's own
 * rotation did (a resize, or its undo), they are as aligned with the frame as
 * before and it keeps its rotation. Other items, or the same ones with any of
 * them turned on its own, get an upright frame.
 *
 * The frame a gesture has just committed is for items the document may not
 * hold yet. If it does not, that frame stands as it is this once, and is
 * compared with the document again on the next change.
 */
export function nextOwnedSelectionFrame(
  current: OwnedSelectionFrame | null,
  selectedItems: CanvasItem[],
): OwnedSelectionFrame | null {
  const selectionSignature = currentSelectionSetSignature(selectedItems.map((item) => item.id));
  const outline = selectionOutline(selectedItems);
  const itemRotations = selectionItemRotations(selectedItems);
  const kept = selectionFrameFor(current, selectionSignature);
  let rotation = 0;
  if (current && kept) {
    const turn = getRigidTurn(current.outline, outline);
    const unmoved = turn !== null && Math.abs(turn) < FRAME_ANGLE_EPSILON;
    if (current.awaitsCommit && !unmoved) {
      return { ...current, awaitsCommit: false };
    }
    if (unmoved) {
      rotation = kept.rotation;
    } else if (turn !== null) {
      const turned = (((kept.rotation + turn + 180) % 360) + 360) % 360 - 180;
      // Exactly 0 for an upright frame: group resizing tests for it.
      rotation = Math.abs(turned) < FRAME_ANGLE_EPSILON ? 0 : turned;
    } else if (
      current.itemRotations.length === itemRotations.length &&
      current.itemRotations.every((before, index) => Math.abs(before - itemRotations[index]) < FRAME_ANGLE_EPSILON)
    ) {
      rotation = kept.rotation;
    }
  }
  const frame = getSelectionFrameForRotation(selectedItems, rotation);
  return frame ? { frame, selectionSignature, outline, itemRotations } : null;
}

/**
 * The frame a group gesture leaves behind, owned by the items as its commit
 * leaves them. `items` are the document's items before the commit.
 */
export function ownedFrameForGroupCommit(
  commit: Extract<InteractionCommit, { kind: 'group' }>,
  items: CanvasItem[],
): OwnedSelectionFrame | null {
  if (!commit.selectionFrame) {
    return null;
  }
  const itemsById = new Map(items.map((item) => [item.id, item] as const));
  const committedItems = commit.updates.flatMap(({ itemId, changes }) => {
    const item = itemsById.get(itemId);
    return item ? [{ ...item, ...changes } as CanvasItem] : [];
  });
  return {
    frame: commit.selectionFrame,
    selectionSignature: currentSelectionSetSignature(commit.updates.map((update) => update.itemId)),
    outline: selectionOutline(committedItems),
    itemRotations: selectionItemRotations(committedItems),
    awaitsCommit: true,
  };
}

/**
 * The kept frame if it belongs to the selection with this signature, and null
 * if it was made for other items: a different selection starts from an
 * upright frame of its own.
 */
export function selectionFrameFor(
  owned: OwnedSelectionFrame | null,
  selectionSignature: string,
): SelectionFrame | null {
  return owned && owned.selectionSignature === selectionSignature ? owned.frame : null;
}

export function rotateGroupPointerDelta(
  bounds: RenderBox,
  startPointer: Point,
  currentPointer: Point,
  snap = false
): number {
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const startAngle = Math.atan2(startPointer.y - center.y, startPointer.x - center.x);
  const currentAngle = Math.atan2(currentPointer.y - center.y, currentPointer.x - center.x);
  let deltaDegrees = ((currentAngle - startAngle) * 180) / Math.PI;
  if (snap) {
    deltaDegrees = Math.round(deltaDegrees / 15) * 15;
  }
  return deltaDegrees;
}

function buildPreviewRenderable(
  previewItem: CanvasItem,
  baseRenderable: RenderableCanvasItem | null
): RenderableCanvasItem {
  if (!baseRenderable) {
    return {
      ...previewItem,
      groupPath: [],
      selectableNodeId: previewItem.id,
      opacity: previewItem.opacity,
    };
  }

  return {
    ...previewItem,
    groupPath: baseRenderable.groupPath,
    selectableNodeId: baseRenderable.selectableNodeId,
    opacity: baseRenderable.opacity,
  };
}

export function buildRenderedRenderables(
  baseRenderables: RenderableCanvasItem[],
  session: InteractionSession | null
): RenderableCanvasItem[] {
  const previewItem = session && 'previewItem' in session ? session.previewItem : null;
  const previewItems = session && 'previewItems' in session ? session.previewItems : null;
  const previewMap = new Map(previewItems?.map((item) => [item.id, item] as const) ?? []);
  let didChange = false;

  const nextRenderables = baseRenderables.map((renderable) => {
    const groupPreview = previewMap.get(renderable.id);
    if (groupPreview) {
      didChange = true;
      return buildPreviewRenderable(groupPreview, renderable);
    }
    if (
      previewItem &&
      session &&
      'itemId' in session &&
      renderable.id === session.itemId
    ) {
      didChange = true;
      return buildPreviewRenderable(previewItem, renderable);
    }
    return renderable;
  });

  if (session?.kind === 'create' && session.previewItem) {
    return [...(didChange ? nextRenderables : baseRenderables), buildPreviewRenderable(session.previewItem, null)];
  }

  return didChange ? nextRenderables : baseRenderables;
}

export function normalizeRectFromPoints(start: Point, current: Point): RenderBox {
  return {
    x: Math.min(start.x, current.x),
    y: Math.min(start.y, current.y),
    width: Math.max(1, Math.abs(current.x - start.x)),
    height: Math.max(1, Math.abs(current.y - start.y)),
  };
}

export function intersectRenderBoxes(first: RenderBox, second: RenderBox): RenderBox | null {
  const left = Math.max(first.x, second.x);
  const top = Math.max(first.y, second.y);
  const right = Math.min(first.x + first.width, second.x + second.width);
  const bottom = Math.min(first.y + first.height, second.y + second.height);

  if (right <= left || bottom <= top) {
    return null;
  }

  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  };
}

export function getCanvasConstrainedMarqueeRect(
  pointerStart: Point,
  currentPointer: Point,
  canvasBounds: RenderBox
): RenderBox | null {
  return intersectRenderBoxes(
    normalizeRectFromPoints(pointerStart, currentPointer),
    canvasBounds
  );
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

/**
 * The geometry a finished gesture writes back. The scale is the preview's own:
 * a gesture that sets the size (a resize) previews the item at scale 1 with
 * the size in width and height, and one that only moves or turns it leaves
 * the scale as it was. Writing 1 here regardless would resize the second kind.
 */
export function getCommitChanges(item: CanvasItem): Partial<CanvasItem> {
  if (item.kind === 'polygon') {
    return {
      vertices: item.vertices,
      x: item.x,
      y: item.y,
      width: item.width,
      height: item.height,
      scaleX: item.scaleX,
      scaleY: item.scaleY,
    };
  }

  if (item.kind === 'image') {
    return {
      x: item.x,
      y: item.y,
      width: item.width,
      height: item.height,
      rotation: item.rotation,
      crop: item.crop,
      sourceTransform: item.sourceTransform,
      scaleX: item.scaleX,
      scaleY: item.scaleY,
    };
  }

  return {
    x: item.x,
    y: item.y,
    width: item.width,
    height: item.height,
    rotation: item.rotation,
    scaleX: item.scaleX,
    scaleY: item.scaleY,
  };
}

function getGroupResizeRect(bounds: RenderBox, handle: ResizeHandle, pointer: Point): RenderBox {
  const edges = {
    left: bounds.x,
    right: bounds.x + bounds.width,
    top: bounds.y,
    bottom: bounds.y + bounds.height,
  };

  if (handle.includes('left')) {
    edges.left = pointer.x;
  }
  if (handle.includes('right')) {
    edges.right = pointer.x;
  }
  if (handle.includes('top')) {
    edges.top = pointer.y;
  }
  if (handle.includes('bottom')) {
    edges.bottom = pointer.y;
  }
  if (handle === 'top-center' || handle === 'bottom-center') {
    edges.left = bounds.x;
    edges.right = bounds.x + bounds.width;
  }
  if (handle === 'middle-left' || handle === 'middle-right') {
    edges.top = bounds.y;
    edges.bottom = bounds.y + bounds.height;
  }

  return {
    x: edges.left,
    y: edges.top,
    width: edges.right - edges.left,
    height: edges.bottom - edges.top,
  };
}

function getGroupResizePointer(
  rect: RenderBox,
  handle: ResizeHandle,
  bounds: RenderBox
): Point {
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;

  return {
    x: handle.includes('left') ? rect.x : handle.includes('right') ? right : centerX,
    y: handle.includes('top') ? rect.y : handle.includes('bottom') ? bottom : centerY,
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
function constrainSnappedRectToRatio(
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
  const anchorX = handle.includes('left') ? rawRect.x + rawRect.width : rawRect.x;
  const anchorY = handle.includes('top') ? rawRect.y + rawRect.height : rawRect.y;
  return {
    rect: {
      x: handle.includes('left') ? anchorX - width : anchorX,
      y: handle.includes('top') ? anchorY - height : anchorY,
      width,
      height,
    },
    guides: [winner.guide],
  };
}

export function createCreateSession(
  tool: Extract<CanvasTool, 'text' | 'rectangle' | 'ellipse' | 'ngon' | 'polygon' | 'line'>,
  pointer: Point,
  siblingItems: CanvasItem[] = [],
  pointerSource: PointerGestureSource = 'stage',
): CreateSession {
  return {
    kind: 'create',
    tool,
    pointerStart: pointer,
    pointerSource,
    previewItem: null,
    siblingItems,
    guides: [],
    snapDisabled: false,
  };
}

export function createDragSession(
  item: CanvasItem,
  pointer: Point,
  siblingItems: CanvasItem[],
  pointerSource: PointerGestureSource = 'stage',
): DragSession {
  return {
    kind: 'drag',
    itemId: item.id,
    originalItem: item,
    previewItem: item,
    siblingItems,
    pointerStart: pointer,
    pointerSource,
    guides: [],
    snapDisabled: false,
    axisLock: undefined,
  };
}

export function createResizeSession(
  item: ShapeItem,
  handle: ResizeHandle,
  pointer: Point,
  siblingItems: CanvasItem[],
  pointerSource: PointerGestureSource = 'stage',
): ResizeSession {
  const handlePoint = getShapeHandlePoints(item)[handle];
  return {
    kind: 'resize',
    itemId: item.id,
    originalItem: item,
    previewItem: item,
    siblingItems,
    pointerStart: pointer,
    pointerSource,
    pointerOffset: { x: pointer.x - handlePoint.x, y: pointer.y - handlePoint.y },
    handle,
    guides: [],
    snapDisabled: false,
  };
}

export function createRotateSession(
  item: ShapeItem,
  pointer: Point,
  siblingItems: CanvasItem[],
  pointerSource: PointerGestureSource = 'stage',
): RotateSession {
  return {
    kind: 'rotate',
    itemId: item.id,
    originalItem: item,
    previewItem: item,
    siblingItems,
    pointerStart: pointer,
    pointerSource,
    handle: 'rotater',
    guides: [],
    snapDisabled: false,
  };
}

export function createPolygonVertexSession(
  item: PolygonCanvasItem,
  vertexIndex: number,
  pointer: Point,
  siblingItems: CanvasItem[],
  pointerSource: PointerGestureSource = 'stage',
): PolygonVertexSession | null {
  const vertex = item.vertices[vertexIndex];
  if (!vertex) return null;
  return {
    kind: 'polygon-vertex',
    itemId: item.id,
    originalItem: item,
    previewItem: item,
    siblingItems,
    pointerStart: pointer,
    pointerSource,
    pointerOffset: { x: pointer.x - vertex.x, y: pointer.y - vertex.y },
    vertexIndex,
    insertedVertex: false,
    guides: [],
    snapDisabled: false,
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
  siblingItems: CanvasItem[],
  pointerSource: PointerGestureSource = 'stage',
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
    siblingItems,
    pointerStart: pointer,
    pointerSource,
    pointerOffset: { x: pointer.x - vertex.x, y: pointer.y - vertex.y },
    vertexIndex,
    insertedVertex: true,
    guides: [],
    snapDisabled: false,
  };
}

interface GroupSessionArgs {
  selectedItems: CanvasItem[];
  siblingItems: CanvasItem[];
  activeSelectionFrame: SelectionFrame | null;
}

export function createGroupDragSession(
  pointer: Point,
  args: GroupSessionArgs,
  pointerSource: PointerGestureSource = 'stage',
): GroupDragSession | null {
  const { activeSelectionFrame, selectedItems, siblingItems } = args;
  if (!activeSelectionFrame || selectedItems.length <= 1) {
    return null;
  }
  return {
    kind: 'group-drag',
    itemIds: selectedItems.map((item) => item.id),
    originalItems: selectedItems,
    previewItems: selectedItems,
    siblingItems,
    bounds: activeSelectionFrame.bounds,
    frameRotation: activeSelectionFrame.rotation,
    pointerStart: pointer,
    pointerSource,
    currentPointer: pointer,
    guides: [],
    snapDisabled: false,
  };
}

export function createGroupResizeSession(
  handle: ResizeHandle,
  pointer: Point,
  args: GroupSessionArgs,
  pointerSource: PointerGestureSource = 'stage',
): GroupResizeSession | null {
  const { activeSelectionFrame, selectedItems, siblingItems } = args;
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
    siblingItems,
    bounds,
    frameRotation: rotation,
    pointerStart: pointer,
    pointerSource,
    pointerOffset: { x: pointer.x - handlePoint.x, y: pointer.y - handlePoint.y },
    // The handle itself, so the frame drawn before the first move is the
    // frame that was grabbed.
    currentPointer: handlePoint,
    lockRatio: selectedItems.some((item) => item.kind === 'image' && item.preserveAspectRatio),
    handle,
    guides: [],
    snapDisabled: false,
  };
}

export function createGroupRotateSession(
  pointer: Point,
  args: GroupSessionArgs,
  pointerSource: PointerGestureSource = 'stage',
): GroupRotateSession | null {
  const { activeSelectionFrame, selectedItems, siblingItems } = args;
  if (!activeSelectionFrame || selectedItems.length <= 1) {
    return null;
  }
  return {
    kind: 'group-rotate',
    itemIds: selectedItems.map((item) => item.id),
    originalItems: selectedItems,
    previewItems: selectedItems,
    siblingItems,
    bounds: activeSelectionFrame.bounds,
    frameRotation: activeSelectionFrame.rotation,
    pointerStart: pointer,
    pointerSource,
    currentPointer: pointer,
    handle: 'rotater',
    guides: [],
  };
}

function getOrBuildCache(
  session: InteractionSession,
  stageBounds: RenderBox
): SnapCandidateCache | undefined {
  if (session.snapCache) {
    return session.snapCache;
  }
  const siblingItems = 'siblingItems' in session ? session.siblingItems : undefined;
  if (!siblingItems) {
    return undefined;
  }
  return buildCandidateCache(siblingItems, stageBounds);
}

function constrainToSquare(start: Point, current: Point): Point {
  const dx = current.x - start.x;
  const dy = current.y - start.y;
  const size = Math.max(Math.abs(dx), Math.abs(dy));
  return {
    x: start.x + size * (Math.sign(dx) || 1),
    y: start.y + size * (Math.sign(dy) || 1),
  };
}

function constrainToRatio(anchor: Point, current: Point, ratio: number): Point {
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

function getGroupResizeAnchor(bounds: RenderBox, handle: ResizeHandle): Point | null {
  if (
    handle === 'top-center' ||
    handle === 'middle-left' ||
    handle === 'middle-right' ||
    handle === 'bottom-center'
  ) {
    return null;
  }
  return {
    x: handle.includes('left') ? bounds.x + bounds.width : bounds.x,
    y: handle.startsWith('top') ? bounds.y + bounds.height : bounds.y,
  };
}

/**
 * Whether a drag has stayed a click so far: the pointer has never been
 * `PICKUP_DRAG_THRESHOLD` screen pixels from its press. Until it has, the item
 * shows unmoved and unsnapped (the solver would snap even an unmoved box onto
 * a nearby guide), and a release commits nothing.
 */
function withinClickSlop(session: DragSession | GroupDragSession, pointer: Point, zoom: number) {
  return (
    !session.leftClickSlop &&
    Math.hypot(pointer.x - session.pointerStart.x, pointer.y - session.pointerStart.y) <
      PICKUP_DRAG_THRESHOLD / zoom
  );
}

export function resolveInteractionSession(
  current: InteractionSession,
  pointer: Point,
  context: { stageBounds: RenderBox; zoom?: number }
): InteractionSession {
  const { stageBounds, zoom = 1 } = context;
  const threshold = SNAP_THRESHOLD / zoom;
  const currentWithModifiers = current as SessionWithModifiers;
  const cache = getOrBuildCache(current, stageBounds);

  switch (current.kind) {
    case 'create': {
      const shouldSquare = Boolean(currentWithModifiers.shiftConstrain) && current.tool !== 'line';
      if (current.snapDisabled) {
        const resolved = shouldSquare ? constrainToSquare(current.pointerStart, pointer) : pointer;
        return { ...current, previewItem: getCreatePreview(current.tool, current.pointerStart, resolved) };
      }
      const snapped = getSnappedRect(
        { x: pointer.x, y: pointer.y, width: 0, height: 0 },
        current.siblingItems, stageBounds, threshold, cache
      );
      const snappedPointer = { x: snapped.rect.x, y: snapped.rect.y };
      const resolved = shouldSquare ? constrainToSquare(current.pointerStart, snappedPointer) : snappedPointer;
      return {
        ...current,
        snapCache: cache,
        previewItem: getCreatePreview(current.tool, current.pointerStart, resolved),
        guides: snapped.guides,
      };
    }
    case 'drag': {
      if (withinClickSlop(current, pointer, zoom)) {
        return { ...current, guides: [] };
      }
      let resolvedPointer = pointer;
      let axisLock = current.axisLock;
      const deltaX = pointer.x - current.pointerStart.x;
      const deltaY = pointer.y - current.pointerStart.y;
      if (currentWithModifiers.shiftConstrain) {
        if (!axisLock && Math.hypot(deltaX, deltaY) >= SHIFT_AXIS_LOCK_DISTANCE / zoom) {
          axisLock = Math.abs(deltaX) >= Math.abs(deltaY) ? 'x' : 'y';
        }
        if (axisLock === 'x') {
          resolvedPointer = { ...pointer, y: current.pointerStart.y };
        }
        if (axisLock === 'y') {
          resolvedPointer = { ...pointer, x: current.pointerStart.x };
        }
      }
      const next = solveDragSession(
        current.originalItem,
        current.pointerStart,
        resolvedPointer,
        current.siblingItems,
        stageBounds,
        !current.snapDisabled,
        threshold,
        cache
      );
      return {
        ...current,
        leftClickSlop: true,
        snapCache: cache,
        axisLock,
        previewItem: next.item,
        guides: next.guides,
      };
    }
    case 'resize': {
      const next = solveResizeSession(
        current.originalItem as ShapeItem,
        current.handle,
        pointer,
        current.pointerOffset,
        current.siblingItems,
        stageBounds,
        !current.snapDisabled,
        threshold,
        cache,
        Boolean(currentWithModifiers.shiftConstrain),
        Boolean(currentWithModifiers.scaleContents)
      );
      return { ...current, snapCache: cache, previewItem: next.item, guides: next.guides };
    }
    case 'rotate': {
      const next = solveRotateSession(
        current.originalItem as ShapeItem,
        current.pointerStart,
        pointer,
        Boolean(currentWithModifiers.shiftConstrain)
      );
      return { ...current, previewItem: next.item, guides: [] };
    }
    case 'polygon-vertex': {
      const next = solvePolygonVertexSession(
        current.originalItem as PolygonCanvasItem,
        current.vertexIndex,
        pointer,
        current.pointerOffset,
        current.siblingItems,
        stageBounds,
        !current.snapDisabled,
        threshold,
        cache
      );
      return { ...current, snapCache: cache, previewItem: next.item, guides: next.guides };
    }
    case 'marquee':
      return { ...current, currentPointer: pointer };
    case 'group-drag': {
      if (withinClickSlop(current, pointer, zoom)) {
        return { ...current, guides: [] };
      }
      let dragDeltaX = pointer.x - current.pointerStart.x;
      let dragDeltaY = pointer.y - current.pointerStart.y;
      // Shift locks the drag to an axis, as for a single item ('drag' above).
      let axisLock = current.axisLock;
      if (currentWithModifiers.shiftConstrain) {
        if (!axisLock && Math.hypot(dragDeltaX, dragDeltaY) >= SHIFT_AXIS_LOCK_DISTANCE / zoom) {
          axisLock = Math.abs(dragDeltaX) >= Math.abs(dragDeltaY) ? 'x' : 'y';
        }
        if (axisLock === 'x') {
          dragDeltaY = 0;
        }
        if (axisLock === 'y') {
          dragDeltaX = 0;
        }
      }

      // When the frame is rotated, current.bounds is NOT the AABB.
      // Use the items' actual AABB for snap matching.
      const snapBase = Math.abs(current.frameRotation) >= 0.001
        ? getSelectionRenderBounds(current.originalItems) ?? current.bounds
        : current.bounds;
      const rawSnapRect = {
        x: snapBase.x + dragDeltaX,
        y: snapBase.y + dragDeltaY,
        width: snapBase.width,
        height: snapBase.height,
      };
      const snapped = current.snapDisabled
        ? { rect: rawSnapRect, guides: [] }
        : getSnappedRect(rawSnapRect, current.siblingItems, stageBounds, threshold, cache);
      const snapDeltaX = snapped.rect.x - rawSnapRect.x;
      const snapDeltaY = snapped.rect.y - rawSnapRect.y;
      const totalDeltaX = dragDeltaX + snapDeltaX;
      const totalDeltaY = dragDeltaY + snapDeltaY;
      return {
        ...current,
        leftClickSlop: true,
        snapCache: cache,
        axisLock,
        currentPointer: {
          x: current.pointerStart.x + totalDeltaX,
          y: current.pointerStart.y + totalDeltaY,
        },
        guides: snapped.guides,
        previewItems: buildGroupDragPreviews(
          current.originalItems,
          totalDeltaX,
          totalDeltaY
        ),
      };
    }
    case 'group-resize': {
      // Guide snapping is intentionally disabled for rotated group resize.
      // Computing snap targets for rotated bounding boxes requires projecting
      // rotated corners onto axis-aligned guides, which is not yet implemented.
      const scalesContents = isScalingResize(current);
      // A corner keeps the ratio by constraining the pointer. A side handle
      // has no anchor corner: when the ratio is locked the frame builders
      // work the other axis out (the lockRatio they are passed below).
      const groupRatioAnchor =
        currentWithModifiers.shiftConstrain || scalesContents || current.lockRatio
          ? getGroupResizeAnchor(current.bounds, current.handle as ResizeHandle)
          : null;
      const groupRatio = current.bounds.width / current.bounds.height;
      // The ratio is the frame's own, so a rotated frame is constrained in its
      // own axes: turn the pointer into them, constrain, and turn it back.
      const frameCenter = {
        x: current.bounds.x + current.bounds.width / 2,
        y: current.bounds.y + current.bounds.height / 2,
      };
      const constrainGroupPointer = (p: Point) =>
        groupRatioAnchor
          ? rotatePoint(
              constrainToRatio(
                groupRatioAnchor,
                rotatePoint(p, frameCenter, -current.frameRotation),
                groupRatio
              ),
              frameCenter,
              current.frameRotation
            )
          : p;
      const buildPreviews = (resolvedPointer: Point) =>
        buildGroupResizePreviews(
          current.originalItems,
          current.bounds,
          current.handle,
          resolvedPointer,
          current.frameRotation,
          // The previews scale their own settings: a text box is measured for
          // its height once its font size is final.
          scalesContents
            ? getUniformScale(
                current.bounds,
                getGroupResizeFrame(current.bounds, current.handle, resolvedPointer, current.frameRotation).bounds
              )
            : 1,
          current.lockRatio
        );

      // Everything below works on where the handle is, not where the pointer is.
      const handlePointer = {
        x: pointer.x - current.pointerOffset.x,
        y: pointer.y - current.pointerOffset.y,
      };

      if (current.snapDisabled || Math.abs(current.frameRotation) >= 0.001) {
        const constrained = constrainGroupPointer(handlePointer);
        return {
          ...current,
          currentPointer: constrained,
          guides: [],
          previewItems: buildPreviews(constrained),
        };
      }
      const rawRect = getGroupResizeRect(current.bounds, current.handle, constrainGroupPointer(handlePointer));
      const snapped = getResizeSnappedRect(
        rawRect,
        current.siblingItems,
        stageBounds,
        current.handle,
        threshold,
        cache
      );
      // When the aspect ratio is locked, snapping edges independently would
      // stretch the selection across the snap band, so re-lock it proportionally.
      const resolved = groupRatioAnchor
        ? constrainSnappedRectToRatio(rawRect, snapped, current.handle as ResizeHandle)
        : snapped;
      const resolvedPointer = getGroupResizePointer(
        resolved.rect,
        current.handle,
        current.bounds
      );
      return {
        ...current,
        snapCache: cache,
        currentPointer: resolvedPointer,
        guides: resolved.guides,
        previewItems: buildPreviews(resolvedPointer),
      };
    }
    case 'group-rotate':
      return {
        ...current,
        currentPointer: pointer,
        previewItems: buildGroupRotatePreviews(
          current.originalItems,
          current.bounds,
          current.pointerStart,
          pointer,
          Boolean(currentWithModifiers.shiftConstrain)
        ),
      };
  }
}

export function buildInteractionCommit(
  resolved: InteractionSession,
  context: {
    nodes: CanvasNode[];
    pointer: Point;
    canvasBounds: RenderBox;
    /** The viewport zoom: click-versus-drag thresholds are in screen pixels. */
    zoom?: number;
  }
): InteractionCommit {
  const { nodes, pointer, zoom = 1 } = context;
  // A scaling resize changed the items' pixel-sized settings as well as their
  // boxes, so those are committed too.
  const scaled = isScalingResize(resolved);
  const commitChanges = (item: CanvasItem): Partial<CanvasItem> =>
    scaled ? { ...getCommitChanges(item), ...getScalableStyle(item) } : getCommitChanges(item);

  if (resolved.kind === 'create') {
    // A click (pointer travel within the threshold) always drops the default
    // item centered on the click. The resolver builds a preview on every
    // move — even a sub-threshold one — so committing the preview here would
    // turn a click with 1px of jitter into a 1x1 shape, and made the outcome
    // depend on whether any move event happened to be processed at all.
    const travel = Math.hypot(
      pointer.x - resolved.pointerStart.x,
      pointer.y - resolved.pointerStart.y,
    );
    const item =
      !resolved.previewItem || travel <= CREATE_CLICK_THRESHOLD / zoom
        ? buildCreatedItem(resolved.tool, resolved.pointerStart, pointer, zoom)
        : resolved.previewItem;
    return {
      kind: 'create',
      item,
      nextTool: 'select',
    };
  }

  if (resolved.kind === 'marquee') {
    return {
      kind: 'marquee',
      nodeIds: getMarqueeSelection(resolved, nodes),
    };
  }

  // A press and release on an item whose pointer never left the click slop
  // is a click: it moves nothing (see `withinClickSlop`).
  if ((resolved.kind === 'drag' || resolved.kind === 'group-drag') && withinClickSlop(resolved, pointer, zoom)) {
    return { kind: 'none' };
  }

  if ('previewItems' in resolved) {
    let selectionFrame: SelectionFrame | null = null;

    if (resolved.kind === 'group-drag') {
      selectionFrame = {
        bounds: {
          x: resolved.bounds.x + (resolved.currentPointer.x - resolved.pointerStart.x),
          y: resolved.bounds.y + (resolved.currentPointer.y - resolved.pointerStart.y),
          width: resolved.bounds.width,
          height: resolved.bounds.height,
        },
        rotation: resolved.frameRotation,
      };
    } else if (resolved.kind === 'group-rotate') {
      selectionFrame = {
        bounds: resolved.bounds,
        rotation:
          resolved.frameRotation +
          rotateGroupPointerDelta(
            resolved.bounds,
            resolved.pointerStart,
            resolved.currentPointer,
            Boolean((resolved as SessionWithModifiers).shiftConstrain)
          ),
      };
    } else if (resolved.kind === 'group-resize') {
      selectionFrame = getGroupResizeFrame(
        resolved.bounds,
        resolved.handle,
        resolved.currentPointer,
        resolved.frameRotation,
        resolved.lockRatio
      );
    }

    return {
      kind: 'group',
      updates: resolved.previewItems.map((item) => ({
        itemId: item.id,
        changes: commitChanges(item),
      })),
      selectionFrame,
    };
  }

  // A tap on a line's "+" adds nothing: only dragging it out splits the line.
  // The "+" sits on the middle of the line, right where a line gets clicked
  // and grabbed, and a point added there by a stray click or the second click
  // of a double-click would be invisible (it lies on the line) yet give the
  // line a transform box and make Delete remove the point instead of the
  // line. A closed polygon's "+" is on its outline, off its body, so a tap
  // there still inserts a point (massimo's semantics).
  if (
    resolved.kind === 'polygon-vertex' &&
    resolved.insertedVertex &&
    isLineItem(resolved.previewItem) &&
    Math.hypot(pointer.x - resolved.pointerStart.x, pointer.y - resolved.pointerStart.y) <=
      PICKUP_DRAG_THRESHOLD / zoom
  ) {
    return { kind: 'none' };
  }

  return {
    kind: 'single-item',
    itemId: resolved.itemId,
    changes: commitChanges(resolved.previewItem),
  };
}
