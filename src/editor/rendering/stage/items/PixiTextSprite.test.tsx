import { StrictMode } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTextItem } from '../../../document/documentDefaults';
import type { TextCanvasItem } from '../../../document/documentTypes';
import { registerTestFont } from '../../../../test/registerTestFont';
import { PixiTextSprite } from './PixiTextSprite';
import { drawTextRaster } from './textRasterTexture';
import type { TextRaster } from './textRasterTexture';

vi.mock(import('./textRasterTexture'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, drawTextRaster: vi.fn(original.drawTextRaster) };
});

const drawn = vi.mocked(drawTextRaster);

/** Every raster drawn so far, in order. */
const rasters = (): TextRaster[] =>
  drawn.mock.results.flatMap((result) => (result.type === 'return' && result.value ? [result.value] : []));

const item = createTextItem({ text: 'Hello', fontFamily: 'Sprite Sans', fill: '#112233' });

function show(shown: TextCanvasItem, zoom = 1, devicePixelRatio = 1) {
  return <PixiTextSprite item={shown} zoom={zoom} devicePixelRatio={devicePixelRatio} />;
}

/** Whether `raster`'s texture is destroyed and its canvas's memory given back. */
const freed = ({ texture, canvas }: TextRaster) => texture.destroyed && canvas.width === 0 && canvas.height === 0;

afterEach(() => {
  drawn.mockClear();
});

describe('PixiTextSprite', () => {
  it('shows a text item as one sprite of one texture, the whole canvas scaled by its resolution', () => {
    const { container } = render(show(item, 2, 1.25));
    const sprites = container.querySelectorAll('pixisprite');
    expect(sprites).toHaveLength(1);
    expect(rasters()).toHaveLength(1);
    const [{ geometry, canvas, texture }] = rasters();
    expect(geometry.resolution).toBe(2.5);
    expect([canvas.width, canvas.height]).toEqual([geometry.width, geometry.height]);
    expect([texture.width, texture.height]).toEqual([geometry.width, geometry.height]);
  });

  it('draws nothing anew for a move, a turn, a fade, a blur, or a zoom that keeps the resolution', () => {
    const { rerender } = render(show(item));
    for (const moved of [
      { ...item, x: item.x + 40 },
      { ...item, rotation: 30 },
      { ...item, opacity: 0.5 },
      { ...item, blurRadius: 4 },
    ]) {
      rerender(show(moved));
    }
    // Up to 100% text is drawn at 1 texel per px.
    rerender(show(item, 0.25));
    rerender(show(item, 1));
    expect(drawn).toHaveBeenCalledTimes(1);
  });

  it('draws once more for each change to its content or resolution, and frees what it no longer shows', () => {
    const { rerender, unmount } = render(show(item));
    rerender(show({ ...item, text: 'Hullo' }));
    rerender(show({ ...item, text: 'Hullo' }, 3));
    expect(drawn).toHaveBeenCalledTimes(3);
    const [first, second, third] = rasters();
    expect(freed(first)).toBe(true);
    expect(freed(second)).toBe(true);
    expect(third.texture.destroyed).toBe(false);
    expect(third.canvas.width).toBeGreaterThan(0);

    unmount();
    expect(freed(third)).toBe(true);
  });

  it('frees every raster it drew under strict mode, which runs renders and effects twice', () => {
    const strict = (shown: TextCanvasItem, zoom = 1) => <StrictMode>{show(shown, zoom)}</StrictMode>;
    const { container, rerender, unmount } = render(strict(item));
    rerender(strict({ ...item, text: 'Hullo' }));
    rerender(strict({ ...item, text: 'Hullo' }, 2));
    expect(container.querySelectorAll('pixisprite')).toHaveLength(1);
    const all = rasters();
    expect(all.length).toBeGreaterThan(3);
    // Only the raster shown is alive.
    const alive = all.filter((raster) => !freed(raster));
    expect(alive).toHaveLength(1);
    expect(alive[0].geometry.resolution).toBe(2);

    unmount();
    expect(all.filter((raster) => !freed(raster))).toEqual([]);
  });

  it("draws anew when its typeface's file is registered, and not for another typeface's", async () => {
    render(show(item));
    expect(drawn).toHaveBeenCalledTimes(1);
    await act(async () => {
      registerTestFont('Elsewhere Serif');
    });
    expect(drawn).toHaveBeenCalledTimes(1);
    await act(async () => {
      registerTestFont('Sprite Sans');
    });
    expect(drawn).toHaveBeenCalledTimes(2);
  });

  it('shows nothing for a text with no ink', () => {
    const { container } = render(show({ ...item, text: '   ' }));
    expect(container.querySelectorAll('pixisprite')).toHaveLength(0);
  });
});
