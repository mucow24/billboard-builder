import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createDefaultProjectDocument, createRectangleItem } from '../../document/documentDefaults';
import type { ProjectDocument } from '../../document/documentTypes';
import { createGroupNode } from '../../document/sceneGraph';
import { useInteractionDerivedState } from './useInteractionDerivedState';

describe('the selected items', () => {
  // Bottom to top: a group of two, a loose item, a group of two.
  const items = ['back-a', 'back-b', 'middle', 'front-a', 'front-b'].map((id) => createRectangleItem({ id }));
  const backGroup = { ...createGroupNode(items.slice(0, 2)), id: 'back' };
  const frontGroup = { ...createGroupNode(items.slice(3)), id: 'front' };
  const document: ProjectDocument = {
    ...createDefaultProjectDocument(),
    nodes: [backGroup, items[2]!, frontGroup],
  };
  const selectedItemIds = (selectedNodeIds: string[]) =>
    renderHook(() => useInteractionDerivedState(document, selectedNodeIds)).result.current.selectedItems.map(
      (item) => item.id,
    );

  it('come out in stacking order when the selection was made top first, across two groups', () => {
    expect(selectedItemIds(['front', 'middle', 'back'])).toEqual(['back-a', 'back-b', 'middle', 'front-a', 'front-b']);
  });

  it('are the leaves of the selected nodes only', () => {
    expect(selectedItemIds(['front-b', 'back'])).toEqual(['back-a', 'back-b', 'front-b']);
  });
});
