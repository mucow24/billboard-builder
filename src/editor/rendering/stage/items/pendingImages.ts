/**
 * The images the canvas is still loading. Until one settles, its item draws a
 * placeholder box instead of the picture, so an export (Export > PNG, the
 * library preview) waits for the set to empty before it reads the canvas, as
 * it waits for font outlines.
 *
 * A load is settled when the image has loaded, when it has failed, and when
 * whoever started it stops waiting for it (its item went away or changed its
 * source): an export never waits on a load nobody will report.
 */

const pending = new Set<Promise<void>>();

/**
 * Record that an image has started loading. Call the returned function when it
 * has loaded or failed, or is no longer wanted; calling it again does nothing.
 */
export function beginImageLoad(): () => void {
  let settle!: () => void;
  const load = new Promise<void>((resolve) => {
    settle = resolve;
  });
  pending.add(load);
  return () => {
    pending.delete(load);
    settle();
  };
}

/**
 * Resolves once no image is loading, with whether any was: an export waits for
 * the canvas to take the settled images in only when there were some.
 */
export async function imagesSettled(): Promise<boolean> {
  const waited = pending.size > 0;
  while (pending.size > 0) await Promise.all([...pending]);
  return waited;
}
