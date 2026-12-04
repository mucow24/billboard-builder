import { describe, expect, it } from 'vitest';

import { computeGradientEndpoints } from '../geometry/gradientGeometry';
import { resolveTextPaint } from './textPaint';

const item = { fill: '#ff000080', secondaryFill: '#0000ff', gradientEnabled: false, gradientAngle: 90 };
const box = { x: 30, y: 12, width: 80, height: 40 };

describe('resolveTextPaint', () => {
  it("paints with the item's own fill, alpha kept, where there is no run paint and no gradient", () => {
    expect(resolveTextPaint(item, null, box)).toEqual({ kind: 'solid', color: '#ff000080' });
  });

  it("lays the item's gradient across the box it is given, from fill to second colour", () => {
    const itemBox = { x: 0, y: 0, width: 200, height: 50 };
    const endpoints = computeGradientEndpoints({ gradientEnabled: true, gradientAngle: 90 }, 200, 50);
    expect(resolveTextPaint({ ...item, gradientEnabled: true }, null, itemBox)).toEqual({
      kind: 'linear',
      from: { x: endpoints?.x0, y: endpoints?.y0 },
      to: { x: endpoints?.x1, y: endpoints?.y1 },
      start: '#ff000080',
      end: '#0000ff',
    });
  });

  it("paints a run's colour as it is, over the item's gradient", () => {
    expect(resolveTextPaint({ ...item, gradientEnabled: true }, { kind: 'color', color: '#00ff0040' }, box)).toEqual({
      kind: 'solid',
      color: '#00ff0040',
    });
  });

  it("lays a run's gradient across the box, moved to where the box is", () => {
    const paint = { kind: 'gradient' as const, start: '#ffff00', end: '#00ffff80', angle: 30 };
    const endpoints = computeGradientEndpoints({ gradientEnabled: true, gradientAngle: 30 }, 80, 40);
    expect(resolveTextPaint(item, paint, box)).toEqual({
      kind: 'linear',
      from: { x: (endpoints?.x0 ?? NaN) + 30, y: (endpoints?.y0 ?? NaN) + 12 },
      to: { x: (endpoints?.x1 ?? NaN) + 30, y: (endpoints?.y1 ?? NaN) + 12 },
      start: '#ffff00',
      end: '#00ffff80',
    });
  });

  it('runs a gradient of angle 0 from the top of the box to its bottom, through its centre', () => {
    const paint = { kind: 'gradient' as const, start: '#000000', end: '#ffffff', angle: 0 };
    expect(resolveTextPaint(item, paint, box)).toMatchObject({ from: { x: 70, y: 12 }, to: { x: 70, y: 52 } });
  });
});
