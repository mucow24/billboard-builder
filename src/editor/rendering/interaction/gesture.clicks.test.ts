import { describe, expect, it } from 'vitest';

import { createRectangleItem } from '../../document/documentDefaults';
import { createGroupNode } from '../../document/sceneGraph';
import { ctxOf, docOf, effectsOf, last, move, playPure, press, release, type PressInput } from '../../../test/gestureTable';
import { IDLE_STATE } from './gesture';
import type { GestureEffect, PressTarget } from './gestureTypes';
import { NO_MODIFIERS, type Modifiers } from './modifiers';

// The gesture machine's rows for an item press: click or drag, Shift's
// toggle, and the pickup (E9, ported from the hook test: each title is the
// old test's, H34 to H36 and H40 to H48 of the E9 ledger in
// docs/reviews/progress/pr-13b.md). The old tests pressed through
// handleItemPointerDown without a native event: no Alt, the left button,
// Shift as given (`native: false`).

const SHIFT: Modifiers = { ...NO_MODIFIERS, shift: true };
const plain: PressInput = { button: 0, mods: NO_MODIFIERS, native: false, timeMs: 0, serial: 0 };
const shifted: PressInput = { ...plain, mods: SHIFT };
const on = (itemId: string, nodeId: string): PressTarget => ({ kind: 'item', itemId, nodeId });
const select = (nodeId: string): GestureEffect => ({ kind: 'select', nodeId });

const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
const group = { ...createGroupNode([first, second], 'Poster Group'), id: 'group-1' };
const grouped = ctxOf(docOf([group]), [], 1, 'select');

describe('step: click-versus-drag thresholds are in screen pixels', () => {
  const r = createRectangleItem({ id: 'r', x: 200, y: 120, width: 120, height: 80 });

  it('at 800% a 16-screen-pixel drag of an unselected item moves it', () => {
    const ctx = ctxOf(docOf([r]), [], 8, 'select');
    const end = { x: 220 + 16 / 8, y: 140 };
    const results = playPure(ctx, [press(ctx, on('r', 'r'), { x: 220, y: 140 }, plain), move(ctx, end, NO_MODIFIERS, 1), release(ctx, end, NO_MODIFIERS)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[select('r')], [], [{ kind: 'update-item', itemId: 'r', changes: expect.objectContaining({ x: 202, y: 120 }) }]]);
  });

  it('at 10% a Shift-click with a pixel of jitter on a selected item toggles it and moves nothing', () => {
    const big = createRectangleItem({ id: 'r', x: 2000, y: 1200, width: 1200, height: 800 });
    const ctx = ctxOf(docOf([big]), ['r'], 0.1, 'select');
    const end = { x: 2200 + 1 / 0.1, y: 1400 };
    const results = playPure(ctx, [press(ctx, on('r', 'r'), { x: 2200, y: 1400 }, shifted), move(ctx, end, SHIFT, 1), release(ctx, end, SHIFT)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[], [], [{ kind: 'toggle-select', nodeId: 'r' }]]);
  });

  it('at 800% Shift locks a drag to its axis once it has gone 6 screen pixels', () => {
    const ctx = ctxOf(docOf([r]), ['r'], 8, 'select');
    // 16 x 8 screen pixels: 2 x 1 canvas units.
    const results = playPure(ctx, [press(ctx, on('r', 'r'), { x: 220, y: 140 }, plain), move(ctx, { x: 222, y: 141 }, SHIFT, 1)], IDLE_STATE);
    expect(last(results).state.gesture).toMatchObject({ kind: 'drag', axisLock: 'x', previewItem: { x: 202, y: 120 } });
  });
});

