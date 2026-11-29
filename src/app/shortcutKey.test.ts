import { describe, expect, it } from 'vitest';

import { getShortcutKey } from './shortcutKey';

function key(init: KeyboardEventInit) {
  return getShortcutKey(new KeyboardEvent('keydown', init));
}

describe('getShortcutKey', () => {
  it('takes a Latin letter as it is typed, wherever its key is', () => {
    expect(key({ key: 'S', code: 'KeyS' })).toBe('s');
    // AZERTY: Z is on the key of W.
    expect(key({ key: 'z', code: 'KeyW' })).toBe('z');
  });

  it('finds a non-Latin letter by the position of its key', () => {
    // Russian: the key of S; Greek: the key of Z.
    expect(key({ key: String.fromCodePoint(0x44b), code: 'KeyS' })).toBe('s');
    expect(key({ key: String.fromCodePoint(0x396), code: 'KeyZ' })).toBe('z');
  });

  it('leaves keys that are not letters alone', () => {
    // Dvorak types ";" on the key of Z, Greek types ";" on the key of Q.
    expect(key({ key: ';', code: 'KeyZ' })).toBe(';');
    expect(key({ key: ';', code: 'KeyQ' })).toBe(';');
    expect(key({ key: 'Dead', code: 'KeyE' })).toBe('dead');
    expect(key({ key: ' ', code: 'Space' })).toBe(' ');
    expect(key({ key: 'ArrowUp', code: 'ArrowUp' })).toBe('arrowup');
  });

  it('leaves a letter typed with AltGr alone', () => {
    // Polish: AltGr+Z, which Windows reports as Ctrl+Alt.
    const dottedZ = String.fromCodePoint(0x17c);
    expect(key({ key: dottedZ, code: 'KeyZ', ctrlKey: true, altKey: true })).toBe(dottedZ);
  });
});
