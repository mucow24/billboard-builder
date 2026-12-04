import { describe, expect, it } from 'vitest';

import { createGeneratorItem, createLineItem, createPolygonItem, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasNode } from '../../document/documentTypes';
import { createGroupNode } from '../../document/sceneGraph';
import type { Point } from '../../geometry/transform2d';
import { ctxOf, docOf, effectsOf, last, move, playPure, press, release, type PressInput } from '../../../test/gestureTable';
import { IDLE_STATE } from './gesture';
import { isSession, type GestureContext, type PressTarget } from './gestureTypes';
import { NO_MODIFIERS } from './modifiers';

// The gesture machine's rows for selections that cannot move: a lock on,
// under or around a selected node, or a generator (E9, ported from the hook
// test: each title is the old test's, H77, H78 and H107 to H120 of the E9
// ledger in docs/reviews/progress/pr-13b.md). The old tests' reads of the
// hook's selectionLocked and selectionHasGenerator are kept as hook tests
// until 4.5 (useCanvasInteractionSession.derived.test.tsx). Presses have no
// native event, as the old tests' did.

const plain: PressInput = { button: 0, mods: NO_MODIFIERS, native: false, timeMs: 0, serial: 0 };
const shifted: PressInput = { ...plain, mods: { ...NO_MODIFIERS, shift: true } };
const body = (itemId: string, nodeId: string): PressTarget => ({ kind: 'item', itemId, nodeId });
const handle = (itemId: string, which: Extract<PressTarget, { kind: 'handle' }>['handle']): PressTarget => ({ kind: 'handle', owner: { itemId }, handle: which });
const frameHandle = (which: Extract<PressTarget, { kind: 'handle' }>['handle']): PressTarget => ({ kind: 'handle', owner: 'selection', handle: which });

/** Each press on its own, from idle: none starts a gesture or writes anything. */
function expectNoneStarts(ctx: GestureContext, presses: Array<[PressTarget, Point]>) {
  for (const [target, point] of presses) {
    const results = playPure(ctx, [press(ctx, target, point, plain)], IDLE_STATE);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    expect(last(results).effects.filter((effect) => effect.kind === 'update-item' || effect.kind === 'update-items')).toEqual([]);
  }
}

const unlocked = createRectangleItem({ id: 'unlocked', x: 100, y: 100, width: 80, height: 40 });
const lockedSibling = createRectangleItem({ id: 'locked', x: 220, y: 100, width: 80, height: 40, locked: true });
const mixed = ctxOf(docOf([unlocked, lockedSibling]), ['unlocked', 'locked'], 1, 'select');

