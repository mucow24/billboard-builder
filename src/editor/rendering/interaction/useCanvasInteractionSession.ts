import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { StagePointerEvent, StageHandle } from './stageTypes';
import type { ResizeHandle } from '../../geometry/handles';
import { type Point } from '../../geometry/transform2d';
import {
  buildRenderedRenderables,
  type ShapeItem,
} from './interactionSession';
import { guidesOf, IDLE_STATE, NO_GUIDES, step } from './gesture';
import { selectionFramesOf } from './gestureDrags';
import {
  isCropDrag,
  isSession,
  type GestureContext,
  type GestureEffect,
  type GestureEvent,
  type GestureState,
  type PointerSample,
  type PressTarget,
} from './gestureTypes';
import { modifiersOf, NO_MODIFIERS } from './modifiers';
import { isEditableTarget } from '../../input/domUtils';
import { escapeStackOpen } from '../../input/escapeStackOpen';
import { isMacPlatform } from '../../input/platform';
import { useInteractionDerivedState, useSubgroupOutlineFrames } from './useInteractionDerivedState';
import {
  hasLockedAncestor,
  isCanvasItemNode,
  nodeHoldsLock,
} from '../../document/sceneGraph';
import type {
  CanvasItem,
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
  /** Adds the node to the selection or takes it out (a Shift press on an item). */
  onToggleSelectNode: (itemId: string) => void;
  onUpdateItem: (itemId: string, changes: Partial<CanvasItem>) => void;
  onUpdateItems?: (changesById: Array<{ itemId: string; changes: Partial<CanvasItem> }>) => void;
  onAddItem: (item: CanvasItem) => void;
  onSetActiveTool: (tool: CanvasTool) => void;
  onSelectPolygonVertex?: (selection: PolygonVertexSelection | null) => void;
  stageRef: React.RefObject<StageHandle | null>;
}

/**
 * The native event of the last item press. Until 4.5 the stage may hear the
 * same press again: it is then a press on nothing the stage names.
 */
interface HandledItemPointerEvent {
  nativeEvent: MouseEvent;
  timeStamp: number;
  clientX: number;
  clientY: number;
  button: number;
}

/** The gesture machine as the hook sees it: the state the last render drew, the state now, and dispatch. */
interface GestureMachine {
  state: GestureState;
  read: () => GestureState;
  /** Steps the machine; true when step consumed the event. */
  dispatch: (event: GestureEvent) => boolean;
}

/**
 * The gesture machine's store. Only dispatch writes its state: the state and
 * its setter stay in here, out of reach of the hook's other code
 * (useCanvasInteractionSession.dispatch.test.tsx checks it), and in
 * development every step checks that it is handed the state step last
 * returned. Not reentrant: an event raised while effects run is queued and
 * stepped after them. `report` gets each new state, to show its guides, and
 * its effects, to run them.
 */
