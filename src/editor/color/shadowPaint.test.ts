import { describe, expect, it } from 'vitest';

import { shadowPaintOf, visibleShadowOf } from './shadowPaint';

const shadow = { color: '#112233', opacity: 0.5, blur: 4, offsetX: 3, offsetY: 2 };

describe('shadowPaintOf', () => {
  // Bug #27: the colour's own alpha was dropped on every canvas path, so a
  // see-through shadow colour was drawn fully opaque.
  it('folds the colour alpha into the shadow alpha, as the SVG export does', () => {
    const paint = shadowPaintOf({ color: '#00000033', opacity: 1 });
    expect(paint.color).toBe('#000000');
    expect(paint.alpha).toBeCloseTo(0.2, 3);
    expect(shadowPaintOf({ color: '#ff000080', opacity: 0.5 }).alpha).toBeCloseTo(0.25, 2);
  });

  it('folds the alpha of a 4-digit colour in too, and gives Pixi the long form', () => {
    const paint = shadowPaintOf({ color: '#0008', opacity: 1 });
    expect(paint.color).toBe('#000000');
    expect(paint.alpha).toBeCloseTo(0x88 / 255, 6);
    expect(shadowPaintOf({ color: '#f00', opacity: 0.4 })).toEqual({ color: '#ff0000', alpha: 0.4 });
  });

  it('leaves an opaque colour to the Opacity alone', () => {
    expect(shadowPaintOf({ color: '#123456', opacity: 0.4 })).toEqual({ color: '#123456', alpha: 0.4 });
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

describe('visibleShadowOf', () => {
  it('folds the colour alpha into the shadow alpha', () => {
    const paint = visibleShadowOf({ ...shadow, color: '#11223380' });
    expect(paint?.color).toBe('#112233');
    expect(paint?.alpha).toBeCloseTo((0x80 / 255) * 0.5, 12);
  });

  it.each([
    ['no shadow', undefined],
    ['no blur and no offset', { ...shadow, blur: 0, offsetX: 0, offsetY: 0 }],
    ['no opacity', { ...shadow, opacity: 0 }],
    ['a transparent colour', { ...shadow, color: '#11223300' }],
  ])('is null for %s', (_case, value) => {
    expect(visibleShadowOf(value)).toBeNull();
  });

  it('shows a shadow that is only offset, or only blurred', () => {
    expect(visibleShadowOf({ ...shadow, blur: 0 })).not.toBeNull();
    expect(visibleShadowOf({ ...shadow, offsetX: 0, offsetY: 0 })).not.toBeNull();
  });
});
