import { describe, expect, it } from 'vitest';

import { createRectangleItem } from './documentDefaults';
import { freePlacement } from './freePlacement';
import { createGroupNode } from './sceneGraph';

describe('freePlacement (B82)', () => {
  it('keeps the start on an empty canvas or a free spot', () => {
    expect(freePlacement([], { x: 60, y: 120 })).toEqual({ x: 60, y: 120 });
    expect(freePlacement([createRectangleItem({ x: 61, y: 120 })], { x: 60, y: 120 })).toEqual({ x: 60, y: 120 });
  });

  it('steps down and right past every item with its corner on the spot, in groups too', () => {
    const nodes = [
      createRectangleItem({ x: 60, y: 120 }),
      createGroupNode([createRectangleItem({ x: 84, y: 144 })]),
    ];
    expect(freePlacement(nodes, { x: 60, y: 120 })).toEqual({ x: 108, y: 168 });
  });
});
