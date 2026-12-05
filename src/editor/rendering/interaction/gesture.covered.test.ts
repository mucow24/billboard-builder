import { describe, expect, it } from 'vitest';

import { createGeneratorItem, createImageItem, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasNode } from '../../document/documentTypes';
import { createGroupNode } from '../../document/sceneGraph';
import { ctxOf, docOf, effectsOf, last, LEFT_PRESS, move, playPure, press, release } from '../../../test/gestureTable';
import { IDLE_STATE } from './gesture';
import type { GestureContext, GestureEffect, PressTarget, StepResult } from './gestureTypes';
import { NO_MODIFIERS } from './modifiers';

// The gesture machine's rows for a press on an unselected item that covers
// the selection (E9, ported from the hook test: each title is the old test's,
// H79 to H90 of the E9 ledger in docs/reviews/progress/pr-13b.md; the loop
// runs two titles over four cases, as the old one did).

const bottom = createRectangleItem({ id: 'bottom', x: 0, y: 0, width: 300, height: 300 });
const top = createRectangleItem({ id: 'top', x: 100, y: 100, width: 100, height: 100 });
const elsewhere = createRectangleItem({ id: 'elsewhere', x: 600, y: 600, width: 50, height: 50 });
const overlap = { x: 150, y: 150 };
const dragEnd = { x: 190, y: 170 };
const onTop: PressTarget = { kind: 'item', itemId: 'top', nodeId: 'top' };
const select = (nodeId: string): GestureEffect => ({ kind: 'select', nodeId });

/** Presses the top item at the overlap and releases without moving. */
const click = (ctx: GestureContext) => [press(ctx, onTop, overlap, LEFT_PRESS), release(ctx, overlap, NO_MODIFIERS)];

/** Presses the top item at the overlap, moves to `dragEnd` and releases. */
const drag = (ctx: GestureContext) => [press(ctx, onTop, overlap, LEFT_PRESS), move(ctx, dragEnd, NO_MODIFIERS, 1), release(ctx, dragEnd, NO_MODIFIERS)];

/** The ids a release wrote geometry to, sorted. */
function movedItemIds(result: StepResult): string[] {
  return result.effects
    .flatMap((effect) => (effect.kind === 'update-item' ? [effect.itemId] : effect.kind === 'update-items' ? effect.updates.map((update) => update.itemId) : []))
    .sort();
}

const cases: Array<{ name: string; nodes: CanvasNode[]; selectedNodeIds: string[]; moved: string[] }> = [
  { name: 'a single covered item', nodes: [bottom, top], selectedNodeIds: ['bottom'], moved: ['bottom'] },
  { name: 'a multi-selection with one item covered', nodes: [bottom, top, elsewhere], selectedNodeIds: ['bottom', 'elsewhere'], moved: ['bottom', 'elsewhere'] },
  { name: 'a selected group with one item covered', nodes: [{ ...createGroupNode([bottom]), id: 'group' }, top], selectedNodeIds: ['group'], moved: ['bottom'] },
  // Drilled into the group: child A is selected, its sibling B covers it.
  { name: 'a drilled-in child covered by a sibling', nodes: [{ ...createGroupNode([bottom, top]), id: 'group' }], selectedNodeIds: ['bottom'], moved: ['bottom'] },
];

describe('step: pressing an unselected item that covers the selection', () => {
  for (const testCase of cases) {
    const ctx = ctxOf(docOf(testCase.nodes), testCase.selectedNodeIds, 1, 'select');

    it(`selects the pressed item on a click over ${testCase.name}`, () => {
      const results = playPure(ctx, click(ctx), IDLE_STATE);
      // Nothing is decided until the button comes back up.
      expect(effectsOf(results)).toEqual([[], [{ kind: 'select-vertex', selection: null }, select('top')]]);
      expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    });

    it(`moves the selection on a drag from over ${testCase.name}`, () => {
      const results = playPure(ctx, drag(ctx), IDLE_STATE);
      expect(effectsOf(results).flat().filter((effect) => effect.kind === 'select')).toEqual([]);
      expect(movedItemIds(last(results))).toEqual(testCase.moved);
      expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    });
  }

  it('selects the pressed item at once when the selection is not under the pointer', () => {
    const ctx = ctxOf(docOf([bottom, top, elsewhere]), ['elsewhere'], 1, 'select');
    const results = playPure(ctx, [press(ctx, onTop, overlap, LEFT_PRESS)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[select('top')]]);
  });

  it('still adds the pressed item to the selection on shift-press', () => {
    const ctx = ctxOf(docOf([bottom, top]), ['bottom'], 1, 'select');
    const results = playPure(ctx, [press(ctx, onTop, overlap, { ...LEFT_PRESS, mods: { ...NO_MODIFIERS, shift: true } })], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[{ kind: 'toggle-select', nodeId: 'top' }]]);
  });

  it('picks up the pressed item when the selection underneath is locked or a generator', () => {
    const lockedBottom = { ...bottom, id: 'locked-bottom', locked: true };
    const generator = { ...createGeneratorItem('noise', 800, 600), id: 'generator' };
    for (const under of [lockedBottom, generator]) {
      const ctx = ctxOf(docOf([under, top]), [under.id], 1, 'select');
      const results = playPure(ctx, drag(ctx), IDLE_STATE);
      expect(effectsOf(results)[0]).toEqual([select('top')]);
      expect(movedItemIds(last(results))).toEqual(['top']);
    }
  });

  it('addresses the pressed item, not the covered selection, on double-click', () => {
    const topImage = {
      ...createImageItem({ src: 'data:image/png;base64,AAA', mimeType: 'image/png', originalWidth: 100, originalHeight: 100 }),
      id: 'top',
      x: 100,
      y: 100,
      width: 100,
      height: 100,
    };
    const ctx = ctxOf(docOf([bottom, topImage]), ['bottom'], 1, 'select');
    // The first click of the pair selects the top image (play applies it), and the second press opens its crop.
    const results = playPure(
      ctx,
      [press(ctx, onTop, overlap, { ...LEFT_PRESS, serial: 1 }), release(ctx, overlap, NO_MODIFIERS), press(ctx, onTop, overlap, { ...LEFT_PRESS, serial: 2, timeMs: 100 })],
      IDLE_STATE,
    );
    expect(effectsOf(results)[1]).toContainEqual(select('top'));
    expect(last(results).state.crop?.itemId).toBe('top');
    // Condition 1 of 4.5's check: the record of the first press is kept
    // through the press itself (a covered press is a pending click, and no
    // second step of the press clears it) and through its release, which
    // selects; the second press uses it up. Each moment is read apart, so a
    // clear at the press and a clear at the release fail different lines.
    const firstPress = { itemId: 'top', nodeId: 'top', at: 0, clientX: 150, clientY: 150, pressSerial: 1 };
    expect(results[0].state.gesture.kind).toBe('pending-click');
    expect(results[0].state.lastItemPress).toEqual(firstPress);
    expect(results[1].state.gesture.kind).toBe('idle');
    expect(results[1].state.lastItemPress).toEqual(firstPress);
    expect(last(results).state.lastItemPress).toBeNull();
  });
});
