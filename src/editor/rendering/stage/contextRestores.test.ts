import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ApplicationRef } from '@pixi/react';

import { useContextRestores } from './contextRestores';

describe('useContextRestores (B92)', () => {
  it('counts the times the stage canvas gets its WebGL context back, once the renderer is ready, until it unmounts', () => {
    const canvas = document.createElement('canvas');
    const appRef = { current: { getCanvas: () => canvas } as unknown as ApplicationRef };
    const restore = () => act(() => void canvas.dispatchEvent(new Event('webglcontextrestored')));

    const { result, rerender, unmount } = renderHook(({ ready }) => useContextRestores(appRef, ready), {
      initialProps: { ready: false },
    });
    restore();
    expect(result.current).toBe(0);

    rerender({ ready: true });
    restore();
    restore();
    expect(result.current).toBe(2);
    canvas.dispatchEvent(new Event('webglcontextlost'));
    expect(result.current).toBe(2);

    unmount();
    restore();
  });
});
