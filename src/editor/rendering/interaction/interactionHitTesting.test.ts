import { describe, expect, it } from 'vitest';

import {
  getGroupDescendantAtPoint,
  getItemsAtPoint,
  getSelectedHitAtPoint,
  getSelectionCycleTargetAtPoint,
  openChainHitPad,
  resolveCoveredSelectionPress,
} from './interactionHitTesting';
import { buildRenderableCanvasItems } from './renderAdapter';
import { getRenderBox } from '../../geometry/renderBox';
import {
  createDefaultProjectDocument,
  createEllipseItem,
  createGeneratorItem,
  createLineItem,
  createRectangleItem,
  createTextItem,
} from '../../document/documentDefaults';
import { createGroupNode } from '../../document/sceneGraph';
import type { CanvasNode, ProjectDocument } from '../../document/documentTypes';

function rectWith(id: string, x: number, y: number, size: number, extra: Record<string, unknown>) {
  return createRectangleItem({ id, x, y, width: size, height: size, ...extra });
}

function rect(id: string, x: number, y: number, size: number) {
  return rectWith(id, x, y, size, {});
}

function renderablesFor(nodes: CanvasNode[], selectedNodeIds: string[]) {
  const document: ProjectDocument = { ...createDefaultProjectDocument(), nodes };
  return buildRenderableCanvasItems(document, selectedNodeIds);
}

/** Alt-click `times` times at `point`, feeding each result back in as the selection. */
function cycle(nodes: CanvasNode[], point: { x: number; y: number }, times: number, start: string[]) {
  const visited: Array<string | null> = [];
  let selection = start;
  for (let i = 0; i < times; i++) {
    const target = getSelectionCycleTargetAtPoint(renderablesFor(nodes, selection), selection, point, 1);
    visited.push(target);
    selection = target ? [target] : [];
  }
  return visited;
}

