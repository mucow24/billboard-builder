import { beforeEach, describe, expect, it } from 'vitest';

import { createDefaultProjectDocument, createRectangleItem } from '../document/documentDefaults';
import { createGroupNode, getNodeById } from '../document/sceneGraph';
import { resetEditorStore } from '../../test/editorStore';
import {
  renameGroup,
  reorderNode,
  selectGroupChildren,
  toggleNodeHidden,
  toggleNodeLocked,
} from './commands';
import { useEditorStore } from './store';

function nodeOf(nodeId: string) {
  return getNodeById(useEditorStore.getState().editor.document.nodes, nodeId);
}

describe("the layers panel's lock and eye commands", () => {
  beforeEach(() => {
    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [
          createRectangleItem({ id: 'loose' }),
          { ...createGroupNode([createRectangleItem({ id: 'a' }), createRectangleItem({ id: 'b' })]), id: 'group' },
        ],
      },
    });
  });

  it('lock and unlock an item or a group in the store, each as one undo step', () => {
    toggleNodeLocked('loose');
    toggleNodeLocked('group');

    expect(nodeOf('loose')).toMatchObject({ locked: true });
    expect(nodeOf('group')).toMatchObject({ locked: true });
    expect(nodeOf('a')).toMatchObject({ locked: false });
    expect(useEditorStore.getState().editor.history.past).toHaveLength(2);

    toggleNodeLocked('loose');

    expect(nodeOf('loose')).toMatchObject({ locked: false });
  });

  it('hide and show an item or a group in the store', () => {
    toggleNodeHidden('b');
    toggleNodeHidden('group');

    expect(nodeOf('b')).toMatchObject({ hidden: true });
    expect(nodeOf('group')).toMatchObject({ hidden: true });

    toggleNodeHidden('group');

    expect(nodeOf('group')).toMatchObject({ hidden: false });
  });

  it('change nothing for a node that is not in the document', () => {
    const before = useEditorStore.getState().editor;

    toggleNodeLocked('missing');
    toggleNodeHidden('missing');

    expect(useEditorStore.getState().editor).toBe(before);
  });
});

describe("the inspector's group and order commands", () => {
  beforeEach(() => {
    resetEditorStore({
      document: {
        ...createDefaultProjectDocument(),
        nodes: [
          createRectangleItem({ id: 'loose' }),
          { ...createGroupNode([createRectangleItem({ id: 'a' }), createRectangleItem({ id: 'b' })]), id: 'group' },
        ],
      },
    });
  });

  it('select the children of the selected group, and nothing without one', () => {
    selectGroupChildren();
    expect(useEditorStore.getState().editor.session.selectedNodeIds).toEqual([]);

    useEditorStore.getState().selectSingleNode('group');
    selectGroupChildren();

    expect(useEditorStore.getState().editor.session.selectedNodeIds).toEqual(['a', 'b']);
  });

  it('rename a group as one undo step', () => {
    renameGroup('group', 'Hero');

    expect(nodeOf('group')).toMatchObject({ name: 'Hero' });
    expect(useEditorStore.getState().editor.history.past).toHaveLength(1);
  });

  it('move one node a step, whatever is selected', () => {
    useEditorStore.getState().selectSingleNode('group');

    reorderNode('loose', 'forward');

    expect(useEditorStore.getState().editor.document.nodes.map((node) => node.id)).toEqual(['group', 'loose']);
    expect(useEditorStore.getState().editor.session.selectedNodeIds).toEqual(['group']);
  });
});
