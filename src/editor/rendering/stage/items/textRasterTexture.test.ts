import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTextItem } from '../../../document/documentDefaults';
import { registerRasteriserCanvas } from '../testHarness/rendererStats';
import { drawTextRaster, freeTextRaster, textRasterContent, textRasterSettings } from './textRasterTexture';

vi.mock(import('../testHarness/rendererStats'), async (importOriginal) => ({
  ...(await importOriginal()),
  registerRasteriserCanvas: vi.fn(),
}));

const registered = vi.mocked(registerRasteriserCanvas);

afterEach(() => {
  registered.mockClear();
});

describe('drawTextRaster', () => {
  it('registers every canvas it makes with the stats tracker, sized, the texture canvas first', () => {
    const plain = createTextItem({ text: 'Hello', fontSize: 40 });
    const raster = drawTextRaster(textRasterContent(plain), textRasterSettings(2));
    expect(raster).not.toBeNull();
    expect(registered.mock.calls.map(([canvas]) => canvas)).toEqual([raster!.canvas]);
    expect(registered.mock.calls[0][0]).toMatchObject({ width: raster!.geometry.width, height: raster!.geometry.height });
    freeTextRaster(raster!);
  });

  it('registers the working canvases of an outline and a shadow too', () => {
    const outlined = createTextItem({
      text: 'Hello',
      fontSize: 40,
      stroke: '#112233',
      strokeWidth: 4,
      shadow: { color: '#000000', opacity: 0.5, blur: 6, offsetX: 3, offsetY: 3 },
    });
    // Sizes as registered: a working canvas is freed (sized 0) once drawn.
    const sizes: number[][] = [];
    registered.mockImplementation((canvas) => {
      sizes.push([canvas.width, canvas.height]);
    });
    const raster = drawTextRaster(textRasterContent(outlined), textRasterSettings(1));
    expect(raster).not.toBeNull();
    const canvases = registered.mock.calls.map(([canvas]) => canvas);
    // The texture's canvas, the outline layer and the shadow's.
    expect(canvases).toHaveLength(3);
    expect(new Set(canvases).size).toBe(3);
    expect(canvases[0]).toBe(raster!.canvas);
    const { width, height } = raster!.geometry;
    expect(sizes).toEqual([
      [width, height],
      [width, height],
      [width, height],
    ]);
    freeTextRaster(raster!);
  });
});