function useGestureMachine(
  ctxRef: React.RefObject<GestureContext | null>,
  report: (state: GestureState, effects: readonly GestureEffect[]) => void,
): GestureMachine {
  const machineStateRef = useRef<GestureState>(IDLE_STATE);
  const lastReturnedRef = useRef<GestureState>(IDLE_STATE);
  const machineRafRef = useRef<number | null>(null);
  const [drawnState, setMachineState] = useState<GestureState>(IDLE_STATE);
  const dispatchingRef = useRef(false);
  const queuedEventsRef = useRef<GestureEvent[]>([]);

  useEffect(() => {
    return () => {
      if (machineRafRef.current !== null) cancelAnimationFrame(machineRafRef.current);
    };
  }, []);

  /** Stores the next state, drawn now or, for a move within a session, on the next frame. */
  const store = useCallback((nextState: GestureState, renderNow: boolean) => {
    machineStateRef.current = nextState;
    if (renderNow) {
      if (machineRafRef.current !== null) {
        cancelAnimationFrame(machineRafRef.current);
        machineRafRef.current = null;
      }
      setMachineState(nextState);
    } else if (machineRafRef.current === null) {
      // A gesture under way: one React render per animation frame.
      machineRafRef.current = requestAnimationFrame(() => {
        machineRafRef.current = null;
        setMachineState(machineStateRef.current);
      });
    }
  }, []);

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
        const previous = machineStateRef.current;
        if (import.meta.env.DEV && previous !== lastReturnedRef.current) {
          throw new Error('The gesture machine was written outside dispatch: step must see the state it last returned.');
        }
        const result = step(previous, current, ctxRef.current ?? ctx);
        lastReturnedRef.current = result.state;
        if (current === event) consumed = result.consumed;
        if (result.state !== previous) {
          // A move within one session draws on the next frame; every other
          // change draws at once.
          const coalesce =
            current.type === 'move' &&
            isSession(previous.gesture) &&
            isSession(result.state.gesture) &&
            previous.gesture.kind === result.state.gesture.kind;
          store(result.state, !coalesce);
          report(result.state, result.effects);
        }
        current = queuedEventsRef.current.shift();
      }
    } finally {
      dispatchingRef.current = false;
    }
    return consumed;
  }, [ctxRef, report, store]);

  const read = useCallback(() => machineStateRef.current, []);
  return { state: drawnState, read, dispatch };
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
  const guidesRef = useRef<GuideLine[]>(NO_GUIDES);
  const guidesRafRef = useRef<number | null>(null);
  const lastHandledItemPointerEventRef = useRef<HandledItemPointerEvent | null>(null);
  const pressSerialRef = useRef(0);

  // Every press on the page is numbered in the capture phase, before Pixi or
  // anything else hears it: a press anywhere between two on an item, on the
  // canvas or off it, breaks their double-click (press.serial).
  useEffect(() => {
    function countPress() {
      pressSerialRef.current += 1;
    }
    window.addEventListener('pointerdown', countPress, true);
    return () => {
      window.removeEventListener('pointerdown', countPress, true);
    };
  }, []);

  useEffect(() => {
    return () => {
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
      // TRANSITIONAL until 4.5's one event source (3b): pan and the zoom box
      // still run in the viewport hook, and the stage hands step none of the
      // presses that start them, so step reads no size, Space or Alt yet.
      viewport: { zoom: viewport.zoom, pan: { x: viewport.panX, y: viewport.panY }, size: { width: 0, height: 0 } },
      spaceHeld: false,
      altHeld: false,
    };
    callbacksRef.current = { onSelectNode, onSelectNodes, onToggleSelectNode, onSelectPolygonVertex, onUpdateItem, onUpdateItems, onAddItem, onSetActiveTool, updateGuides };
  });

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
        callbacks.onToggleSelectNode(effect.nodeId);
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
      // TRANSITIONAL until 3b: no press the hook dispatches starts a pan or a zoom box.
      case 'set-pan':
      case 'zoom-step':
      case 'zoom-to-box':
        return;
    }
  }, []);

  // A new state's guides go out before its effects run, as they always have.
  const report = useCallback((state: GestureState, effects: readonly GestureEffect[]) => {
    callbacksRef.current.updateGuides(guidesOf(state));
    effects.forEach(runEffect);
  }, [runEffect]);

  const { state: machine, read: readMachine, dispatch } = useGestureMachine(ctxRef, report);

  const session = isSession(machine.gesture) ? machine.gesture : null;
  // Crop mode, and the drag in it while the button is held.
  const crop = machine.crop;
  const cropDrag = isCropDrag(machine.gesture) ? machine.gesture : null;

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

  const { renderedSelectedItems, renderedGroupBounds, renderedSelectionFrame } = useMemo(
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

  // The editor changed under the machine: the tool, the document, the
  // selection or the viewport. Rules in gestureContext.ts; nothing is stored
  // when none of them runs.
  useLayoutEffect(() => {
    dispatch({ type: 'context-changed' });
  }, [dispatch, activeTool, document, selectedNodeIds, viewport.zoom, viewport.panX, viewport.panY]);

  const sampleAtViewport = useCallback((viewportPoint: Point): PointerSample => ({
    viewport: viewportPoint,
    canvas: {
      x: (viewportPoint.x - viewport.panX) / viewport.zoom,
      y: (viewportPoint.y - viewport.panY) / viewport.zoom,
    },
    timeMs: Date.now(),
  }), [viewport.panX, viewport.panY, viewport.zoom]);

  /** A sample at a canvas point (a press Pixi reports in canvas units): its viewport point from the viewport. */
  const sampleAtCanvas = useCallback((canvasPoint: Point): PointerSample => ({
    viewport: {
      x: canvasPoint.x * viewport.zoom + viewport.panX,
      y: canvasPoint.y * viewport.zoom + viewport.panY,
    },
    canvas: canvasPoint,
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

  // A locked selection can be looked at and inspected, never transformed from
  // the canvas: its handles are not drawn and every transform entry point
  // refuses to start (gesturePress.ts), a body drag included. A selection is
  // locked when any lock sits on, under or around a selected node: on the
  // node, on a leaf or a group nested in between, or on a group the node was
  // drilled into.
  const selectionLocked = useMemo(
    () => selectedNodes.some(
      (node) => nodeHoldsLock(node) || hasLockedAncestor(document.nodes, node.id),
    ),
    [document.nodes, selectedNodes],
  );

  // A generator always fills the canvas: it has no position, size or rotation
  // of its own. A selection that contains one is treated like a locked one,
  // outline only.
  const selectionHasGenerator = useMemo(
    () => selectedItems.some((item) => item.kind === 'generator'),
    [selectedItems],
  );

  /**
   * A press made without a native event (the begin* handlers; an item press a
   * test makes without one): the left button, Shift as given and no other
   * key. It records no item press and does not Alt-cycle.
   */
  const pressWithoutEvent = useCallback((target: PressTarget, pointer: Point, shiftKey: boolean) => {
    dispatch({
      type: 'press',
      target,
      at: sampleAtCanvas(pointer),
      button: 0,
      mods: { ...NO_MODIFIERS, shift: shiftKey },
      native: false,
      newItemId: crypto.randomUUID(),
      serial: pressSerialRef.current,
    });
  }, [dispatch, sampleAtCanvas]);

  /** Writes crop mode's preview and leaves it (the crop overlay's double-press). */
  const commitCropSession = useCallback(() => {
    if (!readMachine().crop) {
      return false;
    }
    dispatch({ type: 'crop-commit' });
    return true;
  }, [dispatch, readMachine]);

  const beginCropResize = useCallback((handle: ResizeHandle, pointer: Point) => pressWithoutEvent({ kind: 'crop-frame-handle', handle }, pointer, false), [pressWithoutEvent]);
  const beginCropPan = useCallback((pointer: Point) => pressWithoutEvent({ kind: 'crop-image' }, pointer, false), [pressWithoutEvent]);
  const beginCropFullResize = useCallback((handle: ResizeHandle, pointer: Point) => pressWithoutEvent({ kind: 'crop-image-handle', handle }, pointer, false), [pressWithoutEvent]);
  const beginCropFullRotate = useCallback((pointer: Point) => pressWithoutEvent({ kind: 'crop-image-handle', handle: 'rotater' }, pointer, false), [pressWithoutEvent]);

  // A gesture whose release never arrives (released outside the window, focus
  // taken by Alt+Tab, a pointercancel) is dropped as if it had not started:
  // where the pointer was when the button came up is unknown, so nothing is
  // committed. A marquee keeps the selection it has made so far. Gestures
  // write to the document only on release, so no history step is left open.
  const cancelLostGesture = useCallback(() => {
    if (readMachine().gesture.kind === 'idle') {
      return false;
    }
    dispatch({ type: 'cancel' });
    return true;
  }, [dispatch, readMachine]);

  const handleWindowMouseMove = useEffectEvent((event: MouseEvent) => {
    // A move with no button held during a gesture: its release was lost.
    if (event.buttons === 0 && cancelLostGesture()) {
      return;
    }
    const modifiers = modifiersOf(event, isMacPlatform());
    // Inside the stage, Pixi hands every move to handleStagePointerMove (its
    // event system listens on the whole document, so DOM overlays don't hide
    // moves from it), which advances sessions and pending item gestures at
    // full precision whoever started them. Advancing them here too would
    // apply each move twice, the second time from this mouse event's
    // whole-pixel coordinates, and the rounded copy lands last. Only crop
    // interactions (all started from the crop overlay) are advanced here
    // alone, so they need the moves inside the stage too.
    if (!isCropDrag(readMachine().gesture) && isClientPointInsideStage(event.clientX, event.clientY)) {
      return;
    }
    const sample = sampleAtClient(event.clientX, event.clientY);
    if (sample) {
      dispatch({ type: 'move', at: sample, buttons: event.buttons, mods: modifiers });
    }
  });

  const handleWindowMouseUp = useEffectEvent((event: MouseEvent) => {
    // A crop drag resolves its release with the release's own keys.
    const modifiers = modifiersOf(event, isMacPlatform());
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
  // TRANSITIONAL until 3b's one event source: while a press a double-click
  // may pair with is kept, the window's moves reach step too, so a held drag
  // off the canvas ends the pairing there as it does in the scene's.
  const pairingHeld = machine.lastItemPress !== null;
  // From the press on blank canvas until release. Counting the pending press
  // matters: a marquee's first move can select items in a render where the
  // session itself has not landed yet, and the pending flag still holds there.
  const marqueeInProgress = machine.gesture.kind === 'pending-marquee' || session?.kind === 'marquee';

  useEffect(() => {
    if (!gestureUnderWay && !pairingHeld) {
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
  }, [cancelLostGesture, gestureUnderWay, pairingHeld]);

  // Escape: one listener for the hook's life, so it hears Escape in the task
  // that entered crop mode. step decides whether it is crop's (consumed); a
  // text field keeps its own Escape, and an open popover, menu or dialog
  // takes it first, whichever listener runs first: the stack was not empty
  // when the key went down (the flag changes only after the render that
  // closes a popover), or its handler has already taken the event.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') {
        return;
      }
      const heldElsewhere = event.defaultPrevented || escapeStackOpen();
      if (dispatch({ type: 'key', key: 'Escape', inEditableField: isEditableTarget(event.target), heldElsewhere })) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    window.document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [dispatch]);

  // The handles are drawn by the Pixi scene, which commits after the DOM tree
  // (see useLatestCallbacks): a press on one right after a nudge or an undo
  // hands in the item as the scene last drew it. step starts a handle's
  // gesture from the item by id, as it is now, and from nothing if it is gone.
  const beginResize = useCallback((item: ShapeItem, handle: ResizeHandle, pointer: Point) => pressWithoutEvent({ kind: 'handle', owner: { itemId: item.id }, handle }, pointer, false), [pressWithoutEvent]);
  const beginRotate = useCallback((item: ShapeItem, pointer: Point) => pressWithoutEvent({ kind: 'handle', owner: { itemId: item.id }, handle: 'rotater' }, pointer, false), [pressWithoutEvent]);
  const beginGroupResize = useCallback((handle: ResizeHandle, pointer: Point) => pressWithoutEvent({ kind: 'handle', owner: 'selection', handle }, pointer, false), [pressWithoutEvent]);
  const beginGroupRotate = useCallback((pointer: Point) => pressWithoutEvent({ kind: 'handle', owner: 'selection', handle: 'rotater' }, pointer, false), [pressWithoutEvent]);
  const beginPolygonVertexHandle = useCallback((item: PolygonCanvasItem, vertexIndex: number, pointer: Point) => pressWithoutEvent({ kind: 'vertex', itemId: item.id, index: vertexIndex }, pointer, false), [pressWithoutEvent]);
  const beginPolygonEdgeInsert = useCallback((item: PolygonCanvasItem, edgeIndex: number, pointer: Point) => pressWithoutEvent({ kind: 'edge', itemId: item.id, index: edgeIndex }, pointer, false), [pressWithoutEvent]);

  /** A press on an item's body: step decides it (gesturePress.ts), the item read by id. */
  const handleItemPointerDown = useCallback((
    item: CanvasItem,
    selectionNodeId: string,
    pointer: Point,
    shiftKey: boolean,
    nativeEvent?: MouseEvent,
  ) => {
    const target: PressTarget = { kind: 'item', itemId: item.id, nodeId: selectionNodeId };
    if (!nativeEvent) {
      pressWithoutEvent(target, pointer, shiftKey);
      return;
    }
    lastHandledItemPointerEventRef.current = {
      nativeEvent,
      timeStamp: nativeEvent.timeStamp,
      clientX: nativeEvent.clientX,
      clientY: nativeEvent.clientY,
      button: nativeEvent.button,
    };
    dispatch({
      type: 'press',
      target,
      at: sampleAtCanvas(pointer),
      button: nativeEvent.button,
      mods: { ...modifiersOf(nativeEvent, isMacPlatform()), shift: shiftKey },
      native: true,
      newItemId: crypto.randomUUID(),
      serial: pressSerialRef.current,
    });
  }, [dispatch, pressWithoutEvent, sampleAtCanvas]);

  /** An item's double-click, which the scene pairs (until 4.5): a drill, or crop mode on an image. */
  const handleItemDoubleClick = useCallback((item: CanvasItem) => {
    dispatch({ type: 'item-double-press', itemId: item.id });
  }, [dispatch]);

  /** A press on the stage: step decides it (gesturePress.ts). */
  const handleStageMouseDown = useCallback((event: StagePointerEvent) => {
    const nativeEvent = event.nativeEvent as MouseEvent;
    const handled = lastHandledItemPointerEventRef.current;
    // The stage hearing an item's press again, outside crop mode, is a press
    // on nothing it names: it only ends the item press a double-click would
    // pair with (the timestamp dedupe, until 4.5).
    const duplicate =
      handled !== null &&
      !readMachine().crop &&
      (handled.nativeEvent === nativeEvent ||
        (handled.timeStamp === nativeEvent.timeStamp &&
          handled.clientX === nativeEvent.clientX &&
          handled.clientY === nativeEvent.clientY &&
          handled.button === nativeEvent.button));
    const at = sampleFromStageEvent(event);
    // Only in tests: every press in the app comes through normalizePixiEvent,
    // which always gives a viewport pointer, so it always has a sample.
    if (at) {
      dispatch({
        type: 'press',
        target: { kind: 'canvas', surface: event.isCanvasSurface && !duplicate },
        at,
        button: nativeEvent.button,
        mods: modifiersOf(nativeEvent, isMacPlatform()),
        native: true,
        newItemId: crypto.randomUUID(),
        serial: pressSerialRef.current,
      });
    }
    // The item press's native event goes with the state's record of it.
    if (readMachine().lastItemPress === null) {
      lastHandledItemPointerEventRef.current = null;
    }
  }, [dispatch, readMachine, sampleFromStageEvent]);

  const handleStageMouseUp = useCallback((event: StagePointerEvent) => {
    // A crop drag ends at the window's release, at its whole-pixel point.
    if (isCropDrag(readMachine().gesture)) {
      return;
    }
    const nativeEvent = event.nativeEvent as MouseEvent;
    dispatch({ type: 'release', at: sampleFromStageEvent(event), mods: modifiersOf(nativeEvent, isMacPlatform()) });
  }, [dispatch, readMachine, sampleFromStageEvent]);

  const handleStagePointerMove = useCallback(
    (event: StagePointerEvent) => {
      const nativeEvent = event.nativeEvent as MouseEvent;
      // A move with no button held during a gesture: its release was lost.
      if (nativeEvent.buttons === 0 && cancelLostGesture()) {
        return;
      }
      // A crop drag moves with the window's moves only.
      if (isCropDrag(readMachine().gesture)) {
        return;
      }
      const sample = sampleFromStageEvent(event);
      if (sample) {
        dispatch({ type: 'move', at: sample, buttons: nativeEvent.buttons, mods: modifiersOf(nativeEvent, isMacPlatform()) });
      }
    },
    [cancelLostGesture, dispatch, readMachine, sampleFromStageEvent],
  );

  return {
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
