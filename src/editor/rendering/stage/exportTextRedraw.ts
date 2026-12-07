/**
 * Export > PNG draws text at its own resolution (B3): the screen's own text is
 * drawn again at it for the export and put back afterwards, in place, with no
 * second set of text objects (Mike's choice, 12-05).
 */
import { RenderTexture, type Container, type Renderer, type Ticker } from 'pixi.js';

import { holdTextPictures, showTextLayers } from './items/combinedTextPicture';
import { leavingNoRenderGroup } from './leavingNoRenderGroup';
import { freeAddedToPools, idleInPools } from './pooledTextures';
import {
  TEXT_REDRAW_DEADLINE_MS,
  setExportTextResolution,
  textsDrawnAt,
  whenTextsDrawn,
} from './items/exportTextResolution';

/** The resolution an export at `pixelRatio` draws text at: never below 1, the screen's own rule. */
export const exportTextResolutionFor = (pixelRatio: number): number => Math.max(1, pixelRatio);

/** The last export to have its turn at `withTextDrawnAt`: settled once it has put its text back. */
let lastExport: Promise<unknown> = Promise.resolve();

/**
 * Runs `extract` with every text in `container` drawn at `resolution`, and
 * then draws it at the screen's resolution again, whether `extract` returned
 * or threw. Where every text already is drawn at it, runs `extract` alone.
 *
 * Waits for every text to be drawn for the export (`whenTextsDrawn`); one that
 * is not within `deadlineMs` fails the export with `TextRedrawTimeout`, whose
 * message the export's error says: a file made from text drawn for the screen
 * is exactly what the export must not write, and one with part of its text
 * missing is worse. Every text is put back first.
 *
 * Putting back: the screen's resolution again, the screen's text drawn once
 * at it (`renderer.render` into a texture of one texel, the one picture of
 * each text below 100% left alone: its layers are drawn, not it), so the next
 * frame shows what the screen showed before and finds no text to draw again;
 * then what the pools gained is freed. A text not back in time is left to the
 * next frame, which draws it at the screen's resolution anyway. The container
 * is left no render group for having been drawn (`leavingNoRenderGroup`).
 *
 * `ticker`, the application's, is stopped from before the text is drawn for
 * the export until it is back (review 1 of #289, finding 1): each change of
 * resolution reaches the stage in a React render of its own, a task of its
 * own, and a frame drawn in between would show the text at the export's
 * resolution, enlarged, until the put-back. Nothing here waits on a frame: a
 * text counts as drawn in its layout effect, and the extract and the put-back
 * draw the texts themselves. It starts again whatever happened.
 *
 * One export does this at a time (B48): one started during another's (Copy
 * to clipboard during Export > PNG) waits until that one has put its text
 * back and started the ticker, so it finds the ticker running and stops it
 * for itself, and neither sets the other's resolution or frees its textures.
 */
export function withTextDrawnAt<T>(
  renderer: Renderer,
  container: Container,
  ticker: Pick<Ticker, 'started' | 'stop' | 'start'>,
  resolution: number,
  extract: () => T,
  deadlineMs = TEXT_REDRAW_DEADLINE_MS,
): Promise<T> {
  const turn = lastExport.then(() => drawTextAt(renderer, container, ticker, resolution, extract, deadlineMs));
  lastExport = turn.catch(() => undefined);
  return turn;
}

async function drawTextAt<T>(
  renderer: Renderer,
  container: Container,
  ticker: Pick<Ticker, 'started' | 'stop' | 'start'>,
  resolution: number,
  extract: () => T,
  deadlineMs: number,
): Promise<T> {
  if (textsDrawnAt(resolution)) return extract();

  // First, before anything is changed: it throws on a Pixi it does not know.
  const pooledBefore = idleInPools();
  const tickerWasStarted = ticker.started;
  ticker.stop();
  const releasePictures = holdTextPictures();
  setExportTextResolution(resolution);
  try {
    await whenTextsDrawn(deadlineMs);
    return extract();
  } finally {
    setExportTextResolution(null);
    try {
      await whenTextsDrawn(deadlineMs);
    } catch (error) {
      console.warn('After an export, some text was not drawn at the screen resolution in time.', error);
    }
    const scratch = RenderTexture.create({ width: 1, height: 1 });
    const hideLayers = showTextLayers();
    try {
      leavingNoRenderGroup(container, () => renderer.render({ container, target: scratch }));
    } finally {
      hideLayers();
      scratch.destroy(true);
      freeAddedToPools(pooledBefore);
      releasePictures();
      if (tickerWasStarted) ticker.start();
    }
  }
}
