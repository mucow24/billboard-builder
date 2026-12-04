import { describe, expect, it } from 'vitest';

import {
  normalizeSelectionForNodes,
  selectAllNodes,
  toggleSelectionNode,
} from './selectionOps';
import {
  createEllipseItem,
  createRectangleItem,
  createTextItem,
} from '../document/documentDefaults';
import { createGroupNode } from '../document/sceneGraph';

describe('selectionOps', () => {
  it('toggles a single node in and out of the selection', () => {
    expect(toggleSelectionNode(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleSelectionNode(['a', 'b'], 'a')).toEqual(['b']);
  });

  it('normalizes selection ids against available nodes and preserves first-seen order', () => {
    const nodeA = createRectangleItem({ id: 'node-a', zIndex: 2 });
    const nodeB = createEllipseItem({ id: 'node-b', zIndex: 1 });
    const nodeC = createTextItem({ id: 'node-c', zIndex: 0 });

    const result = normalizeSelectionForNodes(
      ['node-a', 'missing', 'node-a', 'node-b', 'node-c'],
      [nodeA, nodeB, nodeC]
    );

    expect(result).toEqual(['node-a', 'node-b', 'node-c']);
  });

  it('selects all nodes in document order', () => {
    const nodeA = createRectangleItem({ id: 'node-a', zIndex: 2 });
    const nodeB = createEllipseItem({ id: 'node-b', zIndex: 1 });
    const nodeC = createTextItem({ id: 'node-c', zIndex: 0 });

    expect(selectAllNodes([nodeA, nodeB, nodeC])).toEqual(['node-a', 'node-b', 'node-c']);
  });

  it('excludes locked nodes from select all', () => {
    const nodeA = createRectangleItem({ id: 'node-a' });
    const nodeB = createEllipseItem({ id: 'node-b', locked: true });
    const nodeC = createTextItem({ id: 'node-c' });

    expect(selectAllNodes([nodeA, nodeB, nodeC])).toEqual(['node-a', 'node-c']);
  });

  it('excludes hidden nodes from select all, groups included (#41)', () => {
    const visible = createRectangleItem({ id: 'visible' });
    const hidden = createEllipseItem({ id: 'hidden', hidden: true });
    const hiddenGroup = createGroupNode([createTextItem(), createRectangleItem()], 'Hidden');
    hiddenGroup.hidden = true;
    const shownGroup = createGroupNode([createTextItem({ hidden: true }), createRectangleItem()], 'Shown');

    expect(selectAllNodes([visible, hidden, hiddenGroup, shownGroup])).toEqual(['visible', shownGroup.id]);
  });
});
