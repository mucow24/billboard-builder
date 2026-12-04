import { Graphics } from 'pixi.js';
import { describe, expect, it } from 'vitest';

import { callsNamed, createRecorder } from '../../../test/recorder';

describe('createRecorder over a real Pixi Graphics', () => {
  it('records the chained drawing calls and keeps what they draw', () => {
    const { target: graphics, calls } = createRecorder(new Graphics());
    graphics.rect(0, 0, 10, 20).fill(0xff0000);

    expect(graphics.bounds.width).toBe(10);
    expect(graphics.bounds.height).toBe(20);

    graphics.moveTo(0, 0).lineTo(5, 5).stroke({ width: 2, color: 0x00ff00 });
    expect(calls.map(([name]) => name)).toEqual(['rect', 'fill', 'moveTo', 'lineTo', 'stroke']);
    expect(callsNamed(calls, 'rect')).toEqual([[0, 0, 10, 20]]);
    graphics.destroy();
  });
});
