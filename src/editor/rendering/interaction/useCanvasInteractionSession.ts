import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { StageHandle } from './stageTypes';
import { type Point } from '../../geometry/transform2d';
import { buildRenderedRenderables } from './interactionSession';
import { guidesOf, IDLE_STATE, NO_GUIDES, step } from './gesture';
import { selectionFramesOf } from './gestureDrags';
import { boxFromCorners } from './gestureViewport';
import {
  isCropDrag,
  isSession,
  type Gesture,
  type GestureContext,
  type GestureEffect,
  type GestureEvent,
  type GestureState,
  type PointerSample,
  type PressTarget,
  type ViewportBox,
} from './gestureTypes';
import { modifiersOf } from './modifiers';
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
  // TRANSITIONAL until 4.5's step 6 (the hook's API, one `run`): what pan and
  // the zoom box read of the viewport, and the callbacks their effects call.
  /** Space is held (a press pans unless a session is under way). */
  spaceHeld?: boolean;
  /** Alt is held, from the keys (the Zoom tool's cursor). */
  altHeld?: boolean;
  /** The viewport's size, which a zoom box stays inside. */
  viewportSize?: { width: number; height: number };
  onSetPan?: (pan: Point) => void;
  onZoomStep?: (around: Point, zoomOut: boolean) => void;
  onZoomToBox?: (box: ViewportBox) => void;
}

const NO_SIZE = { width: 0, height: 0 };

