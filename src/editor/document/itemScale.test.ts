import { describe, expect, it } from 'vitest';

import { createImageItem, createRectangleItem } from './documentDefaults';
import { bakeItemScale, getDrawnSize } from './itemScale';

describe('item scale', () => {
  it('draws an item width * scaleX by height * scaleY', () => {
    const item = createRectangleItem({ width: 200, height: 100, scaleX: 0.5, scaleY: 3 });

    expect(getDrawnSize(item)).toEqual({ width: 100, height: 300 });
  });

  it('bakes the scale into the box and changes nothing else', () => {
    const image = {
      ...createImageItem({
        x: 10,
        y: 20,
        src: 'data:image/png;base64,AAA',
        mimeType: 'image/png',
        width: 160,
        height: 90,
        originalWidth: 160,
        originalHeight: 90,
      }),
      scaleX: 2,
      scaleY: 0.5,
      sourceTransform: { x: -40, y: 0, width: 400, height: 45, rotation: 0 },
    };

    expect(bakeItemScale(image)).toEqual({ ...image, width: 320, height: 45, scaleX: 1, scaleY: 1 });
  });

  it('gives an item without a scale back as it is', () => {
    const item = createRectangleItem({ width: 200, height: 100 });

    expect(bakeItemScale(item)).toBe(item);
  });
});
