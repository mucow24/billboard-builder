import { expect } from 'vitest';

import { toggleSelectionNode } from '../editor/core/selectionOps';
import { createDefaultProjectDocument } from '../editor/document/documentDefaults';
import type { CanvasItem, CanvasNode, CanvasTool, ProjectDocument } from '../editor/document/documentTypes';
import { buildSnapCandidates } from '../editor/geometry/snapping';
import type { Point } from '../editor/geometry/transform2d';
import { step } from '../editor/rendering/interaction/gesture';
import { renderedItemsOf, selectionFramesOf } from '../editor/rendering/interaction/gestureDrags';
import type { GestureContext, GestureEvent, GestureState, PressTarget, StepResult } from '../editor/rendering/interaction/gestureTypes';
import { NO_MODIFIERS, type Modifiers } from '../editor/rendering/interaction/modifiers';
import { getItemAABB } from '../editor/rendering/interaction/selectionGeometry';
import { deriveScene } from '../editor/rendering/interaction/useInteractionDerivedState';

/*
 * The helpers of the gesture machine's table tests (interaction/gesture.*.test.ts):
 * a context, pointer samples, the events, and play, which folds step. No
 * parameter is optional or defaulted: a row says everything it means.
 */

export const docOf = (nodes: CanvasNode[]): ProjectDocument => ({ ...createDefaultProjectDocument(), nodes });

export function ctxOf(document: ProjectDocument, selectedNodeIds: string[], zoom: number, tool: CanvasTool): GestureContext {
  return {
    tool,
    document,
    selectedNodeIds,
    scene: deriveScene(document, selectedNodeIds),
    viewport: { zoom, pan: { x: 0, y: 0 } },
  };
}

/** A sample at a canvas point, with the context's zoom and no pan. */
export const at = (ctx: GestureContext, point: Point) => ({
  viewport: { x: point.x * ctx.viewport.zoom, y: point.y * ctx.viewport.zoom },
  canvas: point,
  timeMs: 0,
});

/** The id every press of these rows mints for the item a create session would add. */
export const NEW_ITEM_ID = 'new-item';

/** How a press was made: its button and keys, whether it had a native event, and when. */
export interface PressInput {
  button: number;
  mods: Modifiers;
  native: boolean;
  timeMs: number;
}

/** A plain left press with a native event, at time 0. */
export const LEFT_PRESS: PressInput = { button: 0, mods: NO_MODIFIERS, native: true, timeMs: 0 };

export const press = (ctx: GestureContext, target: PressTarget, point: Point, input: PressInput): GestureEvent => ({
  type: 'press',
  target,
  at: { ...at(ctx, point), timeMs: input.timeMs },
  button: input.button,
  mods: input.mods,
  native: input.native,
  newItemId: NEW_ITEM_ID,
});

export const itemDoublePress = (itemId: string): GestureEvent => ({ type: 'item-double-press', itemId });

export const begin = (gesture: Extract<GestureEvent, { type: 'begin' }>['gesture']): GestureEvent => ({ type: 'begin', gesture });

export const move = (ctx: GestureContext, point: Point, mods: Modifiers, buttons: number): GestureEvent => ({
  type: 'move',
  at: at(ctx, point),
  buttons,
  mods,
});

export const release = (ctx: GestureContext, point: Point | null, mods: Modifiers): GestureEvent => ({
  type: 'release',
  at: point ? at(ctx, point) : null,
  mods,
});

export const cancel: GestureEvent = { type: 'cancel' };
export const escape = (inEditableField: boolean, heldElsewhere: boolean): GestureEvent => ({
  type: 'key',
  key: 'Escape',
  inEditableField,
  heldElsewhere,
});
export const contextChanged: GestureEvent = { type: 'context-changed' };
export const cropCommit: GestureEvent = { type: 'crop-commit' };

/** An event, or a rerender with another editor from then on: play dispatches context-changed for it. */
export type Script = Array<GestureEvent | { ctx: GestureContext }>;

/**
 * The selection after an event's effects, as the store would make it, or
 * null when they select nothing: `select`, `select-exactly` and `toggle-select`.
 */
function selectionAfter(selectedNodeIds: readonly string[], effects: StepResult['effects']): string[] | null {
  let selection: string[] | null = null;
  for (const effect of effects) {
    const before = selection ?? [...selectedNodeIds];
    if (effect.kind === 'select') selection = effect.nodeId === null ? [] : [effect.nodeId];
    if (effect.kind === 'select-exactly') selection = [...effect.nodeIds];
    if (effect.kind === 'toggle-select') selection = toggleSelectionNode(before, effect.nodeId);
  }
  return selection;
}

/**
 * Folds step over a script and returns each entry's result. After an event
 * whose effects change the selection, the selection is applied to the
 * context, as the store and the rerender would, and context-changed is
 * dispatched; the state it returns is the one recorded for the event (the
 * types document's section 6). A `{ ctx }` entry is a rerender: its slot
 * records the context-changed it dispatches.
 */
export function play(ctx: GestureContext, script: Script, from: GestureState): StepResult[] {
  let state = from;
  let current = ctx;
  const results: StepResult[] = [];
  for (const entry of script) {
    let event: GestureEvent;
    if ('ctx' in entry) {
      current = entry.ctx;
      event = contextChanged;
    } else {
      event = entry;
    }
    let result = step(state, event, current);
    const selection = selectionAfter(current.selectedNodeIds, result.effects);
    if (selection) {
      current = { ...current, selectedNodeIds: selection, scene: deriveScene(current.document, selection) };
      result = { ...result, state: step(result.state, contextChanged, current).state };
    }
    results.push(result);
    state = result.state;
  }
  return results;
}

/** Plays a script twice and requires the same states and effects: step is pure. */
export function playPure(ctx: GestureContext, script: Script, from: GestureState): StepResult[] {
  const first = play(ctx, script, from);
  expect(play(ctx, script, from)).toEqual(first);
  return first;
}

export const effectsOf = (results: StepResult[]) => results.map((result) => result.effects);

/** What the hook draws of the selection for a state in a context: the frame, the group bounds, the selected items. */
export const drawnOf = (state: GestureState, ctx: GestureContext) => selectionFramesOf(ctx.scene, state.frame, renderedItemsOf(state, ctx));

/** The document with an update-items or update-item effect applied, as the store would. */
export function documentAfter(document: ProjectDocument, effects: StepResult['effects']): ProjectDocument {
  const changesOf = new Map<string, Partial<CanvasItem>>();
  for (const effect of effects) {
    if (effect.kind === 'update-item') changesOf.set(effect.itemId, effect.changes);
    if (effect.kind === 'update-items') effect.updates.forEach(({ itemId, changes }) => changesOf.set(itemId, changes));
  }
  const apply = (nodes: CanvasNode[]): CanvasNode[] =>
    nodes.map((node) => {
      if (node.kind === 'group') return { ...node, children: apply(node.children) };
      const changes = changesOf.get(node.id);
      return changes ? ({ ...node, ...changes } as CanvasNode) : node;
    });
  return { ...document, nodes: apply(document.nodes) };
}
export const last = (results: StepResult[]) => results[results.length - 1];

/** The lines a gesture on `ids` snaps to: every other item's and the canvas's. */
export const snapOf = (document: ProjectDocument, ids: string[]) =>
  buildSnapCandidates(
    document.nodes.filter((node) => !ids.includes(node.id)).map((node) => getItemAABB(node as CanvasItem)),
    { x: 0, y: 0, width: document.canvas.width, height: document.canvas.height },
  );
