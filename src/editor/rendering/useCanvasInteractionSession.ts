import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';

import type { CanvasPointerEvent, CanvasRendererHandle } from './renderer/canvasRendererTypes';
import { getRenderBox } from './transformGeometry';
import {
  isCreateTool,
  type Point,
  type ResizeHandle,
} from './interactionGeometry';
import { getSelectionRenderBounds } from './selectionGeometry';
import {
  buildInteractionCommit,
  PICKUP_DRAG_THRESHOLD,
  buildRenderedRenderables,
  createCreateSession,
  createDragSession,
  createGroupDragSession,
  createGroupResizeSession,
  createGroupRotateSession,
  createPolygonEdgeInsertSession,
  createPolygonVertexSession,
  createResizeSession,
  createRotateSession,
  currentSelectionSetSignature,
  getMarqueeSelection,
  nextOwnedSelectionFrame,
  ownedFrameForGroupCommit,
  resolveInteractionSession,
  selectionFrameFor,
  type InteractionSession,
  type OwnedSelectionFrame,
  type PointerGestureSource,
  type SessionWithModifiers,
  type ShapeItem,
} from './interactionSession';
import { useCropSession } from './useCropSession';
import { useInteractionDerivedState, useSubgroupOutlineFrames } from './useInteractionDerivedState';
import {
  getGroupDescendantAtPoint,
  getItemsAtPoint,
  getSelectionCycleTargetAtPoint,
  resolveCoveredSelectionPress,
} from './interactionHitTesting';
import { useModifierKeys } from '../input/useModifierKeys';
import {
  collectLeafItems,
  getNextDrilldownNodeId,
  getNodeById,
  hasLockedAncestor,
  isCanvasItemNode,
  isGroupNode,
  nodeHoldsLock,
} from '../document/sceneGraph';
import type {
  CanvasItem,
  ImageCanvasItem,
  CanvasTool,
  GuideLine,
  PolygonCanvasItem,
  ProjectDocument,
} from '../document/documentTypes';

export interface PolygonVertexSelection {
  itemId: string;
  vertexIndex: number;
}

interface UseCanvasInteractionSessionParams {
  activeTool: CanvasTool;
  document: ProjectDocument;
  selectedNodeIds: string[];
  viewport?: { zoom: number; panX: number; panY: number };
  onGuidesChange: (guides: GuideLine[]) => void;
  onSelectNode: (itemId?: string) => void;
  /** Replaces the selection with exactly these nodes. */
  onSelectNodes: (nodeIds: string[]) => void;
  onToggleSelectNode?: (itemId: string) => void;
  onUpdateItem: (itemId: string, changes: Partial<CanvasItem>) => void;
  onUpdateItems?: (changesById: Array<{ itemId: string; changes: Partial<CanvasItem> }>) => void;
  onAddItem: (item: CanvasItem) => void;
  onSetActiveTool: (tool: CanvasTool) => void;
  onSelectPolygonVertex?: (selection: PolygonVertexSelection | null) => void;
  stageRef: React.RefObject<CanvasRendererHandle | null>;
}

interface PendingItemGestureBase {
  pointerStart: Point;
  selectionNodeId: string;
  item: CanvasItem;
  source: PointerGestureSource;
}

type PendingItemGesture =
  | (PendingItemGestureBase & { kind: 'pickup-drag' | 'shift-toggle' })
  /**
   * A press on an unselected item that covers the selection. `item` and
   * `selectionNodeId` are the covered selection, which a drag moves; a release
   * without a drag selects `pressedSelectionNodeId`, the node of the pressed item.
   */
  | (PendingItemGestureBase & { kind: 'covered-selection'; pressedSelectionNodeId: string });

interface HandledItemPointerEvent {
  nativeEvent: MouseEvent;
  timeStamp: number;
  clientX: number;
  clientY: number;
  button: number;
  itemId: string;
  selectionNodeId: string;
}

interface StageDescendantClickSample {
  groupId: string;
  itemId: string;
  recordedAtMs: number;
  clientX: number;
  clientY: number;
  button: number;
}

const GROUP_DRILL_DOUBLE_CLICK_MS = 500;
const GROUP_DRILL_DOUBLE_CLICK_MAX_POINTER_DELTA = 6;

function isGroupDrillDoubleClick(
  lastClick: StageDescendantClickSample | null,
  groupId: string,
  itemId: string,
  currentButton: number,
  currentTimeMs: number,
  pointerDelta: number,
): boolean {
  return Boolean(
    lastClick &&
      lastClick.groupId === groupId &&
      lastClick.itemId === itemId &&
      lastClick.button === 0 &&
      currentButton === 0 &&
      currentTimeMs - lastClick.recordedAtMs <= GROUP_DRILL_DOUBLE_CLICK_MS &&
      pointerDelta <= GROUP_DRILL_DOUBLE_CLICK_MAX_POINTER_DELTA,
  );
}

/** Alt + primary button: cycle the selection through the items under the pointer. */
function isSelectionCycleClick(nativeEvent: MouseEvent): boolean {
  return Boolean(nativeEvent.altKey) && !nativeEvent.button;
}

