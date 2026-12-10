/**
 * Frees the textures text gave back to Pixi's pools when it was drawn again
 * at another resolution: a settled zoom, or another device pixel ratio (B91).
 *
 * The screen draws a text at max(1, zoom) x the device pixel ratio. At each
 * settled zoom every text is drawn again, and Pixi's text gives the picture it
 * drew at the zoom before back to its pools, which keep it, at its size, for
 * good: 50 texts held 262 MB at 92% after a visit to 394%, where 17.5 MB is
 * needed. An export already frees what it adds (`exportTextRedraw`); this
 * does the same once the text is drawn for a new resolution.
 */
import { useLayoutEffect, type RefObject } from 'react';
import type { ApplicationRef } from '@pixi/react';
import { UPDATE_PRIORITY, type Application } from 'pixi.js';

import { stageFramesOf } from './drawOnChange';
import { textsDrawnAsAsked, whenTextsDrawn } from './items/exportTextResolution';
import { freeIdleInPools } from './pooledTextures';

/**
 * Calls `then` after the first frame the stage draws past `drawnBefore` frames
 * (by default, from now on), through `app`'s ticker (after the frame's own
 * tick: `UPDATE_PRIORITY.UTILITY` comes after `drawOnChange`'s). Returns a
 * function that cancels the wait.
 */
function afterFrameSince(app: Application, then: () => void, drawnBefore?: number): () => void {
  const frames = stageFramesOf(app);
  if (!frames) return () => {};
  const since = drawnBefore ?? frames.drawn;
  const tick = () => {
    if (frames.drawn === since) return;
    app.ticker.remove(tick);
    then();
  };
  app.ticker.add(tick, undefined, UPDATE_PRIORITY.UTILITY);
  return () => app.ticker.remove(tick);
}

/**
 * Once every text is drawn for `resolutionKey` (`whenTextsDrawn`) and the
 * stage has drawn a frame of it, frees all that Pixi's pools hold idle
 * (`freeIdleInPools`): Pixi's text gives its old picture back as the frame
 * draws it at the new resolution, so after that frame the pools hold it, with
 * whatever text edited since left there too.
 *
 * It looks in a layout effect, in the commit that drew the text, and counts
 * frames from there (B105). A passive effect runs later, and on a busy
 * machine the frame that shows the text can come first: a wait for the frame
 * after it then waited for good, since the stage draws only on a change. Text
 * drawn in a later commit is waited for; the wait ends in a microtask after
 * that commit's layout effects, before any frame. Text not drawn in time
 * (`TEXT_REDRAW_DEADLINE_MS`) is waited for again.
 *
 * Nothing is freed while an export holds the text at its own resolution: an
 * export stops the ticker, so no frame is drawn, and frees what it added
 * itself before it starts the ticker again.
 */
export function useTextTexturesFreedAfterRedraw(
  appRef: RefObject<ApplicationRef | null>,
  rendererReady: boolean,
  resolutionKey: string,
): void {
  useLayoutEffect(() => {
    const app = appRef.current?.getApplication();
    if (!rendererReady || !app) return undefined;
    let cancelWait = () => {};
    let cancelled = false;
    if (textsDrawnAsAsked()) {
      cancelWait = afterFrameSince(app, freeIdleInPools, stageFramesOf(app)?.drawn);
    } else {
      const waitForText = (): void => {
        whenTextsDrawn().then(
          () => {
            if (!cancelled) cancelWait = afterFrameSince(app, freeIdleInPools);
          },
          () => {
            if (!cancelled) waitForText();
          },
        );
      };
      waitForText();
    }
    return () => {
      cancelled = true;
      cancelWait();
    };
  }, [appRef, rendererReady, resolutionKey]);
}
