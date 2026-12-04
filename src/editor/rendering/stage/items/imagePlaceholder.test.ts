import { describe, expect, it } from 'vitest';

import { createRecorder } from '../../../../test/recorder';
import { drawImagePlaceholder } from './imagePlaceholder';

describe('drawImagePlaceholder', () => {
  it('draws a faint box while the image loads, as before', () => {
    const { target, calls } = createRecorder();
    drawImagePlaceholder(target as never, 'loading', 80, 40);
    expect(calls).toEqual([
      ['clear'],
      ['rect', 0, 0, 80, 40],
      ['fill', { color: 0x334455, alpha: 0.3 }],
      ['stroke', { color: 0x5588aa, alpha: 0.5, width: 1 }],
    ]);
  });

  it('draws a red box crossed from corner to corner once it has failed', () => {
    const { target, calls } = createRecorder();
    drawImagePlaceholder(target as never, 'error', 80, 40);
    expect(calls).toEqual([
      ['clear'],
      ['rect', 0, 0, 80, 40],
      ['fill', { color: 0x663333, alpha: 0.3 }],
      ['stroke', { color: 0xcc5555, alpha: 0.8, width: 1 }],
      ['moveTo', 0, 0],
      ['lineTo', 80, 40],
      ['moveTo', 80, 0],
      ['lineTo', 0, 40],
      ['stroke', { color: 0xcc5555, alpha: 0.8, width: 1 }],
    ]);
  });
});
