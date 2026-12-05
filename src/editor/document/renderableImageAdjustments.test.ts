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
});