/** Pan and the zoom box: any pointer's events reach them, and only the last button's release ends them. */
const isViewportGesture = (gesture: Gesture) => gesture.kind === 'pan' || gesture.kind === 'zoom-box';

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
 * stepped after them. `report` gets each new state, to show its guides (null
 * when the state did not change: a pan's move changes only the viewport), and
 * its effects, to run them.
 */
function useGestureMachine(
  ctxRef: React.RefObject<GestureContext | null>,
  report: (state: GestureState | null, effects: readonly GestureEffect[]) => void,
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
        } else if (result.effects.length > 0) {
          report(null, result.effects);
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
  spaceHeld = false,
  altHeld = false,
  viewportSize = NO_SIZE,
  onSetPan,
  onZoomStep,
  onZoomToBox,
}: UseCanvasInteractionSessionParams) {
  const guidesRef = useRef<GuideLine[]>(NO_GUIDES);
  const guidesRafRef = useRef<number | null>(null);
  const pressSerialRef = useRef(0);
  // The buttons the last pointer event held: a move that lets one of them go
  // is a button's release (the chord).
  const lastButtonsRef = useRef(0);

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
  const callbacksRef = useRef({ onSelectNode, onSelectNodes, onToggleSelectNode, onSelectPolygonVertex, onUpdateItem, onUpdateItems, onAddItem, onSetActiveTool, onSetPan, onZoomStep, onZoomToBox, updateGuides });
  useLayoutEffect(() => {
    ctxRef.current = {
      tool: activeTool,
      document,
      selectedNodeIds,
      scene,
      viewport: { zoom: viewport.zoom, pan: { x: viewport.panX, y: viewport.panY }, size: viewportSize },
      spaceHeld,
      altHeld,
    };
    callbacksRef.current = { onSelectNode, onSelectNodes, onToggleSelectNode, onSelectPolygonVertex, onUpdateItem, onUpdateItems, onAddItem, onSetActiveTool, onSetPan, onZoomStep, onZoomToBox, updateGuides };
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
      case 'set-pan':
        callbacks.onSetPan?.(effect.pan);
        return;
      case 'zoom-step':
        callbacks.onZoomStep?.(effect.around, effect.zoomOut);
        return;
      case 'zoom-to-box':
        callbacks.onZoomToBox?.(effect.box);
        return;
    }
  }, []);

  // A new state's guides go out before its effects run, as they always have.
  const report = useCallback((state: GestureState | null, effects: readonly GestureEffect[]) => {
    if (state) callbacksRef.current.updateGuides(guidesOf(state));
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

  /**
   * A pointer event's sample, or null without a canvas element to place it
   * on. Whole pixels where today's sources gave them, as Chromium floors a
   * mouse event's coordinates: a crop drag's every point, and a session's or
   * a pending press's off the canvas (the window's mouse events carried
   * those); on the canvas, and for pan and the zoom box, the pointer's own.
   */
  const sampleOfPointer = useCallback((clientX: number, clientY: number, gesture: Gesture): PointerSample | null => {
    const bounds = stageRef.current?.getCanvasElement()?.getBoundingClientRect();
    if (!bounds) {
      return null;
    }
    const onCanvas = clientX >= bounds.left && clientX <= bounds.right && clientY >= bounds.top && clientY <= bounds.bottom;
    const exact = !isCropDrag(gesture) && (onCanvas || isViewportGesture(gesture));
    const x = exact ? clientX : Math.floor(clientX);
    const y = exact ? clientY : Math.floor(clientY);
    return sampleAtViewport({ x: x - bounds.left, y: y - bounds.top });
  }, [sampleAtViewport, stageRef]);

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
   * A press the scene reports (ScenePress): step decides it (gesturePress.ts),
   * with the native event's button and keys, at the viewport point Pixi gave.
   * The handles are drawn by the Pixi scene, which commits after the DOM tree
   * (see useLatestCallbacks): step reads every target by id, as it is now.
   */
  const press = useCallback((target: PressTarget, nativeEvent: MouseEvent, viewportPoint: Point) => {
    const event: Extract<GestureEvent, { type: 'press' }> = {
      type: 'press',
      target,
      at: sampleAtViewport(viewportPoint),
      button: nativeEvent.button,
      mods: modifiersOf(nativeEvent, isMacPlatform()),
      newItemId: crypto.randomUUID(),
      serial: pressSerialRef.current,
    };
    lastButtonsRef.current = nativeEvent.buttons;
    dispatch(event);
    // A pan keeps the browser's own middle-button scrolling away.
    if (readMachine().gesture.kind === 'pan') {
      nativeEvent.preventDefault();
    }
  }, [dispatch, readMachine, sampleAtViewport]);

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

  // The one event source (4.5, 3b): the window's pointer events, in the
  // bubble phase (nothing in src stops a pointermove, pointerup or
  // pointercancel before the window), and its blur. Each returns at once
  // while no gesture is under way and no press a double-click may pair with
  // is kept: a held drag off the canvas drops that press.
  const followsPointer = useCallback(() => {
    const state = readMachine();
    return state.gesture.kind !== 'idle' || state.lastItemPress !== null;
  }, [readMachine]);

  const handlePointerMove = useEffectEvent((event: PointerEvent) => {
    const held = lastButtonsRef.current;
    lastButtonsRef.current = event.buttons;
    if (!followsPointer()) {
      return;
    }
    const { gesture } = readMachine();
    const viewportGesture = isViewportGesture(gesture);
    // Pan and the zoom box take any pointer's events, the rest the primary one's.
    if (!viewportGesture && !event.isPrimary) {
      return;
    }
    // A move with no button held during a gesture: its release was lost.
    if (event.buttons === 0 && cancelLostGesture()) {
      return;
    }
    // Chromium sends a disabled control (Reset crop, greyed out) the pointer
    // events but no mouse events. A crop drag moved, and a chord ended, only
    // with mouse events: over a disabled control neither happens, as today
    // (call 11's measurement, e2e/editor.chord-buttons.spec.ts).
    const overDisabledControl = event.target instanceof Element && event.target.matches(':disabled');
    if (overDisabledControl && isCropDrag(gesture)) {
      return;
    }
    if (gesture.kind === 'pan') {
      event.preventDefault();
    }
    const sample = sampleOfPointer(event.clientX, event.clientY, gesture);
    if (!sample) {
      return;
    }
    const mods = modifiersOf(event, isMacPlatform());
    dispatch({ type: 'move', at: sample, buttons: event.buttons, mods });
    // Today's chord: a button let go while another is still held ends the
    // nine sessions, a pending press and a crop drag, at whole pixels, as
    // the mouseup it stands for did. Pan and the zoom box run until the last
    // button is up (the pointerup).
    if (!viewportGesture && !overDisabledControl && (held & ~event.buttons) !== 0) {
      const floored = sampleOfPointer(Math.floor(event.clientX), Math.floor(event.clientY), gesture);
      if (floored) {
        dispatch({ type: 'release', at: floored, mods });
      }
    }
  });

  const handlePointerUp = useEffectEvent((event: PointerEvent) => {
    lastButtonsRef.current = event.buttons;
    if (!followsPointer()) {
      return;
    }
    const { gesture } = readMachine();
    if (!isViewportGesture(gesture) && !event.isPrimary) {
      return;
    }
    const sample = sampleOfPointer(event.clientX, event.clientY, gesture);
    if (!sample) {
      // Nowhere to place it: dropped, as a lost release is.
      cancelLostGesture();
      return;
    }
    dispatch({ type: 'release', at: sample, mods: modifiersOf(event, isMacPlatform()) });
  });

  const handleLostRelease = useEffectEvent(() => {
    if (followsPointer()) {
      cancelLostGesture();
    }
  });

  // Escape: crop mode's. step decides whether it is crop's (consumed); a text
  // field keeps its own Escape, and an open popover, menu or dialog takes it
  // first, whichever listener runs first: the stack was not empty when the
  // key went down (the flag changes only after the render that closes a
  // popover), or its handler has already taken the event.
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape') {
      return;
    }
    const heldElsewhere = event.defaultPrevented || escapeStackOpen();
    if (dispatch({ type: 'key', key: 'Escape', inEditableField: isEditableTarget(event.target), heldElsewhere })) {
      event.preventDefault();
      event.stopPropagation();
    }
  });

  // Every listener for the hook's life, added once, so Escape is heard in the
  // task that entered crop mode.
  useEffect(() => {
    // Every press on the page is numbered in the capture phase, before Pixi
    // or anything else hears it: a press anywhere between two on an item, on
    // the canvas or off it, breaks their double-click (press.serial).
    function countPress() {
      pressSerialRef.current += 1;
    }
    function onPointerMove(event: PointerEvent) {
      handlePointerMove(event);
    }
    function onPointerUp(event: PointerEvent) {
      handlePointerUp(event);
    }
    function onLostRelease() {
      handleLostRelease();
    }
    function onKeyDown(event: KeyboardEvent) {
      handleKeyDown(event);
    }
    window.addEventListener('pointerdown', countPress, true);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onLostRelease);
    window.addEventListener('blur', onLostRelease);
    window.document.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', countPress, true);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onLostRelease);
      window.removeEventListener('blur', onLostRelease);
      window.document.removeEventListener('keydown', onKeyDown, true);
    };
    // Not the effect-event handlers: they are not dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- this version of the rule does not know useEffectEvent.
  }, []);

  // From the press on blank canvas until release. Counting the pending press
  // matters: a marquee's first move can select items in a render where the
  // session itself has not landed yet, and the pending flag still holds there.
  const marqueeInProgress = machine.gesture.kind === 'pending-marquee' || session?.kind === 'marquee';
  const panning = machine.gesture.kind === 'pan';
  // The zoom box once the press has dragged past its minimum.
  const zoomBox = machine.gesture.kind === 'zoom-box' && machine.gesture.boxing
    ? boxFromCorners(machine.gesture.start, machine.gesture.current)
    : null;

  // The page shows the grabbing hand for the whole of a pan, over the panels too.
  useEffect(() => {
    if (!panning) {
      return;
    }
    window.document.body.style.cursor = 'grabbing';
    return () => {
      window.document.body.style.cursor = '';
    };
  }, [panning]);

  return {
    cropDrag,
    cropMode: crop,
    press,
    panning,
    zoomBox,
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
