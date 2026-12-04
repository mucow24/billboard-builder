import { describe, expect, it } from 'vitest';

import { DownsampledDropShadowFilter } from '../filters/downsampledDropShadowFilter';
import { shadowPaintOf } from '../../../color/shadowPaint';
import { shadowScreenOffset } from './shadowPaint';

describe('shadowPaintOf', () => {
  it('gives the drop shadow filter the alpha it draws with', () => {
    const filter = new DownsampledDropShadowFilter({ ...shadowPaintOf({ color: '#00000033', opacity: 1 }), quality: 8 });
    const uniforms = filter.uniforms as { uAlpha: number };
    expect(uniforms.uAlpha).toBeCloseTo(0.2, 3);
  });
});

describe('shadowScreenOffset', () => {
  // Bug #26: the offset of a shape's shadow stayed in screen axes while the
  // shape turned.
  it('turns the offset with the item and scales it by the zoom', () => {
    const turned = shadowScreenOffset({ offsetX: 0, offsetY: 40 }, 90, 0.5);
    expect(turned.x).toBeCloseTo(-20, 6);
    expect(turned.y).toBeCloseTo(0, 6);
    const diagonal = shadowScreenOffset({ offsetX: 10, offsetY: 0 }, 45, 2);
    expect(diagonal.x).toBeCloseTo(14.142, 3);
    expect(diagonal.y).toBeCloseTo(14.142, 3);
  });

  it('is the offset times the zoom for an unturned item', () => {
    expect(shadowScreenOffset({ offsetX: 6, offsetY: -4 }, 0, 3)).toEqual({ x: 18, y: -12 });
  });
});
