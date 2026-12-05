import { Graphics } from 'pixi.js';
import { describe, expect, it } from 'vitest';

import { createRecorder } from '../../../../test/recorder';
import { BROKEN_IMAGE_LINE_PX, drawImagePlaceholder } from './imagePlaceholder';

describe('drawImagePlaceholder', () => {
  it('draws a faint box while the image loads, as before', () => {
    const { target, calls } = createRecorder(new Graphics());
    drawImagePlaceholder(target, 'loading', 80, 40, 1);
    expect(calls).toEqual([
      ['clear'],
      ['rect', 0, 0, 80, 40],
      ['fill', { color: 0x334455, alpha: 0.3 }],
      ['stroke', { color: 0x5588aa, alpha: 0.5, width: 1 }],
    ]);
  });

  it('marks a failed image with a red tint, outline and cross, each line edged in white', () => {
    const { target, calls } = createRecorder(new Graphics());
    drawImagePlaceholder(target, 'error', 80, 40, 1);
    // The white edge runs 1 px outside the red outline and 1 px inside it.
    const lines = (color: number, width: number, alignment: number) => [
      ['rect', 0, 0, 80, 40],
      ['stroke', { color, width, alignment }],
      ['moveTo', 4, 4],
      ['lineTo', 76, 36],
      ['moveTo', 76, 4],
      ['lineTo', 4, 36],
      ['stroke', { color, width }],
    ];
    expect(calls).toEqual([
      ['clear'],
      ['rect', 0, 0, 80, 40],
      ['fill', { color: 0xe00000, alpha: 0.3 }],
      ...lines(0xffffff, 6, 5 / 6),
      ...lines(0xe00000, 4, 1),
    ]);
  });

  it('keeps the lines as thick on screen at every zoom', () => {
    for (const zoom of [0.25, 1, 2]) {
      const { target, calls } = createRecorder(new Graphics());
      drawImagePlaceholder(target, 'error', 4000, 2000, zoom);
      const widths = calls.filter(([name]) => name === 'stroke').map(([, style]) => (style as { width: number }).width * zoom);
      expect(widths).toEqual([6, 6, BROKEN_IMAGE_LINE_PX, BROKEN_IMAGE_LINE_PX]);
    }
  });

  it('keeps the cross inside an image thinner than its lines', () => {
    const { target, calls } = createRecorder(new Graphics());
    drawImagePlaceholder(target, 'error', 6, 40, 1);
    expect(calls).toContainEqual(['moveTo', 3, 3]);
    expect(calls).toContainEqual(['lineTo', 3, 37]);
  });
});
