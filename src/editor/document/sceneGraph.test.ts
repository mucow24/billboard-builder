import { describe, expect, it } from 'vitest';

import {
  createGeneratorItem,
  createRectangleItem,
  createTextItem,
} from './documentDefaults';
import {
  canGroupNodes,
  canUngroupNode,
  cloneCanvasNode,
  collectLeafItems,
  createGroupNode,
  flattenLayerRows,
  flattenVisibleLeafNodes,
  getNodeById,
  getNodeEntry,
  getNextDrilldownNodeId,
  groupNodes,
  hasLockedAncestor,
  insertNodesAt,
  moveNode,
  nodeHoldsLock,
  removeNodesByIds,
  reorderNodes,
  ungroupNode,
  updateGeneratorItemSizes,
  updateGroupNode,
  updateItemNode,
  groupFadesAsOne,
  visitNodes,
} from './sceneGraph';
import type { CanvasNode } from './documentTypes';

describe('scene graph helpers', () => {
  it('flattens visible leaves with accumulated opacity and selectable group ids', () => {
    const first = createRectangleItem({ opacity: 0.5 });
    const second = createTextItem({ opacity: 0.6 });
    const group = createGroupNode([first, second]);
    group.id = 'group-1';
    group.opacity = 0.4;

    const flattened = flattenVisibleLeafNodes([group]);

    expect(flattened).toHaveLength(2);
    // The group fades its two children as one picture: each is drawn at its
    // own opacity, and the group's applies once, to the picture.
    expect(flattened[0]).toMatchObject({
      selectableNodeId: 'group-1',
      effectiveOpacity: 0.5,
      fadedGroups: [{ id: 'group-1', opacity: 0.4 }],
    });
    expect(flattened[0].visibleOpacity).toBeCloseTo(0.2);
    expect(flattened[1]).toMatchObject({
      selectableNodeId: 'group-1',
      effectiveOpacity: 0.6,
      fadedGroups: [{ id: 'group-1', opacity: 0.4 }],
    });
    expect(flattened[1].visibleOpacity).toBeCloseTo(0.24);
  });

  describe('a group fades as one picture (groupFadesAsOne)', () => {
    function group(children: CanvasNode[], opacity: number, id = 'g') {
      return { ...createGroupNode(children), id, opacity };
    }

    it('only below 1 and above 0, with two visible leaves or more', () => {
      const two = () => [createRectangleItem(), createRectangleItem()];
      expect(groupFadesAsOne(group(two(), 0.5))).toBe(true);
      expect(groupFadesAsOne(group(two(), 1))).toBe(false);
      expect(groupFadesAsOne(group(two(), 0))).toBe(false);
      expect(groupFadesAsOne(group([createRectangleItem()], 0.5))).toBe(false);
      expect(groupFadesAsOne(group([createRectangleItem(), createRectangleItem({ hidden: true })], 0.5))).toBe(false);
    });

    it('counts the leaves of the groups inside it, visible ones only', () => {
      const inner = group([createRectangleItem(), createRectangleItem()], 1, 'inner');
      expect(groupFadesAsOne(group([inner], 0.5))).toBe(true);
      expect(groupFadesAsOne(group([{ ...inner, hidden: true }, createRectangleItem()], 0.5))).toBe(false);
    });

    it('a group of one leaf multiplies its opacity into the leaf, as before', () => {
      const [leaf] = flattenVisibleLeafNodes([group([createRectangleItem({ opacity: 0.5 })], 0.5)]);
      expect(leaf).toMatchObject({ effectiveOpacity: 0.25, visibleOpacity: 0.25, fadedGroups: [] });
    });

    it('nested faded groups each apply their opacity once; a group that does not fade multiplies into its leaves', () => {
      const lone = group([createRectangleItem({ id: 'lone', opacity: 0.5 })], 0.5, 'lone-group');
      const inner = group([createRectangleItem({ id: 'a' }), createRectangleItem({ id: 'b' })], 0.8, 'inner');
      const outer = group([inner, lone], 0.5, 'outer');
      const byId = new Map(flattenVisibleLeafNodes([outer]).map((leaf) => [leaf.item.id, leaf]));
      expect(byId.get('a')).toMatchObject({
        effectiveOpacity: 1,
        fadedGroups: [
          { id: 'outer', opacity: 0.5 },
          { id: 'inner', opacity: 0.8 },
        ],
        groupPath: ['outer', 'inner'],
      });
      expect(byId.get('a')?.visibleOpacity).toBeCloseTo(0.4);
      expect(byId.get('lone')).toMatchObject({
        effectiveOpacity: 0.25,
        visibleOpacity: 0.125,
        fadedGroups: [{ id: 'outer', opacity: 0.5 }],
      });
    });
  });

  it('builds layer rows in front-to-back display order with ancestor metadata', () => {
    const backChild = createRectangleItem({ id: 'child-back' });
    const frontChild = createTextItem({ id: 'child-front' });
    const group = createGroupNode([backChild, frontChild]);
    group.id = 'group-1';

    expect(flattenLayerRows([group])).toEqual([
      expect.objectContaining({
        depth: 0,
        selectableNodeId: 'group-1',
        ancestorGroupIds: [],
        immediateChildCount: 2,
        hasChildren: true,
      }),
      expect.objectContaining({
        depth: 1,
        selectableNodeId: 'child-front',
        ancestorGroupIds: ['group-1'],
        immediateChildCount: 0,
        hasChildren: false,
      }),
      expect.objectContaining({
        depth: 1,
        selectableNodeId: 'child-back',
        ancestorGroupIds: ['group-1'],
        immediateChildCount: 0,
        hasChildren: false,
      }),
    ]);
  });

  it('tracks immediate child counts for groups instead of descendant leaf counts', () => {
    const nestedLeaf = createRectangleItem({ id: 'nested-leaf' });
    const nestedGroup = createGroupNode([nestedLeaf], 'Nested Group');
    nestedGroup.id = 'nested-group';
    const siblingLeaf = createTextItem({ id: 'sibling-leaf' });
    const group = createGroupNode([nestedGroup, siblingLeaf], 'Outer Group');
    group.id = 'outer-group';

    expect(flattenLayerRows([group])).toEqual([
      expect.objectContaining({
        selectableNodeId: 'outer-group',
        immediateChildCount: 2,
      }),
      expect.objectContaining({
        selectableNodeId: 'sibling-leaf',
        immediateChildCount: 0,
      }),
      expect.objectContaining({
        selectableNodeId: 'nested-group',
        immediateChildCount: 1,
      }),
      expect.objectContaining({
        selectableNodeId: 'nested-leaf',
        immediateChildCount: 0,
      }),
    ]);
  });

  it('groups sibling nodes under a new group and ungroups them in place', () => {
    const first = createRectangleItem({ id: 'first' });
    const second = createTextItem({ id: 'second' });
    const nodes = [first, second];

    expect(canGroupNodes(nodes, [first.id, second.id])).toBe(true);
    const grouped = groupNodes(nodes, [first.id, second.id]);
    expect(grouped).not.toBeNull();
    if (!grouped) {
      throw new Error('Expected grouped nodes.');
    }
    expect(grouped.nextNodes).toHaveLength(1);
    expect(grouped.nextNodes[0]).toMatchObject({ kind: 'group' });
    expect(canUngroupNode(grouped.nextNodes, grouped.groupId)).toBe(true);

    const ungrouped = ungroupNode(grouped.nextNodes, grouped.groupId);
    expect(ungrouped).not.toBeNull();
    expect(ungrouped?.nextNodes.map((node) => node.id)).toEqual([first.id, second.id]);
    expect(ungrouped?.childIds).toEqual([first.id, second.id]);
  });

  it('puts the group of items that are not next to each other in the slot of the topmost one (#42)', () => {
    const stack = (ids: string) => ids.split('').map((id) => createRectangleItem({ id }));
    const order = (ids: string, selected: string) => {
      const grouped = groupNodes(stack(ids), selected.split(''))!;
      return grouped.nextNodes
        .map((node) => (node.id === grouped.groupId ? `[${collectLeafItems(node).map((item) => item.id).join('')}]` : node.id))
        .join('');
    };

    // b stays in front of x, which it was drawn over.
    expect(order('axb', 'ab')).toBe('x[ab]');
    expect(order('axbyc', 'ac')).toBe('xby[ac]');
    expect(order('axbyc', 'ab')).toBe('x[ab]yc');
    expect(order('abc', 'ab')).toBe('[ab]c');
  });

  it('rejects grouping mixed-parent selections', () => {
    const nested = createGroupNode([createRectangleItem({ id: 'nested-child' })]);
    nested.id = 'nested-group';
    const sibling = createRectangleItem({ id: 'sibling' });
    const root = createGroupNode([nested, sibling]);

    expect(canGroupNodes([root], ['nested-child', 'sibling'])).toBe(false);
  });

  it('clones recursive subtrees with fresh ids', () => {
    const child = createRectangleItem({ id: 'child' });
    const group = createGroupNode([child]);
    group.id = 'group';

    const clone = cloneCanvasNode(group);

    expect(clone.id).not.toBe(group.id);
    if (clone.kind !== 'group') {
      throw new Error('Expected cloned group.');
    }
    expect(clone.children[0]?.id).not.toBe(child.id);
  });

  it('offsets a copy of an item but leaves a copy of a generator at the origin', () => {
    const rectangle = createRectangleItem({ x: 10, y: 20 });
    const generator = createGeneratorItem('noise', 512, 512);

    expect(cloneCanvasNode(rectangle)).toMatchObject({ x: 34, y: 44 });
    expect(cloneCanvasNode(generator)).toMatchObject({ x: 0, y: 0, rotation: 0 });
    expect(cloneCanvasNode(generator).id).not.toBe(generator.id);
  });

  it('returns ancestry information for recursive nodes', () => {
    const child = createRectangleItem({ id: 'child' });
    const group = createGroupNode([child]);
    group.id = 'group';

    const entry = getNodeEntry([group], child.id);

    expect(entry).toMatchObject({
      index: 0,
      parent: expect.objectContaining({ id: 'group' }),
    });
    expect(entry?.ancestors.map((ancestor) => ancestor.id)).toEqual(['group']);
  });

  it('creates groups with locked and hidden defaulting to false', () => {
    const group = createGroupNode([]);
    expect(group.locked).toBe(false);
    expect(group.hidden).toBe(false);
  });

  it('excludes all children of a hidden group from visible leaf nodes', () => {
    const child = createRectangleItem({ opacity: 1 });
    const group = createGroupNode([child]);
    group.hidden = true;

    expect(flattenVisibleLeafNodes([group])).toHaveLength(0);
  });

  it('resolves the next drilldown target for nested selections', () => {
    const leaf = createRectangleItem({ id: 'leaf' });
    const innerGroup = createGroupNode([leaf], 'Inner');
    innerGroup.id = 'inner-group';
    const outerGroup = createGroupNode([innerGroup], 'Outer');
    outerGroup.id = 'outer-group';

    expect(getNextDrilldownNodeId([outerGroup], outerGroup.id, leaf.id)).toBe(innerGroup.id);
    expect(getNextDrilldownNodeId([outerGroup], innerGroup.id, leaf.id)).toBe(leaf.id);
  });

  it('ungroups a surviving child in place when delete leaves a group with one child', () => {
    const first = createRectangleItem({ id: 'first' });
    const second = createTextItem({ id: 'second' });
    const sibling = createRectangleItem({ id: 'sibling' });
    const group = createGroupNode([first, second], 'Poster Group');
    group.id = 'group-1';

    const nextNodes = removeNodesByIds([group, sibling], new Set([first.id]));

    expect(nextNodes.map((node) => node.id)).toEqual([second.id, sibling.id]);
    expect(nextNodes[0]?.kind).toBe('text');
  });

  it('finds a lock on the node itself, on a leaf, or on a group nested in between', () => {
    const leaf = createRectangleItem();
    const lockedLeaf = createRectangleItem({ locked: true });
    const plainGroup = createGroupNode([createRectangleItem()]);
    const lockedInner = { ...createGroupNode([createRectangleItem()]), locked: true };

    expect(nodeHoldsLock(leaf)).toBe(false);
    expect(nodeHoldsLock(lockedLeaf)).toBe(true);
    expect(nodeHoldsLock(createGroupNode([leaf, plainGroup]))).toBe(false);
    expect(nodeHoldsLock(createGroupNode([plainGroup, lockedLeaf]))).toBe(true);
    expect(nodeHoldsLock(createGroupNode([leaf, createGroupNode([lockedInner])]))).toBe(true);
    expect(nodeHoldsLock({ ...createGroupNode([leaf]), locked: true })).toBe(true);
  });

  it('finds a locked group around a node at any depth, but not the node\'s own lock', () => {
    const deep = createRectangleItem({ id: 'deep' });
    const ownLock = createRectangleItem({ id: 'own-lock', locked: true });
    const inner = { ...createGroupNode([deep]), id: 'inner' };
    const outer = { ...createGroupNode([inner, ownLock]), id: 'outer', locked: true };
    const loose = createRectangleItem({ id: 'loose' });
    const nodes = [outer, loose];

    expect(hasLockedAncestor(nodes, 'deep')).toBe(true);
    expect(hasLockedAncestor(nodes, 'inner')).toBe(true);
    expect(hasLockedAncestor(nodes, 'outer')).toBe(false);
    expect(hasLockedAncestor(nodes, 'loose')).toBe(false);
    expect(hasLockedAncestor([{ ...outer, locked: false }], 'own-lock')).toBe(false);
    expect(hasLockedAncestor(nodes, 'missing')).toBe(false);
  });

  describe('a dissolving group hands its hidden, opacity and lock state to the children it leaves (#37)', () => {
    function makeGroup(state: { hidden?: boolean; opacity?: number; locked?: boolean }) {
      const group = createGroupNode(
        [createRectangleItem({ id: 'a' }), createRectangleItem({ id: 'b', opacity: 0.5 })],
        'Group'
      );
      group.id = 'g';
      return { ...group, ...state };
    }
    /** What the canvas draws: each visible leaf with the opacity it is drawn at. */
    function drawn(nodes: ReturnType<typeof removeNodesByIds>) {
      return flattenVisibleLeafNodes(nodes).map(
        ({ item, visibleOpacity }) => `${item.id}:${Math.round(visibleOpacity * 100) / 100}`
      );
    }
    function lockedIds(nodes: ReturnType<typeof removeNodesByIds>) {
      return nodes.flatMap(collectLeafItems).filter((item) => item.locked).map((item) => item.id);
    }

    it('when delete leaves one child', () => {
      expect(drawn(removeNodesByIds([makeGroup({ hidden: true })], new Set(['a'])))).toEqual([]);
      expect(drawn(removeNodesByIds([makeGroup({ opacity: 0.4 })], new Set(['a'])))).toEqual(['b:0.2']);
      expect(lockedIds(removeNodesByIds([makeGroup({ locked: true })], new Set(['a'])))).toEqual(['b']);
    });

    it('when delete cascades through a nested group', () => {
      const outer = createGroupNode([makeGroup({ hidden: true }), createRectangleItem({ id: 'c' })], 'Outer');
      outer.opacity = 0.5;
      const nodes = removeNodesByIds([outer], new Set(['a', 'c']));
      expect(nodes.map((node) => node.id)).toEqual(['b']);
      expect(nodes[0]).toMatchObject({ hidden: true, opacity: 0.25 });
    });

    it('when a child is dragged out and the group dissolves', () => {
      const nodes = moveNode([makeGroup({ hidden: true, opacity: 0.4 })], 'a', null, 1);
      expect(nodes.map((node) => node.id)).toEqual(['b', 'a']);
      expect(nodes[0]).toMatchObject({ hidden: true });
      expect(nodes[0].opacity).toBeCloseTo(0.2);
    });

    it('when the group is ungrouped', () => {
      expect(drawn(ungroupNode([makeGroup({ opacity: 0.4 })], 'g')!.nextNodes)).toEqual(['a:0.4', 'b:0.2']);
      expect(drawn(ungroupNode([makeGroup({ hidden: true })], 'g')!.nextNodes)).toEqual([]);
      expect(lockedIds(ungroupNode([makeGroup({ locked: true })], 'g')!.nextNodes)).toEqual(['a', 'b']);
    });
  });

  it('moves every selected sibling one step on Move up and Move down (#38)', () => {
    const stack = (ids: string) => ids.split('').map((id) => createRectangleItem({ id }));
    const order = (ids: string, selected: string, mode: 'forward' | 'backward') =>
      reorderNodes(stack(ids), selected.split(''), mode).map((node) => node.id).join('');

    expect(order('abc', 'ab', 'forward')).toBe('cab');
    expect(order('abc', 'bc', 'backward')).toBe('bca');
    // An item already at the edge stays; the others still move.
    expect(order('abc', 'ac', 'forward')).toBe('bac');
    expect(order('abc', 'ac', 'backward')).toBe('acb');
    // Items pressed against the edge together stay together.
    expect(order('abcd', 'cd', 'forward')).toBe('abcd');
    expect(order('abcde', 'bd', 'forward')).toBe('acbed');
    expect(order('abcde', 'bd', 'backward')).toBe('badce');
    // One item moves one step, as before.
    expect(order('abc', 'a', 'forward')).toBe('bac');
    expect(order('abc', 'c', 'backward')).toBe('acb');
  });

  it('removes a group entirely when delete removes all of its children', () => {
    const first = createRectangleItem({ id: 'first' });
    const second = createTextItem({ id: 'second' });
    const sibling = createRectangleItem({ id: 'sibling' });
    const group = createGroupNode([first, second], 'Poster Group');
    group.id = 'group-1';

    const nextNodes = removeNodesByIds([group, sibling], new Set([first.id, second.id]));

    expect(nextNodes.map((node) => node.id)).toEqual([sibling.id]);
  });

  it('cascades group collapse upward after nested child deletion', () => {
    const leaf = createRectangleItem({ id: 'leaf' });
    const sibling = createRectangleItem({ id: 'sibling' });
    const cousin = createTextItem({ id: 'cousin' });
    const nestedGroup = createGroupNode([leaf, sibling], 'Nested Group');
    nestedGroup.id = 'nested-group';
    const outerGroup = createGroupNode([nestedGroup, cousin], 'Outer Group');
    outerGroup.id = 'outer-group';

    const nextNodes = removeNodesByIds([outerGroup], new Set([sibling.id, cousin.id]));

    expect(nextNodes.map((node) => node.id)).toEqual([leaf.id]);
    expect(nextNodes[0]?.kind).toBe('rectangle');
  });

  it('leaves valid groups intact when delete touches an unrelated sibling', () => {
    const first = createRectangleItem({ id: 'first' });
    const second = createTextItem({ id: 'second' });
    const unrelated = createRectangleItem({ id: 'unrelated' });
    const group = createGroupNode([first, second], 'Poster Group');
    group.id = 'group-1';

    const nextNodes = removeNodesByIds([group, unrelated], new Set([unrelated.id]));

    expect(nextNodes).toHaveLength(1);
    expect(nextNodes[0]).toMatchObject({
      id: group.id,
      kind: 'group',
    });
    if (nextNodes[0]?.kind !== 'group') {
      throw new Error('Expected surviving group.');
    }
    expect(nextNodes[0].children.map((node) => node.id)).toEqual([first.id, second.id]);
  });

  // A group with one child cannot be made in the editor, but a file, a paste
  // or a favourite can hold one. Only a group whose children changed is
  // dissolved; one elsewhere in the document is left as it is.
  describe('a single-child group from a file', () => {
    function singleChildGroup(id: string, childId: string) {
      const group = createGroupNode([createRectangleItem({ id: childId })], id);
      group.id = id;
      return group;
    }

    function shape(nodes: ReturnType<typeof moveNode>): unknown {
      return nodes.map((node) => (node.kind === 'group' ? { [node.id]: shape(node.children) } : node.id));
    }

    it('keeps the node moved into it', () => {
      const target = singleChildGroup('G1', 'a');
      const source = createGroupNode([createRectangleItem({ id: 'x' }), createRectangleItem({ id: 'y' })]);
      source.id = 'G2';

      const result = moveNode([target, source], 'x', 'G1', 1);

      expect(shape(result)).toEqual([{ G1: ['a', 'x'] }, 'y']);
    });

    it('is left alone when a node moves between other groups', () => {
      const bystander = singleChildGroup('G0', 'b');
      const source = createGroupNode([createRectangleItem({ id: 'x' }), createRectangleItem({ id: 'y' })]);
      source.id = 'G2';
      const target = createGroupNode([createRectangleItem({ id: 'p' }), createRectangleItem({ id: 'q' })]);
      target.id = 'G3';

      const result = moveNode([bystander, source, target], 'x', 'G3', 0);

      expect(shape(result)).toEqual([{ G0: ['b'] }, 'y', { G3: ['x', 'p', 'q'] }]);
    });

    it('is left alone when something else is deleted', () => {
      const bystander = singleChildGroup('G0', 'b');

      const result = removeNodesByIds([bystander, createRectangleItem({ id: 'c' })], new Set(['c']));

      expect(shape(result)).toEqual([{ G0: ['b'] }]);
    });

    it('takes in a node moved out of a single-child group inside it', () => {
      // Moving x out of G2 empties it, and G1 is left with one child for a
      // moment, but G1 is where x goes, so it is kept.
      const inner = singleChildGroup('G2', 'x');
      const target = createGroupNode([createRectangleItem({ id: 'a' }), inner]);
      target.id = 'G1';

      expect(shape(moveNode([target], 'x', 'G1', 0))).toEqual([{ G1: ['x', 'a'] }]);
    });

    it('takes in the only node of the single-child group that is its only child', () => {
      const inner = singleChildGroup('G2', 'x');
      const target = createGroupNode([inner]);
      target.id = 'G1';

      expect(shape(moveNode([target], 'x', 'G1', 0))).toEqual([{ G1: ['x'] }]);
    });

    it('is kept, with its name and state, when a delete inside it rebuilds a nested group', () => {
      const nested = createGroupNode(['a', 'b', 'c'].map((id) => createRectangleItem({ id })), 'Nested');
      nested.id = 'H';
      const outer = { ...singleChildGroup('G', 'unused'), children: [nested], opacity: 0.5, hidden: true, locked: true };

      const result = removeNodesByIds([outer], new Set(['c']));

      expect(shape(result)).toEqual([{ G: [{ H: ['a', 'b'] }] }]);
      expect(result[0]).toMatchObject({ name: 'G', opacity: 0.5, hidden: true, locked: true });
      expect(result[0].kind === 'group' && result[0].children[0]).toMatchObject({
        name: 'Nested',
        opacity: 1,
        hidden: false,
        locked: false,
      });
    });

    it('is kept when a delete dissolves the nested group that is its only child', () => {
      const nested = createGroupNode(['a', 'b'].map((id) => createRectangleItem({ id })));
      nested.id = 'H';
      const outer = { ...singleChildGroup('G', 'unused'), children: [nested] };

      expect(shape(removeNodesByIds([outer], new Set(['b'])))).toEqual([{ G: ['a'] }]);
    });

    it('is kept when a move out dissolves the nested group that is its only child', () => {
      const nested = createGroupNode(['a', 'b'].map((id) => createRectangleItem({ id })));
      nested.id = 'H';
      const outer = { ...singleChildGroup('G', 'unused'), children: [nested] };

      expect(shape(moveNode([outer], 'a', null, 1))).toEqual([{ G: ['b'] }, 'a']);
    });

    it('is kept when a move out rebuilds a nested group that stays', () => {
      const nested = createGroupNode(['a', 'b', 'c'].map((id) => createRectangleItem({ id })));
      nested.id = 'H';
      const outer = { ...singleChildGroup('G', 'unused'), children: [nested] };

      expect(shape(moveNode([outer], 'a', null, 1))).toEqual([{ G: [{ H: ['b', 'c'] }] }, 'a']);
    });
  });

  it('moves a root node to a different position among root siblings', () => {
    const a = createRectangleItem({ id: 'a' });
    const b = createRectangleItem({ id: 'b' });
    const c = createRectangleItem({ id: 'c' });

    const result = moveNode([a, b, c], 'a', null, 2);
    expect(result.map((n) => n.id)).toEqual(['b', 'c', 'a']);
  });

  it('returns nodes unchanged when target matches current position', () => {
    const a = createRectangleItem({ id: 'a' });
    const b = createRectangleItem({ id: 'b' });
    const nodes = [a, b];

    const result = moveNode(nodes, 'a', null, 0);
    expect(result.map((n) => n.id)).toEqual(['a', 'b']);
  });

  it('moves a node from root into a group at a specific index', () => {
    const child = createRectangleItem({ id: 'child' });
    const group = createGroupNode([child], 'Group');
    group.id = 'group-1';
    const outsider = createRectangleItem({ id: 'outsider' });

    const result = moveNode([group, outsider], 'outsider', 'group-1', 0);

    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe('group-1');
    if (result[0]!.kind !== 'group') throw new Error('Expected group');
    expect(result[0]!.children.map((n) => n.id)).toEqual(['outsider', 'child']);
  });

  it('moves a node out of a group to root level and dissolves the singleton group', () => {
    const child1 = createRectangleItem({ id: 'child1' });
    const child2 = createRectangleItem({ id: 'child2' });
    const group = createGroupNode([child1, child2], 'Group');
    group.id = 'group-1';
    const sibling = createRectangleItem({ id: 'sibling' });

    const result = moveNode([group, sibling], 'child1', null, 2);

    // group-1 had 2 children; removing child1 leaves 1 → group dissolves, child2 promoted
    expect(result.map((n) => n.id)).toEqual(['child2', 'sibling', 'child1']);
  });

  it('preserves group when moving out leaves >= 2 children', () => {
    const child1 = createRectangleItem({ id: 'child1' });
    const child2 = createRectangleItem({ id: 'child2' });
    const child3 = createRectangleItem({ id: 'child3' });
    const group = createGroupNode([child1, child2, child3], 'Group');
    group.id = 'group-1';

    const result = moveNode([group], 'child1', null, 1);

    expect(result.map((n) => n.id)).toEqual(['group-1', 'child1']);
    if (result[0]!.kind !== 'group') throw new Error('Expected group');
    expect(result[0]!.children.map((n) => n.id)).toEqual(['child2', 'child3']);
  });

  it('moves a node between two different groups, dissolving empty source group', () => {
    const childA = createRectangleItem({ id: 'childA' });
    const childB1 = createRectangleItem({ id: 'childB1' });
    const childB2 = createRectangleItem({ id: 'childB2' });
    const groupA = createGroupNode([childA], 'Group A');
    groupA.id = 'groupA';
    const groupB = createGroupNode([childB1, childB2], 'Group B');
    groupB.id = 'groupB';

    const result = moveNode([groupA, groupB], 'childA', 'groupB', 0);

    // groupA had 1 child, removing it makes 0 → group removed entirely
    expect(result.map((n) => n.id)).toEqual(['groupB']);
    if (result[0]!.kind !== 'group') throw new Error('Expected group');
    expect(result[0]!.children.map((n) => n.id)).toEqual(['childA', 'childB1', 'childB2']);
  });

  it('clamps out-of-range target index for moveNode', () => {
    const a = createRectangleItem({ id: 'a' });
    const b = createRectangleItem({ id: 'b' });

    const result = moveNode([a, b], 'a', null, 99);
    expect(result.map((n) => n.id)).toEqual(['b', 'a']);
  });

  it('dissolves source group via cascade when moving from nested group', () => {
    // outer(inner(a, b)), where inner has exactly 2 children
    const a = createRectangleItem({ id: 'a' });
    const b = createRectangleItem({ id: 'b' });
    const inner = createGroupNode([a, b], 'Inner');
    inner.id = 'inner';
    const c = createRectangleItem({ id: 'c' });
    const outer = createGroupNode([inner, c], 'Outer');
    outer.id = 'outer';

    // Move 'a' to root — inner left with 1 child → dissolves → b promoted into outer
    const result = moveNode([outer], 'a', null, 1);
    expect(result.map((n) => n.id)).toEqual(['outer', 'a']);
    if (result[0]!.kind !== 'group') throw new Error('Expected group');
    expect(result[0]!.children.map((n) => n.id)).toEqual(['b', 'c']);
  });

  it('cascades dissolution when the inner group goes and leaves outer with 1 child', () => {
    // outer(inner(a), b): inner has only 1 child, a
    const a = createRectangleItem({ id: 'a' });
    const b = createRectangleItem({ id: 'b' });
    const inner = createGroupNode([a], 'Inner');
    inner.id = 'inner';
    const outer = createGroupNode([inner, b], 'Outer');
    outer.id = 'outer';

    // Move 'a' to root: inner is left empty and goes, outer loses it and is
    // left with 1 child, so it dissolves too
    const result = moveNode([outer], 'a', null, 1);
    expect(result.map((n) => n.id)).toEqual(['b', 'a']);
  });

  it('moves last child out of 2-child group, dissolving the group', () => {
    const a = createRectangleItem({ id: 'a' });
    const b = createRectangleItem({ id: 'b' });
    const group = createGroupNode([a, b], 'G');
    group.id = 'g';
    const c = createRectangleItem({ id: 'c' });

    // Move 'b' out — group left with 'a' only → dissolves
    const result = moveNode([group, c], 'b', null, 0);
    expect(result.map((n) => n.id)).toEqual(['b', 'a', 'c']);
  });

  it('handles moving between groups where source dissolves but target survives', () => {
    const a = createRectangleItem({ id: 'a' });
    const b = createRectangleItem({ id: 'b' });
    const groupSrc = createGroupNode([a, b], 'Src');
    groupSrc.id = 'src';
    const c = createRectangleItem({ id: 'c' });
    const d = createRectangleItem({ id: 'd' });
    const groupDst = createGroupNode([c, d], 'Dst');
    groupDst.id = 'dst';

    // Move 'a' from src to dst at index 1 — src left with 1 child → dissolves
    const result = moveNode([groupSrc, groupDst], 'a', 'dst', 1);
    // src dissolved, b promoted; dst gains a
    expect(result.map((n) => n.id)).toEqual(['b', 'dst']);
    if (result[1]!.kind !== 'group') throw new Error('Expected group');
    expect(result[1]!.children.map((n) => n.id)).toEqual(['c', 'a', 'd']);
  });

  it('rejects moving a group into itself or its own descendant', () => {
    const child = createRectangleItem({ id: 'child' });
    const inner = createGroupNode([child], 'Inner');
    inner.id = 'inner';
    const outer = createGroupNode([inner], 'Outer');
    outer.id = 'outer';

    // Move outer into itself
    const result1 = moveNode([outer], 'outer', 'outer', 0);
    expect(result1.map((n) => n.id)).toEqual(['outer']);

    // Move outer into its own descendant (inner)
    const result2 = moveNode([outer], 'outer', 'inner', 0);
    expect(result2.map((n) => n.id)).toEqual(['outer']);
  });
});

