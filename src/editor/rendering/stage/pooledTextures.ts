/**
 * Pixi's text takes its textures and canvases from Pixi's pools and gives
 * them back when it is drawn again, at another resolution or with other text;
 * the pools keep them, at their size, for good. What an export added is freed
 * after it (`exportTextRedraw`), and all they hold idle once a new zoom has
 * been drawn (`useTextTexturesFreedAfterRedraw`).
 */
import { CanvasPool, TexturePool, type Texture } from 'pixi.js';

/**
 * The lists a Pixi pool keeps idle under `field`, which Pixi does not type
 * (`TexturePool._texturePool`, `CanvasPool._canvasPool`). Throws if a Pixi
 * upgrade renamed it, rather than freeing nothing unseen (as `rendererStats`
 * does for the performance probe).
 */
function poolLists<T>(pool: object, field: string): Record<string, T[]> {
  const lists: unknown = (pool as Record<string, unknown>)[field];
  if (typeof lists !== 'object' || lists === null) {
    throw new Error(`Pixi's ${field} is missing or has changed shape: update pooledTextures.ts for this version of Pixi.`);
  }
  return lists as Record<string, T[]>;
}

const texturePool = () => poolLists<Texture>(TexturePool, '_texturePool');
const canvasPool = () => poolLists<{ canvas: HTMLCanvasElement }>(CanvasPool, '_canvasPool');

/** What Pixi's pools hold idle (`TexturePool`, `CanvasPool`). */
export function idleInPools(): Set<unknown> {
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
 * the textures and canvases of text drawn at one resolution, given back when
 * it was drawn at another (Pixi's text takes both from its pools and gives
 * them back, never frees them). After an export, the screen's text takes its
 * own back from the pools as it is drawn again, so what is left is what the
 * export added.
 *
 * Only text's textures (`mipmappedKey`): a filter keeps listening to the
 * scratch texture it last drew into, idle in the pool or not, and one freed
 * under it breaks it (Pixi's pooled mask filter, `docs/rendering.md`).
 */
export function freeAddedToPools(before: Set<unknown>): void {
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

/**
 * Frees every texture of text's (`mipmappedKey`) and every canvas that Pixi's
 * pools hold idle. Nothing idle in them has an owner left; text that is drawn
 * later takes new ones.
 */
export function freeIdleInPools(): void {
  freeAddedToPools(new Set());
}
