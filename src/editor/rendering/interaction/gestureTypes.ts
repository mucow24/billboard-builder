import type { PolygonVertexSelection } from '../../core/editorState';
import type { CanvasItem, CanvasTool, ProjectDocument } from '../../document/documentTypes';
import type { ResizeHandle, TransformBoxHandle } from '../../geometry/handles';
import type { Point } from '../../geometry/transform2d';
import type { CropDrag, CropMode } from './cropDrag';
import type { InteractionSession, OwnedSelectionFrame } from './interactionSession';
import type { Modifiers } from './modifiers';
import type { InteractionDerivedState } from './useInteractionDerivedState';

/*
 * The gesture machine's types (docs/reviews/e6-gesture-machine-types.md,
 * section 1). Each later step of the plan to A adds its part: E8b crop mode,
 * context changes and the frame refit, E8c the press, 4.5 pan and the zoom box.
 */

/** Where and when a pointer event happened, all read at the listener. */
export interface PointerSample {
  /** CSS pixels from the canvas element's top-left: the client point less its rectangle. */
  viewport: Point;
  /** (viewport - pan) / zoom, with the viewport the context holds. */
  canvas: Point;
  /** Date.now() at the listener. */
  timeMs: number;
}

/** A press whose click and drag are decided by the travel before release (shift-toggle, covered selection). */
export interface PendingClick {
  kind: 'pending-click';
  /** Canvas point of the press. */
  start: Point;
  click: { kind: 'toggle'; nodeId: string } | { kind: 'select'; nodeId: string };
  /** What a drag past the slop moves: built then, from the editor as it is then. */
  dragOf: { item: CanvasItem; nodeId: string };
}

/** A press on blank canvas: its first move makes the marquee. */
export interface PendingMarquee {
  kind: 'pending-marquee';
  start: Point;
}

export type Gesture = { kind: 'idle' } | PendingClick | PendingMarquee | InteractionSession | CropDrag;

const NOT_SESSIONS = new Set<Gesture['kind']>(['idle', 'pending-click', 'pending-marquee', 'crop-resize', 'crop-pan', 'crop-image']);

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
  /** The last item press made with a native event: a double-click on that item drills from it. */
  lastItemPress: ItemPressRecord | null;
}

/** A press on the content of the selected group, from the canvas surface. */
export interface DrillClick {
  groupId: string;
  itemId: string;
  timeMs: number;
  viewport: Point;
  button: number;
}

/** 4.5 replaces it with itemDoubleClick.ts's ItemPress, the item pairing record. */
export interface ItemPressRecord {
  itemId: string;
  nodeId: string;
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
   * `native` is false for a press made without a native event (until 4.5):
   * it records no item press and does not Alt-cycle. `newItemId` is minted at
   * the listener and read only when the press starts a create session.
   */
  | {
      type: 'press';
      target: PressTarget;
      at: PointerSample;
      button: number;
      mods: Modifiers;
      native: boolean;
      newItemId: string;
    }
  | { type: 'move'; at: PointerSample; buttons: number; mods: Modifiers }
  /** `at` is null when there is no canvas element to place the release on. */
  | { type: 'release'; at: PointerSample | null; mods: Modifiers }
  /** Blur, pointercancel, a no-button move with no canvas element. */
  | { type: 'cancel' }
  /**
   * Escape, from a listener that knows whether a text field has the focus,
   * and whether a popover, a menu or a dialog takes it (`heldElsewhere`:
   * something was on the Escape stack when the key went down, or its
   * handler has already taken the event).
   */
  | { type: 'key'; key: 'Escape'; inEditableField: boolean; heldElsewhere: boolean }
  /** The tool, the document, the selection or the viewport changed (dispatched from one layout effect). */
  | { type: 'context-changed' }
  // TRANSITIONAL, until E9: the press handlers still build their gesture.
  | { type: 'begin'; gesture: InteractionSession | PendingClick | PendingMarquee | CropDrag }
  // TRANSITIONAL, until 4.5: the scene pairs an item's two presses itself.
  | { type: 'item-double-press'; itemId: string }
  // TRANSITIONAL, until 4.5: the crop overlay pairs its own double-press.
  | { type: 'crop-commit' };

export type GestureEffect =
  | { kind: 'select'; nodeId: string | null }
  | { kind: 'select-exactly'; nodeIds: string[] }
  | { kind: 'toggle-select'; nodeId: string }
  | { kind: 'select-vertex'; selection: PolygonVertexSelection | null }
  /** One undo step. */
  | { kind: 'update-item'; itemId: string; changes: Partial<CanvasItem> }
  | { kind: 'update-items'; updates: Array<{ itemId: string; changes: Partial<CanvasItem> }> }
  | { kind: 'add-item'; item: CanvasItem }
  | { kind: 'set-tool'; tool: CanvasTool };

/** The editor as it is now, as `step` reads it. */
export type GestureScene = InteractionDerivedState;

export interface GestureContext {
  tool: CanvasTool;
  document: ProjectDocument;
  selectedNodeIds: readonly string[];
  scene: GestureScene;
  viewport: { zoom: number; pan: Point };
}

export interface StepResult {
  state: GestureState;
  effects: readonly GestureEffect[];
  consumed: boolean;
}
