import type { PolygonVertexSelection } from '../../core/editorState';
import type { CanvasItem, CanvasTool, ProjectDocument } from '../../document/documentTypes';
import type { ResizeHandle, TransformBoxHandle } from '../../geometry/handles';
import type { Point } from '../../geometry/transform2d';
import type { CropDrag, CropMode } from './cropDrag';
import type { InteractionSession } from './interactionSession';
import type { OwnedSelectionFrame } from './selectionFrame';
import type { ItemPress } from './itemDoubleClick';
import type { Modifiers } from './modifiers';
import type { InteractionDerivedState } from './useInteractionDerivedState';

/*
 * The gesture machine's types: crop mode, context changes and the frame
 * refit, the press, pan and the zoom box.
 */

/** Where and when a pointer event happened: the place as the listener reads it, the time the event's own. */
export interface PointerSample {
  /** CSS pixels from the canvas element's top-left: the client point less its rectangle. */
  viewport: Point;
  /** (viewport - pan) / zoom, with the viewport the context holds. */
  canvas: Point;
  /**
   * The event's `timeStamp`: when the input was made, in ms. Never the clock
   * at the listener, which a busy page reaches late (B74 in
   * docs/reviews/bug-followups.md).
   */
  timeMs: number;
}

/** A press whose click and drag are decided by the travel before release (shift-toggle, covered selection). */
export interface PendingClick {
  kind: 'pending-click';
  /** Canvas point of the press. */
  start: Point;
  click: { kind: 'toggle'; nodeId: string } | { kind: 'select'; nodeId: string };
  /**
   * What a drag past the slop moves: built then, from the editor as it is
   * then, so the item is kept by its id (B56: an undo while the button is held).
   */
  dragOf: { itemId: string; nodeId: string };
}

/** A press on blank canvas: its first move makes the marquee. */
export interface PendingMarquee {
  kind: 'pending-marquee';
  start: Point;
}

/** A pan, in viewport space: the pan follows the pointer from where it was at the press. */
export interface PanGesture {
  kind: 'pan';
  start: Point;
  startPan: Point;
}

/** A Zoom tool press, in viewport space: a click until it has moved far enough to be a box. */
export interface ZoomBoxGesture {
  kind: 'zoom-box';
  start: Point;
  current: Point;
  /** Alt at the press: a click zooms out. A box always zooms in. */
  zoomOut: boolean;
  /** Whether the press has gone past the minimum drag, which makes it a box for the rest of it. */
  boxing: boolean;
}

/** An area of the viewport, in CSS pixels from its top-left. */
export interface ViewportBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type Gesture =
  | { kind: 'idle' }
  | PendingClick
  | PendingMarquee
  | InteractionSession
  | CropDrag
  | PanGesture
  | ZoomBoxGesture;

const NOT_SESSIONS = new Set<Gesture['kind']>([
  'idle',
  'pending-click',
  'pending-marquee',
  'crop-resize',
  'crop-pan',
  'crop-image',
  'pan',
  'zoom-box',
]);

/** Whether the gesture is one of the nine interaction sessions. */
export function isSession(gesture: Gesture): gesture is InteractionSession {
  return !NOT_SESSIONS.has(gesture.kind);
}

/** Whether the gesture is a drag in crop mode; one exists only while crop mode does. */
export function isCropDrag(gesture: Gesture): gesture is CropDrag {
  return gesture.kind === 'crop-resize' || gesture.kind === 'crop-pan' || gesture.kind === 'crop-image';
}

export interface GestureState {
  /** What the held button is doing. */
  gesture: Gesture;
  /** Crop mode, which outlives its drags. */
  crop: CropMode | null;
  /** The multi-selection's frame. */
  frame: OwnedSelectionFrame | null;
  /** The selected items the frame was last fitted to (context-changed refits it when they change). */
  frameFittedTo: readonly CanvasItem[] | null;
  /** How the last drill into a group was made (read by the test harness). */
  drilldownSource: 'item-hit' | 'stage-surface' | null;
  /** The last press on a selected group's content from the canvas surface: the first half of a drill. */
  drillClick: DrillClick | null;
  /**
   * The press a double-click may pair with (itemDoubleClick.ts): the last
   * press on an item, or on crop mode's picture, that no Alt, drag or other
   * press has ended since.
   */
  lastItemPress: ItemPress | null;
  /**
   * What the press that started the gesture found, for Escape to put back
   * (cancelGesture): the selection, the polygon vertex selected, the
   * multi-selection's frame and crop mode. Written by that press; null while idle.
   */
  beforePress: BeforePress | null;
  /**
   * Where the pointer last was and the keys it held, for a session or a crop
   * drag: a modifier key pressed or released with the pointer still steps
   * the gesture again there (the `keys` event). Null for every other gesture.
   */
  lastSample: { at: PointerSample; mods: Modifiers } | null;
  /**
   * The document the gesture runs in (the library's id). context-changed
   * drops the gesture when the editor switches to another one; null, as in
   * IDLE_STATE, follows none until the hook starts the machine with its id.
   */
  documentId: string | null;
}

