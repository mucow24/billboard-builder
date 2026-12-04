import { describe, expect, it } from 'vitest';

import {
  buildSnapCandidates,
  getResizeSnappedRect,
  getSnappedRect,
  isMultipleOf90,
  SNAP_THRESHOLD,
  snapValue,
} from './snapping';

const stageRect = { x: 0, y: 0, width: 1200, height: 600 };
const linesBeside = (siblingBoxes: { x: number; y: number; width: number; height: number }[]) =>
  buildSnapCandidates(siblingBoxes, stageRect);

describe('snapping geometry', () => {
  it('snaps to the stage center when the moving item is close enough', () => {
    const movingRect = { x: 498, y: 40, width: 200, height: 100 };

    const result = getSnappedRect(movingRect, linesBeside([]), SNAP_THRESHOLD);

    expect(result.rect.x).toBe(500);
    expect(result.guides).toContainEqual({
      orientation: 'vertical',
      position: 600,
    });
  });

  it('snaps to neighboring item edges for alignment guides', () => {
    const sibling = { x: 320, y: 100, width: 200, height: 120 };
    const movingRect = { x: 116, y: 104, width: 200, height: 120 };

    const result = getSnappedRect(movingRect, linesBeside([sibling]), SNAP_THRESHOLD);

    expect(result.rect.y).toBe(100);
    expect(result.guides).toContainEqual({
      orientation: 'horizontal',
      position: 100,
    });
  });

  it('snaps to neighboring object centers', () => {
    const sibling = { x: 320, y: 160, width: 200, height: 120 };
    const movingRect = { x: 329, y: 160, width: 180, height: 120 };

    const result = getSnappedRect(movingRect, linesBeside([sibling]), SNAP_THRESHOLD);

    expect(result.rect.x).toBe(330);
    expect(result.guides).toContainEqual({
      orientation: 'vertical',
      position: 420,
    });
  });

  it('gives a tie between two equally near lines to the earlier one', () => {
    // The box's left edge is 4 from 104 and 4 from 96, its centre and right
    // edge far from both.
    const candidates = { vertical: [104, 96], horizontal: [] };
    const result = getSnappedRect({ x: 100, y: 0, width: 100, height: 10 }, candidates, SNAP_THRESHOLD);

    expect(result.rect.x).toBe(104);
    expect(result.guides).toEqual([{ orientation: 'vertical', position: 104 }]);
    expect(snapValue(100, 'vertical', candidates, SNAP_THRESHOLD)?.guide.position).toBe(104);
  });

  it('snaps only the moving top edge during a top-center resize', () => {
    const sibling = { x: 320, y: 180, width: 200, height: 120 };
    const movingRect = { x: 600, y: 186, width: 200, height: 120 };

    const result = getResizeSnappedRect(movingRect, linesBeside([sibling]), 'top-center', SNAP_THRESHOLD);

    expect(result.rect).toEqual({
      x: 600,
      y: 180,
      width: 200,
      height: 126,
    });
    expect(result.guides).toContainEqual({
      orientation: 'horizontal',
      position: 180,
    });
  });

  it('ignores non-moving center guides during a top-center resize', () => {
    const sibling = { x: 320, y: 100, width: 200, height: 120 };
    const movingRect = { x: 600, y: 40, width: 200, height: 120 };

    const result = getResizeSnappedRect(movingRect, linesBeside([sibling]), 'top-center', SNAP_THRESHOLD);

    expect(result.rect).toEqual(movingRect);
    expect(result.guides).toEqual([]);
  });

  it('keeps the fixed bottom edge pinned when the top edge snaps', () => {
    const sibling = { x: 320, y: 190, width: 200, height: 120 };
    const movingRect = { x: 600, y: 184, width: 200, height: 120 };

    const result = getResizeSnappedRect(movingRect, linesBeside([sibling]), 'top-center', SNAP_THRESHOLD);

    expect(result.rect.y).toBe(190);
    expect(result.rect.height).toBe(114);
    expect(result.rect.y + result.rect.height).toBe(
      movingRect.y + movingRect.height
    );
  });

  it('snaps the moving edge after a top-center resize crosses through zero', () => {
    const sibling = { x: 320, y: 330, width: 200, height: 120 };
    const crossedRect = { x: 600, y: 324, width: 200, height: -104 };

    const result = getResizeSnappedRect(crossedRect, linesBeside([sibling]), 'top-center', SNAP_THRESHOLD);

    expect(result.rect).toEqual({
      x: 600,
      y: 330,
      width: 200,
      height: -110,
    });
    expect(result.guides).toContainEqual({
      orientation: 'horizontal',
      position: 330,
    });
  });
});

describe('buildSnapCandidates', () => {
  it('lists the stage, then each sibling box, by edge, centre and edge', () => {
    expect(buildSnapCandidates([{ x: 140, y: 100, width: 60, height: 100 }], { x: 0, y: 0, width: 1024, height: 800 })).toEqual({
      vertical: [0, 512, 1024, 140, 170, 200],
      horizontal: [0, 400, 800, 100, 150, 200],
    });
  });
});

describe('isMultipleOf90', () => {
  it('returns true for exact multiples of 90', () => {
    expect(isMultipleOf90(0)).toBe(true);
    expect(isMultipleOf90(90)).toBe(true);
    expect(isMultipleOf90(180)).toBe(true);
    expect(isMultipleOf90(270)).toBe(true);
    expect(isMultipleOf90(360)).toBe(true);
  });

  it('returns true for negative multiples of 90', () => {
    expect(isMultipleOf90(-90)).toBe(true);
    expect(isMultipleOf90(-180)).toBe(true);
    expect(isMultipleOf90(-270)).toBe(true);
  });

  it('returns false for non-multiples of 90', () => {
    expect(isMultipleOf90(45)).toBe(false);
    expect(isMultipleOf90(30)).toBe(false);
    expect(isMultipleOf90(135)).toBe(false);
    expect(isMultipleOf90(1)).toBe(false);
  });
});