describe('step: locked selections', () => {
  it('blocks group drag when any selected item is locked', () => {
    expectNoneStarts(mixed, [[body('unlocked', 'unlocked'), { x: 140, y: 120 }]]);
  });

  it('treats a selected group as locked when a group nested inside it is locked', () => {
    const innerA = createRectangleItem({ id: 'inner-a', x: 100, y: 100, width: 80, height: 40 });
    const innerB = createRectangleItem({ id: 'inner-b', x: 220, y: 100, width: 80, height: 40 });
    const loose = createRectangleItem({ id: 'loose', x: 340, y: 100, width: 80, height: 40 });
    const inner = { ...createGroupNode([innerA, innerB], 'Inner'), id: 'inner', locked: true };
    const ctx = ctxOf(docOf([{ ...createGroupNode([inner, loose], 'Outer'), id: 'outer' }]), ['outer'], 1, 'select');
    expectNoneStarts(ctx, [[body('loose', 'outer'), { x: 380, y: 120 }]]);
  });

  it('refuses to resize, rotate or drag a selected locked item', () => {
    const locked = createRectangleItem({ id: 'locked', x: 100, y: 100, width: 80, height: 40, locked: true });
    const ctx = ctxOf(docOf([locked]), ['locked'], 1, 'select');
    expectNoneStarts(ctx, [
      [handle('locked', 'bottom-right'), { x: 180, y: 140 }],
      [handle('locked', 'rotater'), { x: 140, y: 60 }],
      [body('locked', 'locked'), { x: 140, y: 120 }],
    ]);
  });

  it('refuses to move the endpoints of a selected locked line', () => {
    const line = createLineItem({ id: 'locked-line', x: 100, y: 100, locked: true });
    const ctx = ctxOf(docOf([line]), ['locked-line'], 1, 'select');
    expectNoneStarts(ctx, [
      [{ kind: 'vertex', itemId: 'locked-line', index: 1 }, line.vertices[1]],
      [{ kind: 'edge', itemId: 'locked-line', index: 0 }, { x: 220, y: 112 }],
    ]);
  });

  it('refuses to move or insert vertices on a selected locked polygon', () => {
    const polygon = createPolygonItem({ id: 'locked-polygon', locked: true });
    const ctx = ctxOf(docOf([polygon]), ['locked-polygon'], 1, 'select');
    expectNoneStarts(ctx, [
      [{ kind: 'vertex', itemId: 'locked-polygon', index: 0 }, polygon.vertices[0]],
      [{ kind: 'edge', itemId: 'locked-polygon', index: 0 }, polygon.vertices[0]],
    ]);
  });

  it('refuses group resize and rotate when any selected item is locked', () => {
    expectNoneStarts(mixed, [
      [frameHandle('bottom-right'), { x: 300, y: 140 }],
      [frameHandle('rotater'), { x: 200, y: 60 }],
    ]);
  });

  it('still transforms an unlocked selection', () => {
    const ctx = ctxOf(docOf([unlocked]), ['unlocked'], 1, 'select');
    const results = playPure(ctx, [press(ctx, handle('unlocked', 'bottom-right'), { x: 180, y: 140 }, plain)], IDLE_STATE);
    expect(last(results).state.gesture.kind).toBe('resize');
  });

  describe('body drags', () => {
    /** Presses `itemId` (selecting `nodeId`), drags it 100 down and right, and releases. */
    function pressAndDrag(nodes: CanvasNode[], selectedNodeIds: string[], itemId: string, nodeId: string) {
      const ctx = ctxOf(docOf(nodes), selectedNodeIds, 1, 'select');
      const results = playPure(
        ctx,
        [press(ctx, body(itemId, nodeId), { x: 120, y: 120 }, plain), move(ctx, { x: 220, y: 220 }, NO_MODIFIERS, 1), release(ctx, { x: 220, y: 220 }, NO_MODIFIERS)],
        IDLE_STATE,
      );
      const effects = effectsOf(results).flat();
      return {
        sessionDuringDrag: isSession(results[1].state.gesture),
        updates: effects.filter((effect) => effect.kind === 'update-item' || effect.kind === 'update-items'),
        selects: effects.filter((effect) => effect.kind === 'select'),
      };
    }

    function lockedGroup() {
      const a = createRectangleItem({ id: 'a', x: 100, y: 100, width: 80, height: 40 });
      const b = createRectangleItem({ id: 'b', x: 300, y: 100, width: 80, height: 40 });
      return { ...createGroupNode([a, b]), id: 'g', locked: true };
    }

    it('does not move a selected locked group dragged by a child, and keeps it selected', () => {
      expect(pressAndDrag([lockedGroup()], ['g'], 'a', 'g')).toEqual({ sessionDuringDrag: false, updates: [], selects: [] });
    });

    it('selects an unselected locked group on a press-drag without picking it up', () => {
      expect(pressAndDrag([lockedGroup()], [], 'a', 'g')).toEqual({ sessionDuringDrag: false, updates: [], selects: [{ kind: 'select', nodeId: 'g' }] });
    });

    it('does not pick up an unselected group that holds a locked item', () => {
      const a = createRectangleItem({ id: 'a', x: 100, y: 100, width: 80, height: 40 });
      const b = createRectangleItem({ id: 'b', x: 300, y: 100, width: 80, height: 40, locked: true });
      const dragged = pressAndDrag([{ ...createGroupNode([a, b]), id: 'g' }], [], 'a', 'g');
      expect(dragged.sessionDuringDrag).toBe(false);
      expect(dragged.updates).toEqual([]);
    });

    it('does not move a multi-selection holding a locked item when its unlocked member is dragged', () => {
      const a = createRectangleItem({ id: 'a', x: 100, y: 100, width: 80, height: 40 });
      const b = createRectangleItem({ id: 'b', x: 300, y: 100, width: 80, height: 40, locked: true });
      expect(pressAndDrag([a, b], ['a', 'b'], 'a', 'a')).toEqual({ sessionDuringDrag: false, updates: [], selects: [] });
    });
  });
});

