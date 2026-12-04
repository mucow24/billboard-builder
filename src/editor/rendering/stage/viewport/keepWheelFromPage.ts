import type { ApplicationRef } from '@pixi/react';
import { useEffect, type RefObject } from 'react';

/**
 * The options the canvas's own wheel listener is added with. It must not be
 * passive: a passive listener cannot cancel the event, and the browser logs
 * an error when one tries. Pixi's EventSystem adds its wheel listener as
 * passive, so the stage's wheel handler, which it calls, cannot cancel it.
 */
const wheelListenerOptions: AddEventListenerOptions = { passive: false };

/**
 * Keep every wheel event over `canvas` from the page: the canvas zooms on a
 * vertical wheel, and without this a Ctrl+wheel or a trackpad pinch would
 * zoom the whole page too, and a wheel or swipe would scroll it or go back.
 * Returns a function that removes the listener.
 */
function keepWheelFromPage(canvas: EventTarget): () => void {
  const cancel = (event: Event) => event.preventDefault();
  canvas.addEventListener('wheel', cancel, wheelListenerOptions);
  return () => canvas.removeEventListener('wheel', cancel, wheelListenerOptions);
}

/**
 * Keep the wheel over the application's canvas from the page, from the time
 * the application has initialised (`ready`) and made its canvas.
 */
export function useWheelKeptFromPage(appRef: RefObject<ApplicationRef | null>, ready: boolean): void {
  useEffect(() => {
    const canvas = appRef.current?.getCanvas();
    return canvas ? keepWheelFromPage(canvas) : undefined;
  }, [appRef, ready]);
}
