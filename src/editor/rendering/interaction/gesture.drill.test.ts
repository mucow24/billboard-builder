import { describe, expect, it } from 'vitest';

import { createImageItem, createLineItem, createRectangleItem } from '../../document/documentDefaults';
import { createGroupNode } from '../../document/sceneGraph';
import { ctxOf, docOf, effectsOf, itemDoublePress, last, LEFT_PRESS, move, playPure, press, release, type PressInput } from '../../../test/gestureTable';
import { IDLE_STATE } from './gesture';
import type { GestureContext, GestureEffect, PressTarget } from './gestureTypes';
import { NO_MODIFIERS } from './modifiers';

// The gesture machine's rows for drilling into groups (E9, ported from the
// hook test: each title is the old test's, H52 to H61 of the E9 ledger in
// docs/reviews/progress/pr-13b.md). The hook's lastDrilldownSource is the
// state's drilldownSource; an item's double-click is `item-double-press`,
// which the scene pairs until 4.5.

const plain: PressInput = { button: 0, mods: NO_MODIFIERS, native: false, timeMs: 0 };
const surfaceAt = (timeMs: number): PressInput => ({ ...LEFT_PRESS, timeMs });
const blankCanvas: PressTarget = { kind: 'canvas', surface: true };
const on = (itemId: string, nodeId: string): PressTarget => ({ kind: 'item', itemId, nodeId });
const select = (nodeId: string | null): GestureEffect => ({ kind: 'select', nodeId });

// A leaf inside a nested group inside an outer group, the outer one selected.
function nestedGroups(leaf: ReturnType<typeof createRectangleItem>) {
  const nestedGroup = { ...createGroupNode([leaf], 'Nested'), id: 'nested-group' };
  return docOf([{ ...createGroupNode([nestedGroup], 'Outer'), id: 'outer-group' }]);
}
const placedLeaf = createRectangleItem({ id: 'nested-leaf', x: 340, y: 180, width: 130, height: 76 });
const outerSelected = ctxOf(nestedGroups(placedLeaf), ['outer-group'], 1, 'select');

describe('step: a single press on a selected group', () => {
  it('does not drill into the next descendant on single click when a group is selected', () => {
    const ctx = ctxOf(nestedGroups(createRectangleItem({ id: 'nested-leaf' })), ['outer-group'], 1, 'select');
    const results = playPure(ctx, [press(ctx, on('nested-leaf', 'nested-group'), { x: 120, y: 120 }, plain)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[]]);
    expect(last(results).state.drilldownSource).toBeNull();
  });

  it('treats stage-surface descendant single-click as a no-op when a group is selected', () => {
    const results = playPure(outerSelected, [press(outerSelected, blankCanvas, { x: 360, y: 200 }, surfaceAt(0))], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[]]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    expect(last(results).state.drilldownSource).toBeNull();
  });

  it('treats selected-group descendant drag as group movement instead of drill-in', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
    const ctx = ctxOf(docOf([{ ...createGroupNode([first, second], 'Poster Group'), id: 'group-1' }]), ['group-1'], 1, 'select');
    const results = playPure(
      ctx,
      [press(ctx, on('first', 'first'), { x: 120, y: 120 }, plain), move(ctx, { x: 160, y: 150 }, NO_MODIFIERS, 1), release(ctx, { x: 160, y: 150 }, NO_MODIFIERS)],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([
      [],
      [],
      [
        {
          kind: 'update-items',
          updates: [
            { itemId: 'first', changes: expect.objectContaining({ x: 140, y: 130 }) },
            { itemId: 'second', changes: expect.objectContaining({ x: 260, y: 130 }) },
          ],
        },
      ],
    ]);
    expect(last(results).state.drilldownSource).toBeNull();
  });
});

