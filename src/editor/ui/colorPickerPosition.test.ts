import { describe, expect, it } from 'vitest';

import { computeInlinePickerShift, computePickerPosition } from './colorPickerPosition';

describe('computePickerPosition', () => {
  const trigger = { top: 100, bottom: 120, left: 200, right: 230 };

  it('opens below the trigger when the panel fits', () => {
    expect(computePickerPosition(trigger, 300, 1000, 800)).toEqual({ top: 120, right: 770 });
  });

  it('opens beside the trigger, ending at the window bottom, when it does not fit below', () => {
    expect(computePickerPosition(trigger, 300, 1000, 350)).toEqual({ top: 50, right: 804 });
  });
});

describe('computeInlinePickerShift', () => {
  it('leaves a panel that ends inside the window where it is', () => {
    expect(computeInlinePickerShift({ top: 300, bottom: 580 }, 650)).toBe(0);
  });

  it('moves a panel that ends past the window up, to end just inside it', () => {
    expect(computeInlinePickerShift({ top: 380, bottom: 667 }, 650)).toBe(-25);
  });

  it('keeps the panel inside the top of the window', () => {
    expect(computeInlinePickerShift({ top: 40, bottom: 400 }, 300)).toBe(-32);
  });

  it('does not move a panel that is already above the window top', () => {
    expect(computeInlinePickerShift({ top: 4, bottom: 400 }, 300)).toBe(0);
  });
});
