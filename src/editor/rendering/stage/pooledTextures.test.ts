import { describe, expect, it } from 'vitest';
import { CanvasPool, TexturePool } from 'pixi.js';

import { freeIdleInPools } from './pooledTextures';

describe('freeIdleInPools (B91)', () => {
  it("frees every text texture and canvas idle in Pixi's pools, and leaves a filter's scratch texture", () => {
    const text = TexturePool.getOptimalTexture(32, 32, 1, false, true);
    const scratch = TexturePool.getOptimalTexture(32, 32, 1, false, false);
    const canvas = CanvasPool.getOptimalCanvasAndContext(40, 40);
    TexturePool.returnTexture(text);
    TexturePool.returnTexture(scratch);
    CanvasPool.returnCanvasAndContext(canvas);

    freeIdleInPools();

    expect(text.destroyed).toBe(true);
    expect(TexturePool.getOptimalTexture(32, 32, 1, false, true)).not.toBe(text);
    expect(TexturePool.getOptimalTexture(32, 32, 1, false, false)).toBe(scratch);
    expect(canvas.canvas.width).toBe(0);
    expect(CanvasPool.getOptimalCanvasAndContext(40, 40)).not.toBe(canvas);
  });
});
