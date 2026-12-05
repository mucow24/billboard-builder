import { describe, expect, it } from 'vitest';

import { createGeneratorItem, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasNode } from '../../document/documentTypes';
import { createGroupNode } from '../../document/sceneGraph';
import { ctxOf, docOf, last, LEFT_PRESS, move, play, press } from '../../../test/gestureTable';
import { IDLE_STATE } from './gesture';
import { NO_MODIFIERS } from './modifiers';
import { deriveStageView } from './stageView';
import { deriveScene } from './useInteractionDerivedState';

// The stage's view of the scene and the machine's state (4.5, commit 4).
// The derived-value tests kept as hook tests through E9 (H49, H50, H51,
// H121, with the selectionLocked and selectionHasGenerator reads) are read
// from the view here; each title names the old hook test whose read it keeps,
// or is that test.

/** The view of a document and a selection with no gesture under way. */
const idleView = (nodes: CanvasNode[], selectedNodeIds: string[]) =>
  deriveStageView(deriveScene(docOf(nodes), selectedNodeIds), IDLE_STATE);

const unlocked = createRectangleItem({ id: 'unlocked', x: 100, y: 100, width: 80, height: 40 });
const locked = createRectangleItem({ id: 'locked', x: 220, y: 100, width: 80, height: 40, locked: true });
const generator = { ...createGeneratorItem('noise', 1024, 1024), id: 'generator' };
const rectangle = createRectangleItem({ id: 'rectangle', x: 100, y: 100, width: 80, height: 40 });

describe('renderedItems and renderedGroupBounds', () => {
  const selectableOf = (nodes: CanvasNode[], selectedNodeIds: string[]) =>
    new Map(idleView(nodes, selectedNodeIds).renderedItems.map((item) => [item.id, item.selectableNodeId]));

  it('uses the outermost group as the selectable target before drill-in for nested groups', () => {
    const left = { ...createGroupNode([createRectangleItem({ id: 'first' }), createRectangleItem({ id: 'second' })], 'Left'), id: 'left-group' };
    const right = { ...createGroupNode([createRectangleItem({ id: 'third' }), createRectangleItem({ id: 'fourth' })], 'Right'), id: 'right-group' };
    const selectable = selectableOf([{ ...createGroupNode([left, right], 'Parent'), id: 'parent-group' }], []);
    expect(selectable.get('first')).toBe('parent-group');
    expect(selectable.get('fourth')).toBe('parent-group');
  });

  it('makes sibling leaves directly selectable when editing a child inside a group', () => {
    const nested = { ...createGroupNode([createRectangleItem({ id: 'nested-leaf' })], 'Nested'), id: 'nested-group' };
    const outer = { ...createGroupNode([createRectangleItem({ id: 'first' }), createRectangleItem({ id: 'second' }), nested], 'Outer'), id: 'outer-group' };
    const selectable = selectableOf([outer], ['first']);
    expect(selectable.get('first')).toBe('first');
    expect(selectable.get('second')).toBe('second');
    expect(selectable.get('nested-leaf')).toBe('nested-group');
  });

  it('computes rendered bounds for multi-group selections and drilled-in child editing', () => {
    const left = {
      ...createGroupNode(
        [createRectangleItem({ id: 'first', x: 100, y: 100, width: 40, height: 30 }), createRectangleItem({ id: 'second', x: 180, y: 100, width: 40, height: 30 })],
        'Left',
      ),
      id: 'left-group',
    };
    const right = {
      ...createGroupNode(
        [createRectangleItem({ id: 'third', x: 320, y: 140, width: 50, height: 30 }), createRectangleItem({ id: 'fourth', x: 420, y: 140, width: 50, height: 30 })],
        'Right',
      ),
      id: 'right-group',
    };
    expect(idleView([left, right], ['left-group', 'right-group']).renderedGroupBounds).toEqual({ x: 100, y: 100, width: 370, height: 70 });
    expect(idleView([left, right], ['first']).renderedGroupBounds).toEqual({ x: 100, y: 100, width: 40, height: 30 });
  });
});

describe('selectionLocked', () => {
  it('treats a selected group as locked when a group nested inside it is locked', () => {
    const innerA = createRectangleItem({ id: 'inner-a', x: 100, y: 100, width: 80, height: 40 });
    const innerB = createRectangleItem({ id: 'inner-b', x: 220, y: 100, width: 80, height: 40 });
    const loose = createRectangleItem({ id: 'loose', x: 340, y: 100, width: 80, height: 40 });
    const inner = { ...createGroupNode([innerA, innerB], 'Inner'), id: 'inner', locked: true };
    expect(idleView([{ ...createGroupNode([inner, loose], 'Outer'), id: 'outer' }], ['outer']).selectionLocked).toBe(true);
  });

  it('refuses to resize, rotate or drag a selected locked item: the selection is locked', () => {
    expect(idleView([{ ...locked, id: 'only' }], ['only']).selectionLocked).toBe(true);
  });

  it('refuses group resize and rotate when any selected item is locked: the selection is locked', () => {
    const view = idleView([unlocked, locked], ['unlocked', 'locked']);
    expect(view.selectionLocked).toBe(true);
    expect(view.hideTransformHandles).toBe(true);
  });

  it('still transforms an unlocked selection: the selection is not locked', () => {
    const view = idleView([unlocked], ['unlocked']);
    expect(view.selectionLocked).toBe(false);
    expect(view.hideTransformHandles).toBe(false);
  });
});

