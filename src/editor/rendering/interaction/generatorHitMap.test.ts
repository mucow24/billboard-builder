import { describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createGeneratorItem, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasNode } from '../../document/documentTypes';
import {
  GENERATOR_HIT_ALPHA_CUTOFF,
  generatorAlphaMapFromRgba,
  generatorAlphaMapSize,
  generatorHitAreaHolds,
  generatorShowsAt,
  generatorUnderBarePoint,
} from './generatorHitMap';
import { buildRenderableCanvasItems } from './renderAdapter';

const CANVAS = { width: 400, height: 200 };

/** A map 4 by 2 of the canvas above: each pixel 100 canvas units square. */
function mapOf(alphas: number[]) {
  const rgba = alphas.flatMap((alpha) => [255, 255, 255, alpha]);
  return generatorAlphaMapFromRgba(rgba, 4, 2);
}

describe('generatorAlphaMapSize', () => {
  it('is at most 256 pixels on the long side, in the canvas proportions', () => {
    expect(generatorAlphaMapSize(2048, 1024)).toEqual({ width: 256, height: 128 });
    expect(generatorAlphaMapSize(1024, 2048)).toEqual({ width: 128, height: 256 });
    expect(generatorAlphaMapSize(100, 50)).toEqual({ width: 100, height: 50 });
  });
});

describe('generatorShowsAt', () => {
  it('takes the pointer where the map pixel under it, times the opacity, reaches the cutoff', () => {
    expect(GENERATOR_HIT_ALPHA_CUTOFF).toBe(0.25);
    // Full, half, a quarter and nothing along the top row; the bottom row empty.
    const map = mapOf([255, 128, 64, 0, 0, 0, 0, 0]);

    expect(generatorShowsAt(map, CANVAS, { x: 50, y: 50 }, 1)).toBe(true);
    expect(generatorShowsAt(map, CANVAS, { x: 150, y: 50 }, 1)).toBe(true);
    expect(generatorShowsAt(map, CANVAS, { x: 250, y: 50 }, 1)).toBe(true);
    expect(generatorShowsAt(map, CANVAS, { x: 350, y: 50 }, 1)).toBe(false);
    expect(generatorShowsAt(map, CANVAS, { x: 50, y: 150 }, 1)).toBe(false);
  });

  it('counts the opacity the user sees: a solid generator at 0.2 shows too little', () => {
    const map = mapOf([255, 128, 255, 255, 255, 255, 255, 255]);

    expect(generatorShowsAt(map, CANVAS, { x: 50, y: 50 }, 0.3)).toBe(true);
    expect(generatorShowsAt(map, CANVAS, { x: 50, y: 50 }, 0.2)).toBe(false);
    // Half alpha (128 of 255) at half opacity is just over a quarter; at 0.45 it is under.
    expect(generatorShowsAt(map, CANVAS, { x: 150, y: 50 }, 0.5)).toBe(true);
    expect(generatorShowsAt(map, CANVAS, { x: 150, y: 50 }, 0.45)).toBe(false);
  });

  it('takes the far edges and corners of the canvas, and nothing off it', () => {
    const map = mapOf([255, 255, 255, 255, 255, 255, 255, 255]);

    expect(generatorShowsAt(map, CANVAS, { x: 400, y: 200 }, 1)).toBe(true);
    expect(generatorShowsAt(map, CANVAS, { x: 0, y: 0 }, 1)).toBe(true);
    expect(generatorShowsAt(map, CANVAS, { x: -1, y: 50 }, 1)).toBe(false);
    expect(generatorShowsAt(map, CANVAS, { x: 50, y: 201 }, 1)).toBe(false);
  });
});

describe('generatorUnderBarePoint', () => {
  const renderables = (nodes: CanvasNode[]) =>
    buildRenderableCanvasItems({ ...createDefaultProjectDocument(), nodes }, []);

  it('is the top-most generator the predicate allows, whose box holds the point', () => {
    const lower = { ...createGeneratorItem('noise', 800, 600), id: 'lower' };
    const upper = { ...createGeneratorItem('scanlines', 800, 600), id: 'upper' };
    const rect = createRectangleItem({ id: 'rect', x: 0, y: 0, width: 50, height: 50 });
    const items = renderables([lower, rect, upper]);

    expect(generatorUnderBarePoint(items, { x: 400, y: 300 }, () => true)?.id).toBe('upper');
    expect(generatorUnderBarePoint(items, { x: 400, y: 300 }, (item) => item.id !== 'upper')?.id).toBe('lower');
    expect(generatorUnderBarePoint(items, { x: 900, y: 300 }, () => true)).toBeNull();
    expect(generatorUnderBarePoint(renderables([rect]), { x: 10, y: 10 }, () => true)).toBeNull();
  });
});

describe('generatorHitAreaHolds', () => {
  // Full on the left half of the top row, nothing elsewhere.
  const map = mapOf([255, 0, 0, 0, 0, 0, 0, 0]);

  it('does not ask for the map off the canvas, where the inspector lies over the stage', () => {
    const get = vi.fn(() => map);
    expect(generatorHitAreaHolds({ get }, CANVAS, { x: CANVAS.width + 10, y: 50 }, 1)).toBe(false);
    expect(generatorHitAreaHolds({ get }, CANVAS, { x: -1, y: 50 }, 1)).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });

  it('asks for the map on the canvas, and holds the point where the generator shows', () => {
    const get = vi.fn(() => map);
    expect(generatorHitAreaHolds({ get }, CANVAS, { x: 50, y: 50 }, 1)).toBe(true);
    expect(generatorHitAreaHolds({ get }, CANVAS, { x: 150, y: 50 }, 1)).toBe(false);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('holds every point on the canvas before the first drawing, or with no map to be had', () => {
    expect(generatorHitAreaHolds(null, CANVAS, { x: 150, y: 50 }, 1)).toBe(true);
    expect(generatorHitAreaHolds({ get: () => null }, CANVAS, { x: 150, y: 50 }, 1)).toBe(true);
  });
});
