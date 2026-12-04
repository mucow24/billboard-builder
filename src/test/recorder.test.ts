import { describe, expect, it } from 'vitest';

import { createFakeContext2D } from './fakeCanvasContext';
import { callsNamed, createRecorder } from './recorder';

describe('createRecorder', () => {
  it('records method calls and property sets in order, and no reads', () => {
    const { target: ctx, calls } = createRecorder(createFakeContext2D());
    ctx.fillStyle = '#123456';
    ctx.beginPath();
    ctx.moveTo(1, 2);
    void ctx.fillStyle;
    ctx.fill();

    expect(calls).toEqual([['fillStyle', '#123456'], ['beginPath'], ['moveTo', 1, 2], ['fill']]);
    expect(ctx.fillStyle).toBe('#123456');
  });

  it("returns what the base returns, so a 2D context's state reads back", () => {
    const { target: ctx, calls } = createRecorder(createFakeContext2D());
    ctx.scale(2, 3);

    expect(ctx.getTransform().a).toBe(2);
    expect(ctx.getTransform().d).toBe(3);
    expect(ctx.measureText('abc').width).toBeGreaterThan(0);
    expect(callsNamed(calls, 'scale')).toEqual([[2, 3]]);
    expect(callsNamed(calls, 'getTransform')).toHaveLength(2);
  });

  it('keeps a chain recorded where the base returns itself', () => {
    class Chained {
      steps: string[] = [];
      add(step: string) {
        this.steps.push(step);
        return this;
      }
    }
    const { target, calls } = createRecorder(new Chained());
    target.add('a').add('b');

    expect(calls).toEqual([['add', 'a'], ['add', 'b']]);
    expect(target.steps).toEqual(['a', 'b']);
  });

  it('records the methods an empty base lacks, chained', () => {
    interface Drawing {
      clear(): Drawing;
      rect(x: number, y: number, width: number, height: number): Drawing;
    }
    const { target, calls } = createRecorder<Drawing>();
    target.clear().rect(0, 0, 10, 20);

    expect(calls).toEqual([['clear'], ['rect', 0, 0, 10, 20]]);
  });

  it('is not a thenable, so awaiting it settles and records nothing', async () => {
    const { target, calls } = createRecorder<object>();

    await expect(Promise.resolve(target)).resolves.toBe(target);
    expect(calls).toEqual([]);
  });
});

// A real Pixi Graphics under the recorder: graphicsRecorder.test.ts in
// src/editor/rendering/stage, the one place allowed to import Pixi.
