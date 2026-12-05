import { act } from '@testing-library/react';

import type { PolygonVertexSelection } from '../editor/core/editorState';
import type { CanvasItem, CanvasTool } from '../editor/document/documentTypes';
import type { Point } from '../editor/geometry/transform2d';
import type { GestureEffect, PressTarget, ScenePress, ViewportBox } from '../editor/rendering/interaction/gestureTypes';

/**
 * The editor's action for each gesture effect, as the hook tests spy on
 * them (CanvasStage's `run` calls the store's and the viewport's own).
 */
export interface EffectCallbacks {
  onSelectNode: (nodeId: string | undefined) => void;
  onSelectNodes: (nodeIds: string[]) => void;
  onToggleSelectNode: (nodeId: string) => void;
  onSelectPolygonVertex: (selection: PolygonVertexSelection | null) => void;
  onUpdateItem: (itemId: string, changes: Partial<CanvasItem>) => void;
  /** Null: each update goes to onUpdateItem. */
  onUpdateItems: ((updates: Array<{ itemId: string; changes: Partial<CanvasItem> }>) => void) | null;
  onAddItem: (item: CanvasItem) => void;
  onSetActiveTool: (tool: CanvasTool) => void;
  onSetPan: (pan: Point) => void;
  onZoomStep: (around: Point, zoomOut: boolean) => void;
  onZoomToBox: (box: ViewportBox) => void;
}

const ignore = () => {};

/** Every effect dropped: a test spreads it and spies on the callbacks it reads. */
export const IGNORE_EFFECTS: EffectCallbacks = {
  onSelectNode: ignore,
  onSelectNodes: ignore,
  onToggleSelectNode: ignore,
  onSelectPolygonVertex: ignore,
  onUpdateItem: ignore,
  onUpdateItems: null,
  onAddItem: ignore,
  onSetActiveTool: ignore,
  onSetPan: ignore,
  onZoomStep: ignore,
  onZoomToBox: ignore,
};

/** The hook's `run`, calling each effect's callback; it reads them when an effect runs, so a test may swap one later. */
export function runThrough(callbacks: EffectCallbacks): (effect: GestureEffect) => void {
  return (effect) => {
    switch (effect.kind) {
      case 'select':
        return callbacks.onSelectNode(effect.nodeId ?? undefined);
      case 'select-exactly':
        return callbacks.onSelectNodes(effect.nodeIds);
      case 'toggle-select':
        return callbacks.onToggleSelectNode(effect.nodeId);
      case 'select-vertex':
        return callbacks.onSelectPolygonVertex(effect.selection);
      case 'update-item':
        return callbacks.onUpdateItem(effect.itemId, effect.changes);
      case 'update-items':
        if (callbacks.onUpdateItems) return callbacks.onUpdateItems(effect.updates);
        return effect.updates.forEach(({ itemId, changes }) => callbacks.onUpdateItem(itemId, changes));
      case 'add-item':
        return callbacks.onAddItem(effect.item);
      case 'set-tool':
        return callbacks.onSetActiveTool(effect.tool);
      case 'set-pan':
        return callbacks.onSetPan(effect.pan);
      case 'zoom-step':
        return callbacks.onZoomStep(effect.around, effect.zoomOut);
      case 'zoom-to-box':
        return callbacks.onZoomToBox(effect.box);
    }
  };
}

/** The viewport of the hook tests: no zoom or pan, and a 1280 by 720 viewport. */
export const PLAIN_VIEWPORT = { zoom: 1, pan: { x: 0, y: 0 }, size: { width: 1280, height: 720 } };

/** The hook's readPan when no wheel has moved the view since the render: the drawn pan. */
export const readPlainPan = () => PLAIN_VIEWPORT.pan;

/*
 * Presses as the scene reports them to the interaction hook (ScenePress, 4.5
 * (3a)): a target, the native event of its mousedown, and the viewport point.
 * No parameter is optional or defaulted.
 */

/** The native event of a press with `button` and the keys given, the button held. */
export const mouseDown = (button: number, keys: { shiftKey: boolean; altKey: boolean }): MouseEvent =>
  new MouseEvent('mousedown', { button, buttons: button === 1 ? 4 : button === 2 ? 2 : 1, shiftKey: keys.shiftKey, altKey: keys.altKey });

/** A left press with no keys. */
export const leftDown = (): MouseEvent => mouseDown(0, { shiftKey: false, altKey: false });

/**
 * A press as the browser makes it: the window's pointerdown first (the
 * hook's press counter hears it before Pixi), then the target's report. A
 * press made without it shares its number with the one before, so the two
 * never pair into a double-click.
 */
export function countedPress(press: ScenePress, target: PressTarget, point: Point, nativeEvent: MouseEvent): void {
  window.dispatchEvent(new Event('pointerdown'));
  press(target, nativeEvent, point);
}

/** The keys a pointer event carries. */
export interface PointerKeys {
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

export const NO_KEYS: PointerKeys = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };

/**
 * The window's pointer events, the hook's one event source (4.5, 3b): the
 * primary mouse pointer at a client point, with `buttons` held after the
 * event and the keys given. Not wrapped in act.
 */
export function pointerMove(point: Point, buttons: number, keys: PointerKeys): void {
  window.dispatchEvent(new PointerEvent('pointermove', { clientX: point.x, clientY: point.y, buttons, ...keys }));
}

/** The last button's release: a pointerup with no button held. */
export function pointerUp(point: Point, keys: PointerKeys): void {
  window.dispatchEvent(new PointerEvent('pointerup', { clientX: point.x, clientY: point.y, button: 0, buttons: 0, ...keys }));
}

/**
 * A double-click on `target` through the hook: two counted left presses at
 * `point`, the first released at the window between them. Each step is an
 * act of its own, so it is not called inside act. `read` gives the hook's
 * current press.
 */
export function doubleClickThroughHook(read: () => ScenePress, target: PressTarget, point: Point): void {
  act(() => countedPress(read(), target, point, leftDown()));
  act(() => pointerUp(point, NO_KEYS));
  act(() => countedPress(read(), target, point, leftDown()));
}
