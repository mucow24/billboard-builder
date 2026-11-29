import { describe, expect, it } from 'vitest';

import { isItemDoubleClick, itemPressBecameDrag, type ItemPress } from './itemDoubleClick';

const first: ItemPress = { itemId: 'a', at: 1000, clientX: 200, clientY: 100, pressSerial: 7 };
const second = (overrides: Partial<ItemPress> = {}): ItemPress => ({
  ...first,
  at: 1200,
  pressSerial: 8,
  ...overrides,
});

describe('isItemDoubleClick', () => {
  it('pairs the next press on the same item, soon and in place', () => {
    expect(isItemDoubleClick(first, second())).toBe(true);
    expect(isItemDoubleClick(first, second({ clientX: 204, clientY: 104 }))).toBe(true);
  });

  it('does not pair without a first press, or on another item', () => {
    expect(isItemDoubleClick(null, second())).toBe(false);
    expect(isItemDoubleClick(first, second({ itemId: 'b' }))).toBe(false);
  });

  it('does not pair presses 400 ms or more apart', () => {
    expect(isItemDoubleClick(first, second({ at: 1399 }))).toBe(true);
    expect(isItemDoubleClick(first, second({ at: 1400 }))).toBe(false);
  });

  it('does not pair presses more than 6 screen pixels apart (#7)', () => {
    expect(isItemDoubleClick(first, second({ clientX: 206 }))).toBe(true);
    expect(isItemDoubleClick(first, second({ clientX: 207 }))).toBe(false);
    expect(isItemDoubleClick(first, second({ clientX: 500 }))).toBe(false);
  });

  it('does not pair across another press in between, wherever it was (#112)', () => {
    expect(isItemDoubleClick(first, second({ pressSerial: 9 }))).toBe(false);
  });
});

describe('itemPressBecameDrag', () => {
  it('turns a press into a drag once the held pointer moves 3 screen pixels', () => {
    expect(itemPressBecameDrag(first, 202, 100)).toBe(false);
    expect(itemPressBecameDrag(first, 203, 100)).toBe(true);
  });
});
