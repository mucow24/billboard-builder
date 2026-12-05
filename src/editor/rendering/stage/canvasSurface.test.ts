import { describe, expect, it } from 'vitest';
import type { FederatedEvent } from 'pixi.js';

import { isCanvasSurface } from './canvasSurface';

const pressOn = (label: string) => ({ target: { label } }) as unknown as Pick<FederatedEvent, 'target'>;

describe('isCanvasSurface', () => {
  it.each(['canvas-surface', 'canvas-background', 'canvas-backdrop', 'event-root'])(
    'takes a press on %s for the canvas surface',
    (label) => {
      expect(isCanvasSurface(pressOn(label))).toBe(true);
    },
  );

  it('takes a press with no target for the canvas surface', () => {
    expect(isCanvasSurface({ target: null } as unknown as Pick<FederatedEvent, 'target'>)).toBe(true);
  });

  it.each(['editor-overlays', 'veiled-content', ''])('takes a press on %j for something else', (label) => {
    expect(isCanvasSurface(pressOn(label))).toBe(false);
  });
});
