/**
 * The document the stage has drawn (B45). The scene runs a React renderer of
 * its own (`@pixi/react`), which commits a change made from a keydown, a copy
 * or a paste in a later task than the change itself: an export started at
 * once waits for the scene to have drawn the document first (`stageHandle`).
 */
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';

import { fontRegistryVersion, subscribeToFonts } from '../../fonts/fontRegistry';
import { fontOutlinesVersion, subscribeToFontOutlines } from '../../text/fontOutlines';

/** How long an export waits for the scene to draw the document: as long as it waits for an image to load. */
export const DOCUMENT_DRAWN_WAIT_MS = 10_000;

/** What the scene drew, with the versions of the font registry and of the contours read that it drew with (B47). */
let drawn: { document: object; fonts: number; outlines: number } | null = null;
const waiting = new Set<() => void>();

/** The scene has drawn `document` and run its effects, which start the loads an export waits for. */
export function noteDrawnDocument(document: object, fonts = fontRegistryVersion(), outlines = fontOutlinesVersion()): void {
  drawn = { document, fonts, outlines };
  for (const check of [...waiting]) check();
}

/**
 * For the scene's last element (`DocumentDrawnNote`): what the scene holds as
 * of its last commit. Each commit forgets what was noted (undo and redo put
 * the very same document back, so one drawn earlier is not the one now), and
 * notes `document` once the commit's passive effects have run, whether or not
 * it changed; the scene gone, nothing is noted. It follows every font
 * registration and every contour read itself (B47), whether or not anything
 * drawn uses them, so an export never waits for a commit that will not come.
 */
export function useNoteDrawnDocument(document: object): void {
  const fonts = useSyncExternalStore(subscribeToFonts, fontRegistryVersion);
  const outlines = useSyncExternalStore(subscribeToFontOutlines, fontOutlinesVersion);
  useLayoutEffect(() => {
    drawn = null;
  });
  useEffect(() => {
    noteDrawnDocument(document, fonts, outlines);
    return () => {
      drawn = null;
    };
  });
}

/**
 * Resolves true once the scene has drawn `document`, or the one `current`
 * returns by then (a later change came in), with the fonts registered and the
 * contours read by then (B47), and false at the deadline.
 */
export function whenDocumentDrawn(document: object, current: () => object, timeoutMs = DOCUMENT_DRAWN_WAIT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (done: boolean) => {
      clearTimeout(deadline);
      waiting.delete(check);
      resolve(done);
    };
    const check = () => {
      if (
        drawn !== null &&
        (drawn.document === document || drawn.document === current()) &&
        drawn.fonts >= fontRegistryVersion() &&
        drawn.outlines >= fontOutlinesVersion()
      ) {
        finish(true);
      }
    };
    const deadline = setTimeout(() => finish(false), timeoutMs);
    waiting.add(check);
    check();
  });
}
