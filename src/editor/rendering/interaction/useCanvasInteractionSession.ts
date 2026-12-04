import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { StagePointerEvent, StageHandle } from './stageTypes';
import { isCreateTool } from './interactionGeometry';
import type { ResizeHandle } from '../../geometry/handles';
import { type Point } from '../../geometry/transform2d';
import { buildSnapCandidates } from '../../geometry/snapping';
import { getItemAABB } from './selectionGeometry';
import {
  buildRenderedRenderables,
  createCreateSession,
  createDragSession,
  createGroupResizeSession,
  createGroupRotateSession,
  createPolygonEdgeInsertSession,
  createPolygonVertexSession,
  createResizeSession,
  createRotateSession,
  type ShapeItem,
} from './interactionSession';
import { guidesOf, IDLE_STATE, NO_GUIDES, step } from './gesture';
import { buildPickupDrag, buildSelectedDrag, selectionFramesOf, type DragInputs } from './gestureDrags';
import { isCropDrag, isSession, type GestureContext, type GestureEffect, type GestureEvent, type GestureState, type PendingClick, type PointerSample } from './gestureTypes';
import { modifiersOf } from './modifiers';
import { beginCropDrag, toLegacyCropSession, type CropPressTarget } from './cropDrag';
import { isEditableTarget } from '../../input/domUtils';
import { useInteractionDerivedState, useSubgroupOutlineFrames } from './useInteractionDerivedState';
import {
  getGroupDescendantAtPoint,
  getItemsAtPoint,
  getSelectionCycleTargetAtPoint,
  resolveCoveredSelectionPress,
} from './interactionHitTesting';
import {
  getNextDrilldownNodeId,
  getNodeById,
  hasLockedAncestor,
  isCanvasItemNode,
  isGroupNode,
  nodeHoldsLock,
} from '../../document/sceneGraph';
import type {
  CanvasItem,
  ImageCanvasItem,
  CanvasTool,
  GuideLine,
  PolygonCanvasItem,
  ProjectDocument,
} from '../../document/documentTypes';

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
  stageRef: React.RefObject<StageHandle | null>;
}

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
  // The gesture machine's state (gesture.ts). The ref is always current; the
  // React state is what the last render drew.
  const machineRef = useRef<GestureState>(IDLE_STATE);
  const machineRafRef = useRef<number | null>(null);
  const [machine, setMachine] = useState<GestureState>(IDLE_STATE);
  const guidesRef = useRef<GuideLine[]>(NO_GUIDES);
  const guidesRafRef = useRef<number | null>(null);
  const lastHandledItemPointerEventRef = useRef<HandledItemPointerEvent | null>(null);
  const lastStageDescendantClickRef = useRef<StageDescendantClickSample | null>(null);

  useEffect(() => {
    return () => {
      if (machineRafRef.current !== null) cancelAnimationFrame(machineRafRef.current);
      if (guidesRafRef.current !== null) cancelAnimationFrame(guidesRafRef.current);
    };
  }, []);

  const derived = useInteractionDerivedState(document, selectedNodeIds);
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
  } = derived;
  const scene = useMemo(
    () => ({
      selectedIdSet,
      renderables,
      orderedItems,
      renderableByLeafId,
      selectedNodes,
      selectedItems,
      selectedLeafIdSet,
      groupBounds,
      stageBounds,
    }),
    [groupBounds, orderedItems, renderableByLeafId, renderables, selectedIdSet, selectedItems, selectedLeafIdSet, selectedNodes, stageBounds],
  );

  const updateGuides = useCallback((nextGuides: GuideLine[]) => {
    // Every empty report passes the one empty list, NO_GUIDES.
    const reported = nextGuides.length === 0 ? NO_GUIDES : nextGuides;
    guidesRef.current = reported;
    if (nextGuides.length === 0) {
      if (guidesRafRef.current !== null) {
        cancelAnimationFrame(guidesRafRef.current);
        guidesRafRef.current = null;
      }
      onGuidesChange(reported);
    } else if (guidesRafRef.current === null) {
      guidesRafRef.current = requestAnimationFrame(() => {
        guidesRafRef.current = null;
        onGuidesChange(guidesRef.current);
      });
    }
  }, [onGuidesChange]);

  // The lines a gesture snaps to: the stage's, and those of the items it does
  // not move. Built once, at the press, and carried in the session.
  const snapCandidatesFor = useCallback(
    (siblings: CanvasItem[]) => buildSnapCandidates(siblings.map(getItemAABB), stageBounds),
    [stageBounds]
  );

  const session = isSession(machine.gesture) ? machine.gesture : null;
  // Crop mode, and the drag in it while the button is held.
  const crop = machine.crop;
  const cropDrag = isCropDrag(machine.gesture) ? machine.gesture : null;
  // TEMPORARY, until E9 ports the hook tests that read it: crop mode in the
  // shape the hook returned before E7.
  const cropSession = useMemo(() => (crop ? toLegacyCropSession(crop, cropDrag) : null), [crop, cropDrag]);

  const renderedItems = useMemo(
    () => {
      const nextRenderables = buildRenderedRenderables(renderables, session);
      if (!crop) {
        return nextRenderables;
      }
      return nextRenderables.map((renderable) =>
        renderable.id === crop.itemId
          ? {
              ...renderable,
              ...crop.previewItem,
            }
          : renderable,
      );
    },
    [crop, renderables, session]
  );

  const { renderedSelectedItems, renderedGroupBounds, renderedSelectionFrame, activeSelectionFrame } = useMemo(
    () => selectionFramesOf(scene, machine.frame, renderedItems),
    [machine.frame, renderedItems, scene],
  );
  const selectedDocumentItem = useMemo(
    () => (selectedNodes[0] && isCanvasItemNode(selectedNodes[0]) ? selectedNodes[0] : null),
    [selectedNodes]
  );
  const selectedItemId = selectedDocumentItem?.id;
  const selectedRenderedItem = renderedItems.find((item) => item.id === selectedItemId) ?? null;
  const subgroupOutlineFrames = useSubgroupOutlineFrames(document, selectedNodes, renderedItems);

  // What step reads of the editor, and the callbacks its effects call, as of
  // the last render: a layout effect keeps them current, so a press right
  // after a selection change sees it.
  const ctxRef = useRef<GestureContext | null>(null);
  const callbacksRef = useRef({ onSelectNode, onSelectNodes, onToggleSelectNode, onSelectPolygonVertex, onUpdateItem, onUpdateItems, onAddItem, onSetActiveTool, updateGuides });
  useLayoutEffect(() => {
    ctxRef.current = {
      tool: activeTool,
      document,
      selectedNodeIds,
      scene,
      viewport: { zoom: viewport.zoom, pan: { x: viewport.panX, y: viewport.panY } },
    };
    callbacksRef.current = { onSelectNode, onSelectNodes, onToggleSelectNode, onSelectPolygonVertex, onUpdateItem, onUpdateItems, onAddItem, onSetActiveTool, updateGuides };
  });

  /** Stores the machine's next state, drawn now or, for a move within a session, on the next frame. */
  const storeState = useCallback((nextState: GestureState, renderNow: boolean) => {
    machineRef.current = nextState;
    if (renderNow) {
      if (machineRafRef.current !== null) {
        cancelAnimationFrame(machineRafRef.current);
        machineRafRef.current = null;
      }
      setMachine(nextState);
    } else if (machineRafRef.current === null) {
      // A gesture under way: one React render per animation frame.
      machineRafRef.current = requestAnimationFrame(() => {
        machineRafRef.current = null;
        setMachine(machineRef.current);
      });
    }
  }, []);

  const runEffect = useCallback((effect: GestureEffect) => {
    const callbacks = callbacksRef.current;
    switch (effect.kind) {
      case 'select':
        callbacks.onSelectNode(effect.nodeId ?? undefined);
        return;
      case 'select-exactly':
        callbacks.onSelectNodes(effect.nodeIds);
        return;
      case 'toggle-select':
        callbacks.onToggleSelectNode?.(effect.nodeId);
        return;
      case 'select-vertex':
        callbacks.onSelectPolygonVertex?.(effect.selection);
        return;
      case 'update-item':
        callbacks.onUpdateItem(effect.itemId, effect.changes);
        return;
      case 'update-items':
        if (callbacks.onUpdateItems) {
          callbacks.onUpdateItems(effect.updates);
        } else {
          effect.updates.forEach(({ itemId, changes }) => callbacks.onUpdateItem(itemId, changes));
        }
        return;
      case 'add-item':
        callbacks.onAddItem(effect.item);
        return;
      case 'set-tool':
        callbacks.onSetActiveTool(effect.tool);
        return;
    }
  }, []);

  // Not reentrant: an event raised while effects run waits for them.
  const dispatchingRef = useRef(false);
  const queuedEventsRef = useRef<GestureEvent[]>([]);
  const dispatch = useCallback((event: GestureEvent): boolean => {
    const ctx = ctxRef.current;
    if (!ctx) return false;
    if (dispatchingRef.current) {
      queuedEventsRef.current.push(event);
      return false;
    }
    let consumed = false;
    dispatchingRef.current = true;
    try {
      let current: GestureEvent | undefined = event;
      while (current) {
        const previous = machineRef.current;
        const result = step(previous, current, ctxRef.current ?? ctx);
        if (current === event) consumed = result.consumed;
        if (result.state !== previous) {
          // A move within one session draws on the next frame; every other
          // change draws at once.
          const coalesce =
            current.type === 'move' &&
            isSession(previous.gesture) &&
            isSession(result.state.gesture) &&
            previous.gesture.kind === result.state.gesture.kind;
          storeState(result.state, !coalesce);
          callbacksRef.current.updateGuides(guidesOf(result.state));
          result.effects.forEach(runEffect);
        }
        current = queuedEventsRef.current.shift();
      }
    } finally {
      dispatchingRef.current = false;
    }
    return consumed;
  }, [runEffect, storeState]);

  // The editor changed under the machine: the tool, the document, the
  // selection or the viewport. Rules in gestureContext.ts; nothing is stored
  // when none of them runs.
  useLayoutEffect(() => {
    dispatch({ type: 'context-changed' });
  }, [dispatch, activeTool, document, selectedNodeIds, viewport.zoom, viewport.panX, viewport.panY]);


  /**
   * TRANSITIONAL, until the press decisions move into step (E8c) and the
   * frame refit into context-changed (E8b): a direct write of the state's
   * frame or drill source, drawn at once.
   */
  const writeState = useCallback((update: (state: GestureState) => GestureState) => {
    storeState(update(machineRef.current), true);
  }, [storeState]);

  const setLastDrilldownSource = useCallback((source: GestureState['drilldownSource']) => {
    if (machineRef.current.drilldownSource !== source) {
      writeState((state) => ({ ...state, drilldownSource: source }));
    }
  }, [writeState]);

  const begin = useCallback((gesture: Extract<GestureEvent, { type: 'begin' }>['gesture']) => {
    dispatch({ type: 'begin', gesture });
  }, [dispatch]);

  /** Ends the gesture under way without committing it, as a lost release does. */
  const dropGesture = useCallback(() => {
    dispatch({ type: 'cancel' });
  }, [dispatch]);

  /** Drops a pending click (the press handlers' old pending record), leaving any other gesture. */
  const clearPendingItemGesture = useCallback(() => {
    if (machineRef.current.gesture.kind === 'pending-click') {
      dropGesture();
    }
  }, [dropGesture]);

  const sampleAtViewport = useCallback((viewportPoint: Point): PointerSample => ({
    viewport: viewportPoint,
    canvas: {
      x: (viewportPoint.x - viewport.panX) / viewport.zoom,
      y: (viewportPoint.y - viewport.panY) / viewport.zoom,
    },
    timeMs: Date.now(),
  }), [viewport.panX, viewport.panY, viewport.zoom]);

  /** A sample at a client point, or null without a canvas element to place it on. */
  const sampleAtClient = useCallback((clientX: number, clientY: number): PointerSample | null => {
    const containerBounds = stageRef.current?.getCanvasElement()?.getBoundingClientRect();
    if (!containerBounds) {
      return null;
    }
    return sampleAtViewport({ x: clientX - containerBounds.left, y: clientY - containerBounds.top });
  }, [sampleAtViewport, stageRef]);

  const isClientPointInsideStage = useCallback((clientX: number, clientY: number) => {
    const containerBounds = stageRef.current?.getCanvasElement()?.getBoundingClientRect();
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

  const sampleFromStageEvent = useCallback((event: StagePointerEvent) => {
    if (event.viewportPointer) {
      return sampleAtViewport(event.viewportPointer);
    }
    const nativeEvent = event.nativeEvent as MouseEvent;
    return sampleAtClient(nativeEvent.clientX, nativeEvent.clientY);
  }, [sampleAtClient, sampleAtViewport]);

  const getCanvasPointerFromStageEvent = useCallback(
    (event: StagePointerEvent) => sampleFromStageEvent(event)?.canvas ?? null,
    [sampleFromStageEvent],
  );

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

  const dragInputs = useMemo<DragInputs>(
    () => ({ document, selectedNodeIds, scene, renderedItems, activeSelectionFrame, selectionFixed }),
    [activeSelectionFrame, document, renderedItems, scene, selectedNodeIds, selectionFixed],
  );

  // TRANSITIONAL, until E8c (the double-click decides it): crop mode on the
  // document's image of that id.
  const startImageCropSession = useCallback((item: ImageCanvasItem) => {
    dispatch({ type: 'crop-enter', itemId: item.id });
  }, [dispatch]);

  /** Writes crop mode's preview and leaves it (the crop overlay's double-press, or a press elsewhere). */
  const commitCropSession = useCallback(() => {
    if (!machineRef.current.crop) {
      return false;
    }
    dispatch({ type: 'crop-commit' });
    return true;
  }, [dispatch]);

  // A press in crop mode starts a drag, its snap lines (the stage's, and those
  // of every item but the image) built once, here.
  const beginCrop = useCallback((target: CropPressTarget, pointer: Point) => {
    const current = machineRef.current.crop;
    if (!current) {
      return;
    }
    const siblingBoxes = orderedItems.filter((entry) => entry.id !== current.itemId).map(getItemAABB);
    begin(beginCropDrag(current, target, pointer, { siblingBoxes, stageBounds }));
  }, [begin, orderedItems, stageBounds]);
  const beginCropResize = useCallback((handle: ResizeHandle, pointer: Point) => beginCrop({ kind: 'crop-frame-handle', handle }, pointer), [beginCrop]);
  const beginCropPan = useCallback((pointer: Point) => beginCrop({ kind: 'crop-image' }, pointer), [beginCrop]);
  const beginCropFullResize = useCallback((handle: ResizeHandle, pointer: Point) => beginCrop({ kind: 'crop-image-handle', handle }, pointer), [beginCrop]);
  const beginCropFullRotate = useCallback((pointer: Point) => beginCrop({ kind: 'crop-image-handle', handle: 'rotater' }, pointer), [beginCrop]);

  // A gesture whose release never arrives (released outside the window, focus
  // taken by Alt+Tab, a pointercancel) is dropped as if it had not started:
  // where the pointer was when the button came up is unknown, so nothing is
  // committed. A marquee keeps the selection it has made so far. Gestures
  // write to the document only on release, so no history step is left open.
  const cancelLostGesture = useCallback(() => {
    if (machineRef.current.gesture.kind === 'idle') {
      return false;
    }
    dropGesture();
    return true;
  }, [dropGesture]);

  const handleWindowMouseMove = useEffectEvent((event: MouseEvent) => {
    // A move with no button held during a gesture: its release was lost.
    if (event.buttons === 0 && cancelLostGesture()) {
      return;
    }
    const modifiers = modifiersOf(event);
    // Inside the stage, Pixi hands every move to handleStagePointerMove (its
    // event system listens on the whole document, so DOM overlays don't hide
    // moves from it), which advances sessions and pending item gestures at
    // full precision whoever started them. Advancing them here too would
    // apply each move twice, the second time from this mouse event's
    // whole-pixel coordinates, and the rounded copy lands last. Only crop
    // interactions (all started from the crop overlay) are advanced here
    // alone, so they need the moves inside the stage too.
    if (!isCropDrag(machineRef.current.gesture) && isClientPointInsideStage(event.clientX, event.clientY)) {
      return;
    }
    const sample = sampleAtClient(event.clientX, event.clientY);
    if (sample) {
      dispatch({ type: 'move', at: sample, buttons: event.buttons, mods: modifiers });
    }
  });

  const handleWindowMouseUp = useEffectEvent((event: MouseEvent) => {
    // A crop drag resolves its release with the release's own keys.
    const modifiers = modifiersOf(event);
    dispatch({ type: 'release', at: sampleAtClient(event.clientX, event.clientY), mods: modifiers });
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

  const gestureUnderWay = machine.gesture.kind !== 'idle';
  // From the press on blank canvas until release. Counting the pending press
  // matters: a marquee's first move can select items in a render where the
  // session itself has not landed yet, and the pending flag still holds there.
  const marqueeInProgress = machine.gesture.kind === 'pending-marquee' || session?.kind === 'marquee';

  useEffect(() => {
    if (!gestureUnderWay) {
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
  }, [cancelLostGesture, gestureUnderWay]);

  // Escape: one listener for the hook's life, so it hears Escape in the task
  // that entered crop mode, and before any popover's. step decides whether it
  // is crop's (consumed); a text field keeps its own Escape.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') {
        return;
      }
      if (dispatch({ type: 'key', key: 'Escape', inEditableField: isEditableTarget(event.target) })) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    window.document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [dispatch]);

  const beginCreate = useCallback((tool: Extract<CanvasTool, 'text' | 'rectangle' | 'ellipse' | 'ngon' | 'polygon' | 'line'>, pointer: Point) => {
    // The new item's id is minted here, once: the preview and the added item keep it.
    begin(createCreateSession(tool, pointer, snapCandidatesFor(orderedItems), crypto.randomUUID()));
  }, [begin, orderedItems, snapCandidatesFor]);

  const beginDrag = useCallback((item: CanvasItem, pointer: Point) => {
    if (item.kind === 'generator' || isItemLocked(item)) return;
    begin(createDragSession(item, pointer, snapCandidatesFor(orderedItems.filter((entry) => entry.id !== item.id))));
  }, [begin, isItemLocked, orderedItems, snapCandidatesFor]);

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
  ) => {
    const item = currentRenderedItem(pressedItem);
    if (!item || isItemLocked(item) || (item as CanvasItem).kind === 'generator') return;
    begin(
      createResizeSession(item, handle, pointer, snapCandidatesFor(orderedItems.filter((entry) => entry.id !== item.id)))
    );
  }, [begin, currentRenderedItem, isItemLocked, orderedItems, snapCandidatesFor]);

  const beginGroupResize = useCallback((
    handle: ResizeHandle,
    pointer: Point,
  ) => {
    if (selectionFixed) return;
    const nextSession = createGroupResizeSession(handle, pointer, {
      selectedItems,
      snap: snapCandidatesFor(orderedItems.filter((entry) => !selectedLeafIdSet.has(entry.id))),
      activeSelectionFrame,
    });
    if (nextSession) {
      begin(nextSession);
    }
  }, [activeSelectionFrame, begin, orderedItems, snapCandidatesFor, selectedItems, selectedLeafIdSet, selectionFixed]);

  const beginRotate = useCallback((pressedItem: ShapeItem, pointer: Point) => {
    const item = currentRenderedItem(pressedItem);
    if (!item || isItemLocked(item) || (item as CanvasItem).kind === 'generator') return;
    begin(createRotateSession(item, pointer));
  }, [begin, currentRenderedItem, isItemLocked]);

  const beginGroupRotate = useCallback((pointer: Point) => {
    if (selectionFixed) return;
    const nextSession = createGroupRotateSession(pointer, {
      selectedItems,
      activeSelectionFrame,
    });
    if (nextSession) {
      begin(nextSession);
    }
  }, [activeSelectionFrame, begin, selectedItems, selectionFixed]);

  const beginPolygonVertexHandle = useCallback((
    pressedItem: PolygonCanvasItem,
    vertexIndex: number,
    pointer: Point,
  ) => {
    const item = currentRenderedItem(pressedItem);
    if (!item || isItemLocked(item)) return;
    const nextSession = createPolygonVertexSession(
      item,
      vertexIndex,
      pointer,
      snapCandidatesFor(orderedItems.filter((entry) => entry.id !== item.id)),
    );
    if (nextSession) {
      begin(nextSession);
    }
  }, [begin, currentRenderedItem, isItemLocked, orderedItems, snapCandidatesFor]);

  const beginPolygonEdgeInsert = useCallback((
    pressedItem: PolygonCanvasItem,
    edgeIndex: number,
    pointer: Point,
  ) => {
    const item = currentRenderedItem(pressedItem);
    if (!item || isItemLocked(item)) return;
    const nextSession = createPolygonEdgeInsertSession(
      item,
      edgeIndex,
      pointer,
      snapCandidatesFor(orderedItems.filter((entry) => entry.id !== item.id)),
    );
    if (nextSession) {
      begin(nextSession);
    }
  }, [begin, currentRenderedItem, isItemLocked, orderedItems, snapCandidatesFor]);

  // Alt-click: select through the stack of items under the pointer, including
  // locked and covered ones. Purely a selection gesture: it never starts a
  // drag or a marquee. Returns false when nothing is under the pointer.
  const cycleSelectionAtPointer = useCallback((pointer: Point) => {
    const targetNodeId = getSelectionCycleTargetAtPoint(renderedItems, selectedNodeIds, pointer, viewport.zoom);
    if (!targetNodeId) {
      return false;
    }
    if (machineRef.current.crop) {
      commitCropSession();
    }
    dropGesture();
    updateGuides([]);
    setLastDrilldownSource(null);
    lastStageDescendantClickRef.current = null;
    onSelectPolygonVertex?.(null);
    onSelectNode(targetNodeId);
    return true;
  }, [
    commitCropSession,
    dropGesture,
    onSelectNode,
    onSelectPolygonVertex,
    renderedItems,
    selectedNodeIds,
    setLastDrilldownSource,
    updateGuides,
    viewport.zoom,
  ]);

  const handleItemPointerDown = useCallback((
    item: CanvasItem,
    selectionNodeId: string,
    pointer: Point,
    shiftKey: boolean,
    nativeEvent?: MouseEvent,
  ) => {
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
    if (!shiftKey && !machineRef.current.crop) {
      const covered = resolveCoveredSelectionPress(renderedItems, selectedNodeIds, item.id, pointer, viewport.zoom);
      const coveredItem = covered ? orderedItems.find((entry) => entry.id === covered.item.id) : undefined;
      if (
        covered &&
        coveredItem &&
        buildSelectedDrag(dragInputs, coveredItem, covered.nodeId, pointer)
      ) {
        setLastDrilldownSource(null);
        begin({
          kind: 'pending-click',
          start: pointer,
          click: { kind: 'select', nodeId: selectionNodeId },
          dragOf: { item: coveredItem, nodeId: covered.nodeId },
        });
        return;
      }
    }
    // Pressing the polygon body (not a handle) drops any vertex sub-selection,
    // like clicking off a vertex in massimo.
    if (item.kind === 'polygon') {
      onSelectPolygonVertex?.(null);
    }
    const selectedSession = buildSelectedDrag(dragInputs, item, selectionNodeId, pointer);
    if (machineRef.current.crop && machineRef.current.crop.itemId !== item.id) {
      commitCropSession();
    }
    // Defer a toggle until the release, so a Shift-drag can still constrain
    // the move: a pending click, whose drag is built if the slop is left.
    const shiftToggle: PendingClick = {
      kind: 'pending-click',
      start: pointer,
      click: { kind: 'toggle', nodeId: selectionNodeId },
      dragOf: { item, nodeId: selectionNodeId },
    };
    if (selectedSession) {
      setLastDrilldownSource(null);
      if (shiftKey && onToggleSelectNode && selectedIdSet.has(selectionNodeId)) {
        begin(shiftToggle);
        return;
      }
      begin(selectedSession);
      return;
    }
    // A press on a selection that cannot move (locked, or holding a
    // generator) leaves it as it is, as a press on any selection does, and
    // starts nothing. Shift still takes the pressed node out of the selection
    // on release.
    if (selectionFixed && isPressOnSelection(item, selectionNodeId)) {
      setLastDrilldownSource(null);
      if (shiftKey && onToggleSelectNode && selectedIdSet.has(selectionNodeId)) {
        begin(shiftToggle);
      } else {
        dropGesture();
      }
      return;
    }
    if (shiftKey && onToggleSelectNode && !selectedIdSet.has(selectionNodeId)) {
      clearPendingItemGesture();
      setLastDrilldownSource(null);
      onToggleSelectNode(selectionNodeId);
      return;
    }
    // A pickup: the press selects the node, and a drag past the slop moves it.
    const pickupSession = buildPickupDrag(dragInputs, item, selectionNodeId, pointer);
    if (pickupSession) {
      begin(pickupSession);
    } else {
      clearPendingItemGesture();
    }
    setLastDrilldownSource(null);
    onSelectNode(selectionNodeId);
  }, [
    begin,
    clearPendingItemGesture,
    commitCropSession,
    cycleSelectionAtPointer,
    dragInputs,
    dropGesture,
    isPressOnSelection,
    onSelectNode,
    onSelectPolygonVertex,
    onToggleSelectNode,
    orderedItems,
    renderedItems,
    selectedIdSet,
    selectedNodeIds,
    selectionFixed,
    setLastDrilldownSource,
    viewport.zoom,
  ]);

  const handleItemDoubleClick = useCallback((item: CanvasItem) => {
    if (machineRef.current.crop) {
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
  }, [document.nodes, isItemLocked, onSelectNode, selectedNodeIds, setLastDrilldownSource, startImageCropSession]);

  const handleStageMouseDown = useCallback((event: StagePointerEvent) => {
    const isCanvasSurface = event.isCanvasSurface;
    const nativeEvent = event.nativeEvent as MouseEvent;
    const pointer = getCanvasPointerFromStageEvent(event);
    // Locked items take no pointer events, so an alt-click over one arrives
    // here as a canvas-surface press.
    const cyclePointer =
      pointer && isCanvasSurface && activeTool === 'select' && isSelectionCycleClick(nativeEvent)
        ? pointer
        : null;
    if (machineRef.current.crop) {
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
    const { gesture } = machineRef.current;
    if (gesture.kind === 'pending-click' || isSession(gesture)) {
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
      begin({ kind: 'pending-marquee', start: pointer });
      return;
    }
    setLastDrilldownSource(null);
    updateGuides([]);
    onSelectNode(undefined);
  }, [
    activeTool,
    begin,
    beginCreate,
    clearPendingItemGesture,
    commitCropSession,
    cycleSelectionAtPointer,
    document.nodes,
    getCanvasPointerFromStageEvent,
    updateGuides,
    onSelectNode,
    renderedItems,
    selectedNodeIds,
    setLastDrilldownSource,
    viewport.zoom,
  ]);

  const handleStageMouseUp = useCallback((event: StagePointerEvent) => {
    // A crop drag ends at the window's release, at its whole-pixel point.
    if (isCropDrag(machineRef.current.gesture)) {
      return;
    }
    const nativeEvent = event.nativeEvent as MouseEvent;
    dispatch({ type: 'release', at: sampleFromStageEvent(event), mods: modifiersOf(nativeEvent) });
  }, [dispatch, sampleFromStageEvent]);

  const handleStagePointerMove = useCallback(
    (event: StagePointerEvent) => {
      const nativeEvent = event.nativeEvent as MouseEvent;
      // A move with no button held during a gesture: its release was lost.
      if (nativeEvent.buttons === 0 && cancelLostGesture()) {
        return;
      }
      // A crop drag moves with the window's moves only.
      if (isCropDrag(machineRef.current.gesture)) {
        return;
      }
      const sample = sampleFromStageEvent(event);
      if (sample) {
        dispatch({ type: 'move', at: sample, buttons: nativeEvent.buttons, mods: modifiersOf(nativeEvent) });
      }
    },
    [cancelLostGesture, dispatch, sampleFromStageEvent],
  );

  return {
    beginDrag,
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
    cropDrag,
    cropMode: crop,
    // TEMPORARY, until E9 ports the hook tests that read it.
    cropSession,
    handleItemDoubleClick,
    handleItemPointerDown,
    handleStageMouseDown,
    handleStagePointerMove,
    handleStageMouseUp,
    renderedItems,
    renderedSelectedItems,
    renderedGroupBounds,
    renderedSelectionFrame,
    selectedDocumentItem,
    lastDrilldownSource: machine.drilldownSource,
    marqueeInProgress,
    selectedRenderedItem,
    selectionHasGenerator,
    selectionLocked,
    session,
    subgroupOutlineFrames,
  };
}
