import { useMemo } from 'react';

import { getSelectionLockState } from '../core/selectionLock';
import {
  selectSelectedGroup,
  selectSelectedItem,
  selectSelectedItems,
  selectSelectedNodes,
} from '../core/selectors';
import { flattenLayerRows } from '../document/sceneGraph';
import { useEditorStore } from '../state/store';

/*
 * How components read the editor store. Zustand compares what a selector
 * returns by identity and renders again when it differs, so a selector returns
 * something already in the state (a document, a list it holds, an action) or a
 * primitive computed from it (a count, a flag). One that builds a new array or
 * object would render on every change of the store. Lists derived from the
 * state are built here, with useMemo over what they are derived from.
 */

/** The ids of the selected nodes, in the order they were selected. */
export function useSelectedNodeIds() {
  return useEditorStore((state) => state.editor.session.selectedNodeIds);
}

/**
 * The selection as the inspector shows it: the first selected node as a group
 * or an item, every item selected (inside selected groups too), and whether
 * it is locked (null with nothing selected). Built again only when the
 * document or the selection changes.
 */
export function useSelection() {
  const document = useEditorStore((state) => state.editor.document);
  const selectedNodeIds = useSelectedNodeIds();
  return useMemo(() => {
    const source = { session: { selectedNodeIds } };
    return {
      selectedNodeIds,
      group: selectSelectedGroup(document, source),
      item: selectSelectedItem(document, source),
      items: selectSelectedItems(document, source),
      // A node inside a locked group reads as locked.
      lockState: getSelectionLockState(selectSelectedNodes(document, source), document.nodes),
    };
  }, [document, selectedNodeIds]);
}

/** The rows of the Layers list, top of the stack first, built again only when the nodes change. */
export function useLayerRows() {
  const nodes = useEditorStore((state) => state.editor.document.nodes);
  return useMemo(() => flattenLayerRows(nodes), [nodes]);
}