describe('step: generator selections', () => {
  const generator = { ...createGeneratorItem('noise', 1024, 1024), id: 'generator' };

  it('refuses to resize, rotate or drag a selected generator', () => {
    const ctx = ctxOf(docOf([generator]), ['generator'], 1, 'select');
    expectNoneStarts(ctx, [
      [handle('generator', 'bottom-right'), { x: 1024, y: 1024 }],
      [handle('generator', 'rotater'), { x: 512, y: -20 }],
      [body('generator', 'generator'), { x: 512, y: 512 }],
    ]);
  });

  it('refuses group drag, resize and rotate when the selection includes a generator', () => {
    const rectangle = createRectangleItem({ id: 'rectangle', x: 100, y: 100, width: 80, height: 40 });
    const ctx = ctxOf(docOf([generator, rectangle]), ['generator', 'rectangle'], 1, 'select');
    expectNoneStarts(ctx, [
      [body('rectangle', 'rectangle'), { x: 140, y: 120 }],
      [frameHandle('bottom-right'), { x: 1024, y: 1024 }],
      [frameHandle('rotater'), { x: 512, y: -20 }],
    ]);
  });

  describe('shift-click on a selection that holds a generator', () => {
    /** A Shift press on `itemId` (as `nodeId`) and its release where it was pressed. */
    function shiftClick(nodes: CanvasNode[], selectedNodeIds: string[], itemId: string, nodeId: string) {
      const ctx = ctxOf(docOf(nodes), selectedNodeIds, 1, 'select');
      const pointer = { x: 400, y: 400 };
      return effectsOf(playPure(ctx, [press(ctx, body(itemId, nodeId), pointer, shifted), release(ctx, pointer, { ...NO_MODIFIERS, shift: true })], IDLE_STATE)).flat();
    }
    const background = { ...createGeneratorItem('noise', 800, 600), id: 'generator' };

    it('removes a selected generator from the selection', () => {
      const rectangle = createRectangleItem({ id: 'rectangle', x: 10, y: 10, width: 50, height: 50 });
      expect(shiftClick([background, rectangle], ['rectangle', 'generator'], 'generator', 'generator')).toEqual([{ kind: 'toggle-select', nodeId: 'generator' }]);
    });

    it('removes a selected group that holds a generator from the selection', () => {
      const inGroup = createRectangleItem({ id: 'in-group', x: 350, y: 350, width: 100, height: 100 });
      const rectangle = createRectangleItem({ id: 'rectangle', x: 10, y: 10, width: 50, height: 50 });
      const group = { ...createGroupNode([background, inGroup]), id: 'group' };
      expect(shiftClick([group, rectangle], ['rectangle', 'group'], 'in-group', 'group')).toEqual([{ kind: 'toggle-select', nodeId: 'group' }]);
    });

    it('removes the other member of the selection, not the generator', () => {
      const rectangle = createRectangleItem({ id: 'rectangle', x: 350, y: 350, width: 100, height: 100 });
      expect(shiftClick([background, rectangle], ['rectangle', 'generator'], 'rectangle', 'rectangle')).toEqual([{ kind: 'toggle-select', nodeId: 'rectangle' }]);
    });
  });
});
