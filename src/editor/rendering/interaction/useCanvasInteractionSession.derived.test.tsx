import { renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { describe, expect, it } from 'vitest';

import { createDefaultProjectDocument, createGeneratorItem, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasNode, ProjectDocument } from '../../document/documentTypes';
import { createGroupNode } from '../../document/sceneGraph';
import type { StageHandle } from './stageTypes';
import { useCanvasInteractionSession } from './useCanvasInteractionSession';

// What the hook derives from the editor rather than from the gesture machine:
// kept as hook tests until 4.5's StageView (the types document's section 6,
// E9 ledger in docs/reviews/progress/pr-13b.md). Each title names the old
// hook test whose read it keeps, or is that test.

const noCanvas: RefObject<StageHandle | null> = { current: null };
const noop = () => {};

/** The hook over a document and a selection, both built once per call. */
function derive(nodes: CanvasNode[], selectedNodeIds: string[]) {
  const document: ProjectDocument = { ...createDefaultProjectDocument(), nodes };
  const { result } = renderHook(() =>
    useCanvasInteractionSession({
      activeTool: 'select',
      document,
      selectedNodeIds,
      onGuidesChange: noop,
      onSelectNode: noop,
      onSelectNodes: noop,
      onToggleSelectNode: noop,
      onUpdateItem: noop,
      onAddItem: noop,
      onSetActiveTool: noop,
      stageRef: noCanvas,
    }),
  );
  return result.current;
}

const unlocked = createRectangleItem({ id: 'unlocked', x: 100, y: 100, width: 80, height: 40 });
const locked = createRectangleItem({ id: 'locked', x: 220, y: 100, width: 80, height: 40, locked: true });
const generator = { ...createGeneratorItem('noise', 1024, 1024), id: 'generator' };
const rectangle = createRectangleItem({ id: 'rectangle', x: 100, y: 100, width: 80, height: 40 });

describe('renderedItems and renderedGroupBounds', () => {
  const selectableOf = (nodes: CanvasNode[], selectedNodeIds: string[]) =>
    new Map(derive(nodes, selectedNodeIds).renderedItems.map((item) => [item.id, item.selectableNodeId]));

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
    expect(derive([left, right], ['left-group', 'right-group']).renderedGroupBounds).toEqual({ x: 100, y: 100, width: 370, height: 70 });
    expect(derive([left, right], ['first']).renderedGroupBounds).toEqual({ x: 100, y: 100, width: 40, height: 30 });
  });
});

describe('selectionLocked', () => {
  it('treats a selected group as locked when a group nested inside it is locked', () => {
    const innerA = createRectangleItem({ id: 'inner-a', x: 100, y: 100, width: 80, height: 40 });
    const innerB = createRectangleItem({ id: 'inner-b', x: 220, y: 100, width: 80, height: 40 });
    const loose = createRectangleItem({ id: 'loose', x: 340, y: 100, width: 80, height: 40 });
    const inner = { ...createGroupNode([innerA, innerB], 'Inner'), id: 'inner', locked: true };
    expect(derive([{ ...createGroupNode([inner, loose], 'Outer'), id: 'outer' }], ['outer']).selectionLocked).toBe(true);
  });

  it('refuses to resize, rotate or drag a selected locked item: the selection is locked', () => {
    expect(derive([{ ...locked, id: 'only' }], ['only']).selectionLocked).toBe(true);
  });

  it('refuses group resize and rotate when any selected item is locked: the selection is locked', () => {
    expect(derive([unlocked, locked], ['unlocked', 'locked']).selectionLocked).toBe(true);
  });

  it('still transforms an unlocked selection: the selection is not locked', () => {
    expect(derive([unlocked], ['unlocked']).selectionLocked).toBe(false);
  });
});

describe('selectionHasGenerator', () => {
  it('refuses to resize, rotate or drag a selected generator: a generator, and not locked', () => {
    const derived = derive([generator], ['generator']);
    expect(derived.selectionHasGenerator).toBe(true);
    expect(derived.selectionLocked).toBe(false);
  });

  it('refuses group drag, resize and rotate when the selection includes a generator: a generator', () => {
    expect(derive([generator, rectangle], ['generator', 'rectangle']).selectionHasGenerator).toBe(true);
  });

  it('reports no generator for an ordinary selection', () => {
    expect(derive([rectangle], ['rectangle']).selectionHasGenerator).toBe(false);
  });
});
