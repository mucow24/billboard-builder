import { describe, expect, it } from 'vitest';

import {
  createGeneratorItem,
  createRectangleItem,
  createTextItem,
} from '../../../document/documentDefaults';
import type { CanvasItem } from '../../../document/documentTypes';
import type { RenderableCanvasItem } from '../../interaction/renderAdapter';

import { resolveHoverOutline, resolveLayerHoverOutline } from './hoverOutline';

const CANVAS_BOUNDS = { x: 0, y: 0, width: 1024, height: 512 };

function renderable(
  item: CanvasItem,
  overrides: Partial<Pick<RenderableCanvasItem, 'groupPath' | 'selectableNodeId'>>,
): RenderableCanvasItem {
  return { ...item, groupPath: [], selectableNodeId: item.id, visibleOpacity: item.opacity, fadedGroups: [], ...overrides };
}

type Params = Parameters<typeof resolveHoverOutline>[0];

const NO_SELECTION = { nodeIds: [], itemIds: [] };

function resolve(
  hoveredItemId: string | null,
  renderedItems: RenderableCanvasItem[],
  selection: { nodeIds: string[]; itemIds: string[] },
  interaction: Partial<Params>,
) {
  return resolveHoverOutline({
    hoveredItemId,
    renderedItems,
    selectedNodeIds: selection.nodeIds,
    selectedItemIds: selection.itemIds,
    canvasBounds: CANVAS_BOUNDS,
    activeTool: 'select',
    gestureInProgress: false,
    cropping: false,
    marqueeInProgress: false,
    panKeyHeld: false,
    ...interaction,
  });
}

describe('resolveHoverOutline', () => {
  const text = renderable(createTextItem({ id: 'text', x: 10, y: 20, width: 200, height: 50 }), {});
  const rect = renderable(createRectangleItem({ id: 'rect', x: 300, y: 40, width: 80, height: 60 }), {});

  it('outlines the unselected item under the pointer', () => {
    expect(resolve('text', [text, rect], NO_SELECTION, {})).toEqual({ nodeId: 'text', kind: 'item', item: text });
  });

  it('has nothing to outline without a hovered item, or once it is gone', () => {
    expect(resolve(null, [text, rect], NO_SELECTION, {})).toBeNull();
    expect(resolve('deleted', [text, rect], NO_SELECTION, {})).toBeNull();
  });

  it('leaves a selected item to the selection overlay', () => {
    expect(resolve('text', [text, rect], { nodeIds: ['text'], itemIds: ['text'] }, {})).toBeNull();
    // The other item is still pointed out.
    expect(resolve('rect', [text, rect], { nodeIds: ['text'], itemIds: ['text'] }, {})).toMatchObject({
      nodeId: 'rect',
      kind: 'item',
    });
  });

  it('skips a locked item, which clicks pass through', () => {
    expect(resolve('text', [{ ...text, locked: true }, rect], NO_SELECTION, {})).toBeNull();
  });

  it.each<[string, Partial<Params>]>([
    ['another tool is active', { activeTool: 'rectangle' }],
    ['the pan tool is active', { activeTool: 'pan' }],
    ['a gesture is under way', { gestureInProgress: true }],
    ['an image is being cropped', { cropping: true }],
    ['a marquee is being dragged out', { marqueeInProgress: true }],
    ['the spacebar is held to pan', { panKeyHeld: true }],
  ])('points nothing out while %s', (_name, interaction) => {
    expect(resolve('text', [text, rect], NO_SELECTION, interaction)).toBeNull();
  });

  it('outlines the whole group a click on its item would select', () => {
    const first = renderable(createRectangleItem({ id: 'a', x: 100, y: 100, width: 50, height: 40 }), {
      groupPath: ['group'],
      selectableNodeId: 'group',
    });
    const second = renderable(createRectangleItem({ id: 'b', x: 300, y: 200, width: 100, height: 60 }), {
      groupPath: ['group'],
      selectableNodeId: 'group',
    });

    expect(resolve('a', [first, second, rect], NO_SELECTION, {})).toEqual({
      nodeId: 'group',
      kind: 'bounds',
      bounds: { x: 100, y: 100, width: 300, height: 160 },
    });
  });

  it('outlines one item of a group that has been drilled into', () => {
    // With the group's other item selected, a click selects this one alone.
    const first = renderable(createRectangleItem({ id: 'a' }), { groupPath: ['group'] });
    const second = renderable(createRectangleItem({ id: 'b' }), { groupPath: ['group'] });

    expect(resolve('b', [first, second], { nodeIds: ['a'], itemIds: ['a'] }, {})).toEqual({
      nodeId: 'b',
      kind: 'item',
      item: second,
    });
  });

  it('adds nothing to the items of a selected group', () => {
    // A selected group's items are selectable one by one, and outlined already.
    const first = renderable(createRectangleItem({ id: 'a' }), { groupPath: ['group'] });
    const second = renderable(createRectangleItem({ id: 'b' }), { groupPath: ['group'] });

    expect(resolve('b', [first, second], { nodeIds: ['group'], itemIds: ['a', 'b'] }, {})).toBeNull();
  });

  it('outlines the canvas for a generator', () => {
    const generator = renderable({ ...createGeneratorItem('bands', 64, 64), id: 'generator' }, {});

    expect(resolve('generator', [generator, rect], NO_SELECTION, {})).toEqual({
      nodeId: 'generator',
      kind: 'bounds',
      bounds: CANVAS_BOUNDS,
    });
  });
});

