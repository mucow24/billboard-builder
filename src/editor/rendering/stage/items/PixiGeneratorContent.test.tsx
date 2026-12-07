import { StrictMode } from 'react';
import { render } from '@testing-library/react';
import type { CanvasSource, Texture } from 'pixi.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { watchFrameRequests } from '../../../../test/frameRequests';
import { createGeneratorItem } from '../../../document/documentDefaults';
import type { GeneratorCanvasItem } from '../../../document/documentTypes';
import { canvasTexture } from './canvasTexture';
import type { LazyGeneratorAlphaMap } from './generatorAlphaMap';
import { PixiGeneratorContent } from './PixiGeneratorContent';
import { quantizeGeneratorPixelScale } from './svgRasterScale';

vi.mock(import('./canvasTexture'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, canvasTexture: vi.fn(original.canvasTexture) };
});

const made = vi.mocked(canvasTexture);

/** Every texture made so far, in order. */
const textures = (): Texture[] => made.mock.results.flatMap((result) => (result.type === 'return' ? [result.value] : []));
const canvasOf = (texture: Texture) => made.mock.calls[textures().indexOf(texture)][0];
/** Whether `texture` is destroyed and its canvas's memory given back. */
const freed = (texture: Texture) => texture.destroyed && canvasOf(texture).width === 0;

const item = createGeneratorItem('scanlines', 800, 600);

const alphaMapRef: { current: LazyGeneratorAlphaMap | null } = { current: null };

function show(shown: GeneratorCanvasItem, zoom = 1, width = 800, height = 600) {
  return (
    <PixiGeneratorContent item={shown} canvasWidth={width} canvasHeight={height} zoom={zoom} alphaMapRef={alphaMapRef} />
  );
}

afterEach(() => {
  made.mockClear();
  alphaMapRef.current = null;
});

describe('quantizeGeneratorPixelScale', () => {
  it.each([
    [0.25, 1],
    [1, 1],
    [1.5, 2],
    [2, 2],
    [2.01, 4],
    [8, 4],
  ])('draws a generator at zoom %s at a pixel scale of %s', (zoom, scale) => {
    expect(quantizeGeneratorPixelScale(zoom)).toBe(scale);
  });
});

describe('PixiGeneratorContent', () => {
  it('keeps an alpha map of what it drew, 256 pixels on its long side, read when a hit test first asks for it', () => {
    const { rerender } = render(show(item, 2));
    // A change of the pattern (a slider's every step) reads nothing.
    rerender(show({ ...item, seed: item.seed + 1 }, 2));
    const first = alphaMapRef.current;
    expect(first?.read).toBe(false);
    const map = first?.get();
    expect(map).toMatchObject({ width: 256, height: 192 });
    expect(map?.alpha).toHaveLength(256 * 192);
    expect(first?.read).toBe(true);
    expect(first?.get()).toBe(map);

    // Drawn again at another pixel scale, the pattern is the same: so is the map.
    rerender(show({ ...item, seed: item.seed + 1 }, 4));
    expect(alphaMapRef.current).toBe(first);

    rerender(show({ ...item, seed: item.seed + 2 }, 4));
    expect(alphaMapRef.current).not.toBe(first);
    expect(alphaMapRef.current?.read).toBe(false);
  });

  it('reads a map not read yet from the newest drawing, at whatever pixel scale', () => {
    const { rerender } = render(show(item, 1));
    const unread = alphaMapRef.current;
    rerender(show(item, 4));
    expect(alphaMapRef.current).not.toBe(unread);
    expect(alphaMapRef.current?.get()).toMatchObject({ width: 256, height: 192 });
  });

  it('shows one sprite of a canvas the size of the document times the pixel scale', () => {
    const { container } = render(show(item, 2));
    expect(container.querySelectorAll('pixisprite')).toHaveLength(1);
    expect(textures()).toHaveLength(1);
    const canvas = canvasOf(textures()[0]);
    expect([canvas.width, canvas.height]).toEqual([1600, 1200]);
  });

  it('draws a changed pattern into the same canvas and has it uploaded again', () => {
    const { rerender } = render(show(item));
    const [texture] = textures();
    const update = vi.spyOn(texture.source as CanvasSource, 'update');
    rerender(show({ ...item, seed: item.seed + 1, generatorParams: { ...item.generatorParams } }));
    expect(textures()).toEqual([texture]);
    expect(update).toHaveBeenCalledTimes(1);
  });

  // The sprite keeps its texture, so Pixi records nothing (`drawOnChange`).
  it('asks the stage for the frame that shows a pattern drawn again, and for none while it stays', () => {
    const { rerender } = render(show(item));
    const frameAsked = watchFrameRequests();
    rerender(show(item));
    expect(frameAsked()).toBe(false);

    rerender(show({ ...item, seed: item.seed + 1 }));
    expect(frameAsked()).toBe(true);
  });

  it('makes a new texture for each new pixel size, and frees the one it replaced', () => {
    const { rerender, unmount } = render(show(item));
    rerender(show(item, 2));
    rerender(show(item, 2, 1200, 400));
    const [first, second, third] = textures();
    expect(textures()).toHaveLength(3);
    expect(freed(first)).toBe(true);
    expect(freed(second)).toBe(true);
    expect(third.destroyed).toBe(false);
    expect([canvasOf(third).width, canvasOf(third).height]).toEqual([2400, 800]);

    unmount();
    expect(freed(third)).toBe(true);
  });

  it('frees every texture it made under strict mode, which runs effects twice', () => {
    const strict = (zoom: number) => <StrictMode>{show(item, zoom)}</StrictMode>;
    const { container, rerender, unmount } = render(strict(1));
    rerender(strict(2));
    expect(container.querySelectorAll('pixisprite')).toHaveLength(1);
    const all = textures();
    expect(all.length).toBeGreaterThan(2);
    const alive = all.filter((texture) => !freed(texture));
    expect(alive).toHaveLength(1);
    expect(canvasOf(alive[0]).width).toBe(1600);

    unmount();
    expect(all.filter((texture) => !freed(texture))).toEqual([]);
  });
});
