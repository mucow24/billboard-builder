import { expect } from 'vitest';

import { toggleSelectionNode } from '../editor/core/selectionOps';
import {
  createDefaultProjectDocument,
  createEllipseItem,
  createImageItem,
  createLineItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../editor/document/documentDefaults';
import type { CanvasItem, CanvasNode, CanvasTool, ImageCanvasItem, ProjectDocument } from '../editor/document/documentTypes';
import type { Point } from '../editor/geometry/transform2d';
import { guidesOf, step } from '../editor/rendering/interaction/gesture';
import { renderedItemsOf, selectionFramesOf } from '../editor/rendering/interaction/gestureDrags';
import type { GestureContext, GestureEvent, GestureState, PressTarget, StepResult } from '../editor/rendering/interaction/gestureTypes';
import { NO_MODIFIERS, type Modifiers } from '../editor/rendering/interaction/modifiers';
import { deriveScene } from '../editor/rendering/interaction/useInteractionDerivedState';

/*
 * The helpers of the gesture machine's table tests (interaction/gesture.*.test.ts):
 * a context, pointer samples, the events, and play, which folds step. No
 * parameter is optional or defaulted: a row says everything it means.
 */

export const docOf = (nodes: CanvasNode[]): ProjectDocument => ({ ...createDefaultProjectDocument(), nodes });

/** The library id of every row's document. */
export const TABLE_DOCUMENT_ID = 'table-document';

export function ctxOf(document: ProjectDocument, selectedNodeIds: string[], zoom: number, tool: CanvasTool): GestureContext {
  return {
    tool,
    document,
    documentId: TABLE_DOCUMENT_ID,
    selectedNodeIds,
    vertexSelection: null,
    scene: deriveScene(document, selectedNodeIds),
    viewport: { zoom, pan: { x: 0, y: 0 }, size: { width: 1280, height: 720 } },
    spaceHeld: false,
    altHeld: false,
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

/** How a press was made: its button and keys, when, and its place among the page's presses. */
export interface PressInput {
  button: number;
  mods: Modifiers;
  timeMs: number;
  serial: number;
}

/** A plain left press at time 0, numbered 0: two of them never pair into a double-click. */
export const LEFT_PRESS: PressInput = { button: 0, mods: NO_MODIFIERS, timeMs: 0, serial: 0 };

export const press = (ctx: GestureContext, target: PressTarget, point: Point, input: PressInput): GestureEvent => ({
  type: 'press',
  target,
  at: { ...at(ctx, point), timeMs: input.timeMs },
  button: input.button,
  mods: input.mods,
  newItemId: NEW_ITEM_ID,
  serial: input.serial,
  pan: ctx.viewport.pan,
});

export const move = (ctx: GestureContext, point: Point, mods: Modifiers, buttons: number): GestureEvent => ({
  type: 'move',
  at: at(ctx, point),
  buttons,
  mods,
});

export const release = (ctx: GestureContext, point: Point, mods: Modifiers): GestureEvent => ({
  type: 'release',
  at: at(ctx, point),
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
/** A modifier key pressed or released with the pointer still: the keys held after it. */
export const keys = (mods: Modifiers): GestureEvent => ({ type: 'keys', mods });

/** An event, or a rerender with another editor from then on: play dispatches context-changed for it. */
export type Script = Array<GestureEvent | { ctx: GestureContext }>;

/**
 * A double-click on `target` at `point`: a left press numbered `serial` among
 * the page's presses, its release, and the next press 100 ms after the first,
 * which step pairs with it.
 */
export const doubleClick = (ctx: GestureContext, target: PressTarget, point: Point, serial: number): Script => [
  press(ctx, target, point, { ...LEFT_PRESS, serial, timeMs: 0 }),
  release(ctx, point, NO_MODIFIERS),
  press(ctx, target, point, { ...LEFT_PRESS, serial: serial + 1, timeMs: 100 }),
];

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
 * whose effects change the selection, the selection (and the polygon vertex
 * selected) is applied to the context, as the store and the rerender would, and context-changed is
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
    // The polygon vertex selected, as the store keeps it: the context reads it.
    for (const effect of result.effects) {
      if (effect.kind === 'select-vertex') current = { ...current, vertexSelection: effect.selection };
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
export const drawnOf = (state: GestureState, ctx: GestureContext) => selectionFramesOf(ctx.scene, state.frame, renderedItemsOf(state, ctx.scene));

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

/*
 * The deleted gesture golden table (gestureGolden.test.ts and its recordings
 * at 8e2c9434^): rows that replay one of its recorded gestures through step
 * take its scene, its inputs and its recorded result.
 */

/** The table's siblings, the lines its gestures snap to with its stage's. */
export const GOLDEN_SIBLINGS: CanvasItem[] = [
  createRectangleItem({ id: 'sib-rect', x: 620, y: 90, width: 150, height: 100 }),
  createTextItem({ id: 'sib-text', x: 100, y: 560, width: 320, height: 96 }),
  createEllipseItem({ id: 'sib-ellipse', x: 820, y: 480, width: 160, height: 90, rotation: 30 }),
];

/** The table's document: its siblings, then `nodes`, on its 1200 by 800 stage. */
export function goldenDocOf(nodes: CanvasNode[]): ProjectDocument {
  const document = docOf([...GOLDEN_SIBLINGS, ...nodes]);
  return { ...document, canvas: { ...document.canvas, width: 1200, height: 800 } };
}

/** The table's image: a 400 by 300 picture drawn 200 by 150 at (300, 300). */
export const goldenImage = (id: string, preserveAspectRatio: boolean, rotation: number): ImageCanvasItem => ({
  ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300, x: 300, y: 300, width: 200, height: 150 }),
  id,
  rotation,
  preserveAspectRatio,
});

export const GOLDEN_PENTAGON = createPolygonItem({
  id: 'pentagon',
  vertices: [{ x: 300, y: 300 }, { x: 480, y: 320 }, { x: 520, y: 420 }, { x: 380, y: 470 }, { x: 290, y: 400 }],
});
export const GOLDEN_BENT_LINE = createLineItem({ id: 'bent-line', vertices: [{ x: 300, y: 300 }, { x: 420, y: 380 }, { x: 520, y: 330 }] });
export const GOLDEN_STRAIGHT_LINE = createLineItem({ id: 'straight-line', vertices: [{ x: 300, y: 300 }, { x: 500, y: 360 }] });

/** The table's variants by name: a zoom and the keys held through the moves. */
export const GOLDEN_VARIANTS: Record<string, { zoom: number; mods: Modifiers }> = {
  'z0.28': { zoom: 0.28, mods: NO_MODIFIERS },
  z1: { zoom: 1, mods: NO_MODIFIERS },
  z8: { zoom: 8, mods: NO_MODIFIERS },
  'shift z1': { zoom: 1, mods: { ...NO_MODIFIERS, shift: true } },
  'alt z1': { zoom: 1, mods: { ...NO_MODIFIERS, alt: true } },
  'ctrl z1': { zoom: 1, mods: { ...NO_MODIFIERS, ctrl: true } },
};

/** The table's gesture: a plain press at `from`, moves half way and all the way by `by`, released there. */
export function goldenGesture(ctx: GestureContext, target: PressTarget, from: Point, by: Point, mods: Modifiers): Script {
  const end = { x: from.x + by.x, y: from.y + by.y };
  return [
    press(ctx, target, from, LEFT_PRESS),
    move(ctx, { x: from.x + by.x / 2, y: from.y + by.y / 2 }, mods, 1),
    move(ctx, end, mods, 1),
    release(ctx, end, mods),
  ];
}

/** Numbers rounded to 1e-9, and -0 written as 0, as the table wrote them. */
export function rounded(value: unknown): unknown {
  if (typeof value === 'number') {
    const result = Math.round(value * 1e9) / 1e9;
    return Object.is(result, -0) ? 0 : result;
  }
  if (Array.isArray(value)) return value.map(rounded);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined).map(([key, entry]) => [key, rounded(entry)]));
  }
  return value;
}

/** What a golden gesture drew at its last move (its guides) and what its release did, rounded. */
export const goldenResultOf = (results: StepResult[]) => ({
  guides: rounded(guidesOf(results[results.length - 2].state)),
  effects: rounded(last(results).effects),
});
