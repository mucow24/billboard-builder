import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApplicationRef } from '@pixi/react';
import type { Application } from 'pixi.js';

import { stageFramesOf, type StageFrames } from './drawOnChange';
import { whenTextsDrawn } from './items/exportTextResolution';
import { freeIdleInPools } from './pooledTextures';
import { useTextTexturesFreedAfterRedraw } from './textTexturesAfterRedraw';

vi.mock(import('./drawOnChange'), () => ({ stageFramesOf: vi.fn() }));
vi.mock(import('./items/exportTextResolution'), () => ({ whenTextsDrawn: vi.fn() }));
vi.mock(import('./pooledTextures'), () => ({ freeIdleInPools: vi.fn() }));

/** An application whose ticker runs its listeners when `tick` is called, and whose stage has drawn `drawn` frames. */
function fakeApp() {
  const listeners = new Set<() => void>();
  const frames = { drawn: 0 } as { drawn: number } & StageFrames;
  const app = {
    ticker: {
      add: (listener: () => void) => listeners.add(listener),
      remove: (listener: () => void) => listeners.delete(listener),
    },
  } as unknown as Application;
  vi.mocked(stageFramesOf).mockReturnValue(frames);
  const appRef = { current: { getApplication: () => app } as unknown as ApplicationRef };
  return {
    appRef,
    listeners,
    /** One tick of the ticker, after a frame was drawn or not. */
    tick(drawnFrame: boolean) {
      if (drawnFrame) frames.drawn += 1;
      for (const listener of [...listeners]) listener();
    },
  };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.clearAllMocks();
});

describe('useTextTexturesFreedAfterRedraw (B91)', () => {
  it('frees what the pools hold idle once the text is drawn for the resolution and a frame shows it, each time it changes', async () => {
    const stage = fakeApp();
    vi.mocked(whenTextsDrawn).mockResolvedValue();

    const { rerender, unmount } = renderHook(({ key }) => useTextTexturesFreedAfterRedraw(stage.appRef, true, key), {
      initialProps: { key: '0.92@1' },
    });
    await flush();
    // No frame drawn yet: the old pictures are not back in the pools.
    stage.tick(false);
    expect(freeIdleInPools).not.toHaveBeenCalled();
    stage.tick(true);
    expect(freeIdleInPools).toHaveBeenCalledOnce();
    expect(stage.listeners.size).toBe(0);

    rerender({ key: '3.94@1' });
    await flush();
    stage.tick(true);
    expect(freeIdleInPools).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('waits for nothing while the renderer is not ready, and waits once when the resolution changes again', async () => {
    const stage = fakeApp();
    let drawn = () => {};
    vi.mocked(whenTextsDrawn).mockReturnValue(new Promise<void>((resolve) => (drawn = resolve)));

    const { rerender, unmount } = renderHook(
      ({ ready, key }) => useTextTexturesFreedAfterRedraw(stage.appRef, ready, key),
      { initialProps: { ready: false, key: 'a' } },
    );
    expect(whenTextsDrawn).not.toHaveBeenCalled();

    rerender({ ready: true, key: 'a' });
    expect(whenTextsDrawn).toHaveBeenCalledOnce();
    // Another resolution before the text was drawn for this one: this wait is dropped for the new one's.
    rerender({ ready: true, key: 'b' });
    drawn();
    await flush();
    expect(stage.listeners.size).toBe(1);
    stage.tick(true);
    expect(freeIdleInPools).toHaveBeenCalledOnce();
    unmount();
  });

  it('leaves the pools alone when the text is not drawn in time', async () => {
    const stage = fakeApp();
    vi.mocked(whenTextsDrawn).mockRejectedValue(new Error('timeout'));

    const { unmount } = renderHook(() => useTextTexturesFreedAfterRedraw(stage.appRef, true, 'a'));
    await flush();
    stage.tick(true);
    expect(stage.listeners.size).toBe(0);
    expect(freeIdleInPools).not.toHaveBeenCalled();
    unmount();
  });

  it('removes its wait for a frame when it is unmounted', async () => {
    const stage = fakeApp();
    vi.mocked(whenTextsDrawn).mockResolvedValue();

    const { unmount } = renderHook(() => useTextTexturesFreedAfterRedraw(stage.appRef, true, 'a'));
    await flush();
    expect(stage.listeners.size).toBe(1);
    unmount();
    expect(stage.listeners.size).toBe(0);
  });
});