describe('step: Shift on an item', () => {
  it('toggles selection instead of dragging when shift-clicking an item', () => {
    const item = createRectangleItem({ id: 'toggle-me' });
    const ctx = ctxOf(docOf([item]), [], 1, 'select');
    const results = playPure(ctx, [press(ctx, on('toggle-me', 'toggle-me'), { x: 10, y: 20 }, shifted)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[{ kind: 'toggle-select', nodeId: 'toggle-me' }]]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  const selectedItem = createRectangleItem({ id: 'selected-item', x: 200, y: 120, width: 120, height: 80 });
  const selectedCtx = ctxOf(docOf([selectedItem]), ['selected-item'], 1, 'select');

  it('starts dragging instead of toggling when shift is held on an already-selected item', () => {
    const results = playPure(
      selectedCtx,
      [press(selectedCtx, on('selected-item', 'selected-item'), { x: 220, y: 140 }, shifted), move(selectedCtx, { x: 320, y: 200 }, SHIFT, 1)],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([[], []]);
    expect(results[0].state.gesture.kind).toBe('pending-click');
    expect(last(results).state.gesture.kind).toBe('drag');
  });

  it('toggles selection on mouseup when shift-clicking an already-selected item without dragging', () => {
    const results = playPure(
      selectedCtx,
      [press(selectedCtx, on('selected-item', 'selected-item'), { x: 220, y: 140 }, shifted), release(selectedCtx, { x: 220, y: 140 }, NO_MODIFIERS)],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([[], [{ kind: 'toggle-select', nodeId: 'selected-item' }]]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });
});

describe('step: a press on a selection, and the pickup', () => {
  it('starts a group drag when clicking an already-selected item in a multi-selection', () => {
    const ctx = ctxOf(docOf([first, second]), ['first', 'second'], 1, 'select');
    const results = playPure(ctx, [press(ctx, on('first', 'first'), { x: 120, y: 120 }, plain)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[]]);
    expect(last(results).state.gesture.kind).toBe('group-drag');
  });

  it('selects a group without committing movement when clicking grouped content that is not already selected', () => {
    const results = playPure(grouped, [press(grouped, on('first', 'group-1'), { x: 120, y: 120 }, plain), release(grouped, { x: 120, y: 120 }, NO_MODIFIERS)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[select('group-1')], []]);
    expect(results[0].state.gesture).toMatchObject({ kind: 'group-drag', pickup: true });
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  const pickupItem = createRectangleItem({ id: 'pickup-item', x: 100, y: 100, width: 80, height: 40 });
  const pickupCtx = ctxOf(docOf([pickupItem]), [], 1, 'select');

  it('starts a pickup drag for an unselected leaf item after the pointer moves', () => {
    const results = playPure(pickupCtx, [press(pickupCtx, on('pickup-item', 'pickup-item'), { x: 120, y: 120 }, plain), move(pickupCtx, { x: 150, y: 145 }, NO_MODIFIERS, 1)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[select('pickup-item')], []]);
    expect(results[0].state.gesture).toMatchObject({ kind: 'drag', pickup: true });
    expect(last(results).state.gesture).toMatchObject({ kind: 'drag', previewItem: { x: 130, y: 125 } });
  });

  it('starts a pickup drag for an unselected group after the pointer moves', () => {
    const results = playPure(grouped, [press(grouped, on('first', 'group-1'), { x: 120, y: 120 }, plain), move(grouped, { x: 160, y: 150 }, NO_MODIFIERS, 1)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[select('group-1')], []]);
    expect(last(results).state.gesture).toMatchObject({ kind: 'group-drag', pickup: true });
  });

  it('commits a pickup drag for an unselected leaf item on mouseup when move events were missed', () => {
    const results = playPure(pickupCtx, [press(pickupCtx, on('pickup-item', 'pickup-item'), { x: 120, y: 120 }, plain), release(pickupCtx, { x: 170, y: 150 }, NO_MODIFIERS)], IDLE_STATE);
    expect(last(results).effects).toEqual([{ kind: 'update-item', itemId: 'pickup-item', changes: expect.objectContaining({ x: 150, y: 130 }) }]);
  });

  it('commits a pickup drag for an unselected group on mouseup when move events were missed', () => {
    const results = playPure(grouped, [press(grouped, on('first', 'group-1'), { x: 120, y: 120 }, plain), release(grouped, { x: 180, y: 150 }, NO_MODIFIERS)], IDLE_STATE);
    expect(last(results).effects).toEqual([
      {
        kind: 'update-items',
        updates: [
          { itemId: 'first', changes: expect.objectContaining({ x: 160, y: 130 }) },
          { itemId: 'second', changes: expect.objectContaining({ x: 280, y: 130 }) },
        ],
      },
    ]);
  });
});
