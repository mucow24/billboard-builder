import { describe, expect, it } from 'vitest';

import { ellipseArcHitTest, ellipseArcPathData, ellipseArcPieces, ellipseArcPoint } from './ellipseArcGeometry';

// The SVG export's number format, as far as these values need it.
const fmt = (value: number) => String(Number(value.toFixed(3)));

const close = (point: { x: number; y: number }) => ({ x: Number(point.x.toFixed(6)), y: Number(point.y.toFixed(6)) });

describe('ellipseArcPoint', () => {
  it('starts at 12 o\'clock and runs clockwise, stretched with the box', () => {
    // A box 200 wide and 100 high: radii 100 and 50, centre (100, 50).
    expect(close(ellipseArcPoint(100, 50, 0))).toEqual({ x: 100, y: 0 });
    expect(close(ellipseArcPoint(100, 50, 90))).toEqual({ x: 200, y: 50 });
    expect(close(ellipseArcPoint(100, 50, 180))).toEqual({ x: 100, y: 100 });
    expect(close(ellipseArcPoint(100, 50, 270))).toEqual({ x: 0, y: 50 });
  });
});

describe('ellipseArcPieces', () => {
  it('cuts the curve into pieces of a quarter turn or less, ending where the arc ends', () => {
    expect(ellipseArcPieces(100, 100, 90).ends.map(close)).toEqual([{ x: 200, y: 100 }]);
    const nearlyWhole = ellipseArcPieces(100, 100, 359);
    expect(nearlyWhole.ends).toHaveLength(4);
    expect(close(nearlyWhole.start)).toEqual({ x: 100, y: 0 });
    // The last piece stops short of where the first began.
    expect(nearlyWhole.ends[3].x).toBeLessThan(100);
  });
});

describe('ellipseArcPathData', () => {
  it('runs a wedge from the centre out to 12 o\'clock, along the curve, and closes it', () => {
    expect(ellipseArcPathData(50, 50, 90, true, fmt)).toBe('M50 50 L50 0 A50 50 0 0 1 100 50 Z');
  });

  it('draws an open arc as the curve alone', () => {
    expect(ellipseArcPathData(50, 50, 180, false, fmt)).toBe('M50 0 A50 50 0 0 1 100 50 A50 50 0 0 1 50 100');
  });
});

describe('ellipseArcHitTest', () => {
  const quarter = { width: 200, height: 200, arcLength: 90, strokeWidth: 0, openChainPad: 10 };

  it('leaves a whole, closed ellipse to its box', () => {
    expect(ellipseArcHitTest({ ...quarter, arcLength: 360, arcClosed: true })).toBeNull();
  });

  it('hits a wedge on its area and its outline, not the rest of the box', () => {
    const hits = ellipseArcHitTest({ ...quarter, arcClosed: true, strokeWidth: 20 })!;
    expect(hits(150, 50)).toBe(true); // inside the top-right quarter
    expect(hits(50, 50)).toBe(false); // the top-left quarter, which is not drawn
    expect(hits(150, 150)).toBe(false); // the bottom-right quarter
    expect(hits(95, 50)).toBe(true); // on the band of the radius to 12 o'clock
  });

  it('hits an open arc along its curve only', () => {
    const hits = ellipseArcHitTest({ ...quarter, arcClosed: false })!;
    const onCurve = ellipseArcPoint(100, 100, 45);
    expect(hits(onCurve.x, onCurve.y)).toBe(true);
    expect(hits(150, 50)).toBe(false); // inside, away from the curve
    expect(hits(100, 50)).toBe(false); // on the radius a wedge would have
  });

  it('hits a whole, open ellipse on its ring, not its middle', () => {
    const hits = ellipseArcHitTest({ ...quarter, arcLength: 360, arcClosed: false })!;
    expect(hits(0, 100)).toBe(true);
    expect(hits(100, 100)).toBe(false);
  });
});