/** The editor as a gesture's press found it (GestureState.beforePress). */
export interface BeforePress {
  selectedNodeIds: readonly string[];
  vertexSelection: PolygonVertexSelection | null;
  frame: OwnedSelectionFrame | null;
  frameFittedTo: readonly CanvasItem[] | null;
  /** Crop mode, which a press on another item ends before that item's drag starts. */
  crop: CropMode | null;
}

/** A press on the content of the selected group, from the canvas surface. */
export interface DrillClick {
  groupId: string;
  itemId: string;
  timeMs: number;
  viewport: Point;
  button: number;
}

/** What a press lands on. Ids, never items: step reads the items from the context as they are now. */
export type PressTarget =
  /** `surface`: a canvas-surface label was hit. */
  | { kind: 'canvas'; surface: boolean }
  /** `nodeId`: what a click on the item selects. */
  | { kind: 'item'; itemId: string; nodeId: string }
  | { kind: 'handle'; owner: { itemId: string } | 'selection'; handle: TransformBoxHandle }
  | { kind: 'vertex'; itemId: string; index: number }
  | { kind: 'edge'; itemId: string; index: number }
  | { kind: 'crop-frame-handle'; handle: ResizeHandle }
  | { kind: 'crop-image-handle'; handle: TransformBoxHandle }
  | { kind: 'crop-image' };

export type GestureEvent =
  /**
   * A press the scene reports, from its target's `mousedown`, with the native
   * event's button and keys. `newItemId` is minted at the listener and read
   * only when the press starts a create session. `serial` is the press's
   * place among every pointerdown on the page, counted at the window's
   * listener: a press anywhere in between, on the canvas or off it, breaks a
   * double-click. `pan` is the pan as set when the button went down, which a
   * wheel in the same frame has changed before the render that draws it: a
   * pan starts from it (B40), while the context keeps the pan as drawn.
   */
  | {
      type: 'press';
      target: PressTarget;
      at: PointerSample;
      button: number;
      mods: Modifiers;
      newItemId: string;
      serial: number;
      pan: Point;
    }
  | { type: 'move'; at: PointerSample; buttons: number; mods: Modifiers }
  | { type: 'release'; at: PointerSample; mods: Modifiers }
  /** Blur, pointercancel, a release with no canvas element to place it on. */
  | { type: 'cancel' }
  /**
   * Escape, from a listener that knows whether a text field has the focus,
   * and whether a popover, a menu or a dialog takes it (`heldElsewhere`:
   * something was on the Escape stack when the key went down, or its
   * handler has already taken the event). A running gesture takes it before
   * either: it is cancelled (cancelGesture).
   */
  | { type: 'key'; key: 'Escape'; inEditableField: boolean; heldElsewhere: boolean }
  /**
   * A modifier key (Shift, Alt, Ctrl or Cmd) went down or up: the keys held
   * after it, read from the key event's own flags. Modifiers take effect at
   * once: a session or a crop drag steps again at its last point with them.
   */
  | { type: 'keys'; mods: Modifiers }
  /** The tool, the document, the selection or the viewport changed (dispatched from one layout effect). */
  | { type: 'context-changed' };

/**
 * How the scene reports a press: what it landed on, the native event of its
 * `mousedown`, and the point in the viewport where Pixi placed it.
 */
export type ScenePress = (target: PressTarget, nativeEvent: MouseEvent, viewportPoint: Point) => void;

export type GestureEffect =
  | { kind: 'select'; nodeId: string | null }
  | { kind: 'select-exactly'; nodeIds: string[] }
  | { kind: 'toggle-select'; nodeId: string }
  | { kind: 'select-vertex'; selection: PolygonVertexSelection | null }
  /** One undo step. */
  | { kind: 'update-item'; itemId: string; changes: Partial<CanvasItem> }
  | { kind: 'update-items'; updates: Array<{ itemId: string; changes: Partial<CanvasItem> }> }
  | { kind: 'add-item'; item: CanvasItem }
  /**
   * The text's Text content box in the Properties panel takes the focus: a
   * text just made, its words selected; a text double-clicked, the caret at
   * the end. The canvas does no editing of its own.
   */
  | { kind: 'edit-text'; itemId: string; selectAll: boolean; afterPress: boolean }
  | { kind: 'set-tool'; tool: CanvasTool }
  | { kind: 'set-pan'; pan: Point }
  /** The Zoom tool's click: one step about a viewport point. */
  | { kind: 'zoom-step'; around: Point; zoomOut: boolean }
  | { kind: 'zoom-to-box'; box: ViewportBox };

/** The editor as it is now, as `step` reads it. */
export type GestureScene = InteractionDerivedState;

export interface GestureContext {
  tool: CanvasTool;
  document: ProjectDocument;
  /** The document library's id of `document`: it changes only when the editor switches documents. */
  documentId: string;
  selectedNodeIds: readonly string[];
  /** The polygon vertex selected, if any (the store's selectedPolygonVertex). */
  vertexSelection: PolygonVertexSelection | null;
  scene: GestureScene;
  viewport: { zoom: number; pan: Point; size: { width: number; height: number } };
  /** Space is held: a press pans unless a session is under way. */
  spaceHeld: boolean;
}

export interface StepResult {
  state: GestureState;
  effects: readonly GestureEffect[];
  consumed: boolean;
}
