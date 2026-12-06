import { describe, expect, it } from 'vitest';

import { createDefaultProjectDocument, createRectangleItem, createTextItem } from '../document/documentDefaults';
import type { ProjectDocument } from '../document/documentTypes';
import { createDefaultEditorState } from './editorState';
import { collectLeafItems, createGroupNode } from '../document/sceneGraph';
import {
  selectCanRedo,
  selectCanUndo,
  selectPrimarySelectedNodeId,
  selectSelectedGroup,
  selectSelectedItem,
  selectSelectedItems,
  selectSelectedNodes,
} from './selectors';

function buildDocument(): ProjectDocument {
  const first = createTextItem({ x: 10, y: 20 });
  const second = createRectangleItem({ x: 40, y: 60 });
  return {
    ...createDefaultProjectDocument(),
    nodes: [first, second],
  };
}

describe('selectors', () => {
  it('returns the primary selected node id', () => {
    const state = createDefaultEditorState(buildDocument());
    const items = state.document.nodes.flatMap(collectLeafItems);
    state.session.selectedNodeIds = [items[1].id, items[0].id];
    expect(selectPrimarySelectedNodeId(state)).toBe(state.session.selectedNodeIds[0]);
  });

  it('returns the selected item', () => {
    const state = createDefaultEditorState(buildDocument());
    const items = state.document.nodes.flatMap(collectLeafItems);
    state.session.selectedNodeIds = [items[1].id, items[0].id];
    expect(selectSelectedItem(state.document, state)?.id).toBe(state.session.selectedNodeIds[0]);
  });

  // TD/UT-8: the order is the selection's, not the document's.
  it('returns all selected items in selection order', () => {
    const state = createDefaultEditorState(buildDocument());
    const items = state.document.nodes.flatMap(collectLeafItems);
    state.session.selectedNodeIds = [items[1].id, items[0].id];
    expect(selectSelectedItems(state.document, state).map((item) => item.id)).toEqual([items[1].id, items[0].id]);
  });

  it("returns a selected group's leaves, inner groups' too, followed by an item selected beside it", () => {
    const inner = createRectangleItem({ id: 'inner' });
    const leaf = createTextItem({ id: 'leaf' });
    const loose = createRectangleItem({ id: 'loose' });
    const group = { ...createGroupNode([leaf, createGroupNode([inner], 'Inner')], 'Outer'), id: 'outer' };
    const state = createDefaultEditorState({ ...createDefaultProjectDocument(), nodes: [loose, group] });
    state.session.selectedNodeIds = ['outer', 'loose'];

    expect(selectSelectedItems(state.document, state).map((item) => item.id)).toEqual(['leaf', 'inner', 'loose']);
    expect(selectSelectedNodes(state.document, state).map((node) => node.id)).toEqual(['outer', 'loose']);
    expect(selectSelectedGroup(state.document, state)?.id).toBe('outer');
    state.session.selectedNodeIds = ['loose', 'outer'];
    expect(selectSelectedGroup(state.document, state)).toBeUndefined();
    expect(selectSelectedNodes(state.document, state).map((node) => node.id)).toEqual(['loose', 'outer']);
  });

  it('returns undefined when there is no selected item', () => {
    const state = createDefaultEditorState(buildDocument());
    expect(selectPrimarySelectedNodeId(state)).toBeUndefined();
    expect(selectSelectedItem(state.document, state)).toBeUndefined();
    expect(selectSelectedItems(state.document, state)).toEqual([]);
  });

  it('computes undo/redo availability from history', () => {
    const state = createDefaultEditorState();
    expect(selectCanUndo(state.history)).toBe(false);
    expect(selectCanRedo(state.history)).toBe(false);

    state.history.past.push(createDefaultProjectDocument());
    state.history.future.push(createDefaultProjectDocument());
    expect(selectCanUndo(state.history)).toBe(true);
    expect(selectCanRedo(state.history)).toBe(true);
  });
});
