import { describe, expect, it } from 'vitest';

import { localToStage, rotatePoint, scaleRectPoint, stageToLocal } from './transform2d';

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

  it('turns a stage point about a centre, clockwise on screen for a positive angle', () => {
    const center = { x: 100, y: 50 };
    const turned = rotatePoint({ x: 130, y: 50 }, center, 90);

    expect(turned.x).toBeCloseTo(100, 9);
    expect(turned.y).toBeCloseTo(80, 9);
    expect(rotatePoint(center, center, 37)).toEqual(center);
  });

  it('turns a point about a centre as localToStage places the same offset from it', () => {
    const center = { x: 12.5, y: -40 };
    const point = { x: 60, y: 7 };
    for (const degrees of [0, 30, 90, 121, 180, -45]) {
      const viaRotate = rotatePoint(point, center, degrees);
      const viaLocal = localToStage(stageToLocal(point, center, 0), center, degrees);
      expect(viaRotate.x).toBeCloseTo(viaLocal.x, 9);
      expect(viaRotate.y).toBeCloseTo(viaLocal.y, 9);
    }
  });

  it('maps a point proportionally between rects, treating a side under 1 as 1', () => {
    const from = { x: 10, y: 20, width: 100, height: 50 };
    const to = { x: 0, y: 0, width: 200, height: 25 };

    expect(scaleRectPoint({ x: 60, y: 45 }, from, to)).toEqual({ x: 100, y: 12.5 });
    expect(scaleRectPoint({ x: 10.5, y: 20 }, { x: 10, y: 20, width: 0, height: 0 }, to)).toEqual({ x: 100, y: 0 });
  });
});
