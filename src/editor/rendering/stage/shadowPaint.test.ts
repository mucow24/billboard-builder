import { describe, expect, it } from 'vitest';

import { DownsampledDropShadowFilter } from './downsampledDropShadowFilter';
import { shadowPaintOf } from './shadowPaint';

describe('shadowPaintOf', () => {
  // Bug #27: the colour's own alpha was dropped on every canvas path, so a
  // see-through shadow colour was drawn fully opaque.
  it('folds the colour alpha into the shadow alpha, as the SVG export does', () => {
    const paint = shadowPaintOf({ color: '#00000033', opacity: 1 });
    expect(paint.color).toBe('#000000');
    expect(paint.alpha).toBeCloseTo(0.2, 3);
    expect(shadowPaintOf({ color: '#ff000080', opacity: 0.5 }).alpha).toBeCloseTo(0.25, 2);
  });

  it('leaves an opaque colour to the Opacity alone', () => {
    expect(shadowPaintOf({ color: '#123456', opacity: 0.4 })).toEqual({ color: '#123456', alpha: 0.4 });
  });

  it('gives the drop shadow filter the alpha it draws with', () => {
    const filter = new DownsampledDropShadowFilter({ ...shadowPaintOf({ color: '#00000033', opacity: 1 }), quality: 8 });
    const uniforms = filter.uniforms as { uAlpha: number };
    expect(uniforms.uAlpha).toBeCloseTo(0.2, 3);
  });
});

describe('shadowPaintOf with a colour that is not hex', () => {
  it('hands it to Pixi as it is, with Opacity alone', () => {
    expect(shadowPaintOf({ color: 'rgba(0, 0, 0, 0.5)', opacity: 0.8 })).toEqual({
      color: 'rgba(0, 0, 0, 0.5)',
      alpha: 0.8,
    });
  });
});
