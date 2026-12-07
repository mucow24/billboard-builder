import { describe, expect, it } from 'vitest';

import {
  createDefaultProjectDocument,
  createGeneratorItem,
  createPolygonItem,
  createRectangleItem,
} from '../document/documentDefaults';
import type { CanvasNode, GroupNode } from '../document/documentTypes';
import { collectLeafItems, createGroupNode } from '../document/sceneGraph';
import { reduceEditorState } from '../core/editorReducer';
import type { EditorState } from '../core/editorState';
import { createEditorState } from '../../test/editorStore';
import { arrangeUnitsOf, buildArrange } from './arrange';

const CANVAS = { width: 1000, height: 800 };

function stateWith(nodes: CanvasNode[], selectedNodeIds: string[]): EditorState {
  return createEditorState({
    document: { ...createDefaultProjectDocument(), canvas: CANVAS, nodes },
    session: { selectedNodeIds, selectedPolygonVertex: null },
  });
}

function group(id: string, children: CanvasNode[], overrides: Partial<GroupNode> = {}): GroupNode {
  return { ...createGroupNode(children, id), id, ...overrides };
}

/** Each leaf's x and y after the operation's action is applied. */
function after(state: EditorState, operation: Parameters<typeof buildArrange>[1]) {
  const action = buildArrange(state, operation);
  const next = action ? reduceEditorState(state, action) : state;
  return Object.fromEntries(next.document.nodes.flatMap(collectLeafItems).map((item) => [item.id, { x: item.x, y: item.y }]));
}

const rect = (id: string, x: number, y: number, width = 100, height = 50, extra = {}) =>
  createRectangleItem({ id, x, y, width, height, ...extra });

describe('buildArrange', () => {
  it('aligns one item to the canvas', () => {
    const state = stateWith([rect('a', 10, 20)], ['a']);
    expect(after(state, { kind: 'align', edge: 'right', toCanvas: false })).toEqual({ a: { x: 900, y: 20 } });
    expect(after(state, { kind: 'align', edge: 'middle', toCanvas: false })).toEqual({ a: { x: 10, y: 375 } });
  });

  it('aligns several to the box around them, or to the canvas with the switch on', () => {
    const state = stateWith([rect('a', 10, 20), rect('b', 300, 200)], ['a', 'b']);
    expect(after(state, { kind: 'align', edge: 'left', toCanvas: false })).toEqual({ a: { x: 10, y: 20 }, b: { x: 10, y: 200 } });
    expect(after(state, { kind: 'align', edge: 'left', toCanvas: true })).toEqual({ a: { x: 0, y: 20 }, b: { x: 0, y: 200 } });
  });

  it('measures a turned item by its upright box after the turn', () => {
    // A 100 x 50 box at x 200 turned 90 degrees about its top left corner covers x 150 to 200.
    const state = stateWith([rect('turned', 200, 100, 100, 50, { rotation: 90 })], ['turned']);
    expect(after(state, { kind: 'align', edge: 'left', toCanvas: false })).toEqual({ turned: { x: 50, y: 100 } });
  });

  it('moves a selected group as one unit, every leaf by the same amount, a polygon by its vertices', () => {
    const triangle = createPolygonItem({
      id: 'tri',
      vertices: [{ x: 400, y: 400 }, { x: 500, y: 400 }, { x: 450, y: 480 }],
    });
    const state = stateWith([group('g', [rect('inner', 300, 300), triangle])], ['g']);
    const action = buildArrange(state, { kind: 'align', edge: 'top', toCanvas: false });
    const next = reduceEditorState(state, action!);
    const leaves = next.document.nodes.flatMap(collectLeafItems);
    expect(leaves.find((item) => item.id === 'inner')).toMatchObject({ x: 300, y: 0 });
    expect(leaves.find((item) => item.id === 'tri')).toMatchObject({ y: 100 });
    // One undo step.
    expect(action).toMatchObject({ type: 'transaction' });
  });

  it('neither moves nor counts a locked item, a group holding one, or a generator', () => {
    const locked = rect('locked', 600, 600, 100, 50, { locked: true });
    const holding = group('holding', [rect('free', 500, 10), rect('pinned', 700, 10, 100, 50, { locked: true })]);
    const generator = { ...createGeneratorItem('scanlines', CANVAS.width, CANVAS.height), id: 'gen' };
    const state = stateWith([rect('a', 10, 20), rect('b', 300, 200), locked, holding, generator], ['a', 'b', 'locked', 'holding', 'gen']);
    expect(after(state, { kind: 'align', edge: 'bottom', toCanvas: false })).toMatchObject({
      a: { x: 10, y: 200 },
      b: { x: 300, y: 200 },
      locked: { x: 600, y: 600 },
      free: { x: 500, y: 10 },
      pinned: { x: 700, y: 10 },
    });
  });

  it('distributes three or more, and moves nothing for fewer', () => {
    const three = stateWith([rect('a', 0, 0), rect('b', 130, 0, 20), rect('c', 400, 0, 60)], ['a', 'b', 'c']);
    expect(after(three, { kind: 'distribute', axis: 'horizontal' })).toMatchObject({ b: { x: 240, y: 0 } });

    const two = stateWith([rect('a', 0, 0), rect('b', 130, 0)], ['a', 'b']);
    expect(buildArrange(two, { kind: 'distribute', axis: 'horizontal' })).toBeNull();
  });

  it('counts as units what can move: none for a locked item alone', () => {
    expect(arrangeUnitsOf(stateWith([rect('a', 0, 0)], ['a']))).toHaveLength(1);
    expect(arrangeUnitsOf(stateWith([rect('a', 0, 0, 100, 50, { locked: true })], ['a']))).toHaveLength(0);
  });

  it('is null when nothing would move', () => {
    const state = stateWith([rect('a', 0, 20)], ['a']);
    expect(buildArrange(state, { kind: 'align', edge: 'left', toCanvas: false })).toBeNull();
  });
});