describe('resolveLayerHoverOutline', () => {
  const text = renderable(createTextItem({ id: 'text', x: 10, y: 20, width: 200, height: 50 }), {});
  const first = renderable(createRectangleItem({ id: 'a', x: 100, y: 100, width: 50, height: 40 }), {
    groupPath: ['group'],
    selectableNodeId: 'group',
  });
  const second = renderable(createRectangleItem({ id: 'b', x: 300, y: 200, width: 100, height: 60 }), {
    groupPath: ['group'],
    selectableNodeId: 'group',
  });
  const items = [text, first, second];

  function resolveLayer(hoveredNodeId: string | null, overrides: Partial<Parameters<typeof resolveLayerHoverOutline>[0]>) {
    return resolveLayerHoverOutline({
      hoveredNodeId,
      renderedItems: items,
      selectedNodeIds: [],
      canvasBounds: CANVAS_BOUNDS,
      gestureInProgress: false,
      cropping: false,
      marqueeInProgress: false,
      ...overrides,
    });
  }

  it("outlines an item's row along the item", () => {
    expect(resolveLayer('text', {})).toEqual({ nodeId: 'text', kind: 'item', item: text });
  });

  it("outlines a group's row around all of the group, and a child's row around the child alone", () => {
    expect(resolveLayer('group', {})).toEqual({
      nodeId: 'group',
      kind: 'bounds',
      bounds: { x: 100, y: 100, width: 300, height: 160 },
    });
    expect(resolveLayer('b', {})).toEqual({ nodeId: 'b', kind: 'item', item: second });
  });

  it('outlines a locked item, and under any tool: a click on the row selects either', () => {
    const locked = { ...text, locked: true };
    expect(resolveLayer('text', { renderedItems: [locked] })).toEqual({ nodeId: 'text', kind: 'item', item: locked });
  });

  it('outlines the canvas for a generator', () => {
    const generator = renderable({ ...createGeneratorItem('bands', 64, 64), id: 'generator' }, {});
    expect(resolveLayer('generator', { renderedItems: [generator] })).toEqual({
      nodeId: 'generator',
      kind: 'bounds',
      bounds: CANVAS_BOUNDS,
    });
  });

  it('leaves a selected node to the selection overlay, but outlines a child of a selected group', () => {
    expect(resolveLayer('group', { selectedNodeIds: ['group'] })).toBeNull();
    expect(resolveLayer('a', { selectedNodeIds: ['group'] })).toMatchObject({ nodeId: 'a', kind: 'item' });
  });

  it('has nothing to outline without a row, or for a node not drawn (hidden, gone, an empty group)', () => {
    expect(resolveLayer(null, {})).toBeNull();
    expect(resolveLayer('hidden-or-gone', {})).toBeNull();
  });

  it.each<[string, Partial<Parameters<typeof resolveLayerHoverOutline>[0]>]>([
    ['a gesture is under way', { gestureInProgress: true }],
    ['an image is being cropped', { cropping: true }],
    ['a marquee is being dragged out', { marqueeInProgress: true }],
  ])('points nothing out while %s', (_name, overrides) => {
    expect(resolveLayer('text', overrides)).toBeNull();
  });
});
