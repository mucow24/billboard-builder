import { useCallback, useMemo, useRef, useState } from 'react';

import { usePointerFocus } from '../../input/pointerFocus';

import { LayerRowView } from './LayerRowView';
import {
  computeLayerMoveTarget,
  computeRowConnectors,
  dropDepthAtGap,
  getLayerRowVisualState,
  getVisibleLayerRows,
} from './layersTabModel';
import { useListReorder } from './useListReorder';
import type { LayersInspectorTabProps } from './types';

const NO_CONNECTOR = { columnHasLine: [], isLastChild: true };

export function LayersInspectorTab({
  collapsedGroupIds,
  rows,
  onDeleteNode,
  onMoveNode,
  onOpenProperties,
  onRenameGroup,
  onReorder,
  onSelectNode,
  onToggleNode,
  onToggleNodeLocked,
  onToggleNodeHidden,
  onToggleGroupCollapse,
  selectedNodeIds,
}: LayersInspectorTabProps) {
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const selectedNodeIdSet = new Set(selectedNodeIds);
  const visibleRows = useMemo(
    () => getVisibleLayerRows(rows, collapsedGroupIds),
    [rows, collapsedGroupIds],
  );
  const connectorMap = useMemo(
    () => computeRowConnectors(visibleRows),
    [visibleRows],
  );

  const listRef = useRef<HTMLDivElement>(null);
  const isPointerFocused = usePointerFocus();
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  /** The depth a drop into the gap takes, with the pointer at `clientX`. */
  const dropDepthAt = useCallback(
    (gapIndex: number, clientX: number) => {
      const listLeft = listRef.current?.getBoundingClientRect().left ?? 0;
      return dropDepthAtGap(visibleRows, gapIndex, clientX - listLeft);
    },
    [visibleRows],
  );

  const handleReorder = useCallback(
    (fromIndex: number, rawGapIndex: number, ptrX: number | null) => {
      if (ptrX === null) {
        // Keyboard reorder: the grip's own row, one step, as the toolbar's
        // Move up / Move down would move it
        const row = visibleRows[fromIndex];
        if (row) {
          onReorder(rawGapIndex < fromIndex ? 'forward' : 'backward', row.node.id);
        }
        return;
      }
      if (!onMoveNode || !listRef.current) return;

      const depth = dropDepthAt(rawGapIndex, ptrX);
      const target = computeLayerMoveTarget(visibleRows, fromIndex, rawGapIndex, depth);
      if (target) {
        onMoveNode(target.nodeId, target.targetParentId, target.targetChildrenIndex);
      }
    },
    [visibleRows, onMoveNode, onReorder, dropDepthAt],
  );

  const { dragIndex, dropTargetIndex, pointerX, getDragHandleProps } = useListReorder(
    listRef,
    visibleRows.length,
    handleReorder,
    { scrollContainerRef },
  );

  // Compute the resolved depth for the drop indicator during drag
  const dropIndicatorDepth = useMemo(() => {
    if (dragIndex === null || dropTargetIndex === null || pointerX === null || !listRef.current) return 0;
    return dropDepthAt(dropTargetIndex, pointerX);
  }, [dragIndex, dropTargetIndex, pointerX, dropDepthAt]);

  return (
    <>
      <div
        className="layer-list layer-list-tabbed"
        data-testid="layers-layer-list"
        ref={scrollContainerRef}
      >
        <div className="layer-list-content">
          <div className="layer-list-rows" ref={listRef}>
            {visibleRows.map((row, visualIndex) => {
              const nodeId = row.node.id;
              return (
                <LayerRowView
                  key={nodeId}
                  row={row}
                  connector={connectorMap.get(nodeId) ?? NO_CONNECTOR}
                  dragHandleProps={getDragHandleProps(visualIndex)}
                  isCollapsed={row.node.kind === 'group' && collapsedGroupIds.has(nodeId)}
                  isDragging={dragIndex === visualIndex}
                  isPointerFocused={isPointerFocused}
                  isRenaming={editingGroupId === nodeId}
                  visualState={getLayerRowVisualState(row, rows, selectedNodeIdSet)}
                  onDelete={() => onDeleteNode(nodeId)}
                  onOpenProperties={onOpenProperties}
                  onRenameEnd={(name) => {
                    if (name !== null) onRenameGroup?.(nodeId, name);
                    setEditingGroupId(null);
                  }}
                  onRenameStart={() => setEditingGroupId(nodeId)}
                  onSelect={() => onSelectNode(row.selectableNodeId)}
                  onToggle={() => onToggleNode(row.selectableNodeId)}
                  onToggleCollapse={() => onToggleGroupCollapse(nodeId)}
                  onToggleHidden={() => onToggleNodeHidden(nodeId)}
                  onToggleLocked={() => onToggleNodeLocked(nodeId)}
                />
              );
            })}
            {dropTargetIndex !== null && dragIndex !== null && (
              <div
                className="list-drop-indicator"
                data-drop-indicator
                style={{
                  position: 'absolute',
                  left: `${12 + dropIndicatorDepth * 24}px`,
                  right: 0,
                  top: 0,
                  transform: `translateY(${getDropIndicatorOffset(listRef.current, dropTargetIndex)}px)`,
                }}
              />
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function getDropIndicatorOffset(list: HTMLElement | null, dropIndex: number): number {
  if (!list) return 0;
  const children = Array.from(list.children).filter(
    (el) => !el.classList.contains('list-drop-indicator'),
  ) as HTMLElement[];
  if (dropIndex >= children.length) {
    const last = children[children.length - 1];
    return last ? last.offsetTop + last.offsetHeight : 0;
  }
  return children[dropIndex]?.offsetTop ?? 0;
}
