import { isCornerResizeHandle, type ResizeHandle } from '../../geometry/handles';
import type { Point } from '../../geometry/transform2d';
import type { RenderBox } from '../../geometry/renderBox';
import type { SnapCandidates } from '../../geometry/snapping';
import { scaleContents, type Modifiers } from './modifiers';
import { stayedClick } from './slop';
import type { RenderableCanvasItem } from './renderAdapter';
import type {
  CanvasItem,
  CanvasTool,
  GeneratorCanvasItem,
  GuideLine,
} from '../../document/documentTypes';

export type ShapeItem = Exclude<CanvasItem, GeneratorCanvasItem>;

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
  guides: GuideLine[];
  /** The keys the session was last resolved with: a release resolves with them again. */
  modifiers: Modifiers;
}

/**
 * A session of a kind that snaps carries the lines it snaps to, built once at
 * the press (buildSnapCandidates). Rotations and the marquee never snap.
 */
interface SnappingSession {
  snap: SnapCandidates;
}

export interface CreateSession extends InteractionSessionBase, SnappingSession {
  kind: 'create';
  /** The new item's id, minted once at the press: the preview and the added item keep it. */
  itemId: string;
  tool: Extract<CanvasTool, 'text' | 'rectangle' | 'ellipse' | 'ngon' | 'polygon' | 'line'>;
  previewItem: CanvasItem | null;
}

interface ItemSession extends InteractionSessionBase {
  kind: 'drag' | 'resize' | 'rotate' | 'polygon-vertex';
  itemId: string;
  originalItem: CanvasItem;
  previewItem: CanvasItem;
}

export interface DragSession extends ItemSession, SnappingSession {
  kind: 'drag';
  /**
   * A press on an unselected item selects it and picks it up: until the
   * pointer leaves the click slop, a move changes nothing (see step).
   */
  pickup: boolean;
  axisLock: 'x' | 'y' | null;
  /** Set once the pointer has left the click slop; see `withinClickSlop`. */
  leftClickSlop: boolean;
}

export interface ResizeSession extends ItemSession, SnappingSession {
  kind: 'resize';
  handle: ResizeHandle;
  pointerOffset: Point;
}

export interface RotateSession extends ItemSession {
  kind: 'rotate';
  handle: 'rotater';
}

export interface PolygonVertexSession extends ItemSession, SnappingSession {
  kind: 'polygon-vertex';
  vertexIndex: number;
  pointerOffset: Point;
  // Set when the gesture began on an edge "+" handle: the session starts from
  // a preview that already contains the inserted midpoint vertex, so even a
  // no-move tap commits the insert (and the new vertex ends up selected).
  insertedVertex: boolean;
  /**
   * The neighbor vertex a Shift-drag is locked onto (chooseVertexEdgeLock):
   * the vertex stays on the line to it. Chosen once per gesture, as a drag's
   * `axisLock` is.
   */
  edgeLock: number | null;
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
  bounds: RenderBox;
  frameRotation: number;
}

export interface GroupDragSession extends GroupSessionBase, SnappingSession {
  kind: 'group-drag';
  /** As DragSession's: a pickup of an unselected group. */
  pickup: boolean;
  currentPointer: Point;
  /** Set once the pointer has left the click slop; see `withinClickSlop`. */
  leftClickSlop: boolean;
  axisLock: 'x' | 'y' | null;
}

export interface GroupResizeSession extends GroupSessionBase, SnappingSession {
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

/**
 * A resize that scales the selection like a picture of itself: proportional,
 * with every item's pixel-sized settings (font size, letter spacing, outline,
 * shadow...) multiplied by the same factor as its box. Alt-drag on a corner
 * handle. Side handles stretch one axis, which no font size matches, so Alt
 * does nothing there, the same as Shift.
 */
export function isScalingResize(session: InteractionSession): boolean {
  return (
    (session.kind === 'resize' || session.kind === 'group-resize') &&
    scaleContents(session.modifiers) &&
    isCornerResizeHandle(session.handle)
  );
}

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
      visibleOpacity: previewItem.opacity,
      fadedGroups: [],
    };
  }

  return {
    ...previewItem,
    groupPath: baseRenderable.groupPath,
    selectableNodeId: baseRenderable.selectableNodeId,
    opacity: baseRenderable.opacity,
    visibleOpacity: baseRenderable.visibleOpacity,
    fadedGroups: baseRenderable.fadedGroups,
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

/**
 * Whether a drag has stayed a click so far: the pointer has never been
 * `PICKUP_DRAG_THRESHOLD` screen pixels from its press. Until it has, the item
 * shows unmoved and unsnapped (the solver would snap even an unmoved box onto
 * a nearby guide), and a release commits nothing.
 */
export function withinClickSlop(session: DragSession | GroupDragSession, pointer: Point, zoom: number) {
  return (
    !session.leftClickSlop && stayedClick(session.pointerStart, pointer, zoom)
  );
}
