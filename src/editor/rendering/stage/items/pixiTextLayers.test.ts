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
    const layers = buildTextLayers(big, 3, 1);
    // The shadow of an outlined text is one image of its own (B41).
    expect(layers.map((layer) => layer.key)).toEqual(['stroke', 'fill']);
    expect(layers.map((layer) => layer.resolution)).toEqual([3, 3]);
    // Past the side limit the resolution is clamped, all layers alike.
    const clamped = buildTextLayers(big, 12, 1).map((layer) => layer.resolution);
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
    const layers = buildTextLayers(lines, 1, 1);
    expect(layers.map((layer) => layer.key)).toEqual(['stroke', 'fill']);
    expect(layers.some((layer) => 'dropShadow' in layer.style)).toBe(false);
    const cast = plainTextShadow(lines, 1.5, 1);
    expect(cast?.alpha).toBe(0.5);
    expect(cast?.input.casters).toHaveLength(1);
    expect(cast?.input.casters[0]).toMatchObject({ text: 'Line one\nLine two', style: { wordWrap: false } });
    expect(cast?.input).toMatchObject({ strokeWidth: 4, requestedResolution: 1.5, placementGrid: 1, rects: [] });

    const opaque = { ...lines, shadow: { ...shadow, opacity: 1 }, strokeWidth: 0 };
    expect(plainTextShadow(opaque, 1, 1)).toBeNull();
    expect(buildTextLayers(opaque, 1, 1)[0].style).toHaveProperty('dropShadow');
  });

  // B41: Pixi's shadow pass strokes and then fills, each casting a shadow of
  // its own, so a soft shadow of an outlined text was darker where the two
  // overlapped (up to 20 levels of 255 against the SVG export's). An outlined
  // text's shadow, opaque too, is one image cast from fill and outline together.
  it('casts the opaque shadow of an outlined text as one image too', () => {
    const shadow = { color: '#000000', blur: 8, offsetX: 25, offsetY: 40, opacity: 1 };
    const outlined = createTextItem({ text: 'HO', fontSize: 70, shadow, stroke: '#00ff00', strokeWidth: 6 });
    expect(buildTextLayers(outlined, 1, 1).map((layer) => layer.key)).toEqual(['stroke', 'fill']);
    expect(buildTextLayers(outlined, 1, 1).some((layer) => 'dropShadow' in layer.style)).toBe(false);
    const cast = plainTextShadow(outlined, 1, 1);
    expect(cast?.alpha).toBe(1);
    expect(cast?.input).toMatchObject({ strokeWidth: 6, rects: [] });
  });

  // B21: ink the browser reports inside the box still reaches a texel past it
  // at 150% and above, which a texture without padding cut off flat. Every
  // text keeps room past its measured ink, in whole blocks of 16 texels.
  it('keeps room past the ink of a text with nothing measured outside its box', () => {
    const plain = createTextItem({ text: 'Hxgy', fontSize: 100 });
    for (const resolution of [1, 1.5, 6]) {
      const fill = buildTextLayers(plain, resolution, 1).find((layer) => layer.key === 'fill');
      expect(Number(fill?.style.padding) * resolution).toBeCloseTo(16, 9);
    }
    const fragments = buildRichTextFragments({ ...plain, underline: true }, parseRichText(plain.text).runs, 1.5, 1);
    expect(Number(fragments?.texts[0].style.padding) * 1.5).toBeCloseTo(16, 9);
  });

  // B36: a texture's quad is two triangles. Where a text is drawn over another
  // on exactly the same quad, a multisampled render (Export, the screen) left
  // samples along their shared diagonal to the text below, at random places
  // from one render to the next: specks of outline inside the fill. Each text
  // goes under the next on a quad at least a block larger.
  it('draws no layer of a text on the quad of the layer over it', () => {
    /** The texture's quad, in px: Pixi draws it `padding` left of and above the text's place. */
    const quad = (layer: { x: number; y: number; style: Record<string, unknown> } | undefined) => {
      const padding = Number(layer?.style.padding);
      return { left: Number(layer?.x) - padding, top: Number(layer?.y) - padding };
    };
    const outlined = createTextItem({ text: 'Hamburgefonstiv', fontSize: 48, stroke: '#2563eb', strokeWidth: 8 });
    for (const resolution of [1, 2.5, 3, 6]) {
      // (A shadow of an outlined text is an image, not a text: B41.)
      const [stroke, fill] = buildTextLayers(outlined, resolution, 1);
      expect([stroke.key, fill.key]).toEqual(['stroke', 'fill']);
      expect(quad(stroke).left).toBeLessThan(quad(fill).left - 1 / resolution + 1e-9);
      expect(quad(stroke).top).toBeLessThan(quad(fill).top - 1 / resolution + 1e-9);
      const texts = buildRichTextFragments({ ...outlined, underline: true }, parseRichText(outlined.text).runs, resolution, 1)?.texts;
      const fragmentFill = texts?.find((text) => text.key.startsWith('fill:'));
      const fragmentStroke = texts?.find((text) => text.key.startsWith('stroke:'));
      expect(quad(fragmentStroke).left).toBeLessThan(quad(fragmentFill).left - 1 / resolution + 1e-9);
    }
  });
});

describe('where text is placed', () => {
  // B99: a zoom shows the old picture scaled until the zoom settles, then the
  // text is drawn again at the new resolution. Placed on that resolution's
  // texels, it moved by up to half an old texel times the zoom step. It is
  // placed on the grid of 100% instead, the same at every resolution.
  it('places a text and its fragments the same at every resolution', () => {
    const centred = createTextItem({ text: 'Billboard Hxgy\nego', fontSize: 33, width: 301, align: 'center', lineHeight: 1.13 });
    const places = (resolution: number) => ({
      layers: buildTextLayers(centred, resolution, 1.5).map(({ key, x, y }) => ({ key, x, y })),
      fragments: buildRichTextFragments(centred, parseRichText('Billboard <b>Hxgy</b>\nego').runs, resolution, 1.5)?.texts.map(
        ({ key, x, y }) => ({ key, x, y }),
      ),
      shadow: plainTextShadow({ ...centred, shadow: { color: '#000000', blur: 2, offsetX: 2, offsetY: 2, opacity: 0.5 } }, resolution, 1.5)
        ?.input.placementGrid,
    });
    const atHundred = places(1.5);
    for (const resolution of [1.8, 3, 3.9375, 6]) expect(places(resolution)).toEqual(atHundred);
    // On whole pixels of that grid.
    for (const { x, y } of atHundred.layers) {
      expect(Math.abs(x * 1.5 - Math.round(x * 1.5))).toBeLessThan(1e-9);
      expect(Math.abs(y * 1.5 - Math.round(y * 1.5))).toBeLessThan(1e-9);
    }
  });
});
