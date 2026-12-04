import { describe, expect, it } from 'vitest';

import { holdsValues, isSameValue, keepIfSame, mapKeepingIdentity } from './keepIdentity';

describe('isSameValue', () => {
  it('holds for equal primitives, and for objects and arrays holding them under the same keys', () => {
    expect(isSameValue(1, 1)).toBe(true);
    expect(isSameValue(Number.NaN, Number.NaN)).toBe(true);
    expect(isSameValue({ a: 1, b: [{ c: 'x' }] }, { a: 1, b: [{ c: 'x' }] })).toBe(true);
    expect(isSameValue({ a: undefined }, { a: undefined })).toBe(true);
  });

  it('fails on any difference a saved file would show', () => {
    expect(isSameValue(0, -0)).toBe(false);
    expect(isSameValue({ a: 1 }, { a: 2 })).toBe(false);
    expect(isSameValue({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(isSameValue({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false);
    expect(isSameValue({}, { a: undefined })).toBe(false);
    expect(isSameValue([1, 2], [1, 2, 3])).toBe(false);
    expect(isSameValue({ 0: 'x' }, ['x'])).toBe(false);
    expect(isSameValue(null, {})).toBe(false);
  });
});

describe('keepIfSame', () => {
  it('gives back the input when it holds what the output does, and the output otherwise', () => {
    const input = { a: 1, nested: { b: 2 } };

    expect(keepIfSame(input, { a: 1, nested: { b: 2 } })).toBe(input);
    const output = { a: 1, nested: { b: 3 } };
    expect(keepIfSame(input, output)).toBe(output);
  });
});

describe('holdsValues', () => {
  it('holds when every change is a value the target already has', () => {
    const target = { x: 1, shadow: { blur: 4 }, hidden: undefined };

    expect(holdsValues(target, { x: 1, shadow: { blur: 4 } })).toBe(true);
    expect(holdsValues(target, { hidden: undefined })).toBe(true);
    expect(holdsValues(target, { x: 2 })).toBe(false);
    expect(holdsValues(target, { y: undefined })).toBe(false);
  });
});

describe('mapKeepingIdentity', () => {
  it('returns the list itself when every entry comes back unchanged', () => {
    const nodes = [{ id: 'a' }, { id: 'b' }];

    expect(mapKeepingIdentity(nodes, (node) => node)).toBe(nodes);
    const updated = mapKeepingIdentity(nodes, (node) => (node.id === 'b' ? { id: 'b' } : node));
    expect(updated).not.toBe(nodes);
    expect(updated[0]).toBe(nodes[0]);
  });
});
