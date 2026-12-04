import { describe, expect, it } from 'vitest';

import {
  dropIfDragged,
  isItemDoubleClick,
  pairPress,
  trackPresses,
  type ItemPress,
} from './itemDoubleClick';
import { pairDragged } from './slop';

const first: ItemPress = { itemId: 'a', nodeId: 'a', at: 1000, clientX: 200, clientY: 100, pressSerial: 7 };
const second = (overrides: Partial<ItemPress>): ItemPress => ({
  ...first,
  at: 1200,
  pressSerial: 8,
  ...overrides,
});

describe('isItemDoubleClick', () => {
  it('pairs the next press on the same item, soon and in place', () => {
    expect(isItemDoubleClick(first, second({}))).toBe(true);
    expect(isItemDoubleClick(first, second({ clientX: 204, clientY: 104 }))).toBe(true);
  });

  it('does not pair without a first press, or on another item', () => {
    expect(isItemDoubleClick(null, second({}))).toBe(false);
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

describe('pairDragged', () => {
  it('turns a press into a drag once the held pointer moves 3 screen pixels', () => {
    expect(pairDragged({ x: 200, y: 100 }, { x: 202, y: 100 })).toBe(false);
    expect(pairDragged({ x: 200, y: 100 }, { x: 203, y: 100 })).toBe(true);
  });
});

describe('pairPress', () => {
  it.each([
    ['keeps a press with none before it', null, second({}), false],
    ['pairs the next press, soon and in place', first, second({}), true],
    ['keeps a press on another item', first, second({ itemId: 'b' }), false],
    ['keeps a press 400 ms later', first, second({ at: 1400 }), false],
    ['keeps a press 7 screen pixels away', first, second({ clientX: 207 }), false],
    ['keeps a press after one in between', first, second({ pressSerial: 9 }), false],
  ])('%s', (_case, last, press, isDouble) => {
    expect(pairPress(last, press)).toEqual(
      // A double-click uses both presses up; any other press may be the
      // first half of the next one.
      isDouble ? { last: null, isDouble: true } : { last: press, isDouble: false },
    );
  });
});

describe('dropIfDragged', () => {
  const held = { buttons: 1, clientY: 100 };
  it.each([
    ['has nothing to drop with no press', null, { ...held, clientX: 500 }, null],
    ['keeps the press while the held pointer is still', first, { ...held, clientX: 202 }, first],
    ['drops it once the held pointer is 3 pixels away', first, { ...held, clientX: 203 }, null],
    ['keeps it while no button is held', first, { buttons: 0, clientX: 500, clientY: 100 }, first],
    ['keeps it while only the right button is held', first, { buttons: 2, clientX: 500, clientY: 100 }, first],
  ])('%s', (_case, last, move, kept) => {
    expect(dropIfDragged(last, move)).toBe(kept);
  });
});

describe('trackPresses', () => {
  const pointer = (type: string, init: { buttons: number; clientX: number; clientY: number }) =>
    Object.assign(new Event(type), init);

  it('counts every press and drops a press that turns into a drag, until stopped', () => {
    const target = new EventTarget();
    const lastClickRef = { current: first as ItemPress | null };
    const pressSerialRef = { current: 7 };
    const stop = trackPresses(target, lastClickRef, pressSerialRef);

    target.dispatchEvent(pointer('pointerdown', { buttons: 1, clientX: 0, clientY: 0 }));
    expect(pressSerialRef.current).toBe(8);
    target.dispatchEvent(pointer('pointermove', { buttons: 1, clientX: 202, clientY: 100 }));
    expect(lastClickRef.current).toBe(first);
    target.dispatchEvent(pointer('pointermove', { buttons: 1, clientX: 203, clientY: 100 }));
    expect(lastClickRef.current).toBeNull();

    stop();
    lastClickRef.current = first;
    target.dispatchEvent(pointer('pointerdown', { buttons: 1, clientX: 0, clientY: 0 }));
    target.dispatchEvent(pointer('pointermove', { buttons: 1, clientX: 500, clientY: 100 }));
    expect(pressSerialRef.current).toBe(8);
    expect(lastClickRef.current).toBe(first);
  });
});

// The crop overlay commits on a double-click of the image. It used to pair
// any two presses within 400 ms (INT/G0), so a press, a pan drag and another
// press came out as a double-click and ended the crop.
describe('pairing a run of presses and moves', () => {
  type Step = ['press', number, number, number] | ['move', number, number];

  function doubles(steps: Step[]): number {
    let last: ItemPress | null = null;
    let serial = 0;
    let count = 0;
    for (const step of steps) {
      if (step[0] === 'move') {
        last = dropIfDragged(last, { buttons: 1, clientX: step[1], clientY: step[2] });
        continue;
      }
      serial += 1;
      const [, at, clientX, clientY] = step;
      const paired = pairPress(last, { itemId: 'crop', nodeId: 'crop', at, clientX, clientY, pressSerial: serial });
      last = paired.last;
      if (paired.isDouble) count += 1;
    }
    return count;
  }

  it('makes a double-click of two still presses', () => {
    expect(doubles([['press', 0, 50, 50], ['press', 200, 50, 50]])).toBe(1);
  });

  it('makes none of a press, a drag and a press within 400 ms', () => {
    expect(doubles([['press', 0, 50, 50], ['move', 80, 50], ['press', 200, 80, 50]])).toBe(0);
    // Dragged back to where it started: the drag still counts.
    expect(
      doubles([['press', 0, 50, 50], ['move', 80, 50], ['move', 50, 50], ['press', 200, 50, 50]]),
    ).toBe(0);
  });

  it('makes one double-click of three quick still presses, not two', () => {
    expect(doubles([['press', 0, 50, 50], ['press', 100, 50, 50], ['press', 200, 50, 50]])).toBe(1);
  });
});
