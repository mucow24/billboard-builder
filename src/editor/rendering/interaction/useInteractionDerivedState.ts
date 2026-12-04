import { useMemo } from 'react';

import {
  getSelectionRenderBounds,
} from './selectionGeometry';
import { buildRenderableCanvasItems } from './renderAdapter';
import {
  collectLeafItems,
  getNodeById,
  isCanvasItemNode,
  isGroupNode,
  getNodeEntry,
} from '../../document/sceneGraph';
import type {
  CanvasItem,
  CanvasNode,
  ProjectDocument,
} from '../../document/documentTypes';

export interface InteractionDerivedState {
  selectedIdSet: Set<string>;
  renderables: ReturnType<typeof buildRenderableCanvasItems>;
  orderedItems: CanvasItem[];
  renderableByLeafId: Map<string, ReturnType<typeof buildRenderableCanvasItems>[number]>;
  selectedNodes: CanvasNode[];
  selectedItems: CanvasItem[];
  selectedLeafIdSet: Set<string>;
  groupBounds: { x: number; y: number; width: number; height: number } | null;
  stageBounds: { x: number; y: number; width: number; height: number };
}

// Each piece of the scene, as one pure function: the hook memoises them one by
// one, so a piece keeps its identity while its inputs do, and deriveScene
// composes them for the gesture machine and its tests.
const orderedItemsOf = (renderables: InteractionDerivedState['renderables']) =>
  renderables.map(({ selectableNodeId, ...item }) => {
    void selectableNodeId;
    return item;
  });

const selectedNodesOf = (nodes: CanvasNode[], selectedNodeIds: readonly string[]) =>
  selectedNodeIds
    .map((nodeId) => getNodeById(nodes, nodeId))
    .filter((node): node is CanvasNode => Boolean(node));

// In stacking order, which is the order of the document, however the
// selection was made: items clicked top first come out bottom first.
function selectedItemsOf(nodes: CanvasNode[], selectedNodes: CanvasNode[]) {
  const selectedLeafIds = new Set(selectedNodes.flatMap(collectLeafItems).map((item) => item.id));
  return nodes.flatMap(collectLeafItems).filter((item) => selectedLeafIds.has(item.id));
}

const stageBoundsOf = (width: number, height: number) => ({ x: 0, y: 0, width, height });

/**
 * The scene of a document and a selection, as the gesture machine reads it.
 * @internal The tables of step build their context with it; the hook memoises the same pieces one by one.
 */
export function deriveScene(document: ProjectDocument, selectedNodeIds: string[]): InteractionDerivedState {
  const renderables = buildRenderableCanvasItems(document, selectedNodeIds);
  const selectedNodes = selectedNodesOf(document.nodes, selectedNodeIds);
  const selectedItems = selectedItemsOf(document.nodes, selectedNodes);
  return {
    selectedIdSet: new Set(selectedNodeIds),
    renderables,
    orderedItems: orderedItemsOf(renderables),
    renderableByLeafId: new Map(renderables.map((item) => [item.id, item])),
    selectedNodes,
    selectedItems,
    selectedLeafIdSet: new Set(selectedItems.map((item) => item.id)),
    groupBounds: getSelectionRenderBounds(selectedItems),
    stageBounds: stageBoundsOf(document.canvas.width, document.canvas.height),
  };
}

export function useInteractionDerivedState(
  document: ProjectDocument,
  selectedNodeIds: string[],
): InteractionDerivedState {
  const selectedIdSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);
  const renderables = useMemo(
    () => buildRenderableCanvasItems(document, selectedNodeIds),
    [document, selectedNodeIds],
  );
  const orderedItems = useMemo(() => orderedItemsOf(renderables), [renderables]);
  const renderableByLeafId = useMemo(
    () => new Map(renderables.map((item) => [item.id, item])),
    [renderables],
  );
  const selectedNodes = useMemo(
    () => selectedNodesOf(document.nodes, selectedNodeIds),
    [document.nodes, selectedNodeIds],
  );
  const selectedItems = useMemo(() => selectedItemsOf(document.nodes, selectedNodes), [document.nodes, selectedNodes]);
  const selectedLeafIdSet = useMemo(
    () => new Set(selectedItems.map((item) => item.id)),
    [selectedItems],
  );
  const groupBounds = useMemo(
    () => getSelectionRenderBounds(selectedItems),
    [selectedItems],
  );
  const stageBounds = useMemo(
    () => stageBoundsOf(document.canvas.width, document.canvas.height),
    [document.canvas.height, document.canvas.width],
  );

  return {
    selectedIdSet,
    renderables,
    orderedItems,
    renderableByLeafId,
    selectedNodes,
    selectedItems,
    selectedLeafIdSet,
    groupBounds,
    stageBounds,
  };
}

/**
 * Computes subgroup outline frames for the current selection.
 * Extracted to keep the main hook lean.
 */
export function useSubgroupOutlineFrames(
  document: ProjectDocument,
  selectedNodes: CanvasNode[],
  renderedItems: CanvasItem[],
) {
  return useMemo(() => {
    const outlineGroupIds = new Set<string>();

    if (selectedNodes.length === 1 && isCanvasItemNode(selectedNodes[0])) {
      const parentGroupId =
        getNodeEntry(document.nodes, selectedNodes[0].id)?.parent?.id ?? null;
      if (parentGroupId) {
        outlineGroupIds.add(parentGroupId);
      }
    } else if (selectedNodes.length > 1) {
      selectedNodes.filter(isGroupNode).forEach((node) => {
        outlineGroupIds.add(node.id);
      });
    }

    return Array.from(outlineGroupIds)
      .map((groupId) => {
        const outlineItems = renderedItems.filter((item) =>
          (item as CanvasItem & { groupPath: string[] }).groupPath.includes(groupId),
        );
        const bounds = getSelectionRenderBounds(outlineItems);
        return bounds ? { nodeId: groupId, bounds } : null;
      })
      .filter(
        (frame): frame is { nodeId: string; bounds: { x: number; y: number; width: number; height: number } } =>
          Boolean(frame),
      );
  }, [document.nodes, renderedItems, selectedNodes]);
}
