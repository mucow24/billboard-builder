import { describe, expect, it } from 'vitest';

import { alignUnits, boundsOfBoxes, distributeUnits } from './arrange';

const unit = (id: string, x: number, y: number, width: number, height: number) => ({ id, box: { x, y, width, height } });

const a = unit('a', 10, 20, 100, 50);
const b = unit('b', 200, 100, 40, 40);
const target = { x: 0, y: 0, width: 1000, height: 500 };

describe('boundsOfBoxes', () => {
  it('is the upright box around them, or null for none', () => {
    expect(boundsOfBoxes([a.box, b.box])).toEqual({ x: 10, y: 20, width: 230, height: 120 });
    expect(boundsOfBoxes([])).toBeNull();
  });
});

describe('alignUnits', () => {
  it.each([
    ['left', [{ id: 'a', dx: -10, dy: 0 }, { id: 'b', dx: -200, dy: 0 }]],
    ['center', [{ id: 'a', dx: 440, dy: 0 }, { id: 'b', dx: 280, dy: 0 }]],
    ['right', [{ id: 'a', dx: 890, dy: 0 }, { id: 'b', dx: 760, dy: 0 }]],
    ['top', [{ id: 'a', dx: 0, dy: -20 }, { id: 'b', dx: 0, dy: -100 }]],
    ['middle', [{ id: 'a', dx: 0, dy: 205 }, { id: 'b', dx: 0, dy: 130 }]],
    ['bottom', [{ id: 'a', dx: 0, dy: 430 }, { id: 'b', dx: 0, dy: 360 }]],
  ] as const)('puts each box\'s %s edge on the target\'s', (edge, moves) => {
    expect(alignUnits([a, b], target, edge)).toEqual(moves);
  });

  it('leaves out a unit already there', () => {
    expect(alignUnits([a, b], boundsOfBoxes([a.box, b.box])!, 'left')).toEqual([{ id: 'b', dx: -190, dy: 0 }]);
  });
});

describe('distributeUnits', () => {
  it('makes the gaps between neighbours equal, the outermost two staying, in the order of their centres', () => {
    // Widths 100, 20 and 60, given out of order: 0-100, 130-150 and 400-460.
    const units = [unit('last', 400, 0, 60, 10), unit('first', 0, 0, 100, 10), unit('mid', 130, 50, 20, 10)];
    // Span 460, widths 180: two gaps of 140. The middle one goes to 240.
    expect(distributeUnits(units, 'horizontal')).toEqual([{ id: 'mid', dx: 110, dy: 0 }]);
  });

  it('works down the vertical axis the same', () => {
    const units = [unit('top', 0, 0, 10, 100), unit('mid', 50, 110, 10, 20), unit('bottom', 0, 300, 10, 100)];
    // Span 400, heights 220: gaps of 90. The middle one goes to 190.
    expect(distributeUnits(units, 'vertical')).toEqual([{ id: 'mid', dx: 0, dy: 80 }]);
  });

  it('moves nothing for fewer than three, or when the gaps are equal already', () => {
    expect(distributeUnits([a, b], 'horizontal')).toEqual([]);
    expect(distributeUnits([unit('x', 0, 0, 10, 10), unit('y', 20, 0, 10, 10), unit('z', 40, 0, 10, 10)], 'horizontal')).toEqual([]);
  });

  it('spaces four, overlapping ones evenly overlapped', () => {
    const units = [unit('a', 0, 0, 100, 10), unit('b', 50, 0, 100, 10), unit('c', 60, 0, 100, 10), unit('d', 200, 0, 100, 10)];
    // Span 300, widths 400: gaps of -100/3.
    const moves = distributeUnits(units, 'horizontal');
    expect(moves.map((move) => move.id)).toEqual(['b', 'c']);
    expect(moves[0].dx).toBeCloseTo(100 - 100 / 3 - 50);
    expect(moves[1].dx).toBeCloseTo(200 - 200 / 3 - 60);
  });
});
