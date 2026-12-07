import { renderHook } from '@testing-library/react';
import React, { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FocusVeilFilter } from './focusVeilFilter';

// The veil asks the stage for the frames of its fade (`drawOnChange`).
const requestFrame = vi.hoisted(() => vi.fn());
vi.mock(import('../drawOnChange'), () => ({ requestFrame }));

const { MockFilter, createdFilters } = vi.hoisted(() => {
  const createdFilters: Array<{ progress: number; hole: unknown; destroyed: boolean }> = [];
  class MockFilter {
    progress = 0;
    hole: unknown = null;
    destroyed = false;
    constructor() {
      createdFilters.push(this);
    }
    setHole(hole: unknown) {
      this.hole = hole;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  return { MockFilter, createdFilters };
});

vi.mock(import('pixi.js'), () => ({
  Container: class {
    filters: unknown[] | null = null;
    filterArea: unknown = null;
    destroyed = false;
  } as unknown as typeof Container,
  Rectangle: class {
    constructor(public x = 0, public y = 0, public width = 0, public height = 0) {}
  } as unknown as typeof Rectangle,
}));

vi.mock(import('./focusVeilFilter'), () => ({ FocusVeilFilter: MockFilter as unknown as typeof FocusVeilFilter }));

import { Container, type Rectangle } from 'pixi.js';

import { FOCUS_VEIL_FADE_MS, useFocusVeil } from './useFocusVeil';

type Layer = Container & { filters: InstanceType<typeof MockFilter>[] | null; filterArea: unknown };

const SIZE = { width: 800, height: 600 };
const HOLE = { left: 100, top: 50, right: 400, bottom: 350 };

function setup(initialActive: boolean, options: { strict?: boolean } = {}) {
  const layer = new Container() as Layer;
  const layerRef = { current: layer as Container };
  const hook = renderHook(
    ({ active, canvasRect }: { active: boolean; canvasRect: typeof HOLE }) =>
      useFocusVeil({ active, canvasRect, layerRef, rendererReady: true, size: SIZE }),
    {
      initialProps: { active: initialActive, canvasRect: HOLE },
      wrapper: options.strict ? ({ children }) => <StrictMode>{children}</StrictMode> : undefined,
    },
  );
  return { hook, layer };
}

function finishFade() {
  vi.advanceTimersByTime(FOCUS_VEIL_FADE_MS + 50);
}

describe('useFocusVeil', () => {
  beforeEach(() => {
    createdFilters.length = 0;
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('attaches nothing while inactive', () => {
    const { layer } = setup(false);
    finishFade();
    expect(layer.filters).toBeNull();
    expect(createdFilters).toHaveLength(0);
  });

  it('fades the filter in over the whole stage, with the canvas as the hole', () => {
    const { layer } = setup(true);
    vi.advanceTimersByTime(FOCUS_VEIL_FADE_MS / 2);
    expect(layer.filters).toHaveLength(1);
    const filter = layer.filters![0];
    expect(filter.progress).toBeGreaterThan(0);
    expect(filter.progress).toBeLessThan(1);

    finishFade();
    expect(filter.progress).toBe(1);
    expect(filter.hole).toEqual(HOLE);
    expect(layer.filterArea).toMatchObject({ x: 0, y: 0, width: SIZE.width, height: SIZE.height });
  });

  it('detaches the filter once faded out, and reuses the same filter next time', () => {
    const { hook, layer } = setup(true);
    finishFade();
    const filter = layer.filters![0];

    hook.rerender({ active: false, canvasRect: HOLE });
    expect(layer.filters).toEqual([filter]);
    finishFade();
    expect(layer.filters).toBeNull();

    hook.rerender({ active: true, canvasRect: HOLE });
    finishFade();
    expect(layer.filters).toEqual([filter]);
    expect(createdFilters).toHaveLength(1);
  });

  it('moves the hole in the same commit as the canvas moves', () => {
    const { hook, layer } = setup(true);
    finishFade();
    const moved = { left: 140, top: 60, right: 440, bottom: 360 };

    hook.rerender({ active: true, canvasRect: moved });
    expect(layer.filters![0].hole).toEqual(moved);
  });

  // Pixi records the filter put on the layer and taken off, and nothing of
  // its progress, its hole or its area.
  it('asks the stage for a frame at each step of the fade and for a move of the hole, and for none once the veil rests', () => {
    const { hook } = setup(true);
    requestFrame.mockClear();
    vi.advanceTimersByTime(FOCUS_VEIL_FADE_MS / 2);
    expect(requestFrame).toHaveBeenCalled();

    finishFade();
    requestFrame.mockClear();
    vi.advanceTimersByTime(FOCUS_VEIL_FADE_MS);
    expect(requestFrame).not.toHaveBeenCalled();

    hook.rerender({ active: true, canvasRect: { left: 140, top: 60, right: 440, bottom: 360 } });
    expect(requestFrame).toHaveBeenCalledTimes(1);
  });

  it('asks for no frame when the canvas moves with the veil off', () => {
    const { hook } = setup(false);
    finishFade();
    requestFrame.mockClear();

    hook.rerender({ active: false, canvasRect: { left: 140, top: 60, right: 440, bottom: 360 } });
    expect(requestFrame).not.toHaveBeenCalled();
  });

  it('detaches and destroys the filter on unmount', () => {
    const { hook, layer } = setup(true);
    finishFade();
    const filter = layer.filters![0];

    hook.unmount();
    expect(layer.filters).toBeNull();
    expect(filter.destroyed).toBe(true);
  });

  it('never leaves a destroyed filter attached when effects re-run (StrictMode, Fast Refresh)', () => {
    const { layer } = setup(true, { strict: true });
    finishFade();
    expect(layer.filters).toHaveLength(1);
    expect(layer.filters![0].destroyed).toBe(false);
    expect(layer.filters![0].progress).toBe(1);
  });
});
