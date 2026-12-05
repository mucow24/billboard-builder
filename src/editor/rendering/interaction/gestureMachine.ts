import { useCallback, useEffect, useRef, useState } from 'react';

import { IDLE_STATE, step } from './gesture';
import { isSession, type GestureContext, type GestureEffect, type GestureEvent, type GestureState } from './gestureTypes';

/** What a step reads and where its effects go, as of the last render. */
export interface MachineInputs {
  ctx: GestureContext;
  run: (effect: GestureEffect) => void;
}

/** The gesture machine as the hook sees it: the state the last render drew, the state now, and dispatch. */
export interface GestureMachine {
  state: GestureState;
  read: () => GestureState;
  /** Steps the machine; true when step consumed the event. */
  dispatch: (event: GestureEvent) => boolean;
}

/**
 * The gesture machine's store. Only dispatch writes its state: the state and
 * its setter stay in here, out of reach of the hook's other code
 * (useCanvasInteraction.dispatch.test.tsx checks it), and in development
 * every step checks that it is handed the state step last returned. Not
 * reentrant: an event raised while effects run is queued and stepped after
 * them. Each step's effects go to `run`, also when the state did not change
 * (a pan's move changes only the viewport). The machine starts idle in the
 * document it is handed, which context-changed follows.
 */
export function useGestureMachine(inputsRef: React.RefObject<MachineInputs | null>, documentId: string): GestureMachine {
  const [initialState] = useState<GestureState>(() => ({ ...IDLE_STATE, documentId }));
  const machineStateRef = useRef<GestureState>(initialState);
  const lastReturnedRef = useRef<GestureState>(initialState);
  const machineRafRef = useRef<number | null>(null);
  const [drawnState, setMachineState] = useState<GestureState>(initialState);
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
    if (!inputsRef.current) return false;
    if (dispatchingRef.current) {
      queuedEventsRef.current.push(event);
      return false;
    }
    let consumed = false;
    dispatchingRef.current = true;
    try {
      let current: GestureEvent | undefined = event;
      while (current) {
        const inputs: MachineInputs | null = inputsRef.current;
        if (!inputs) break;
        const previous = machineStateRef.current;
        if (import.meta.env.DEV && previous !== lastReturnedRef.current) {
          throw new Error('The gesture machine was written outside dispatch: step must see the state it last returned.');
        }
        const result = step(previous, current, inputs.ctx);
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
        }
        for (const effect of result.effects) inputs.run(effect);
        current = queuedEventsRef.current.shift();
      }
    } finally {
      dispatchingRef.current = false;
    }
    return consumed;
  }, [inputsRef, store]);

  const read = useCallback(() => machineStateRef.current, []);
  return { state: drawnState, read, dispatch };
}
