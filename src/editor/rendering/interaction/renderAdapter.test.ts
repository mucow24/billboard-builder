import { describe, expect, it } from 'vitest';

import {
  createRectangleItem,
} from '../../document/documentDefaults';
import { createGroupNode, moveNode, updateGroupNode, updateItemNode } from '../../document/sceneGraph';
import type { ProjectDocument } from '../../document/documentTypes';

import { buildRenderableCanvasItems, type RenderableCanvasItem } from './renderAdapter';

function createGroupedDocument(nodes: ProjectDocument['nodes']): ProjectDocument {
  return {
    version: 2,
    name: 'Untitled canvas',
    canvas: {
      width: 1024,
      height: 1024,
      presetId: 'square-lg',
    },
    background: '#ffffff00',
    nodes,
    fonts: [],
  };
}

describe('buildRenderableCanvasItems', () => {
  it('makes direct children selectable when a group node is selected', () => {
    const first = createRectangleItem({ id: 'first' });
    const second = createRectangleItem({ id: 'second' });
    const nestedLeaf = createRectangleItem({ id: 'nested-leaf' });
    const nestedGroup = createGroupNode([nestedLeaf], 'Nested');
    nestedGroup.id = 'nested-group';
    const outerGroup = createGroupNode([first, second, nestedGroup], 'Outer');
    outerGroup.id = 'outer-group';

    const renderables = buildRenderableCanvasItems(
      createGroupedDocument([outerGroup]),
      [outerGroup.id],
    );
    const selectableById = new Map(renderables.map((item) => [item.id, item.selectableNodeId]));

    expect(selectableById.get(first.id)).toBe(first.id);
    expect(selectableById.get(second.id)).toBe(second.id);
    expect(selectableById.get(nestedLeaf.id)).toBe(nestedGroup.id);
  });

  it('keeps siblings selectable on their own when several children of one group are selected', () => {
    const first = createRectangleItem({ id: 'first' });
    const second = createRectangleItem({ id: 'second' });
    const third = createRectangleItem({ id: 'third' });
    const nestedLeaf = createRectangleItem({ id: 'nested-leaf' });
    const nestedGroup = createGroupNode([nestedLeaf], 'Nested');
    nestedGroup.id = 'nested-group';
    const outerGroup = createGroupNode([first, second, third, nestedGroup], 'Outer');
    outerGroup.id = 'outer-group';

    const renderables = buildRenderableCanvasItems(
      createGroupedDocument([outerGroup]),
      [first.id, second.id],
    );
    const selectableById = new Map(renderables.map((item) => [item.id, item.selectableNodeId]));

    expect(selectableById.get(first.id)).toBe(first.id);
    expect(selectableById.get(second.id)).toBe(second.id);
    expect(selectableById.get(third.id)).toBe(third.id);
    expect(selectableById.get(nestedLeaf.id)).toBe(nestedGroup.id);
  });

  it('addresses whole top-level nodes when the selected nodes have different parents', () => {
    const inGroup = createRectangleItem({ id: 'in-group' });
    const sibling = createRectangleItem({ id: 'sibling' });
    const group = createGroupNode([inGroup, sibling], 'Group');
    group.id = 'group';
    const loose = createRectangleItem({ id: 'loose' });

    const renderables = buildRenderableCanvasItems(
      createGroupedDocument([group, loose]),
      [inGroup.id, loose.id],
    );
    const selectableById = new Map(renderables.map((item) => [item.id, item.selectableNodeId]));

    expect(selectableById.get(sibling.id)).toBe(group.id);
    expect(selectableById.get(loose.id)).toBe(loose.id);
  });
});

describe('a renderable', () => {
  // Bottom to top: two loose items, then a group of two.
  function createScene() {
    const looseA = createRectangleItem({ id: 'loose-a' });
    const looseB = createRectangleItem({ id: 'loose-b' });
    const inGroupA = createRectangleItem({ id: 'in-group-a' });
    const inGroupB = createRectangleItem({ id: 'in-group-b' });
    const group = { ...createGroupNode([inGroupA, inGroupB]), id: 'group' };
    return createGroupedDocument([looseA, looseB, group]);
  }

  /** The ids whose renderable is not the object it was in `before`. */
  function replacedIds(before: RenderableCanvasItem[], after: RenderableCanvasItem[]): string[] {
    const beforeById = new Map(before.map((renderable) => [renderable.id, renderable]));
    return after.filter((renderable) => beforeById.get(renderable.id) !== renderable).map(({ id }) => id);
  }

  it('is the same object when the selection changes and nothing about it does', () => {
    const document = createScene();
    const before = buildRenderableCanvasItems(document, []);

    const after = buildRenderableCanvasItems(document, ['loose-a']);

    expect(replacedIds(before, after)).toEqual([]);
    expect(replacedIds(after, buildRenderableCanvasItems(document, ['loose-b', 'group']))).toEqual([]);
  });

  it('is the same object for every item an edit to another item left alone', () => {
    const document = createScene();
    const before = buildRenderableCanvasItems(document, ['loose-a']);

    const edited = { ...document, nodes: updateItemNode(document.nodes, 'in-group-a', { fill: '#123456' }) };
    const after = buildRenderableCanvasItems(edited, ['loose-a']);

    expect(replacedIds(before, after)).toEqual(['in-group-a']);
    expect(after.find(({ id }) => id === 'in-group-a')).toMatchObject({ fill: '#123456' });
  });

  it("is replaced, for the group's items only, when a group's opacity changes", () => {
    const document = createScene();
    const before = buildRenderableCanvasItems(document, []);

    const after = buildRenderableCanvasItems({
      ...document,
      nodes: updateGroupNode(document.nodes, 'group', { opacity: 0.5 }),
    }, []);

    expect(replacedIds(before, after)).toEqual(['in-group-a', 'in-group-b']);
    expect(after.map(({ visibleOpacity }) => visibleOpacity)).toEqual([1, 1, 0.5, 0.5]);
    // The group's two items fade as one picture: each is drawn at its own opacity.
    expect(after.map(({ opacity, fadedGroups }) => [opacity, fadedGroups.length])).toEqual([[1, 0], [1, 0], [1, 1], [1, 1]]);
  });

  it('is replaced, for the items a click now selects differently, when the selection drills into a group', () => {
    const document = createScene();
    const before = buildRenderableCanvasItems(document, ['loose-a']);

    const after = buildRenderableCanvasItems(document, ['in-group-a']);

    expect(replacedIds(before, after)).toEqual(['in-group-a', 'in-group-b']);
    expect(after.map(({ selectableNodeId }) => selectableNodeId)).toEqual([
      'loose-a',
      'loose-b',
      'in-group-a',
      'in-group-b',
    ]);
  });

  it('is replaced when its item moves into a group', () => {
    const document = createScene();
    const before = buildRenderableCanvasItems(document, []);

    const after = buildRenderableCanvasItems({
      ...document,
      nodes: moveNode(document.nodes, 'loose-b', 'group', 0),
    }, []);

    expect(replacedIds(before, after)).toEqual(['loose-b']);
    expect(after.map(({ groupPath }) => groupPath)).toEqual([[], ['group'], ['group'], ['group']]);
  });
});