describe('selectionHasGenerator', () => {
  it('refuses to resize, rotate or drag a selected generator: a generator, and not locked', () => {
    const view = idleView([generator], ['generator']);
    expect(view.selectionHasGenerator).toBe(true);
    expect(view.selectionLocked).toBe(false);
    expect(view.hideTransformHandles).toBe(true);
  });

  it('refuses group drag, resize and rotate when the selection includes a generator: a generator', () => {
    expect(idleView([generator, rectangle], ['generator', 'rectangle']).selectionHasGenerator).toBe(true);
  });

  it('reports no generator for an ordinary selection', () => {
    expect(idleView([rectangle], ['rectangle']).selectionHasGenerator).toBe(false);
  });
});

describe('the selected item and the group outlines', () => {
  const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 40, height: 30 });
  const second = createRectangleItem({ id: 'second', x: 200, y: 150, width: 40, height: 30 });
  const third = createRectangleItem({ id: 'third', x: 400, y: 100, width: 50, height: 50 });
  const pair = { ...createGroupNode([first, second], 'Pair'), id: 'pair' };
  const single = { ...createGroupNode([third], 'Single'), id: 'single' };

  it('outlines the group around a drilled-in item, and names that item as the selected one', () => {
    const view = idleView([pair, single], ['first']);
    expect(view.subgroupOutlineFrames).toEqual([{ nodeId: 'pair', bounds: { x: 100, y: 100, width: 140, height: 80 } }]);
    expect(view.selectedDocumentItem?.id).toBe('first');
    expect(view.selectedRenderedItem?.id).toBe('first');
  });

  it('outlines each selected group of a multiple selection, and names no item', () => {
    const view = idleView([pair, single], ['pair', 'single']);
    expect(view.subgroupOutlineFrames.map((frame) => frame.nodeId)).toEqual(['pair', 'single']);
    expect(view.selectedDocumentItem).toBeNull();
    expect(view.selectedRenderedItem).toBeNull();
  });

  it('outlines nothing for a loose item or a single selected group', () => {
    expect(idleView([first, single], ['first']).subgroupOutlineFrames).toEqual([]);
    expect(idleView([pair], ['pair']).subgroupOutlineFrames).toEqual([]);
  });
});

describe('the view during a gesture', () => {
  const moved = createRectangleItem({ id: 'moved', x: 100, y: 100, width: 80, height: 40 });
  const still = createRectangleItem({ id: 'still', x: 400, y: 100, width: 80, height: 40 });
  const ctx = ctxOf(docOf([moved, still]), ['moved'], 1, 'select');
  const onMoved = { kind: 'item', itemId: 'moved', nodeId: 'moved' } as const;

  it('keeps the scene\'s items, the array too, while no gesture is under way', () => {
    const view = deriveStageView(ctx.scene, IDLE_STATE);
    expect(view.renderedItems).toBe(ctx.scene.renderables);
    expect(view.session).toBeNull();
    expect(view.gestureActive).toBe(false);
  });

  it('keeps the identity of every item a drag does not touch, move after move', () => {
    const results = play(ctx, [
      press(ctx, onMoved, { x: 120, y: 120 }, LEFT_PRESS),
      move(ctx, { x: 140, y: 130 }, NO_MODIFIERS, 1),
      move(ctx, { x: 160, y: 140 }, NO_MODIFIERS, 1),
    ], IDLE_STATE);
    const views = results.slice(1).map((result) => deriveStageView(ctx.scene, result.state));
    const stillItem = ctx.scene.renderables.find((item) => item.id === 'still');
    for (const view of views) {
      expect(view.session?.kind).toBe('drag');
      expect(view.gestureActive).toBe(true);
      expect(view.renderedItems.find((item) => item.id === 'still')).toBe(stillItem);
      expect(view.renderedItems.find((item) => item.id === 'moved')).not.toBe(ctx.scene.renderables.find((item) => item.id === 'moved'));
    }
    expect(views[1].selectedRenderedItem?.x).toBe(140);
  });

  it('holds the marquee from its pending press, with the handles hidden', () => {
    const results = play(ctx, [press(ctx, { kind: 'canvas', surface: true }, { x: 10, y: 10 }, LEFT_PRESS)], IDLE_STATE);
    const view = deriveStageView(ctx.scene, last(results).state);
    expect(view.marqueeInProgress).toBe(true);
    expect(view.hideTransformHandles).toBe(true);
    expect(view.gestureActive).toBe(false);
  });

  it('pans with no zoom box, and shows the zoom box once it is past its minimum', () => {
    const pan = ctxOf(docOf([moved, still]), [], 1, 'pan');
    const panned = deriveStageView(pan.scene, last(play(pan, [press(pan, { kind: 'canvas', surface: true }, { x: 10, y: 10 }, LEFT_PRESS)], IDLE_STATE)).state);
    expect(panned.panning).toBe(true);
    expect(panned.zoomBox).toBeNull();

    const zoom = ctxOf(docOf([moved, still]), [], 1, 'zoom');
    const zoomed = play(zoom, [
      press(zoom, { kind: 'canvas', surface: true }, { x: 100, y: 100 }, LEFT_PRESS),
      move(zoom, { x: 101, y: 101 }, NO_MODIFIERS, 1),
      move(zoom, { x: 60, y: 80 }, NO_MODIFIERS, 1),
    ], IDLE_STATE).map((result) => deriveStageView(zoom.scene, result.state));
    expect(zoomed.map((view) => view.panning)).toEqual([false, false, false]);
    expect(zoomed[1].zoomBox).toBeNull();
    expect(zoomed[2].zoomBox).toEqual({ left: 60, top: 80, width: 40, height: 20 });
  });
});
