/**
 * Export > PNG draws text at its own resolution (B3): the screen's own text is
 * drawn again at it for the export and put back afterwards, in place, with no
 * second set of text objects (Mike's choice, 12-05).
 */
import { CanvasPool, RenderTexture, TexturePool, type Container, type Renderer, type Texture, type Ticker } from 'pixi.js';

import { holdTextPictures, showTextLayers } from './items/combinedTextPicture';
import { leavingNoRenderGroup } from './leavingNoRenderGroup';
import {
  TEXT_REDRAW_DEADLINE_MS,
  setExportTextResolution,
  textsDrawnAt,
  whenTextsDrawn,
} from './items/exportTextResolution';

/** The resolution an export at `pixelRatio` draws text at: never below 1, the screen's own rule. */
export const exportTextResolutionFor = (pixelRatio: number): number => Math.max(1, pixelRatio);

/**
 * The lists a Pixi pool keeps idle under `field`, which Pixi does not type
 * (`TexturePool._texturePool`, `CanvasPool._canvasPool`). Throws if a Pixi
 * upgrade renamed it, rather than freeing nothing unseen (as `rendererStats`
 * does for the performance probe).
 */
function poolLists<T>(pool: object, field: string): Record<string, T[]> {
  const lists: unknown = (pool as Record<string, unknown>)[field];
  if (typeof lists !== 'object' || lists === null) {
    throw new Error(`Pixi's ${field} is missing or has changed shape: update exportTextRedraw.ts for this version of Pixi.`);
  }
  return lists as Record<string, T[]>;
}

const texturePool = () => poolLists<Texture>(TexturePool, '_texturePool');
const canvasPool = () => poolLists<{ canvas: HTMLCanvasElement }>(CanvasPool, '_canvasPool');

/** What Pixi's pools hold idle (`TexturePool`, `CanvasPool`). */
function idleInPools(): Set<unknown> {
  return new Set([...Object.values(texturePool()).flat(), ...Object.values(canvasPool()).flat()]);
}

/**
 * Whether textures pooled under `key` are mipmapped: Pixi's text asks for
 * mipmaps (the stage turns them on for every texture source, and a Pixi text
 * takes that default), the filters' scratch textures never do. Bit 1 of
 * `TexturePool.getOptimalTexture`'s key.
 */
const mipmappedKey = (key: string) => ((Number(key) >> 1) & 1) === 1;

/**
 * Frees what Pixi's pools hold idle now that they did not hold in `before`:
 * the textures and canvases of the text drawn for the export, given back when
 * it was drawn at the screen's resolution again (Pixi's text takes both from
 * its pools and gives them back, never frees them). The screen's text takes
 * its own back from the pools as it is drawn again, so what is left is what
 * the export added.
 *
 * Only text's textures (`mipmappedKey`): a filter keeps listening to the
 * scratch texture it last drew into, idle in the pool or not, and one freed
 * under it breaks it (Pixi's pooled mask filter, `docs/rendering.md`).
 */
function freeAddedToPools(before: Set<unknown>): void {
  const textures = texturePool();
  for (const [key, list] of Object.entries(textures)) {
    if (!mipmappedKey(key)) continue;
    const added = list.filter((texture) => !before.has(texture));
    textures[key] = list.filter((texture) => before.has(texture));
    for (const texture of added) texture.destroy(true);
  }
  const canvases = canvasPool();
  for (const [key, list] of Object.entries(canvases)) {
    const added = list.filter((entry) => !before.has(entry));
    canvases[key] = list.filter((entry) => before.has(entry));
    for (const { canvas } of added) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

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