describe('getItemsAtPoint', () => {
  it('lists every item under the point top-most first, including locked and covered ones', () => {
    const nodes = [
      rect('bottom', 0, 0, 300),
      rectWith('middle', 50, 50, 200, { locked: true }),
      rect('top', 100, 100, 100),
      rect('elsewhere', 600, 600, 100),
    ];

    expect(getItemsAtPoint(renderablesFor(nodes, []), { x: 150, y: 150 }, 1).map((item) => item.id)).toEqual([
      'top',
      'middle',
      'bottom',
    ]);
    expect(getItemsAtPoint(renderablesFor(nodes, []), { x: 20, y: 20 }, 1).map((item) => item.id)).toEqual(['bottom']);
    expect(getItemsAtPoint(renderablesFor(nodes, []), { x: 450, y: 450 }, 1)).toEqual([]);
  });

  it('never returns hidden items', () => {
    const nodes = [rect('shown', 0, 0, 100), rectWith('hidden', 0, 0, 100, { hidden: true })];

    expect(getItemsAtPoint(renderablesFor(nodes, []), { x: 50, y: 50 }, 1).map((item) => item.id)).toEqual(['shown']);
  });

  it('hits a diagonal line along its stroke corridor, not across its bounding box', () => {
    const line = createLineItem({ id: 'line', vertices: [{ x: 0, y: 0 }, { x: 200, y: 200 }], strokeWidth: 4 });
    const items = renderablesFor([line], []);

    expect(getItemsAtPoint(items, { x: 100, y: 104 }, 1).map((item) => item.id)).toEqual(['line']);
    // Inside the bounding box, far from the stroke.
    expect(getItemsAtPoint(items, { x: 180, y: 20 }, 1)).toEqual([]);
    // Past the end of the line, beyond the 12px grab margin around its ends.
    expect(getItemsAtPoint(items, { x: 215, y: 215 }, 1)).toEqual([]);
  });

  it('hits a wedge on what it draws, an open arc along its curve, and a whole ellipse on its box', () => {
    // Each 200 x 200 at (0, 0), turned 90 degrees about its corner: the
    // quarter from 12 to 3 o'clock lands from 3 to 6 o'clock, at x -200 to 0.
    const wedge = createEllipseItem({ id: 'wedge', x: 0, y: 0, width: 200, height: 200, arcLength: 90, rotation: 90 });
    expect(getItemsAtPoint(renderablesFor([wedge], []), { x: -50, y: 150 }, 1).map((item) => item.id)).toEqual(['wedge']);
    expect(getItemsAtPoint(renderablesFor([wedge], []), { x: -150, y: 50 }, 1)).toEqual([]);

    const arc = createEllipseItem({ id: 'arc', x: 0, y: 0, width: 200, height: 200, arcLength: 90, arcClosed: false });
    expect(getItemsAtPoint(renderablesFor([arc], []), { x: 171, y: 29 }, 1).map((item) => item.id)).toEqual(['arc']);
    expect(getItemsAtPoint(renderablesFor([arc], []), { x: 130, y: 70 }, 1)).toEqual([]);

    const whole = createEllipseItem({ id: 'whole', x: 0, y: 0, width: 200, height: 200 });
    expect(getItemsAtPoint(renderablesFor([whole], []), { x: 5, y: 5 }, 1).map((item) => item.id)).toEqual(['whole']);
  });

  it('hits a text on the lines it draws below a box too short for them, as its Pixi hit area does', () => {
    // Three lines 20 px apart in a box 30 px tall: the third, two characters
    // of the fake context's 6 px, runs from y 140 to 160 and x 100 to 112.
    const text = createTextItem({
      id: 'text',
      x: 100,
      y: 100,
      width: 100,
      height: 30,
      text: 'aaaa\nbbbb\ncc',
      fontSize: 10,
      lineHeight: 2,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    const items = renderablesFor([text], []);

    expect(getItemsAtPoint(items, { x: 105, y: 150 }, 1).map((item) => item.id)).toEqual(['text']);
    expect(getItemsAtPoint(items, { x: 150, y: 150 }, 1)).toEqual([]);
    expect(getItemsAtPoint(items, { x: 150, y: 120 }, 1).map((item) => item.id)).toEqual(['text']);
  });

  it('treats a generator as covering the whole canvas', () => {
    const generator = { ...createGeneratorItem('noise', 800, 600), id: 'generator' };
    const items = renderablesFor([generator], []);

    expect(getItemsAtPoint(items, { x: 790, y: 590 }, 1).map((item) => item.id)).toEqual(['generator']);
    expect(getItemsAtPoint(items, { x: 810, y: 300 }, 1)).toEqual([]);
  });
});

describe('a line takes presses the same screen distance from its stroke at any zoom (#108)', () => {
  // A thin horizontal line over a rectangle that fills the canvas.
  const nodes = [
    rect('rect', 0, 0, 1024),
    createLineItem({ id: 'line', vertices: [{ x: 400, y: 512 }, { x: 624, y: 512 }], strokeWidth: 2 }),
  ];
  const hitIds = (screenOffset: number, zoom: number) =>
    getItemsAtPoint(renderablesFor(nodes, []), { x: 512, y: 512 + screenOffset / zoom }, zoom).map((item) => item.id);

  it('pads 12 screen pixels, or 8 past the edge of a wider stroke', () => {
    expect(openChainHitPad(2, 1)).toBe(12);
    expect(openChainHitPad(2, 8)).toBe(2);
    expect(openChainHitPad(2, 0.1)).toBeCloseTo(120);
    expect(openChainHitPad(40, 1)).toBe(28);
  });

  it('misses a press 60 screen pixels off the line at 800% and hits one 8 pixels off', () => {
    expect(hitIds(60, 8)).toEqual(['rect']);
    expect(hitIds(8, 8)).toEqual(['line', 'rect']);
  });

  it('hits a press 8 screen pixels off the line at 10%', () => {
    expect(hitIds(8, 0.1)).toEqual(['line', 'rect']);
    expect(hitIds(20, 0.1)).toEqual(['rect']);
  });

  it('cycles the selection with the same corridor', () => {
    const point = { x: 512, y: 512 + 60 / 8 };
    expect(getSelectionCycleTargetAtPoint(renderablesFor(nodes, []), [], point, 8)).toBe('rect');
  });
});

describe('getGroupDescendantAtPoint', () => {
  // Drilling into a group is more forgiving than a click: see pointHitsRenderableItem.
  it('finds a straight line anywhere in its padded box, a bent line only along its stroke', () => {
    const straight = createLineItem({
      id: 'straight',
      vertices: [{ x: 0, y: 0 }, { x: 200, y: 200 }],
    });
    const bent = createLineItem({
      id: 'bent',
      vertices: [{ x: 400, y: 0 }, { x: 600, y: 200 }, { x: 800, y: 0 }],
    });
    const group = { ...createGroupNode([straight, bent]), id: 'group' };
    const renderables = renderablesFor([group], []);

    // Far off the diagonal stroke, inside the straight line's box.
    expect(getGroupDescendantAtPoint(renderables, 'group', { x: 180, y: 20 }, 1)?.id).toBe('straight');
    // Just outside the box, within its 8px padding.
    expect(getGroupDescendantAtPoint(renderables, 'group', { x: 205, y: 100 }, 1)?.id).toBe('straight');
    expect(getGroupDescendantAtPoint(renderables, 'group', { x: 220, y: 100 }, 1)).toBeNull();

    // Inside the bent line's box but off both strokes: no hit.
    expect(getGroupDescendantAtPoint(renderables, 'group', { x: 600, y: 40 }, 1)).toBeNull();
    expect(getGroupDescendantAtPoint(renderables, 'group', { x: 500, y: 100 }, 1)?.id).toBe('bent');
  });

  it('pads a straight line\'s box by 8 screen pixels at any zoom, or half a wider stroke', () => {
    const thin = createLineItem({
      id: 'thin',
      vertices: [{ x: 0, y: 0 }, { x: 200, y: 200 }],
      strokeWidth: 1,
    });
    const wide = createLineItem({
      id: 'wide',
      vertices: [{ x: 400, y: 0 }, { x: 600, y: 200 }],
      strokeWidth: 40,
    });
    const renderables = renderablesFor([{ ...createGroupNode([thin, wide]), id: 'group' }], []);
    const right = (id: string) => {
      const box = getRenderBox(renderables.find((entry) => entry.id === id)!);
      return box.x + box.width;
    };
    const offRight = (id: string, canvasUnits: number) => ({ x: right(id) + canvasUnits, y: 20 });

    // At the opening zoom 8 screen pixels are about 28 canvas units.
    expect(getGroupDescendantAtPoint(renderables, 'group', offRight('thin', 6 / 0.28), 0.28)?.id).toBe('thin');
    expect(getGroupDescendantAtPoint(renderables, 'group', offRight('thin', 10 / 0.28), 0.28)).toBeNull();

    // At 800% they are one canvas unit.
    expect(getGroupDescendantAtPoint(renderables, 'group', offRight('thin', 6 / 8), 8)?.id).toBe('thin');
    expect(getGroupDescendantAtPoint(renderables, 'group', offRight('thin', 10 / 8), 8)).toBeNull();

    // A stroke wider than that pads by half its width, whatever the zoom.
    expect(getGroupDescendantAtPoint(renderables, 'group', offRight('wide', 19), 8)?.id).toBe('wide');
    expect(getGroupDescendantAtPoint(renderables, 'group', offRight('wide', 21), 8)).toBeNull();
  });

  it("measures a bent line's corridor in screen pixels (#108)", () => {
    const bent = createLineItem({
      id: 'bent',
      vertices: [{ x: 400, y: 100 }, { x: 600, y: 100 }, { x: 600, y: 300 }],
      strokeWidth: 2,
    });
    const group = { ...createGroupNode([bent]), id: 'group' };
    const renderables = renderablesFor([group], []);
    const at = (screenOffset: number, zoom: number) =>
      getGroupDescendantAtPoint(renderables, 'group', { x: 500, y: 100 + screenOffset / zoom }, zoom)?.id ?? null;

    expect(at(60, 8)).toBeNull();
    expect(at(8, 8)).toBe('bent');
    expect(at(8, 0.1)).toBe('bent');
  });
});

describe('getSelectedHitAtPoint', () => {
  const overlap = { x: 150, y: 150 };

  function selectedHitAt(nodes: CanvasNode[], selection: string[], point: { x: number; y: number }) {
    const hit = getSelectedHitAtPoint(renderablesFor(nodes, selection), selection, point, 1);
    return hit ? { itemId: hit.item.id, nodeId: hit.nodeId } : null;
  }

  function selectedHit(nodes: CanvasNode[], selection: string[]) {
    return selectedHitAt(nodes, selection, overlap);
  }

  it('finds a selected item covered by an unselected one', () => {
    const nodes = [rect('bottom', 0, 0, 300), rect('top', 100, 100, 100)];

    expect(selectedHit(nodes, ['bottom'])).toEqual({ itemId: 'bottom', nodeId: 'bottom' });
  });

  it('returns null when the selection is empty or not under the point', () => {
    const nodes = [rect('bottom', 0, 0, 300), rect('top', 100, 100, 100), rect('elsewhere', 600, 600, 100)];

    expect(selectedHit(nodes, [])).toBeNull();
    expect(selectedHit(nodes, ['elsewhere'])).toBeNull();
    expect(selectedHitAt(nodes, ['top'], { x: 20, y: 20 })).toBeNull();
  });

  it('returns the top-most selected item of a multi-selection', () => {
    const nodes = [rect('bottom', 0, 0, 300), rect('middle', 50, 50, 200), rect('top', 100, 100, 100)];

    expect(selectedHit(nodes, ['bottom', 'middle'])).toEqual({ itemId: 'middle', nodeId: 'middle' });
  });

  it('resolves an item inside a selected group to the group', () => {
    const group = { ...createGroupNode([rect('child', 0, 0, 300)]), id: 'group' };
    const nodes = [group, rect('top', 100, 100, 100)];

    expect(selectedHit(nodes, ['group'])).toEqual({ itemId: 'child', nodeId: 'group' });
  });

  it('skips locked items and generators', () => {
    const generator = { ...createGeneratorItem('noise', 800, 600), id: 'generator' };
    const nodes = [generator, rectWith('locked', 0, 0, 300, { locked: true }), rect('top', 100, 100, 100)];

    expect(selectedHit(nodes, ['generator', 'locked'])).toBeNull();
  });
});

describe('resolveCoveredSelectionPress', () => {
  const overlap = { x: 150, y: 150 };

  /** A press at `overlap`. */
  function coveredPress(nodes: CanvasNode[], selection: string[], pressedItemId: string) {
    const hit = resolveCoveredSelectionPress(renderablesFor(nodes, selection), selection, pressedItemId, overlap, 1);
    return hit ? { itemId: hit.item.id, nodeId: hit.nodeId } : null;
  }

  it('resolves a press on an unselected item to the selected item it covers', () => {
    const nodes = [rect('bottom', 0, 0, 300), rect('top', 100, 100, 100)];

    expect(coveredPress(nodes, ['bottom'], 'top')).toEqual({ itemId: 'bottom', nodeId: 'bottom' });
  });

  it('is null when the pressed item is itself selected', () => {
    const nodes = [rect('bottom', 0, 0, 300), rect('top', 100, 100, 100)];

    expect(coveredPress(nodes, ['top'], 'top')).toBeNull();
    expect(coveredPress(nodes, ['bottom', 'top'], 'top')).toBeNull();
  });

  it('is null when the pressed item belongs to a selected group', () => {
    const group = { ...createGroupNode([rect('child-a', 0, 0, 300), rect('child-b', 100, 100, 100)]), id: 'group' };

    expect(coveredPress([group], ['group'], 'child-b')).toBeNull();
  });

  it('is null when nothing is selected, the selection is elsewhere, or the pressed item is unknown', () => {
    const nodes = [rect('bottom', 0, 0, 300), rect('top', 100, 100, 100), rect('elsewhere', 600, 600, 100)];

    expect(coveredPress(nodes, [], 'top')).toBeNull();
    expect(coveredPress(nodes, ['elsewhere'], 'top')).toBeNull();
    expect(coveredPress(nodes, ['bottom'], 'missing')).toBeNull();
  });

  it('resolves a press on a sibling to the drilled-in child it covers', () => {
    const group = { ...createGroupNode([rect('child-a', 0, 0, 300), rect('child-b', 100, 100, 100)]), id: 'group' };

    expect(coveredPress([group], ['child-a'], 'child-b')).toEqual({ itemId: 'child-a', nodeId: 'child-a' });
  });

  it('resolves to the selected group of a covered item', () => {
    const group = { ...createGroupNode([rect('child', 0, 0, 300)]), id: 'group' };

    expect(coveredPress([group, rect('top', 100, 100, 100)], ['group'], 'top')).toEqual({
      itemId: 'child',
      nodeId: 'group',
    });
  });

  it('is null over a selected locked item or generator', () => {
    const generator = { ...createGeneratorItem('noise', 800, 600), id: 'generator' };
    const nodes = [generator, rectWith('locked', 0, 0, 300, { locked: true }), rect('top', 100, 100, 100)];

    expect(coveredPress(nodes, ['generator', 'locked'], 'top')).toBeNull();
  });
});

describe('getSelectionCycleTargetAtPoint', () => {
  const overlap = { x: 150, y: 150 };

  it('returns null when nothing is under the point', () => {
    expect(getSelectionCycleTargetAtPoint(renderablesFor([rect('a', 0, 0, 100)], []), [], { x: 500, y: 500 }, 1)).toBeNull();
  });

  it('selects the top-most item first, like a plain click', () => {
    const nodes = [rect('bottom', 0, 0, 300), rect('top', 100, 100, 100)];

    expect(getSelectionCycleTargetAtPoint(renderablesFor(nodes, []), [], overlap, 1)).toBe('top');
  });

  it('starts from the top when the selection is somewhere else', () => {
    const nodes = [rect('bottom', 0, 0, 300), rect('top', 100, 100, 100), rect('elsewhere', 600, 600, 100)];

    expect(getSelectionCycleTargetAtPoint(renderablesFor(nodes, []), ['elsewhere'], overlap, 1)).toBe('top');
  });

  it('steps down through covered items and wraps back to the top', () => {
    const nodes = [rect('bottom', 0, 0, 300), rect('middle', 50, 50, 200), rect('top', 100, 100, 100)];

    expect(cycle(nodes, overlap, 5, [])).toEqual(['top', 'middle', 'bottom', 'top', 'middle']);
  });

  it('includes locked items in the cycle', () => {
    const nodes = [
      rectWith('locked-bottom', 0, 0, 300, { locked: true }),
      rect('middle', 50, 50, 200),
      rect('top', 100, 100, 100),
    ];

    expect(cycle(nodes, overlap, 4, [])).toEqual(['top', 'middle', 'locked-bottom', 'top']);
  });

  it('starts on the item a plain click would select when a locked item sits on top', () => {
    const nodes = [
      rect('bottom', 0, 0, 300),
      rect('middle', 50, 50, 200),
      rectWith('locked-top', 100, 100, 100, { locked: true }),
    ];

    expect(cycle(nodes, overlap, 4, [])).toEqual(['middle', 'bottom', 'locked-top', 'middle']);
  });

  it('selects a locked item when only locked items are under the point', () => {
    const nodes = [rectWith('locked', 0, 0, 300, { locked: true }), rect('elsewhere', 600, 600, 100)];

    expect(cycle(nodes, overlap, 2, [])).toEqual(['locked', 'locked']);
  });

  it('keeps the only item under the point selected', () => {
    const nodes = [rect('only', 0, 0, 300)];

    expect(getSelectionCycleTargetAtPoint(renderablesFor(nodes, ['only']), ['only'], overlap, 1)).toBe('only');
  });

  it('steps below the deepest selected item in a multi-selection', () => {
    const nodes = [rect('bottom', 0, 0, 300), rect('middle', 50, 50, 200), rect('top', 100, 100, 100)];
    const selection = ['top', 'middle'];

    expect(getSelectionCycleTargetAtPoint(renderablesFor(nodes, selection), selection, overlap, 1)).toBe('bottom');
  });

  it('stops on a group, then on each of its items under the point, before the item below the group', () => {
    const group = { ...createGroupNode([rect('child-a', 50, 50, 200), rect('child-b', 100, 100, 100)]), id: 'group' };
    const nodes = [rect('bottom', 0, 0, 300), group, rect('top', 120, 120, 60)];

    expect(cycle(nodes, overlap, 6, [])).toEqual(['top', 'group', 'child-b', 'child-a', 'bottom', 'top']);
  });

  it('skips the items of a group that are not under the point', () => {
    const group = { ...createGroupNode([rect('under', 100, 100, 100), rect('aside', 600, 600, 100)]), id: 'group' };
    const nodes = [rect('bottom', 0, 0, 300), group, rect('top', 120, 120, 60)];

    expect(cycle(nodes, overlap, 5, [])).toEqual(['top', 'group', 'under', 'bottom', 'top']);
  });

  it('stops on every group around an item, outermost first', () => {
    const inner = { ...createGroupNode([rect('leaf', 100, 100, 100)]), id: 'inner' };
    const outer = { ...createGroupNode([rect('sibling', 50, 50, 200), inner]), id: 'outer' };
    const nodes = [rect('bottom', 0, 0, 300), outer];

    expect(cycle(nodes, overlap, 6, [])).toEqual(['outer', 'inner', 'leaf', 'sibling', 'bottom', 'outer']);
  });

  it('carries on from an item selected inside a group, and comes back to the group', () => {
    const group = { ...createGroupNode([rect('child-a', 50, 50, 200), rect('child-b', 100, 100, 100)]), id: 'group' };
    const nodes = [rect('bottom', 0, 0, 300), group];

    expect(cycle(nodes, overlap, 4, ['child-b'])).toEqual(['child-a', 'bottom', 'group', 'child-b']);
  });

  it('starts on the item a plain click would select when an item of the group is selected elsewhere', () => {
    const group = { ...createGroupNode([rect('under', 100, 100, 100), rect('aside', 600, 600, 100)]), id: 'group' };
    const nodes = [rect('bottom', 0, 0, 300), group];

    expect(cycle(nodes, overlap, 3, ['aside'])).toEqual(['under', 'bottom', 'group']);
  });
});
