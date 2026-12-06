import { StrictMode } from 'react';
import { render } from '@testing-library/react';
import type { CanvasSource, Texture } from 'pixi.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { watchFrameRequests } from '../../../../test/frameRequests';
import { createGeneratorItem } from '../../../document/documentDefaults';
import type { GeneratorCanvasItem } from '../../../document/documentTypes';
import { canvasTexture } from './canvasTexture';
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

function show(shown: GeneratorCanvasItem, zoom = 1, width = 800, height = 600) {
  return <PixiGeneratorContent item={shown} canvasWidth={width} canvasHeight={height} zoom={zoom} />;
}

afterEach(() => {
  made.mockClear();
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
