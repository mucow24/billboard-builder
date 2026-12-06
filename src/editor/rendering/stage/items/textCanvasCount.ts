/**
 * A seam left in production for the tests' sake, and nothing more: the stage
 * tells it of each 2D canvas it makes of its own for text (the shadow of
 * tagged text, `richTextShadow`; the outline of faked bold,
 * `vectorOutlineImage`), which Pixi's canvas pool does not lend and so no probe
 * can see. Only the e2e harness listens, while its renderer stats follow a
 * memory peak (`testHarness/rendererStats.ts`); in a production build nothing
 * does, and a call does nothing. Keep it to this counter.
 */

type TextCanvas = { width: number; height: number };

const listeners = new Set<(canvas: TextCanvas) => void>();

/** Tells whoever follows them that the stage made `canvas` for text. */
export function registerTextCanvas(canvas: TextCanvas): void {
  for (const listener of listeners) listener(canvas);
}

/** Hears of each canvas made for text from now on, until the returned function is called. */
export function followTextCanvases(listener: (canvas: TextCanvas) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
