import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef } from 'react';

import type { StageHandle } from './stageTypes';
import type { Point } from '../../geometry/transform2d';
import { useGestureMachine, type MachineInputs } from './gestureMachine';
import type { GestureContext, GestureEffect, GestureEvent, GestureState, PressTarget } from './gestureTypes';
import { modifiersOf } from './modifiers';
import type { PolygonVertexSelection } from '../../core/editorState';
import { isEditableTarget } from '../../input/domUtils';
import { escapeStackOpen } from '../../input/escapeStackOpen';
import { isMacPlatform } from '../../input/platform';
import { useInteractionDerivedState } from './useInteractionDerivedState';
import { deriveStageView, type StageView } from './stageView';
import {
  buttonBit,
  eventsOfLostRelease,
  eventsOfPointerMove,
  eventsOfPointerUp,
  followsPointer,
  listensAt,
  placeOnCanvas,
  rightPressedDuringGesture,
  sampleAt,
  type PressingPointer,
  type WindowPointer,
} from './windowPointer';
import type { CanvasTool, ProjectDocument } from '../../document/documentTypes';

export interface CanvasInteractionParams {
  tool: CanvasTool;
  document: ProjectDocument;
  /** The document library's id of `document`: a switch to another drops the gesture. */
  documentId: string;
  selectedNodeIds: string[];
  /** The polygon vertex selected, which Escape during a gesture puts back. */
  vertexSelection: PolygonVertexSelection | null;
  /** Space is held: a press pans unless a session is under way. */
  spaceHeld: boolean;
  /** Alt is held, from the keys: the Zoom tool's cursor. */
  altHeld: boolean;
  /** The viewport as drawn: its zoom, its pan and its size, which a zoom box stays inside. */
  viewport: GestureContext['viewport'];
  /** The pan as set, a wheel's included, before the render that draws it: where a pan starts. */
  readPan: () => Point;
  stageRef: React.RefObject<StageHandle | null>;
  /** Runs a gesture effect, in the effects' order, after the state is stored. */
  run: (effect: GestureEffect) => void;
}

export interface CanvasInteraction {
  /** The machine's state as this render draws it. */
  state: GestureState;
  view: StageView;
  /** A press the scene reports (ScenePress). */
  press: (target: PressTarget, nativeEvent: MouseEvent, viewportPoint: Point) => void;
}

/** The keys whose keydown or keyup changes a gesture's modifiers (modifiersOf reads their flags). */
const MODIFIER_KEYS = new Set(['Shift', 'Alt', 'Control', 'Meta']);

/** What the hook reads of a window pointer event. */
const pointerOf = (event: PointerEvent): WindowPointer => ({
  clientX: event.clientX,
  clientY: event.clientY,
  buttons: event.buttons,
  pointerId: event.pointerId,
  isPrimary: event.isPrimary,
  mods: modifiersOf(event, isMacPlatform()),
});

/**
 * The canvas's gestures: the gesture machine (gesture.ts) fed by the scene's
 * presses and the window's pointer events, and the stage's view of it.
 */