export function useCanvasInteractionSession({
  activeTool,
  document,
  selectedNodeIds,
  viewport = { zoom: 1, panX: 0, panY: 0 },
  onGuidesChange,
  onSelectNode,
  onSelectNodes,
  onToggleSelectNode,
  onUpdateItem,
  onUpdateItems,
  onAddItem,
  onSetActiveTool,
  onSelectPolygonVertex,
  stageRef,
}: UseCanvasInteractionSessionParams) {
  const shapeRefs = useRef(new Map<string, unknown>());
  const sessionRef = useRef<InteractionSession | null>(null);
  const sessionRafRef = useRef<number | null>(null);
  const guidesRef = useRef<GuideLine[]>([]);
  const guidesRafRef = useRef<number | null>(null);
  const pendingMarqueeRef = useRef<{ pointerStart: Point } | null>(null);
  const pendingItemGestureRef = useRef<PendingItemGesture | null>(null);
  const lastHandledItemPointerEventRef = useRef<HandledItemPointerEvent | null>(null);
  const lastStageDescendantClickRef = useRef<StageDescendantClickSample | null>(null);
  const [session, setSession] = useState<InteractionSession | null>(null);
  const [ownedSelectionFrame, setOwnedSelectionFrame] = useState<OwnedSelectionFrame | null>(null);
  const [lastDrilldownSource, setLastDrilldownSource] = useState<'item-hit' | 'stage-surface' | null>(null);
  const [hasPendingMarquee, setHasPendingMarquee] = useState(false);
  const [hasPendingItemGesture, setHasPendingItemGesture] = useState(false);

  useEffect(() => {
    return () => {
      if (sessionRafRef.current !== null) cancelAnimationFrame(sessionRafRef.current);
      if (guidesRafRef.current !== null) cancelAnimationFrame(guidesRafRef.current);
    };
  }, []);

  const {
    selectedIdSet,
    renderables,
    orderedItems,
    renderableByLeafId,
    selectedNodes,
    selectedItems,
    selectedLeafIdSet,
    groupBounds,
    stageBounds,
  } = useInteractionDerivedState(document, selectedNodeIds);

  const updateGuides = useCallback((nextGuides: GuideLine[]) => {
    guidesRef.current = nextGuides;
    if (nextGuides.length === 0) {
      if (guidesRafRef.current !== null) {
        cancelAnimationFrame(guidesRafRef.current);
        guidesRafRef.current = null;
      }
      onGuidesChange(nextGuides);
    } else if (guidesRafRef.current === null) {
      guidesRafRef.current = requestAnimationFrame(() => {
        guidesRafRef.current = null;
        onGuidesChange(guidesRef.current);
      });
    }
  }, [onGuidesChange]);

  const resolveSession = useCallback(
    (current: InteractionSession, pointer: Point): InteractionSession =>
      resolveInteractionSession(current as SessionWithModifiers, pointer, { stageBounds, zoom: viewport.zoom }),
    [stageBounds, viewport.zoom]
  );

  const {
    cropSession,
    cropSessionRef,
    startCropSession,
    commitCropSession,
    beginCropResize,
    beginCropPan,
    beginCropFullResize,
    beginCropFullRotate,
    advanceCropInteractionAtPointer,
    endCropInteraction,
    cancelCropInteraction,
  } = useCropSession({
    orderedItems,
    stageBounds,
    zoom: viewport.zoom,
    onUpdateItem,
    updateGuides,
    resolveSession,
  });

  const renderedItems = useMemo(
    () => {
      const nextRenderables = buildRenderedRenderables(renderables, session);
      if (!cropSession) {
        return nextRenderables;
      }
      return nextRenderables.map((renderable) =>
        renderable.id === cropSession.itemId
          ? {
              ...renderable,
              ...cropSession.previewItem,
            }
          : renderable,
      );
    },
    [cropSession, renderables, session]
  );

  const selectionSetSignature = useMemo(() => currentSelectionSetSignature(selectedItems.map((item) => item.id)), [selectedItems]);
  // Only a frame made for the items selected now: one kept from another
  // selection would lend it that selection's rotation.
  const selectionFrame = useMemo(
    () => selectionFrameFor(ownedSelectionFrame, selectionSetSignature),
    [ownedSelectionFrame, selectionSetSignature],
  );

  const renderedSelectedItems = useMemo(() => renderedItems.filter((item) => selectedLeafIdSet.has(item.id)), [renderedItems, selectedLeafIdSet]);
  const renderedGroupBounds = useMemo(() => getSelectionRenderBounds(renderedSelectedItems), [renderedSelectedItems]);
  const renderedSelectionFrame = useMemo(() => {
    if (renderedSelectedItems.length <= 1) {
      return null;
    }
    if (selectionFrame) {
      return selectionFrame;
    }
    return renderedGroupBounds ? { bounds: renderedGroupBounds, rotation: 0 } : null;
  }, [renderedGroupBounds, renderedSelectedItems.length, selectionFrame]);
  const activeSelectionFrame = useMemo(
    () => renderedSelectionFrame ?? (groupBounds ? { bounds: groupBounds, rotation: 0 } : null),
    [groupBounds, renderedSelectionFrame]
  );
  const selectedDocumentItem = useMemo(
    () => (selectedNodes[0] && isCanvasItemNode(selectedNodes[0]) ? selectedNodes[0] : null),
    [selectedNodes]
  );
  const selectedItemId = selectedDocumentItem?.id;
  const selectedRenderedItem = renderedItems.find((item) => item.id === selectedItemId) ?? null;
  const subgroupOutlineFrames = useSubgroupOutlineFrames(document, selectedNodes, renderedItems);

  const { resolveModifierKeys } = useModifierKeys({ capture: true });

  const updateSession = useCallback((nextSession: InteractionSession | null) => {
    const startsMarquee = sessionRef.current === null && nextSession?.kind === 'marquee';
    sessionRef.current = nextSession;
    if (nextSession === null || startsMarquee) {
      // A gesture's end renders at once, so its commit is immediate. So does
      // a marquee's start, in the same batch as the selection its first move
      // can already make: a frame with that selection but no marquee would
      // draw the selection's handles under the box.
      if (sessionRafRef.current !== null) {
        cancelAnimationFrame(sessionRafRef.current);
        sessionRafRef.current = null;
      }
      setSession(nextSession);
    } else if (sessionRafRef.current === null) {
      // Active gesture: coalesce to one React render per animation frame
      sessionRafRef.current = requestAnimationFrame(() => {
        sessionRafRef.current = null;
        setSession(sessionRef.current);
      });
    }
  }, []);

  const setPendingMarquee = useCallback((nextPending: { pointerStart: Point } | null) => {
    pendingMarqueeRef.current = nextPending;
    setHasPendingMarquee(Boolean(nextPending));
  }, []);

  const clearPendingMarquee = useCallback(() => {
    pendingMarqueeRef.current = null;
    setHasPendingMarquee(false);
  }, []);

  const setPendingItemGesture = useCallback((nextPending: PendingItemGesture | null) => {
    pendingItemGestureRef.current = nextPending;
    setHasPendingItemGesture(Boolean(nextPending));
  }, []);

  const clearPendingItemGesture = useCallback(() => {
    pendingItemGestureRef.current = null;
    setHasPendingItemGesture(false);
  }, []);

  const getCanvasPointerFromClient = useCallback((clientX: number, clientY: number) => {
    const containerBounds = stageRef.current?.getContainerElement()?.getBoundingClientRect();
    if (!containerBounds) {
      return null;
    }
    return {
      x: (clientX - containerBounds.left - viewport.panX) / viewport.zoom,
      y: (clientY - containerBounds.top - viewport.panY) / viewport.zoom,
    };
  }, [stageRef, viewport.panX, viewport.panY, viewport.zoom]);

  const isClientPointInsideStage = useCallback((clientX: number, clientY: number) => {
    const containerBounds = stageRef.current?.getContainerElement()?.getBoundingClientRect();
    if (!containerBounds) {
      return false;
    }
    return (
      clientX >= containerBounds.left &&
      clientX <= containerBounds.right &&
      clientY >= containerBounds.top &&
      clientY <= containerBounds.bottom
    );
  }, [stageRef]);

  useEffect(() => {
    if ((activeTool === 'select' || activeTool === 'pan' || activeTool === 'zoom') && session?.kind === 'create') {
      updateSession(null);
      updateGuides([]);
    }
  }, [activeTool, updateGuides, session, updateSession]);

  useEffect(() => {
    if (selectedItems.length <= 1) {
      setOwnedSelectionFrame(null);
      return;
    }
    if (session?.kind === 'group-drag' || session?.kind === 'group-resize' || session?.kind === 'group-rotate') {
      return;
    }
    // Refit the frame to the items as they are now. Its rotation follows the
    // same items when they have moved or turned together (a nudge, an undo or
    // redo) and stays through a resize; once an item has been turned on its
    // own, or for other items, the frame is upright.
    setOwnedSelectionFrame((current) => nextOwnedSelectionFrame(current, selectedItems));
  }, [selectedItems, session?.kind]);

  const getCurrentPointer = useCallback((event: MouseEvent) => {
    if (!stageRef.current) {
      return null;
    }
    const pointer = stageRef.current.getPointerPosition(event);
    if (!pointer) {
      return getCanvasPointerFromClient(event.clientX, event.clientY);
    }
    return {
      x: (pointer.x - viewport.panX) / viewport.zoom,
      y: (pointer.y - viewport.panY) / viewport.zoom,
    };
  }, [getCanvasPointerFromClient, stageRef, viewport.panX, viewport.panY, viewport.zoom]);

  const getCanvasPointerFromStageEvent = useCallback((event: CanvasPointerEvent) => {
    if (event.viewportPointer) {
      return {
        x: (event.viewportPointer.x - viewport.panX) / viewport.zoom,
        y: (event.viewportPointer.y - viewport.panY) / viewport.zoom,
      };
    }
    const nativeEvent = event.nativeEvent as MouseEvent;
    return getCanvasPointerFromClient(nativeEvent.clientX, nativeEvent.clientY);
  }, [getCanvasPointerFromClient, viewport.panX, viewport.panY, viewport.zoom]);

  // A locked selection can be looked at and inspected, never transformed from
  // the canvas: its handles are not drawn and every transform entry point
  // below refuses to start, a body drag included. A selection is locked when
  // any lock sits on, under or around a selected node: on the node, on a leaf
  // or a group nested in between, or on a group the node was drilled into.
  const selectionLocked = useMemo(
    () => selectedNodes.some(
      (node) => nodeHoldsLock(node) || hasLockedAncestor(document.nodes, node.id),
    ),
    [document.nodes, selectedNodes],
  );

  // Whether one item cannot be transformed on its own: it is locked, or it
  // sits inside a locked group.
  const isItemLocked = useCallback(
    (item: { id: string; locked: boolean }) =>
      item.locked || hasLockedAncestor(document.nodes, item.id),
    [document.nodes],
  );

  // A generator always fills the canvas: it has no position, size or rotation
  // of its own. A selection that contains one is treated like a locked one,
  // outline only, with the same entry points refusing to start.
  const selectionHasGenerator = useMemo(
    () => selectedItems.some((item) => item.kind === 'generator'),
    [selectedItems],
  );
  const selectionFixed = selectionLocked || selectionHasGenerator;

  // Whether a press on `item`, which a click would select as
  // `selectionNodeId`, lands on the current selection: on a selected node, or
  // inside the one selected group.
  const isPressOnSelection = useCallback((item: CanvasItem, selectionNodeId: string) => {
    if (selectedIdSet.has(selectionNodeId)) {
      return true;
    }
    if (selectedNodeIds.length !== 1) {
      return false;
    }
    const selectedNode = getNodeById(document.nodes, selectedNodeIds[0]);
    return Boolean(
      selectedNode &&
        isGroupNode(selectedNode) &&
        renderableByLeafId.get(item.id)?.groupPath.includes(selectedNode.id),
    );
  }, [document.nodes, renderableByLeafId, selectedIdSet, selectedNodeIds]);

  const createGroupDragSessionForNode = useCallback((
    nodeId: string,
    pointer: Point,
    source: PointerGestureSource = 'stage',
  ) => {
    const node = getNodeById(document.nodes, nodeId);
    if (!node || !isGroupNode(node)) {
      return null;
    }

    const groupItems = collectLeafItems(node)
      .slice()
      .sort((left, right) => left.zIndex - right.zIndex);
    const groupLeafIds = new Set(groupItems.map((groupItem) => groupItem.id));
    const groupRenderBounds = getSelectionRenderBounds(
      renderedItems.filter((renderedItem) => groupLeafIds.has(renderedItem.id)),
    );

    return createGroupDragSession(pointer, {
      selectedItems: groupItems,
      siblingItems: orderedItems.filter((entry) => !groupLeafIds.has(entry.id)),
      activeSelectionFrame: groupRenderBounds ? { bounds: groupRenderBounds, rotation: 0 } : null,
    }, source);
  }, [document.nodes, orderedItems, renderedItems]);

  const createSelectedDragSession = useCallback((
    item: CanvasItem,
    selectionNodeId: string,
    pointer: Point,
    source: PointerGestureSource = 'stage',
  ) => {
    if (item.kind === 'generator' || selectionFixed) return null;
    const selectedGroupNodeId =
      selectedNodeIds.length === 1 &&
      (() => {
        const selectedNode = getNodeById(document.nodes, selectedNodeIds[0]);
        return selectedNode && isGroupNode(selectedNode) ? selectedNode.id : null;
      })();
    const clickedRenderable = renderableByLeafId.get(item.id);
    if (
      selectedGroupNodeId &&
      clickedRenderable?.groupPath.includes(selectedGroupNodeId)
    ) {
      if (selectedItems.length > 1) {
        return createGroupDragSession(pointer, {
          selectedItems,
          siblingItems: orderedItems.filter((entry) => !selectedLeafIdSet.has(entry.id)),
          activeSelectionFrame,
        }, source);
      }
      return createDragSession(
        item,
        pointer,
        orderedItems.filter((entry) => entry.id !== item.id),
        source,
      );
    }

    if (!selectedIdSet.has(selectionNodeId)) {
      return null;
    }

    if (selectedItems.length > 1) {
      return createGroupDragSession(pointer, {
        selectedItems,
        siblingItems: orderedItems.filter((entry) => !selectedLeafIdSet.has(entry.id)),
        activeSelectionFrame,
      }, source);
    }

    if (selectionNodeId === item.id) {
      return createDragSession(
        item,
        pointer,
        orderedItems.filter((entry) => entry.id !== item.id),
        source,
      );
    }

    return createGroupDragSessionForNode(selectionNodeId, pointer, source);
  }, [
    activeSelectionFrame,
    createGroupDragSessionForNode,
    document.nodes,
    orderedItems,
    renderableByLeafId,
    selectedIdSet,
    selectedNodeIds,
    selectedItems,
    selectedLeafIdSet,
    selectionFixed,
  ]);

  // A pickup drag selects `selectionNodeId` and moves it in one gesture, so it
  // refuses whatever that node, once selected, would refuse: a locked node,
  // one inside a locked group (a sibling in a drilled-into locked group), or
  // one holding a locked group, a locked item or a generator.
  const createSelectableNodeDragSession = useCallback((
    item: CanvasItem,
    selectionNodeId: string,
    pointer: Point,
    source: PointerGestureSource = 'stage',
  ) => {
    if (item.kind === 'generator' || item.locked) return null;
    const node = getNodeById(document.nodes, selectionNodeId);
    if (
      !node ||
      nodeHoldsLock(node) ||
      hasLockedAncestor(document.nodes, selectionNodeId) ||
      collectLeafItems(node).some((leaf) => leaf.kind === 'generator')
    ) {
      return null;
    }
    if (selectionNodeId === item.id) {
      return createDragSession(
        item,
        pointer,
        orderedItems.filter((entry) => entry.id !== item.id),
        source,
      );
    }

    return createGroupDragSessionForNode(selectionNodeId, pointer, source);
  }, [createGroupDragSessionForNode, document.nodes, orderedItems]);

  const createPendingItemSession = useCallback((pending: PendingItemGesture) => (
    pending.kind === 'shift-toggle' || pending.kind === 'covered-selection'
      ? createSelectedDragSession(
          pending.item,
          pending.selectionNodeId,
          pending.pointerStart,
          pending.source,
        )
      : createSelectableNodeDragSession(
          pending.item,
          pending.selectionNodeId,
          pending.pointerStart,
          pending.source,
        )
  ), [createSelectableNodeDragSession, createSelectedDragSession]);

  const startImageCropSession = useCallback((item: ImageCanvasItem) => {
    updateSession(null);
    clearPendingMarquee();
    clearPendingItemGesture();
    updateGuides([]);
    startCropSession(item);
  }, [clearPendingItemGesture, clearPendingMarquee, startCropSession, updateGuides, updateSession]);

  const finishSession = useCallback((current: InteractionSession, pointer: Point) => {
    const resolved = resolveSession(current, pointer);
    updateGuides([]);
    const commit = buildInteractionCommit(resolved, {
      nodes: document.nodes,
      pointer,
      canvasBounds: stageBounds,
      zoom: viewport.zoom,
    });

    switch (commit.kind) {
      case 'none':
        return;
      case 'create':
        onAddItem(commit.item);
        onSetActiveTool(commit.nextTool);
        return;
      case 'marquee':
        // Always, even when the live selection already matches: something
        // else (Escape, a shortcut) may have changed it during the drag, and
        // a release leaves exactly what the box touches selected.
        onSelectNodes(commit.nodeIds);
        return;
      case 'group':
        // The frame belongs to the items the gesture transformed, as it
        // leaves them.
        setOwnedSelectionFrame(ownedFrameForGroupCommit(commit, selectedItems));
        if (onUpdateItems) {
          onUpdateItems(commit.updates);
        } else {
          commit.updates.forEach(({ itemId, changes }) => onUpdateItem(itemId, changes));
        }
        return;
      case 'single-item':
        onUpdateItem(commit.itemId, commit.changes);
        // Vertex sub-selection follows massimo's semantics: an edge "+" tap
        // leaves the freshly inserted vertex selected (Delete-ready), and a
        // no-move click on a vertex handle selects that vertex. A real drag
        // leaves the sub-selection as it was. On a straight line the reducer
        // drops the request (reconcilePolygonVertexSelection): a straight
        // line never holds a sub-selection, so Delete and the arrow keys keep
        // acting on the whole line.
        if (resolved.kind === 'polygon-vertex' && onSelectPolygonVertex) {
          const moved =
            Math.hypot(pointer.x - resolved.pointerStart.x, pointer.y - resolved.pointerStart.y) >
            PICKUP_DRAG_THRESHOLD / viewport.zoom;
          if (resolved.insertedVertex || !moved) {
            onSelectPolygonVertex({ itemId: resolved.itemId, vertexIndex: resolved.vertexIndex });
          }
        }
        return;
    }
  }, [document.nodes, onAddItem, updateGuides, onSetActiveTool, onSelectNodes, onSelectPolygonVertex, onUpdateItem, onUpdateItems, resolveSession, selectedItems, stageBounds, viewport.zoom]);

  const commitActiveSession = useCallback((pointer: Point | null) => {
    const current = sessionRef.current;
    const resolvedPointer = pointer ?? current?.pointerStart ?? null;
    clearPendingItemGesture();
    if (!current || !resolvedPointer) {
      updateSession(null);
      updateGuides([]);
      return;
    }
    finishSession(current, resolvedPointer);
    updateSession(null);
  }, [clearPendingItemGesture, finishSession, updateGuides, updateSession]);

  const advanceSessionAtPointer = useCallback(
    (pointer: Point | null, modifiers: { altKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => {
      if (!pointer) {
        return;
      }

      let current = sessionRef.current;
      if (pendingItemGestureRef.current) {
        const pending = pendingItemGestureRef.current;
        const distance = Math.hypot(
          pointer.x - pending.pointerStart.x,
          pointer.y - pending.pointerStart.y,
        );
        if (distance >= PICKUP_DRAG_THRESHOLD / viewport.zoom) {
          clearPendingItemGesture();
          if (!current) {
            current = createPendingItemSession(pending);
          }
        } else {
          return;
        }
      }
      if (!current && pendingMarqueeRef.current) {
        current = {
          kind: 'marquee',
          pointerStart: pendingMarqueeRef.current.pointerStart,
          pointerSource: 'stage',
          currentPointer: pointer,
          guides: [],
        };
      }
      if (!current) {
        return;
      }

      const next = resolveSession({
        ...current,
        snapDisabled:
          current.kind === 'create' ||
          current.kind === 'drag' ||
          current.kind === 'resize' ||
          current.kind === 'polygon-vertex' ||
          current.kind === 'group-drag' ||
          current.kind === 'group-resize'
            ? modifiers.ctrlKey
            : current.snapDisabled,
        shiftConstrain: modifiers.shiftKey,
        scaleContents: modifiers.altKey,
      } as SessionWithModifiers, pointer);
      clearPendingMarquee();
      updateGuides(next.guides);
      updateSession(next);
      if (next.kind === 'marquee') {
        // The selection follows the box while it is dragged; a move that
        // leaves it touching the same nodes dispatches nothing.
        const nodeIds = getMarqueeSelection(next, document.nodes);
        if (currentSelectionSetSignature(nodeIds) !== currentSelectionSetSignature(selectedNodeIds)) {
          onSelectNodes(nodeIds);
        }
      }
    },
    [
      clearPendingItemGesture,
      clearPendingMarquee,
      createPendingItemSession,
      document.nodes,
      onSelectNodes,
      resolveSession,
      selectedNodeIds,
      updateGuides,
      updateSession,
      viewport.zoom,
    ],
  );

  // A gesture whose release never arrives (released outside the window, focus
  // taken by Alt+Tab, a pointercancel) is dropped as if it had not started:
  // where the pointer was when the button came up is unknown, so nothing is
  // committed. A marquee keeps the selection it has made so far. Gestures
  // write to the document only on release, so no history step is left open.
  const cancelLostGesture = useCallback(() => {
    const hadGesture = Boolean(
      sessionRef.current ||
        pendingItemGestureRef.current ||
        pendingMarqueeRef.current ||
        cropSessionRef.current?.activeInteraction,
    );
    if (!hadGesture) {
      return false;
    }
    cancelCropInteraction();
    clearPendingItemGesture();
    clearPendingMarquee();
    updateSession(null);
    updateGuides([]);
    return true;
  }, [cancelCropInteraction, clearPendingItemGesture, clearPendingMarquee, cropSessionRef, updateGuides, updateSession]);

  const handleWindowMouseMove = useEffectEvent((event: MouseEvent) => {
    // A move with no button held during a gesture: its release was lost.
    if (event.buttons === 0 && cancelLostGesture()) {
      return;
    }
    const modifiers = resolveModifierKeys({
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
    });
    // Inside the stage, Pixi hands every move to handleStagePointerMove (its
    // event system listens on the whole document, so DOM overlays don't hide
    // moves from it), which advances sessions and pending item gestures at
    // full precision whoever started them. Advancing them here too would
    // apply each move twice, the second time from this mouse event's
    // whole-pixel coordinates, and the rounded copy lands last. Only crop
    // interactions are advanced here alone, so an overlay-started one still
    // needs the moves inside the stage.
    const shouldUseInsideStageWindowFallback =
      cropSessionRef.current?.activeInteraction?.source === 'overlay';
    if (!shouldUseInsideStageWindowFallback && isClientPointInsideStage(event.clientX, event.clientY)) {
      return;
    }
    if (cropSessionRef.current?.activeInteraction) {
      const pointer = getCurrentPointer(event);
      advanceCropInteractionAtPointer(pointer, modifiers);
      return;
    }
    const pointer = getCurrentPointer(event);
    advanceSessionAtPointer(pointer, modifiers);
  });

  const commitPendingItemGesture = useCallback(
    (pointer: Point | null) => {
      if (!pendingItemGestureRef.current) {
        return false;
      }

      const pending = pendingItemGestureRef.current;
      clearPendingItemGesture();
      // A release without a drag: the deferred click takes effect.
      const commitClick = () => {
        if (pending.kind === 'shift-toggle') {
          onToggleSelectNode?.(pending.selectionNodeId);
        } else if (pending.kind === 'covered-selection') {
          setLastDrilldownSource(null);
          onSelectPolygonVertex?.(null);
          onSelectNode(pending.pressedSelectionNodeId);
        }
        updateSession(null);
        updateGuides([]);
      };
      if (!pointer) {
        commitClick();
        return true;
      }

      const distance = Math.hypot(
        pointer.x - pending.pointerStart.x,
        pointer.y - pending.pointerStart.y,
      );
      if (distance < PICKUP_DRAG_THRESHOLD / viewport.zoom) {
        commitClick();
        return true;
      }

      const pendingSession = sessionRef.current ?? createPendingItemSession(pending);
      if (!pendingSession) {
        updateSession(null);
        updateGuides([]);
        return true;
      }

      finishSession(pendingSession, pointer);
      updateSession(null);
      return true;
    },
    [
      clearPendingItemGesture,
      createPendingItemSession,
      finishSession,
      updateGuides,
      onSelectNode,
      onSelectPolygonVertex,
      onToggleSelectNode,
      updateSession,
      viewport.zoom,
    ],
  );

  const handleWindowMouseUp = useEffectEvent((event: MouseEvent) => {
    const modifiers = resolveModifierKeys({
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
    });
    if (cropSessionRef.current?.activeInteraction) {
      const pointer = getCurrentPointer(event);
      advanceCropInteractionAtPointer(pointer, modifiers);
      endCropInteraction();
      return;
    }
    if (pendingItemGestureRef.current) {
      const pointer = getCurrentPointer(event);
      if (commitPendingItemGesture(pointer)) {
        return;
      }
    }
    if (!sessionRef.current && pendingMarqueeRef.current) {
      clearPendingMarquee();
      updateGuides([]);
      return;
    }
    commitActiveSession(getCurrentPointer(event));
  });

  // Chromium sends a release over a disabled control (Reset crop, greyed out)
  // its pointerup but no mouseup, and the stage hears no release off the
  // canvas, so the gesture would stay open until the next move found no button
  // held and threw it away. The window's pointerup ends it as the mouseup
  // would; the mouseup that normally follows finds nothing left to end. It
  // reads the release at the mouseup's coordinates, the pointer's floored as
  // Chromium gives mouse events, so a release still lands where the window
  // mousemoves that advanced a crop drag or a drag off the stage left it.
  // Inside the stage the stage's own release comes first and ends it there.
  const handleWindowPointerUp = useEffectEvent((event: PointerEvent) => {
    if (!event.isPrimary) {
      return;
    }
    handleWindowMouseUp(new MouseEvent('mouseup', {
      clientX: Math.floor(event.clientX),
      clientY: Math.floor(event.clientY),
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
      button: event.button,
      buttons: event.buttons,
    }));
  });

  const hasActiveSession = Boolean(session);
  const hasCropInteraction = Boolean(cropSession?.activeInteraction);
  // From the press on blank canvas until release. Counting the pending press
  // matters: a marquee's first move can select items in a render where the
  // session itself has not landed yet, and the pending flag still holds there.
  const marqueeInProgress = hasPendingMarquee || session?.kind === 'marquee';

  useEffect(() => {
    if (!hasActiveSession && !hasPendingMarquee && !hasPendingItemGesture && !hasCropInteraction) {
      return;
    }

    function handleMouseMove(event: MouseEvent) {
      handleWindowMouseMove(event);
    }

    function handleMouseUp(event: MouseEvent) {
      handleWindowMouseUp(event);
    }

    function handleLostRelease() {
      cancelLostGesture();
    }

    function handlePointerUp(event: PointerEvent) {
      handleWindowPointerUp(event);
    }

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp, true);
    // Bubble phase: after Pixi's capture listener has given the stage its
    // release.
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('blur', handleLostRelease);
    window.addEventListener('pointercancel', handleLostRelease, true);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp, true);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('blur', handleLostRelease);
      window.removeEventListener('pointercancel', handleLostRelease, true);
    };
    // Not the effect-event handlers: a new one each render, they would have
    // every listener removed and added again on each render of a gesture.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- this version of the rule does not know useEffectEvent.
  }, [cancelLostGesture, hasActiveSession, hasCropInteraction, hasPendingItemGesture, hasPendingMarquee]);

  const beginCreate = useCallback((tool: Extract<CanvasTool, 'text' | 'rectangle' | 'ellipse' | 'ngon' | 'polygon' | 'line'>, pointer: Point) => {
    updateSession(createCreateSession(tool, pointer, orderedItems));
  }, [orderedItems, updateSession]);

  const beginDrag = useCallback((item: CanvasItem, pointer: Point, source: PointerGestureSource = 'stage') => {
    if (item.kind === 'generator' || isItemLocked(item)) return;
    updateSession(createDragSession(item, pointer, orderedItems.filter((entry) => entry.id !== item.id), source));
  }, [isItemLocked, orderedItems, updateSession]);

  const beginGroupDrag = useCallback((pointer: Point, source: PointerGestureSource = 'stage') => {
    if (selectionFixed) return;
    const nextSession = createGroupDragSession(pointer, {
      selectedItems,
      siblingItems: orderedItems.filter((entry) => !selectedLeafIdSet.has(entry.id)),
      activeSelectionFrame,
    }, source);
    if (nextSession) {
      updateSession(nextSession);
    }
  }, [activeSelectionFrame, orderedItems, selectedItems, selectedLeafIdSet, selectionFixed, updateSession]);

  // The handles are drawn by the Pixi scene, which commits after the DOM tree
  // (see useLatestCallbacks): a press on one right after a nudge or an undo
  // hands in the item as the scene last drew it. A gesture on an item's
  // handle starts from the item as it is now, and from nothing if it is gone.
  const currentRenderedItem = useCallback(
    <T extends CanvasItem>(item: T): T | undefined =>
      renderedItems.find((entry) => entry.id === item.id && entry.kind === item.kind) as T | undefined,
    [renderedItems],
  );

  const beginResize = useCallback((
    pressedItem: ShapeItem,
    handle: ResizeHandle,
    pointer: Point,
    source: PointerGestureSource = 'stage',
  ) => {
    const item = currentRenderedItem(pressedItem);
    if (!item || isItemLocked(item) || (item as CanvasItem).kind === 'generator') return;
    updateSession(
      createResizeSession(item, handle, pointer, orderedItems.filter((entry) => entry.id !== item.id), source)
    );
  }, [currentRenderedItem, isItemLocked, orderedItems, updateSession]);

  const beginGroupResize = useCallback((
    handle: ResizeHandle,
    pointer: Point,
    source: PointerGestureSource = 'stage',
  ) => {
    if (selectionFixed) return;
    const nextSession = createGroupResizeSession(handle, pointer, {
      selectedItems,
      siblingItems: orderedItems.filter((entry) => !selectedLeafIdSet.has(entry.id)),
      activeSelectionFrame,
    }, source);
    if (nextSession) {
      updateSession(nextSession);
    }
  }, [activeSelectionFrame, orderedItems, selectedItems, selectedLeafIdSet, selectionFixed, updateSession]);

  const beginRotate = useCallback((pressedItem: ShapeItem, pointer: Point, source: PointerGestureSource = 'stage') => {
    const item = currentRenderedItem(pressedItem);
    if (!item || isItemLocked(item) || (item as CanvasItem).kind === 'generator') return;
    updateSession(createRotateSession(item, pointer, orderedItems.filter((entry) => entry.id !== item.id), source));
  }, [currentRenderedItem, isItemLocked, orderedItems, updateSession]);

  const beginGroupRotate = useCallback((pointer: Point, source: PointerGestureSource = 'stage') => {
    if (selectionFixed) return;
    const nextSession = createGroupRotateSession(pointer, {
      selectedItems,
      siblingItems: orderedItems.filter((entry) => !selectedLeafIdSet.has(entry.id)),
      activeSelectionFrame,
    }, source);
    if (nextSession) {
      updateSession(nextSession);
    }
  }, [activeSelectionFrame, orderedItems, selectedItems, selectedLeafIdSet, selectionFixed, updateSession]);

  const beginPolygonVertexHandle = useCallback((
    pressedItem: PolygonCanvasItem,
    vertexIndex: number,
    pointer: Point,
    source: PointerGestureSource = 'stage',
  ) => {
    const item = currentRenderedItem(pressedItem);
    if (!item || isItemLocked(item)) return;
    const nextSession = createPolygonVertexSession(
      item,
      vertexIndex,
      pointer,
      orderedItems.filter((entry) => entry.id !== item.id),
      source,
    );
    if (nextSession) {
      updateSession(nextSession);
    }
  }, [currentRenderedItem, isItemLocked, orderedItems, updateSession]);

  const beginPolygonEdgeInsert = useCallback((
    pressedItem: PolygonCanvasItem,
    edgeIndex: number,
    pointer: Point,
    source: PointerGestureSource = 'stage',
  ) => {
    const item = currentRenderedItem(pressedItem);
    if (!item || isItemLocked(item)) return;
    const nextSession = createPolygonEdgeInsertSession(
      item,
      edgeIndex,
      pointer,
      orderedItems.filter((entry) => entry.id !== item.id),
      source,
    );
    if (nextSession) {
      updateSession(nextSession);
    }
  }, [currentRenderedItem, isItemLocked, orderedItems, updateSession]);

  const registerShapeRef = useCallback((itemId: string, node: unknown) => {
    if (!node) {
      shapeRefs.current.delete(itemId);
      return;
    }
    shapeRefs.current.set(itemId, node);
  }, []);

  const selectedNode = selectedItemId ? shapeRefs.current.get(selectedItemId) ?? null : null;
  const selectedRenderedItemForRect = selectedItemId
    ? renderedItems.find((item) => item.id === selectedItemId) ?? null
    : null;
  const nodeClientRect = selectedRenderedItemForRect
    ? getRenderBox(selectedRenderedItemForRect)
    : null;

  // Alt-click: select through the stack of items under the pointer, including
  // locked and covered ones. Purely a selection gesture: it never starts a
  // drag or a marquee. Returns false when nothing is under the pointer.
  const cycleSelectionAtPointer = useCallback((pointer: Point) => {
    const targetNodeId = getSelectionCycleTargetAtPoint(renderedItems, selectedNodeIds, pointer, viewport.zoom);
    if (!targetNodeId) {
      return false;
    }
    if (cropSessionRef.current) {
      commitCropSession();
    }
    clearPendingItemGesture();
    clearPendingMarquee();
    updateSession(null);
    updateGuides([]);
    setLastDrilldownSource(null);
    lastStageDescendantClickRef.current = null;
    onSelectPolygonVertex?.(null);
    onSelectNode(targetNodeId);
    return true;
  }, [
    clearPendingItemGesture,
    clearPendingMarquee,
    commitCropSession,
    cropSessionRef,
    onSelectNode,
    onSelectPolygonVertex,
    renderedItems,
    selectedNodeIds,
    updateGuides,
    updateSession,
    viewport.zoom,
  ]);

  const handleItemPointerDown = useCallback((
    item: CanvasItem,
    selectionNodeId: string,
    pointer: Point,
    shiftKey: boolean,
    nativeEvent?: MouseEvent,
    source: PointerGestureSource = 'stage',
  ) => {
    const shiftPressed = resolveModifierKeys({ ctrlKey: false, shiftKey }).shiftKey;
    if (nativeEvent) {
      lastHandledItemPointerEventRef.current = {
        nativeEvent,
        timeStamp: nativeEvent.timeStamp,
        clientX: nativeEvent.clientX,
        clientY: nativeEvent.clientY,
        button: nativeEvent.button,
        itemId: item.id,
        selectionNodeId,
      };
    }
    if (nativeEvent && isSelectionCycleClick(nativeEvent) && cycleSelectionAtPointer(pointer)) {
      return;
    }
    // A plain press on an unselected item that covers the selection: a drag
    // from here moves the selection, so an item reached with alt-click can be
    // dragged from where it is covered. A release without a drag selects the
    // pressed item, like any click. Both are decided on mouse-up, as for a
    // shift-toggle. Shift and an open crop session address the pressed item.
    if (!shiftPressed && !cropSessionRef.current) {
      const covered = resolveCoveredSelectionPress(renderedItems, selectedNodeIds, item.id, pointer, viewport.zoom);
      const coveredItem = covered ? orderedItems.find((entry) => entry.id === covered.item.id) : undefined;
      if (
        covered &&
        coveredItem &&
        createSelectedDragSession(coveredItem, covered.nodeId, pointer, source)
      ) {
        setLastDrilldownSource(null);
        setPendingItemGesture({
          kind: 'covered-selection',
          pointerStart: pointer,
          selectionNodeId: covered.nodeId,
          item: coveredItem,
          pressedSelectionNodeId: selectionNodeId,
          source,
        });
        updateSession(null);
        return;
      }
    }
    // Pressing the polygon body (not a handle) drops any vertex sub-selection,
    // like clicking off a vertex in massimo.
    if (item.kind === 'polygon') {
      onSelectPolygonVertex?.(null);
    }
    const selectedSession = createSelectedDragSession(item, selectionNodeId, pointer, source);
    if (cropSessionRef.current && cropSessionRef.current.itemId !== item.id) {
      commitCropSession();
    }
    if (selectedSession) {
      clearPendingItemGesture();
      setLastDrilldownSource(null);
      if (shiftPressed && onToggleSelectNode && selectedIdSet.has(selectionNodeId)) {
        // Defer the toggle until mouseup so shift-drag can still constrain movement.
        setPendingItemGesture({
          kind: 'shift-toggle',
          pointerStart: pointer,
          selectionNodeId,
          item,
          source,
        });
        updateSession(null);
        return;
      }
      updateSession(selectedSession);
      return;
    }
    // A press on a selection that cannot move (locked, or holding a
    // generator) leaves it as it is, as a press on any selection does, and
    // starts nothing. Shift still takes the pressed node out of the selection
    // on release.
    if (selectionFixed && isPressOnSelection(item, selectionNodeId)) {
      clearPendingItemGesture();
      setLastDrilldownSource(null);
      if (shiftPressed && onToggleSelectNode && selectedIdSet.has(selectionNodeId)) {
        setPendingItemGesture({
          kind: 'shift-toggle',
          pointerStart: pointer,
          selectionNodeId,
          item,
          source,
        });
      }
      updateSession(null);
      return;
    }
    if (shiftPressed && onToggleSelectNode && !selectedIdSet.has(selectionNodeId)) {
      clearPendingItemGesture();
      setLastDrilldownSource(null);
      onToggleSelectNode(selectionNodeId);
      return;
    }
    setPendingItemGesture({
      kind: 'pickup-drag',
      pointerStart: pointer,
      selectionNodeId,
      item,
      source,
    });
    const pickupSession = createSelectableNodeDragSession(item, selectionNodeId, pointer, source);
    if (pickupSession) {
      updateSession(pickupSession);
    }
    setLastDrilldownSource(null);
    onSelectNode(selectionNodeId);
  }, [
    clearPendingItemGesture,
    commitCropSession,
    cropSessionRef,
    createSelectableNodeDragSession,
    createSelectedDragSession,
    cycleSelectionAtPointer,
    isPressOnSelection,
    resolveModifierKeys,
    onSelectNode,
    onSelectPolygonVertex,
    onToggleSelectNode,
    orderedItems,
    renderedItems,
    selectedIdSet,
    selectedNodeIds,
    selectionFixed,
    setPendingItemGesture,
    updateSession,
    viewport.zoom,
  ]);

  const handleItemDoubleClick = useCallback((item: CanvasItem) => {
    if (cropSessionRef.current) {
      return;
    }
    const latestHandledItemEvent = lastHandledItemPointerEventRef.current;
    const currentSelectedNodeId = selectedNodeIds.length === 1 ? selectedNodeIds[0] : null;
    const currentSelectionDrillTarget = currentSelectedNodeId
      ? getNextDrilldownNodeId(document.nodes, currentSelectedNodeId, item.id)
      : null;
    const directItemHitNodeId =
      latestHandledItemEvent &&
      latestHandledItemEvent.itemId === item.id &&
      latestHandledItemEvent.selectionNodeId === item.id
        ? item.id
        : null;
    const effectiveSelectedNodeId =
      currentSelectedNodeId &&
      (currentSelectedNodeId === item.id || currentSelectionDrillTarget)
        ? currentSelectedNodeId
        : directItemHitNodeId;
    if (!effectiveSelectedNodeId) {
      return;
    }
    const nextNodeId = getNextDrilldownNodeId(document.nodes, effectiveSelectedNodeId, item.id);
    if (nextNodeId && nextNodeId !== effectiveSelectedNodeId) {
      setLastDrilldownSource('item-hit');
      onSelectNode(nextNodeId);
      return;
    }
    if (
      effectiveSelectedNodeId === item.id &&
      item.kind === 'image' &&
      !isItemLocked(item) &&
      !item.hidden
    ) {
      setLastDrilldownSource(null);
      startImageCropSession(item);
    }
  }, [cropSessionRef, document.nodes, isItemLocked, onSelectNode, selectedNodeIds, startImageCropSession]);

  const handleStageMouseDown = useCallback((event: CanvasPointerEvent) => {
    const isCanvasSurface = event.isCanvasSurface ?? false;
    const nativeEvent = event.nativeEvent as MouseEvent;
    const pointer = getCanvasPointerFromStageEvent(event);
    // Locked items take no pointer events, so an alt-click over one arrives
    // here as a canvas-surface press.
    const cyclePointer =
      pointer && isCanvasSurface && activeTool === 'select' && isSelectionCycleClick(nativeEvent)
        ? pointer
        : null;
    if (cropSessionRef.current) {
      if (cyclePointer && cycleSelectionAtPointer(cyclePointer)) {
        return;
      }
      if (
        pointer &&
        isCanvasSurface &&
        activeTool === 'select' &&
        nativeEvent.button !== 1
      ) {
        commitCropSession();
        onSelectNode(undefined);
      }
      return;
    }
    if (pendingItemGestureRef.current || sessionRef.current) {
      return;
    }
    const handledItemEvent = lastHandledItemPointerEventRef.current;
    if (
      handledItemEvent &&
      (
        handledItemEvent.nativeEvent === nativeEvent ||
        (
          handledItemEvent.timeStamp === nativeEvent.timeStamp &&
          handledItemEvent.clientX === nativeEvent.clientX &&
          handledItemEvent.clientY === nativeEvent.clientY &&
          handledItemEvent.button === nativeEvent.button
        )
      )
    ) {
      lastHandledItemPointerEventRef.current = null;
      return;
    }
    lastHandledItemPointerEventRef.current = null;
    if (cyclePointer && cycleSelectionAtPointer(cyclePointer)) {
      return;
    }
    if (
      pointer &&
      isCanvasSurface &&
      activeTool === 'select' &&
      nativeEvent.button !== 1
    ) {
      const selectedNode = selectedNodeIds.length === 1 ? getNodeById(document.nodes, selectedNodeIds[0]) : null;
      const selectedGroupId = selectedNode && isGroupNode(selectedNode) ? selectedNode.id : null;
      const lastDescendantClick = lastStageDescendantClickRef.current;
      // The second press of a double-click drills into the group the first
      // press was in, though that press may have cleared the selection (see
      // below).
      const drillGroupId = selectedGroupId ?? lastDescendantClick?.groupId ?? null;
      const drilledItem = drillGroupId
        ? getGroupDescendantAtPoint(renderedItems, drillGroupId, pointer, viewport.zoom)
        : null;
      const nextNodeId = drillGroupId && drilledItem
        ? getNextDrilldownNodeId(document.nodes, drillGroupId, drilledItem.id)
        : null;
      if (drillGroupId && drilledItem && nextNodeId && nextNodeId !== drillGroupId) {
        const recordedAtMs = Date.now();
        const pointerDelta = lastDescendantClick
          ? Math.hypot(
              nativeEvent.clientX - lastDescendantClick.clientX,
              nativeEvent.clientY - lastDescendantClick.clientY,
            )
          : Number.POSITIVE_INFINITY;
        const isStageSurfaceDoubleClick = isGroupDrillDoubleClick(
          lastDescendantClick,
          drillGroupId,
          drilledItem.id,
          nativeEvent.button,
          recordedAtMs,
          pointerDelta,
        );
        if (isStageSurfaceDoubleClick) {
          clearPendingItemGesture();
          updateGuides([]);
          lastStageDescendantClickRef.current = null;
          setLastDrilldownSource('stage-surface');
          onSelectNode(nextNodeId);
          return;
        }
        if (selectedGroupId) {
          lastStageDescendantClickRef.current = {
            groupId: selectedGroupId,
            itemId: drilledItem.id,
            recordedAtMs,
            clientX: nativeEvent.clientX,
            clientY: nativeEvent.clientY,
            button: nativeEvent.button,
          };
          // A press on the descendant itself is a click on the group's
          // content, which keeps the group selected. A press that only lands
          // in a straight line's forgiving box, off its stroke, is on blank
          // canvas: it clears the selection and can start a marquee like any
          // other, and counts only towards a double-click.
          if (getItemsAtPoint([drilledItem], pointer, viewport.zoom).length > 0) {
            clearPendingItemGesture();
            updateGuides([]);
            return;
          }
        }
      }
    }
    if (!pointer || !isCanvasSurface) return;
    clearPendingItemGesture();
    if (isCreateTool(activeTool)) {
      setLastDrilldownSource(null);
      beginCreate(activeTool, pointer);
      return;
    }
    if (activeTool === 'select') {
      setLastDrilldownSource(null);
      updateGuides([]);
      // Every marquee starts from an empty selection and selects exactly what
      // it touches, Shift or not: toggling against the existing selection
      // (CS-10 in docs/canvas-interaction-matrix.md) is not implemented.
      onSelectNode(undefined);
      setPendingMarquee({ pointerStart: pointer });
      updateSession(null);
      return;
    }
    setLastDrilldownSource(null);
    updateGuides([]);
    onSelectNode(undefined);
  }, [
    activeTool,
    beginCreate,
    clearPendingItemGesture,
    commitCropSession,
    cropSessionRef,
    cycleSelectionAtPointer,
    document.nodes,
    getCanvasPointerFromStageEvent,
    updateGuides,
    onSelectNode,
    renderedItems,
    selectedNodeIds,
    setPendingMarquee,
    updateSession,
    viewport.zoom,
  ]);

  const handleStageMouseUp = useCallback((event: CanvasPointerEvent) => {
    const pointer = getCanvasPointerFromStageEvent(event);
    if (pendingItemGestureRef.current && commitPendingItemGesture(pointer)) {
      return;
    }
    if (!sessionRef.current && pendingMarqueeRef.current) {
      clearPendingMarquee();
      updateGuides([]);
      return;
    }
    if (!sessionRef.current) return;
    commitActiveSession(pointer);
  }, [clearPendingMarquee, commitActiveSession, commitPendingItemGesture, getCanvasPointerFromStageEvent, updateGuides]);

  const handleStagePointerMove = useCallback(
    (event: CanvasPointerEvent) => {
      const nativeEvent = event.nativeEvent as MouseEvent;
      // A move with no button held during a gesture: its release was lost.
      if (nativeEvent.buttons === 0 && cancelLostGesture()) {
        return;
      }
      const pointer = getCanvasPointerFromStageEvent(event);
      advanceSessionAtPointer(pointer, resolveModifierKeys({
        altKey: nativeEvent.altKey,
        ctrlKey: nativeEvent.ctrlKey,
        shiftKey: nativeEvent.shiftKey,
      }));
    },
    [advanceSessionAtPointer, cancelLostGesture, getCanvasPointerFromStageEvent, resolveModifierKeys],
  );

  return {
    beginDrag,
    beginGroupDrag,
    beginGroupResize,
    beginGroupRotate,
    commitCropSession,
    beginCropFullResize,
    beginCropFullRotate,
    beginCropPan,
    beginCropResize,
    beginPolygonEdgeInsert,
    beginPolygonVertexHandle,
    beginResize,
    beginRotate,
    cropSession,
    handleItemDoubleClick,
    handleItemPointerDown,
    handleStageMouseDown,
    handleStagePointerMove,
    handleStageMouseUp,
    nodeClientRect,
    registerShapeRef,
    renderedItems,
    renderedSelectedItems,
    renderedGroupBounds,
    renderedSelectionFrame,
    selectedDocumentItem,
    lastDrilldownSource,
    marqueeInProgress,
    selectedNode,
    selectedRenderedItem,
    selectedItemId,
    selectionHasGenerator,
    selectionLocked,
    session,
    subgroupOutlineFrames,
  };
}
