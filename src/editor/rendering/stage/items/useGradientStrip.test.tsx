import { StrictMode } from 'react';
import { renderHook } from '@testing-library/react';
import { FillGradient, Graphics, Texture } from 'pixi.js';
import { describe, expect, it } from 'vitest';

import { gradientOptions, useGradientStrip } from './useGradientStrip';

describe('the facts of Pixi that borrowing a strip relies on', () => {
  it('builds no strip for a gradient that has a texture', () => {
    const borrowed = new Texture();
    const gradient = new FillGradient(gradientOptions('#ff0000', '#0000ff'));
    gradient.texture = borrowed;
    gradient.buildGradient();
    expect(gradient.texture).toBe(borrowed);
  });

  it('leaves a fill texture alone when a Graphics is destroyed without options, as @pixi/react removes one', () => {
    const strip = new FillGradient(gradientOptions('#ff0000', '#0000ff'));
    strip.buildGradient();
    const borrowing = new FillGradient(gradientOptions('#ff0000', '#0000ff'));
    borrowing.texture = strip.texture;
    const graphics = new Graphics();
    graphics.rect(0, 0, 10, 10).fill(borrowing);
    graphics.destroy();
    expect(strip.texture?.destroyed).toBe(false);
    strip.destroy();
  });
});

describe('useGradientStrip', () => {
  it('makes no strip without a gradient', () => {
    const { result } = renderHook(() => useGradientStrip(null, '#0000ff'));
    expect(result.current).toBeNull();
  });

  it('makes one strip per pair of colours, and frees the one it replaces', () => {
    const { result, rerender, unmount } = renderHook(({ from, to }) => useGradientStrip(from, to), {
      initialProps: { from: '#ff0000' as string | null, to: '#0000ff' },
    });
    const first = result.current;
    expect(first).toBeInstanceOf(Texture);
    expect(first?.width).toBe(256);
    rerender({ from: '#ff0000', to: '#0000ff' });
    expect(result.current).toBe(first);

    rerender({ from: '#00ff00', to: '#0000ff' });
    const second = result.current;
    expect(second).not.toBe(first);
    expect(first?.destroyed).toBe(true);

    unmount();
    expect(second?.destroyed).toBe(true);
  });

  it('keeps only the strip it shows under strict mode, which runs effects twice', () => {
    const made: Texture[] = [];
    const { result, unmount } = renderHook(
      () => {
        const strip = useGradientStrip('#ff0000', '#0000ff');
        if (strip && !made.includes(strip)) made.push(strip);
        return strip;
      },
      { wrapper: StrictMode },
    );
    expect(result.current?.destroyed).toBe(false);
    expect(made.filter((strip) => !strip.destroyed)).toEqual([result.current]);
    unmount();
    expect(made.filter((strip) => !strip.destroyed)).toEqual([]);
  });
});