export function useCanvasInteraction({
  tool,
  document,
  documentId,
  selectedNodeIds,
  vertexSelection,
  spaceHeld,
  altHeld,
  viewport,
  readPan,
  stageRef,
  run,
}: CanvasInteractionParams): CanvasInteraction {
  // What step reads of the editor and where its effects go, as of the last
  // render: a layout effect keeps them current, so a press right after a
  // selection change sees it.
  const inputsRef = useRef<MachineInputs | null>(null);
  // The page's presses so far (press.serial); the buttons the last pointer
  // event held and the bit of the button that pressed: a move that lets that
  // one go is the gesture's release (B9); and whether a right button pressed
  // during the gesture still owes its context menu; whether the release
  // that just ended a gesture still owes the browser's click; and whether a
  // gesture Escape cancelled still owes the swallow of its release's click.
  const pointerRef = useRef({
    serial: 0,
    buttons: 0,
    own: { bit: 1, pointer: null as PressingPointer },
    holdMenu: false,
    swallowClick: false,
    cancelled: false,
  });

  // The two memos: the scene keeps its identity while the document and the
  // selection do, and the view while the scene and the machine's state do.
  const scene = useInteractionDerivedState(document, selectedNodeIds);
  const { zoom, pan, size } = viewport;
  useLayoutEffect(() => {
    inputsRef.current = {
      ctx: { tool, document, documentId, selectedNodeIds, vertexSelection, scene, viewport: { zoom, pan, size }, spaceHeld, altHeld },
      run,
    };
  });

  const { state, read, dispatch } = useGestureMachine(inputsRef, documentId);
  const view = useMemo(() => deriveStageView(scene, state), [scene, state]);

  // The editor changed under the machine: the tool, the document (or a
  // switch to another), the selection or the viewport. Rules in
  // gestureContext.ts; nothing is stored when none of them runs.
  useLayoutEffect(() => {
    dispatch({ type: 'context-changed' });
  }, [dispatch, tool, document, documentId, selectedNodeIds, zoom, pan.x, pan.y]);

  /**
   * A press the scene reports: step decides it (gesturePress.ts), with the
   * native event's button, keys and time, at the viewport point Pixi gave.
   * The handles are drawn by the Pixi scene, which commits after the DOM tree
   * (see useLatestCallbacks): step reads every target by id, as it is now.
   *
   * The time is the event's own, when the input was made, on the clock of
   * every pointer event the hook hears; never the clock at this moment. A
   * page busy with a double-click's first press gets to the second one late
   * (B74 in docs/reviews/bug-followups.md).
   */
  const press = useCallback((target: PressTarget, nativeEvent: MouseEvent, viewportPoint: Point) => {
    const ctx = inputsRef.current?.ctx;
    if (!ctx) return;
    const before = read().gesture;
    dispatch({
      type: 'press',
      target,
      at: sampleAt(viewportPoint, ctx.viewport, nativeEvent.timeStamp),
      button: nativeEvent.button,
      mods: modifiersOf(nativeEvent, isMacPlatform()),
      newItemId: crypto.randomUUID(),
      serial: pointerRef.current.serial,
      // A pan starts from the pan as set, which a wheel in the same frame has
      // changed before the render that draws it (as main's viewport hook did).
      pan: readPan(),
    });
    // The pressing pointer (D-P), Pixi handing the pointerdown itself, and
    // its buttons: only a press that is the gesture's, so a second pointer's
    // press step ignores during a drag does not take the drag over.
    if (before.kind === 'idle' || read().gesture !== before) {
      const pressing = 'pointerId' in nativeEvent && typeof nativeEvent.pointerId === 'number' ? nativeEvent.pointerId : null;
      pointerRef.current.buttons = nativeEvent.buttons;
      pointerRef.current.own = { bit: buttonBit(nativeEvent.button), pointer: pressing };
    }
    // A pan keeps the browser's own middle-button scrolling away.
    if (read().gesture.kind === 'pan') {
      nativeEvent.preventDefault();
    }
  }, [dispatch, read, readPan]);

  /** Where a window pointer event lands on the canvas as it is at this moment, at the event's own time (see press). */
  const place = (event: PointerEvent) => {
    const rect = stageRef.current?.getCanvasElement()?.getBoundingClientRect() ?? null;
    return placeOnCanvas(rect, inputsRef.current?.ctx.viewport ?? viewport, event.timeStamp);
  };
  // The release that ends a gesture activates no control (B37): the click
  // the browser derives from it comes in the same task, so the swallow lasts
  // until the next task or the next press.
  const swallowClick = () => {
    pointerRef.current.swallowClick = true;
    setTimeout(() => {
      pointerRef.current.swallowClick = false;
    }, 0);
  };
  const dispatchAll = (events: GestureEvent[]) => {
    // A release with no gesture under way (a double-click's first press
    // kept) ends nothing, unless Escape cancelled the gesture it ends.
    const ends = read().gesture.kind !== 'idle' && events.some((event) => event.type === 'release');
    events.forEach((event) => dispatch(event));
    if (ends) swallowClick();
  };
  /** The release of a gesture Escape cancelled: its click is swallowed as if it had ended it (B37). */
  const releaseOfCancelled = (event: PointerEvent) => {
    const { own } = pointerRef.current;
    if (!pointerRef.current.cancelled || (own.pointer !== null && event.pointerId !== own.pointer) || (event.buttons & own.bit) !== 0) {
      return;
    }
    pointerRef.current.cancelled = false;
    swallowClick();
  };

  const handlePointerMove = useEffectEvent((event: PointerEvent) => {
    const held = pointerRef.current.buttons;
    pointerRef.current.buttons = event.buttons;
    releaseOfCancelled(event);
    const machine = read();
    if (!listensAt(machine, event.timeStamp)) return;
    const pointer = pointerOf(event);
    if (rightPressedDuringGesture(machine, held, pointer)) pointerRef.current.holdMenu = true;
    const events = eventsOfPointerMove(machine, held, pointerRef.current.own, pointer, place(event));
    if (machine.gesture.kind === 'pan' && events[0]?.type === 'move') {
      event.preventDefault();
    }
    dispatchAll(events);
  });

  const handlePointerUp = useEffectEvent((event: PointerEvent) => {
    pointerRef.current.buttons = event.buttons;
    releaseOfCancelled(event);
    const machine = read();
    if (!listensAt(machine, event.timeStamp)) return;
    dispatchAll(eventsOfPointerUp(machine, pointerRef.current.own.pointer, pointerOf(event), place(event)));
  });

  // A gesture whose release never arrives (released outside the window,
  // focus taken by Alt+Tab, a pointercancel) is dropped as if it had not
  // started: nothing is committed (gestureContext.ts's dropGesture).
  const handleLostRelease = useEffectEvent((event: Event) => {
    const machine = read();
    // Another pointer's pointercancel is not the gesture's (D-P).
    const pressing = pointerRef.current.own.pointer;
    const otherPointer = event instanceof PointerEvent && pressing !== null && event.pointerId !== pressing;
    if (followsPointer(machine) && !otherPointer) dispatchAll(eventsOfLostRelease(machine));
  });

  // B9: the context menu of a right button pressed during a gesture is held
  // back on the canvas, whenever the browser opens it (at the press, or at the
  // release, as on Windows).
  const handleContextMenu = useEffectEvent((event: MouseEvent) => {
    if (pointerRef.current.holdMenu && event.target === stageRef.current?.getCanvasElement()) {
      event.preventDefault();
    }
    pointerRef.current.holdMenu = false;
  });

  // That click is stopped before anything hears it, except on the canvas,
  // which has no click of its own to activate.
  const handleClick = useEffectEvent((event: MouseEvent) => {
    if (pointerRef.current.swallowClick && event.target !== stageRef.current?.getCanvasElement()) {
      event.preventDefault();
      event.stopPropagation();
    }
    pointerRef.current.swallowClick = false;
  });

  // Modifiers take effect at once: a modifier key's keydown or keyup during a
  // gesture steps it again at its last point, with the keys read from the
  // key event's own flags (as every pointer event's are), never from a record
  // of keys kept here: a keyup that never arrives (focus lost, or Cmd on
  // macOS) is put right by the next move, which carries its own keys.
  const handleModifierKey = (event: KeyboardEvent) => {
    if (read().gesture.kind === 'idle') return;
    dispatch({ type: 'keys', mods: modifiersOf(event, isMacPlatform()) });
  };
  const handleKeyUp = useEffectEvent((event: KeyboardEvent) => {
    if (MODIFIER_KEYS.has(event.key)) handleModifierKey(event);
  });

  // Escape: a running gesture's, which it cancels, whatever has the focus or
  // is open: this listener is the document's first in the capture phase
  // (added at mount, before any popover's), and nothing after it hears the
  // key. With nothing running, crop mode's: step decides whether it is crop's
  // (consumed); a text field keeps its own Escape, and an open popover, menu
  // or dialog takes it first, whichever listener runs first: the stack was
  // not empty when the key went down (the flag changes only after the render
  // that closes a popover), or its handler has already taken the event.
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (MODIFIER_KEYS.has(event.key)) {
      // A key held down repeats its keydown: the keys have not changed.
      if (!event.repeat) handleModifierKey(event);
      return;
    }
    if (event.key !== 'Escape') {
      return;
    }
    const running = read().gesture.kind !== 'idle';
    const heldElsewhere = event.defaultPrevented || escapeStackOpen();
    if (dispatch({ type: 'key', key: 'Escape', inEditableField: isEditableTarget(event.target), heldElsewhere })) {
      event.preventDefault();
      event.stopPropagation();
      // The button that pressed is still down: its release owes the swallow.
      if (running && read().gesture.kind === 'idle') pointerRef.current.cancelled = true;
    }
  });

  // The one event source: every listener for the hook's life, added once, so
  // Escape is heard in the task that entered crop mode. The pointer
  // listeners are bubble-phase (nothing in src stops a pointermove, pointerup
  // or pointercancel before the window). The move and up listeners return
  // before measuring the canvas while no gesture is under way and no kept
  // press can still pair (listensAt).
  useEffect(() => {
    // Every press on the page is numbered in the capture phase, before Pixi
    // or anything else hears it: a press anywhere between two on an item, on
    // the canvas or off it, breaks their double-click (press.serial).
    const countPress = () => {
      pointerRef.current.serial += 1;
      pointerRef.current.holdMenu = false;
      pointerRef.current.swallowClick = false;
      pointerRef.current.cancelled = false;
    };
    const onPointerMove = (event: PointerEvent) => handlePointerMove(event);
    const onPointerUp = (event: PointerEvent) => handlePointerUp(event);
    const onLostRelease = (event: Event) => handleLostRelease(event);
    const onKeyDown = (event: KeyboardEvent) => handleKeyDown(event);
    const onKeyUp = (event: KeyboardEvent) => handleKeyUp(event);
    const onContextMenu = (event: MouseEvent) => handleContextMenu(event);
    const onClick = (event: MouseEvent) => handleClick(event);
    window.addEventListener('pointerdown', countPress, true);
    // Capture phase: the click must stop before the control's own listener.
    window.addEventListener('click', onClick, true);
    window.addEventListener('auxclick', onClick, true);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onLostRelease);
    window.addEventListener('blur', onLostRelease);
    window.addEventListener('contextmenu', onContextMenu);
    window.document.addEventListener('keydown', onKeyDown, true);
    window.document.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('pointerdown', countPress, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('auxclick', onClick, true);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onLostRelease);
      window.removeEventListener('blur', onLostRelease);
      window.removeEventListener('contextmenu', onContextMenu);
      window.document.removeEventListener('keydown', onKeyDown, true);
      window.document.removeEventListener('keyup', onKeyUp, true);
    };
    // Not the effect-event handlers: they are not dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- this version of the rule does not know useEffectEvent.
  }, []);

  return { state, view, press };
}
