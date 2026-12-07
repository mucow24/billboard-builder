/**
 * B92: a WebGL context that comes back has lost every texture on the GPU, and
 * Pixi uploads each again from what it was made from. Pixi's text gives its
 * canvas back to Pixi's pool as soon as its texture is uploaded (another text
 * may draw into it next, and B91 frees what is idle there), so a text has
 * nothing left to upload from: every text was gone until it was edited.
 *
 * The count of the times the stage's context came back is the key of the
 * item layer (`PixiCanvasScene`): each time, the items are made again, and
 * every text is drawn anew into a canvas of its own.
 */
import { useEffect, useState, type RefObject } from 'react';
import type { ApplicationRef } from '@pixi/react';

/** How many times the stage's WebGL context has come back since the stage was made. */
export function useContextRestores(appRef: RefObject<ApplicationRef | null>, rendererReady: boolean): number {
  const [restores, setRestores] = useState(0);
  useEffect(() => {
    const canvas = rendererReady ? appRef.current?.getCanvas() : null;
    if (!canvas) return undefined;
    const restored = () => setRestores((count) => count + 1);
    canvas.addEventListener('webglcontextrestored', restored);
    return () => canvas.removeEventListener('webglcontextrestored', restored);
  }, [appRef, rendererReady]);
  return restores;
}
