import { CanvasPool, GlTextureSystem, GpuTextureSystem } from 'pixi.js';
import { describe, expect, it } from 'vitest';

import { managedTextureSources, pooledCanvasLists } from './rendererStats';

// The performance probe reads two fields Pixi does not offer publicly. A Pixi
// upgrade that renames one must fail here and in the probe, not turn the
// probe's texture and pool counts into zeros.
describe('rendererStats: the Pixi fields the probe reads', () => {
  it('finds them in the installed Pixi', () => {
    expect(Array.isArray(pooledCanvasLists(CanvasPool))).toBe(true);
    for (const system of [GlTextureSystem, GpuTextureSystem]) {
      expect(typeof Object.getOwnPropertyDescriptor(system.prototype, 'managedTextures')?.get).toBe('function');
    }
  });

  it('throws when one is missing, rather than reporting nothing held', () => {
    expect(() => pooledCanvasLists({})).toThrow(/CanvasPool\._canvasPool is missing/);
    expect(() => managedTextureSources({})).toThrow(/renderer\.texture\.managedTextures is missing/);
  });

  it('leaves out the gaps Pixi keeps where a texture was removed', () => {
    const source = { pixelWidth: 2, pixelHeight: 2 };
    expect(managedTextureSources({ managedTextures: [null, source, null] })).toEqual([source]);
  });
});
