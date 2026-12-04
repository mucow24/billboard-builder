import { describe, expect, it } from 'vitest';

import { localToStage, stageToLocal } from './transform2d';

describe('transform2d', () => {
  it('converts between stage and local coordinates for rotated items', () => {
    const origin = { x: 120, y: 80 };
    const local = { x: 40, y: -20 };
    const stagePoint = localToStage(local, origin, 90);

    expect(stagePoint).toEqual({ x: 140, y: 120 });
    const roundTripped = stageToLocal(stagePoint, origin, 90);

    expect(roundTripped.x).toBeCloseTo(local.x, 5);
    expect(roundTripped.y).toBeCloseTo(local.y, 5);
  });
});
