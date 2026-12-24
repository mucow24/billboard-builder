import { describe, expect, it } from 'vitest';

import { getRenderableImageAdjustments } from './renderableImageAdjustments';

describe('getRenderableImageAdjustments', () => {
  it('tints with the colour a 3-digit tint gives, not black', () => {
    const adjustments = getRenderableImageAdjustments({ tintColor: '#f80', tintStrength: 50 });
    expect([adjustments.tintRed, adjustments.tintGreen, adjustments.tintBlue]).toEqual([255, 136, 0]);
  });

  it('tints black with a colour it cannot read, as before', () => {
    const adjustments = getRenderableImageAdjustments({ tintColor: 'red', tintStrength: 50 });
    expect([adjustments.tintRed, adjustments.tintGreen, adjustments.tintBlue]).toEqual([0, 0, 0]);
  });

  it('saturates by the fraction of 100, and only counts as active away from 100', () => {
    expect(getRenderableImageAdjustments({}).saturation).toBe(1);
    expect(getRenderableImageAdjustments({}).isActive).toBe(false);
    expect(getRenderableImageAdjustments({ saturation: 100 }).isActive).toBe(false);
    expect(getRenderableImageAdjustments({ saturation: 0 })).toMatchObject({ saturation: 0, isActive: true });
    expect(getRenderableImageAdjustments({ saturation: 200 })).toMatchObject({ saturation: 2, isActive: true });
  });
});
