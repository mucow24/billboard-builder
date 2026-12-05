import { describe, expect, it, vi } from 'vitest';

import { createTextItem } from '../../../document/documentDefaults';
import { parseRichText } from '../../../document/richText';
import { buildRichTextFragments, buildTextLayers, plainTextShadow } from './pixiTextLayers';

// A GPU whose textures may be 16,384 texels a side.
vi.mock(import('../../../geometry/rasterCaps'), async (importOriginal) => ({
  ...(await importOriginal()),
  getMaxTextureSize: () => 16_384,
}));

describe('buildTextLayers', () => {
  // B18: the text has no cap on its area, only the GPU's side limit. A text
  // block of 2048 x 2048 px at resolution 3 is 6,144 texels a side (37.7
  // million texels, past the rasteriser's old 4096 x 4096 cap) and keeps it.
  it('keeps the full resolution of a text larger than 4096 x 4096 texels, up to the side limit', () => {
    const big = createTextItem({
      text: 'Big',
      width: 2048,
      height: 2048,
      fontSize: 48,
      stroke: '#ff0000',
      strokeWidth: 4,
      shadow: { color: '#000000', blur: 4, offsetX: 3, offsetY: 3, opacity: 1 },
    });
    const layers = buildTextLayers(big, 3);
    expect(layers.map((layer) => layer.key)).toEqual(['shadow', 'stroke', 'fill']);
    expect(layers.map((layer) => layer.resolution)).toEqual([3, 3, 3]);
    // Past the side limit the resolution is clamped, all layers alike.
    const clamped = buildTextLayers(big, 12).map((layer) => layer.resolution);
    expect(clamped[0]).toBeLessThan(16_384 / 2048);
    expect(clamped[0]).toBeGreaterThan(7);
    expect(new Set(clamped).size).toBe(1);
  });

  // B23: Pixi casts a text's shadow once per line it draws (once per letter
  // with letter spacing), each faded alone, so a see-through shadow was darker
  // where two overlapped. It is cast as one image instead, as tagged text's is.
  it('casts a see-through shadow of plain text as one image, and an opaque one from the text', () => {
    const shadow = { color: '#000000', blur: 4, offsetX: 3, offsetY: 6, opacity: 0.5 };
    const lines = createTextItem({ text: 'Line one\nLine two', fontSize: 48, shadow, stroke: '#ff0000', strokeWidth: 4 });
    const layers = buildTextLayers(lines, 1);
    expect(layers.map((layer) => layer.key)).toEqual(['stroke', 'fill']);
    expect(layers.some((layer) => 'dropShadow' in layer.style)).toBe(false);
    const cast = plainTextShadow(lines, 1.5);
    expect(cast?.alpha).toBe(0.5);
    expect(cast?.input.casters).toHaveLength(1);
    expect(cast?.input.casters[0]).toMatchObject({ text: 'Line one\nLine two', style: { wordWrap: false } });
    expect(cast?.input).toMatchObject({ strokeWidth: 4, requestedResolution: 1.5, rects: [] });

    const opaque = { ...lines, shadow: { ...shadow, opacity: 1 }, strokeWidth: 0 };
    expect(plainTextShadow(opaque, 1)).toBeNull();
    expect(buildTextLayers(opaque, 1)[0].style).toHaveProperty('dropShadow');
  });

  // B21: ink the browser reports inside the box still reaches a texel past it
  // at 150% and above, which a texture without padding cut off flat. Every
  // text keeps room past its measured ink, in whole blocks of 16 texels.
  it('keeps room past the ink of a text with nothing measured outside its box', () => {
    const plain = createTextItem({ text: 'Hxgy', fontSize: 100 });
    for (const resolution of [1, 1.5, 6]) {
      const fill = buildTextLayers(plain, resolution).find((layer) => layer.key === 'fill');
      expect(Number(fill?.style.padding) * resolution).toBeCloseTo(16, 9);
    }
    const fragments = buildRichTextFragments({ ...plain, underline: true }, parseRichText(plain.text).runs, 1.5);
    expect(Number(fragments?.texts[0].style.padding) * 1.5).toBeCloseTo(16, 9);
  });
});
