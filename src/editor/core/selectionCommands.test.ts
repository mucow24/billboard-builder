import { describe, expect, it } from 'vitest';

import {
  createDefaultProjectDocument,
  createGeneratorItem,
  createLineItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../document/documentDefaults';
import type { CanvasNode, GroupNode } from '../document/documentTypes';
import { collectLeafItems, createGroupNode, getNodeById } from '../document/sceneGraph';
import { createEditorState } from '../../test/editorStore';
import type { EditorAction } from './editorActions';
import { reduceEditorState } from './editorReducer';
import type { EditorState, PolygonVertexSelection } from './editorState';
import {
  buildDeleteSelection,
  buildDeleteVertex,
  buildDuplicate,
  buildGroupSelection,
  buildNudge,
  buildReorderSelection,
  buildSelectAll,
  buildSelectParent,
  buildSetSelectedGroupOpacity,
  buildSetSelectionLocked,
  buildToggleNodeHidden,
  buildToggleNodeLocked,
  buildToggleNodeSelection,
  buildToggleSelectionTextStyle,
  buildUngroupSelection,
  buildUpdateItems,
  buildUpdateSelection,
} from './selectionCommands';

function group(id: string, children: CanvasNode[], overrides: Partial<GroupNode> = {}): GroupNode {
  return { ...createGroupNode(children, id), id, ...overrides };
}

function stateWith(
  nodes: CanvasNode[],
  selectedNodeIds: string[] = [],
  selectedPolygonVertex: PolygonVertexSelection | null = null,
): EditorState {
  return createEditorState({
    document: { ...createDefaultProjectDocument(), nodes },
    session: { selectedNodeIds, selectedPolygonVertex },
  });
}

function applied(state: EditorState, action: EditorAction | null): EditorState {
  if (!action) {
    throw new Error('expected an action');
  }
  return reduceEditorState(state, action);
}

function leaf(state: EditorState, id: string) {
  return state.document.nodes.flatMap(collectLeafItems).find((item) => item.id === id);
}

const square = [
  { x: 100, y: 100 },
  { x: 300, y: 100 },
  { x: 300, y: 300 },
  { x: 100, y: 300 },
];

describe('builders with nothing to do', () => {
  const rect = createRectangleItem({ id: 'rect' });
  const lone = stateWith([rect]);
  const selected = stateWith([rect], ['rect']);
  const noVertex = stateWith([createPolygonItem({ id: 'p', vertices: square })], ['p']);

  it.each<[string, () => EditorAction | null]>([
    ['update items with no changes', () => buildUpdateItems([])],
    ['update the selection with nothing selected', () => buildUpdateSelection(lone, { x: 1 })],
    ['set group opacity with an item selected', () => buildSetSelectedGroupOpacity(selected, 0.5)],
    ['lock a selection that is already unlocked, to unlocked', () => buildSetSelectionLocked(selected, false)],
    ['toggle bold with no text selected', () => buildToggleSelectionTextStyle(selected, 'bold')],
    ['select the parent of a top-level node', () => buildSelectParent(selected)],
    ['toggle the selection of a node that does not exist', () => buildToggleNodeSelection(lone, 'missing')],
    ['delete with nothing selected', () => buildDeleteSelection(lone)],
    ['reorder with nothing selected', () => buildReorderSelection(lone, 'front')],
    ['group a single node', () => buildGroupSelection(selected)],
    ['ungroup an item', () => buildUngroupSelection(selected)],
    ['duplicate with nothing selected', () => buildDuplicate(lone).action],
    ['delete a vertex with none sub-selected', () => buildDeleteVertex(noVertex).action],
    ['nudge with nothing selected', () => buildNudge(lone, 5, 5)],
    ['toggle the lock of a node that does not exist', () => buildToggleNodeLocked(lone, 'missing')],
    ['toggle the visibility of a node that does not exist', () => buildToggleNodeHidden(lone, 'missing')],
  ])('%s: returns null', (_label, build) => {
    expect(build()).toBeNull();
  });
});

describe('buildNudge', () => {
  const movable = createRectangleItem({ id: 'movable', x: 20, y: 30 });
  const locked = createRectangleItem({ id: 'locked', x: 80, y: 90, locked: true });
  const line = createLineItem({ id: 'line', vertices: [{ x: 10, y: 15 }, { x: 110, y: 45 }] });
  const b1 = createRectangleItem({ id: 'b1', x: 10, y: 10 });
  const lockedInner = group('inner', [b1], { locked: true });
  const c = createRectangleItem({ id: 'c', x: 200, y: 10 });
  const outer = group('outer', [movable, locked, line, lockedInner, c]);
  const loose = createRectangleItem({ id: 'loose', x: 500, y: 10 });
  const background = createGeneratorItem('bands', 1920, 1080);
  const nodes = [background, outer, loose];

  it.each<[string, string[], Record<string, { x: number; y: number }>]>([
    ['a group moves its free leaves', ['outer'], { movable: { x: 25, y: 27 }, locked: { x: 80, y: 90 }, b1: { x: 10, y: 10 }, c: { x: 205, y: 7 }, loose: { x: 500, y: 10 } }],
    ['a child drilled into moves alone', ['movable'], { movable: { x: 25, y: 27 }, c: { x: 200, y: 10 } }],
    ['a locked child stays', ['locked'], { locked: { x: 80, y: 90 } }],
    ['a child inside a locked group stays', ['b1'], { b1: { x: 10, y: 10 } }],
    ['a child and its group move the child once', ['outer', 'movable'], { movable: { x: 25, y: 27 }, c: { x: 205, y: 7 } }],
    ['a generator stays at the origin', [background.id, 'loose'], { [background.id]: { x: 0, y: 0 }, loose: { x: 505, y: 7 } }],
  ])('%s', (_label, selectedNodeIds, expected) => {
    const state = stateWith(nodes, selectedNodeIds);
    // Nothing to move gives no action at all.
    const action = buildNudge(state, 5, -3);
    const next = action ? reduceEditorState(state, action) : state;

    for (const [id, position] of Object.entries(expected)) {
      expect(leaf(next, id)).toMatchObject(position);
    }
  });

  it('moves the vertices of a line, the box following them', () => {
    const state = stateWith(nodes, ['outer']);
    const next = applied(state, buildNudge(state, 5, -3));

    expect(leaf(next, 'line')).toMatchObject({
      x: 15,
      y: 12,
      vertices: [{ x: 15, y: 12 }, { x: 115, y: 42 }],
    });
  });

  it('is one undo step however many items move', () => {
    const state = stateWith(nodes, ['outer', 'loose']);
    const next = applied(state, buildNudge(state, 1, 1));

    expect(next.history.past).toEqual([state.document]);
  });

  it('moves only the sub-selected vertex', () => {
    const polygon = createPolygonItem({ id: 'p', vertices: square });
    const state = stateWith([polygon], ['p'], { itemId: 'p', vertexIndex: 2 });
    const next = applied(state, buildNudge(state, 5, -5));

    expect(leaf(next, 'p')).toMatchObject({
      vertices: [square[0], square[1], { x: 305, y: 295 }, square[3]],
    });
  });

  it.each([
    ['locked itself', [createPolygonItem({ id: 'p', vertices: square, locked: true })]],
    ['inside a locked group', [group('g', [createPolygonItem({ id: 'p', vertices: square })], { locked: true })]],
  ])('leaves a polygon %s where it is, the sub-selected vertex included', (_label, tree) => {
    const state = stateWith(tree, ['p'], { itemId: 'p', vertexIndex: 2 });

    expect(buildNudge(state, 5, 0)).toBeNull();
  });
});

describe('buildDuplicate', () => {
  it('copies a group just above it, selects the copy and names it among the new groups', () => {
    const child = createRectangleItem({ id: 'child', x: 32, y: 44 });
    const state = stateWith([group('g', [child]), createRectangleItem({ id: 'top' })], ['g']);

    const { action, newGroupIds } = buildDuplicate(state);
    const next = applied(state, action);

    const copy = next.document.nodes[1];
    expect(copy).toMatchObject({ kind: 'group' });
    expect(copy.id).not.toBe('g');
    expect(newGroupIds).toEqual([copy.id]);
    expect(next.session.selectedNodeIds).toEqual([copy.id]);
    expect(next.document.nodes.map((node) => node.id)).toEqual(['g', copy.id, 'top']);
    expect(collectLeafItems(copy)[0]).toMatchObject({ x: 56, y: 68 });
  });

  it('copies a selection that spans parents into each parent, in one undo step, with no new groups', () => {
    const state = stateWith(
      [group('g1', [createRectangleItem({ id: 'a' })]), group('g2', [createRectangleItem({ id: 'b' })])],
      ['a', 'b'],
    );

    const { action, newGroupIds } = buildDuplicate(state);
    const next = applied(state, action);

    const childIds = (id: string) => {
      const node = getNodeById(next.document.nodes, id);
      return node && 'children' in node ? node.children.map((entry) => entry.id) : [];
    };
    expect(newGroupIds).toEqual([]);
    expect(childIds('g1')).toEqual(['a', next.session.selectedNodeIds[0]]);
    expect(childIds('g2')).toEqual(['b', next.session.selectedNodeIds[1]]);
    expect(next.history.past).toHaveLength(1);
  });
});

describe('buildDeleteVertex', () => {
  it.each<[string, Parameters<typeof createPolygonItem>[0], number, Array<{ x: number; y: number }>]>([
    ['removes the vertex of a square', { vertices: square }, 1, [square[0], square[2], square[3]]],
    ['leaves a triangle at the floor', { vertices: square.slice(0, 3) }, 0, square.slice(0, 3)],
    ['takes a bent line down to its two ends', { vertices: square.slice(0, 3), closed: false }, 1, [square[0], square[2]]],
  ])('%s, clears the sub-selection and keeps the item selected', (_label, polygon, vertexIndex, vertices) => {
    const state = stateWith([createPolygonItem({ id: 'p', ...polygon })], ['p'], { itemId: 'p', vertexIndex });

    const { action, handled } = buildDeleteVertex(state);
    const next = applied(state, action);

    expect(handled).toBe(true);
    expect(leaf(next, 'p')).toMatchObject({ vertices });
    expect(next.session.selectedPolygonVertex).toBeNull();
    expect(next.session.selectedNodeIds).toEqual(['p']);
  });

  it('is not handled when the polygon is pinned, so Delete falls through', () => {
    const tree = [group('g', [createPolygonItem({ id: 'p', vertices: square })], { locked: true })];
    const state = stateWith(tree, ['p'], { itemId: 'p', vertexIndex: 1 });

    expect(buildDeleteVertex(state)).toEqual({ action: null, handled: false });
  });
});

describe('selection structure builders', () => {
  const a = createRectangleItem({ id: 'a' });
  const b = createRectangleItem({ id: 'b' });
  const c = createRectangleItem({ id: 'c' });
  const hidden = createRectangleItem({ id: 'hidden', hidden: true });
  const pinned = createRectangleItem({ id: 'pinned', locked: true });

  it.each<[string, EditorAction | null, EditorAction]>([
    [
      'select all leaves out hidden and locked nodes',
      buildSelectAll(stateWith([a, hidden, pinned, b])),
      { family: 'selection', command: { type: 'select_nodes', nodeIds: ['a', 'b'] } },
    ],
    [
      'delete takes the selection',
      buildDeleteSelection(stateWith([a, b], ['b', 'a'])),
      { family: 'document', command: { type: 'delete_nodes', nodeIds: ['b', 'a'] } },
    ],
    [
      'reorder one node',
      buildReorderSelection(stateWith([a, b], ['a']), 'front'),
      { family: 'document', command: { type: 'reorder_node', nodeId: 'a', mode: 'front' } },
    ],
    [
      'reorder several',
      buildReorderSelection(stateWith([a, b, c], ['a', 'b']), 'back'),
      { family: 'document', command: { type: 'reorder_nodes', nodeIds: ['a', 'b'], mode: 'back' } },
    ],
    [
      'group siblings',
      buildGroupSelection(stateWith([a, b], ['a', 'b'])),
      { family: 'document', command: { type: 'group_nodes', nodeIds: ['a', 'b'] } },
    ],
    [
      'ungroup the selected group',
      buildUngroupSelection(stateWith([group('g', [a, b])], ['g'])),
      { family: 'document', command: { type: 'ungroup_node', groupId: 'g' } },
    ],
    [
      'select the parent group',
      buildSelectParent(stateWith([group('g', [a])], ['a'])),
      { family: 'selection', command: { type: 'select_nodes', nodeIds: ['g'] } },
    ],
    [
      'add a node to the selection',
      buildToggleNodeSelection(stateWith([a, b], ['a']), 'b'),
      { family: 'selection', command: { type: 'select_nodes', nodeIds: ['a', 'b'] } },
    ],
    [
      'take a node out of the selection',
      buildToggleNodeSelection(stateWith([a, b], ['a', 'b']), 'a'),
      { family: 'selection', command: { type: 'select_nodes', nodeIds: ['b'] } },
    ],
  ])('%s', (_label, action, expected) => {
    expect(action).toEqual(expected);
  });
});

describe('selection edit builders', () => {
  const text = createTextItem({ id: 't', fontWeight: 'normal' });
  const rect = createRectangleItem({ id: 'r', opacity: 1 });

  it('updates the one selected item', () => {
    const state = stateWith([rect], ['r']);

    expect(leaf(applied(state, buildUpdateSelection(state, { opacity: 0.4 })), 'r')).toMatchObject({ opacity: 0.4 });
  });

  it('updates every leaf of a selected group, each from its own values, in one undo step', () => {
    const state = stateWith([group('g', [rect, createRectangleItem({ id: 's', x: 10 })])], ['g']);

    const next = applied(state, buildUpdateSelection(state, (item) => ({ x: item.x + 1 })));

    expect(leaf(next, 'r')).toMatchObject({ x: rect.x + 1 });
    expect(leaf(next, 's')).toMatchObject({ x: 11 });
    expect(next.history.past).toHaveLength(1);
  });

  it('sets the opacity of the selected group', () => {
    const state = stateWith([group('g', [rect])], ['g']);

    expect(applied(state, buildSetSelectedGroupOpacity(state, 0.3)).document.nodes[0]).toMatchObject({ opacity: 0.3 });
  });

  it('locks a mixed selection in one undo step and keeps it selected', () => {
    const state = stateWith([rect, group('g', [text])], ['r', 'g']);

    const next = applied(state, buildSetSelectionLocked(state, true));

    expect(next.document.nodes.map((node) => node.locked)).toEqual([true, true]);
    expect(next.session.selectedNodeIds).toEqual(['r', 'g']);
    expect(next.history.past).toHaveLength(1);
  });

  it('toggles bold on the selected text', () => {
    const state = stateWith([text, rect], ['t', 'r']);

    expect(leaf(applied(state, buildToggleSelectionTextStyle(state, 'bold')), 't')).toMatchObject({ fontWeight: 'bold' });
  });

  it.each<[string, (state: EditorState, id: string) => EditorAction | null, 'locked' | 'hidden']>([
    ['lock', buildToggleNodeLocked, 'locked'],
    ['visibility', buildToggleNodeHidden, 'hidden'],
  ])('flips the %s of an item and of a group, and leaves the selection alone', (_label, build, flag) => {
    const state = stateWith([rect, group('g', [text])], ['r']);

    const once = applied(applied(state, build(state, 'r')), build(state, 'g'));
    const twice = applied(once, build(once, 'r'));

    expect(once.document.nodes.map((node) => node[flag])).toEqual([true, true]);
    expect(twice.document.nodes.map((node) => node[flag])).toEqual([false, true]);
    expect(twice.session.selectedNodeIds).toEqual(['r']);
  });
});
