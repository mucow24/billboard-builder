import type { PolygonVertexSelection } from '../../core/editorState';
import type { CanvasItem, CanvasTool, ImageCanvasItem, ProjectDocument } from '../../document/documentTypes';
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
}

export type GestureEvent =
  | { type: 'move'; at: PointerSample; buttons: number; mods: Modifiers }
  /** `at` is null when there is no canvas element to place the release on. */
  | { type: 'release'; at: PointerSample | null; mods: Modifiers }
  /** Blur, pointercancel, a no-button move with no canvas element. */
  | { type: 'cancel' }
  /** Escape, from a listener that knows whether a text field has the focus. */
  | { type: 'key'; key: 'Escape'; inEditableField: boolean }
  /** The tool, the document, the selection or the viewport changed (dispatched from one layout effect). */
  | { type: 'context-changed' }
  // TRANSITIONAL, until E9: the press handlers still build their gesture.
  | { type: 'begin'; gesture: InteractionSession | PendingClick | PendingMarquee | CropDrag }
  // TRANSITIONAL, until E8c: a double-click decides crop entry.
  | { type: 'crop-enter'; itemId: string }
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
  /** TRANSITIONAL, until E8b moves crop mode into the state: the crop preview drawn in place of its image. */
  cropPreview: ImageCanvasItem | null;
}

export interface StepResult {
  state: GestureState;
  effects: readonly GestureEffect[];
  consumed: boolean;
}