describe('step: blank press inside a grouped straight line\'s box, off its stroke', () => {
  const line = createLineItem({ id: 'line', vertices: [{ x: 0, y: 0 }, { x: 600, y: 600 }], strokeWidth: 6 });
  const rect = createRectangleItem({ id: 'rect', x: 700, y: 700, width: 100, height: 100 });
  const lineGroup = docOf([{ ...createGroupNode([line, rect]), id: 'group' }]);
  const groupSelected = (zoom: number): GestureContext => ctxOf(lineGroup, ['group'], zoom, 'select');

  it('clears the selection and starts a marquee', () => {
    const ctx = groupSelected(1);
    const results = playPure(ctx, [press(ctx, blankCanvas, { x: 500, y: 100 }, surfaceAt(0))], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[select(null)]]);
    expect(last(results).state.gesture.kind).toBe('pending-marquee');
  });

  it('still drills into the line on a double-click there', () => {
    const ctx = groupSelected(1);
    const results = playPure(
      ctx,
      [
        press(ctx, blankCanvas, { x: 500, y: 100 }, surfaceAt(0)),
        release(ctx, { x: 500, y: 100 }, NO_MODIFIERS),
        // The first press cleared the selection (play applied it).
        press(ctx, blankCanvas, { x: 500, y: 100 }, surfaceAt(100)),
      ],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([[select(null)], [], [select('line')]]);
    expect(last(results).state.drilldownSource).toBe('stage-surface');
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  it('keeps the group selected for a press on the line\'s stroke', () => {
    const ctx = groupSelected(1);
    const results = playPure(ctx, [press(ctx, blankCanvas, { x: 300, y: 302 }, surfaceAt(0))], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[]]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  it("measures the stroke's corridor in screen pixels (#108)", () => {
    // About 10 canvas units off the line: 80 screen pixels at 800%, so off
    // its stroke, though inside 12 canvas units.
    const ctx = groupSelected(8);
    const results = playPure(ctx, [press(ctx, blankCanvas, { x: 307, y: 293 }, surfaceAt(0))], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[select(null)]]);
    expect(last(results).state.gesture.kind).toBe('pending-marquee');
  });
});

describe('step: a double-click drills one level in', () => {
  it('drills into the next descendant on item double-click when a group is selected', () => {
    const ctx = ctxOf(nestedGroups(createRectangleItem({ id: 'nested-leaf' })), ['outer-group'], 1, 'select');
    const inner = ctxOf(ctx.document, ['nested-group'], 1, 'select');
    const twice = (target: PressTarget, at: GestureContext) => [press(at, target, { x: 120, y: 120 }, LEFT_PRESS), press(at, target, { x: 120, y: 120 }, LEFT_PRESS)];
    const results = playPure(
      ctx,
      [...twice(on('nested-leaf', 'nested-group'), ctx), itemDoublePress('nested-leaf'), ...twice(on('nested-leaf', 'nested-leaf'), inner), itemDoublePress('nested-leaf')],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([[], [], [select('nested-group')], [], [], [select('nested-leaf')]]);
    expect(results[2].state.drilldownSource).toBe('item-hit');
    expect(last(results).state.drilldownSource).toBe('item-hit');
  });

  it('drills into the next descendant on stage-surface fallback double-click when a group is selected', () => {
    const results = playPure(
      outerSelected,
      [press(outerSelected, blankCanvas, { x: 360, y: 200 }, surfaceAt(10)), press(outerSelected, blankCanvas, { x: 360, y: 200 }, surfaceAt(120))],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([[], [select('nested-group')]]);
    expect(last(results).state.drilldownSource).toBe('stage-surface');
  });

  it('keeps grouped-image double-click drill-in precedence before entering crop mode', () => {
    const groupedImage = {
      ...createImageItem({ src: 'data:image/png;base64,AAA', mimeType: 'image/png', originalWidth: 160, originalHeight: 90 }),
      id: 'grouped-image',
    };
    const ctx = ctxOf(docOf([{ ...createGroupNode([groupedImage], 'Images'), id: 'image-group' }]), ['image-group'], 1, 'select');
    const imageSelected = ctxOf(ctx.document, ['grouped-image'], 1, 'select');
    const target = on('grouped-image', 'grouped-image');
    const results = playPure(
      ctx,
      [
        press(ctx, target, { x: 140, y: 140 }, LEFT_PRESS),
        press(ctx, target, { x: 140, y: 140 }, LEFT_PRESS),
        itemDoublePress('grouped-image'),
        { ctx: imageSelected },
        press(imageSelected, target, { x: 140, y: 140 }, LEFT_PRESS),
        press(imageSelected, target, { x: 140, y: 140 }, LEFT_PRESS),
        itemDoublePress('grouped-image'),
      ],
      IDLE_STATE,
    );
    // The first double-click drills in and enters no crop mode; on the image, now selected, it enters crop mode and selects nothing.
    expect(effectsOf(results)[2]).toEqual([select('grouped-image')]);
    expect(results[2].state.crop).toBeNull();
    expect(last(results).effects).toEqual([]);
    expect(last(results).state.crop).toMatchObject({ itemId: 'grouped-image', previewItem: { crop: groupedImage.crop } });
  });
});