describe('a scene-graph operation', () => {
  // Bottom to top: a loose item, a generator, then two groups of two.
  function createScene(): CanvasNode[] {
    const generator = { ...createGeneratorItem('scanlines', 1024, 1024), id: 'gen' };
    return [
      createRectangleItem({ id: 'a' }),
      generator,
      { ...createGroupNode([createRectangleItem({ id: 'b' }), createTextItem({ id: 'c' })]), id: 'g1' },
      { ...createGroupNode([createRectangleItem({ id: 'd' }), createRectangleItem({ id: 'e' })]), id: 'g2' },
    ];
  }

  /** The ids of the nodes, groups included, that are in both trees but not the same object. */
  function replacedIds(before: CanvasNode[], after: CanvasNode[]): string[] {
    const beforeById = new Map<string, CanvasNode>();
    visitNodes(before, (node) => beforeById.set(node.id, node));
    const replaced: string[] = [];
    visitNodes(after, (node) => {
      const previous = beforeById.get(node.id);
      if (previous && previous !== node) replaced.push(node.id);
    });
    return replaced;
  }

  it('replaces only the item it changes and the groups around it', () => {
    const nodes = createScene();

    expect(replacedIds(nodes, updateItemNode(nodes, 'b', { fill: '#123456' }))).toEqual(['g1', 'b']);
    expect(replacedIds(nodes, updateGroupNode(nodes, 'g2', { opacity: 0.5 }))).toEqual(['g2']);
    expect(replacedIds(nodes, updateGeneratorItemSizes(nodes, 2048, 512))).toEqual(['gen']);
  });

  it('returns the very nodes it was given when the change is already there', () => {
    const nodes = createScene();
    const b = getNodeById(nodes, 'b');
    if (b?.kind !== 'rectangle') throw new Error('The scene has no rectangle b.');

    expect(updateItemNode(nodes, 'b', { fill: b.fill, x: b.x })).toBe(nodes);
    expect(updateGroupNode(nodes, 'g2', { opacity: 1, hidden: false })).toBe(nodes);
    expect(updateGeneratorItemSizes(nodes, 1024, 1024)).toBe(nodes);
    expect(reorderNodes(nodes, ['g2'], 'front')).toBe(nodes);
    expect(reorderNodes(nodes, ['a'], 'backward')).toBe(nodes);
    expect(moveNode(nodes, 'c', 'g1', 1)).toBe(nodes);
  });

  it('passes every node it does not move or regroup through as the same object', () => {
    const nodes = createScene();
    const inserted = createRectangleItem({ id: 'new' });

    expect(replacedIds(nodes, insertNodesAt(nodes, [inserted], 'g1', 0))).toEqual(['g1']);
    expect(replacedIds(nodes, removeNodesByIds(nodes, new Set(['a'])))).toEqual([]);
    expect(replacedIds(nodes, reorderNodes(nodes, ['b'], 'forward'))).toEqual(['g1']);
    expect(replacedIds(nodes, moveNode(nodes, 'a', 'g2', 0))).toEqual(['g2']);
    expect(replacedIds(nodes, groupNodes(nodes, ['a', 'gen'])!.nextNodes)).toEqual([]);
    expect(replacedIds(nodes, ungroupNode(nodes, 'g1')!.nextNodes)).toEqual([]);
  });
});
