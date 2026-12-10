import { act, renderHook } from '@testing-library/react';
import { useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApplicationRef } from '@pixi/react';
import type { Application } from 'pixi.js';

import { stageFramesOf, type StageFrames } from './drawOnChange';
import { freeIdleInPools } from './pooledTextures';
import { useTextTexturesFreedAfterRedraw } from './textTexturesAfterRedraw';

vi.mock(import('./drawOnChange'), () => ({ stageFramesOf: vi.fn() }));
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

afterEach(() => {
  vi.clearAllMocks();
});

describe('useTextTexturesFreedAfterRedraw (B91)', () => {
  it('frees what the pools hold idle once a frame shows the text drawn for the resolution, each time it changes', () => {
    const stage = fakeApp();
    const { rerender, unmount } = renderHook(({ key }) => useTextTexturesFreedAfterRedraw(stage.appRef, true, key), {
      initialProps: { key: '0.92@1' },
    });
    // No frame drawn yet: the old pictures are not back in the pools.
    stage.tick(false);
    expect(freeIdleInPools).not.toHaveBeenCalled();
    stage.tick(true);
    expect(freeIdleInPools).toHaveBeenCalledOnce();
    expect(stage.listeners.size).toBe(0);

    rerender({ key: '3.94@1' });
    stage.tick(true);
    expect(freeIdleInPools).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('waits for nothing while the renderer is not ready, and waits once when the resolution changes again', () => {
    const stage = fakeApp();
    const { rerender, unmount } = renderHook(
      ({ ready, key }) => useTextTexturesFreedAfterRedraw(stage.appRef, ready, key),
      { initialProps: { ready: false, key: 'a' } },
    );
    expect(stage.listeners.size).toBe(0);
    rerender({ ready: true, key: 'a' });
    rerender({ ready: true, key: 'b' });
    expect(stage.listeners.size).toBe(1);
    stage.tick(true);
    expect(freeIdleInPools).toHaveBeenCalledOnce();
    unmount();
  });

  it('removes its wait for a frame when it is unmounted', () => {
    const stage = fakeApp();
    const { unmount } = renderHook(() => useTextTexturesFreedAfterRedraw(stage.appRef, true, 'a'));
    expect(stage.listeners.size).toBe(1);
    unmount();
    expect(stage.listeners.size).toBe(0);
  });

  // B105: the frame that draws the text at the new resolution can come
  // before React runs a passive effect (a busy machine lets it in first).
  // Counting frames from there waited for a frame after it, which the stage,
  // drawing only on a change, never drew.
  it('frees after the frame that follows its commit, even when that frame comes before the commit\'s passive effects', () => {
    const stage = fakeApp();
    // A child's passive effect runs before its parent's: it stands for the frame drawn in between.
    function FrameBeforeEffects() {
      useEffect(() => stage.tick(true), []);
      return null;
    }
    function Scene() {
      useTextTexturesFreedAfterRedraw(stage.appRef, true, '3@1.5');
      return <FrameBeforeEffects />;
    }
    const root = createRoot(document.createElement('div'));
    act(() => root.render(<Scene />));
    expect(freeIdleInPools).toHaveBeenCalledOnce();
    expect(stage.listeners.size).toBe(0);
    act(() => root.unmount());
  });

  // B105, in the review of its first fix: @pixi/react renders the items in
  // a React root of its own, which commits after the page's. The hook sits in
  // that root, so a frame drawn between the two commits (a hover, or a frame
  // let in first on a busy machine) is not taken for the one that draws the
  // text again.
  it('counts frames from the commit of the root that draws the text, not from the page\'s', () => {
    const stage = fakeApp();
    const pixi: Root = createRoot(document.createElement('div'));
    // What the scene hands the items' root: the text's resolution, and this hook beside the items.
    function Freed({ resolutionKey }: { resolutionKey: string }) {
      useTextTexturesFreedAfterRedraw(stage.appRef, true, resolutionKey);
      return null;
    }
    const scene = (key: string) => <Freed resolutionKey={key} />;
    act(() => pixi.render(scene('1@1.5')));
    stage.tick(true);
    expect(freeIdleInPools).toHaveBeenCalledOnce();

    // The page commits the settled zoom; a frame is drawn before the items' root commits it.
    stage.tick(true);
    expect(freeIdleInPools).toHaveBeenCalledOnce();
    act(() => pixi.render(scene('3@1.5')));
    expect(freeIdleInPools).toHaveBeenCalledOnce();
    // The frame that draws the text at 3 x 1.5: the old pictures are back in the pools now.
    stage.tick(true);
    expect(freeIdleInPools).toHaveBeenCalledTimes(2);
    act(() => pixi.unmount());
  });
});
