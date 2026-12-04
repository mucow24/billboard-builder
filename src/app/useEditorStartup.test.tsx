import { act, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeLockManager } from '../test/fakeWebLocks';
import { EDITOR_TAB_LOCK_NAME } from './editorTabLock';
import type { EditorStartupDeps } from './editorStartup';
import { useEditorStartup } from './useEditorStartup';

const { runEditorStartup } = vi.hoisted(() => ({
  runEditorStartup: vi.fn(async (deps: EditorStartupDeps) => {
    deps.onCanvasReady();
    deps.onFontsReady();
  }),
}));

vi.mock(import('./editorStartup'), () => ({ runEditorStartup }));

let locks: FakeLockManager;

/**
 * Plays another tab of the app, which holds the editor's lock until `close` is
 * called. `closed` resolves once it has let go of the lock.
 */
function openOtherTab() {
  let close = () => {};
  const closed = locks.request(EDITOR_TAB_LOCK_NAME, () => new Promise<void>((resolve) => (close = resolve)));
  return { close: () => close(), closed };
}

async function advance(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

beforeEach(() => {
  vi.useFakeTimers();
  runEditorStartup.mockClear();
  locks = new FakeLockManager();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useEditorStartup', () => {
  it('starts the editor once it holds the lock, once under StrictMode, and keeps the lock', async () => {
    const { result } = renderHook(useEditorStartup, { wrapper: StrictMode });
    await advance(1000);

    expect(result.current).toEqual({ canvasReady: true, fontsReady: true, otherTabOpen: false });
    expect(runEditorStartup).toHaveBeenCalledTimes(1);
    expect(locks.requested).toEqual([EDITOR_TAB_LOCK_NAME]);

    // The lock is still held: a second tab waits for it, its request neither
    // granted nor failed.
    let secondTabStarted = false;
    const secondTab = locks.request(EDITOR_TAB_LOCK_NAME, () => {
      secondTabStarted = true;
    });
    await advance(1000);
    expect(secondTabStarted).toBe(false);
    await expect(Promise.race([secondTab.then(() => 'settled'), 'waiting'])).resolves.toBe('waiting');
  });

  it('reads nothing and shows the notice while another tab holds the lock, and starts when it closes', async () => {
    const otherTab = openOtherTab();
    const { result } = renderHook(useEditorStartup, { wrapper: StrictMode });

    await advance(299);
    expect(result.current.otherTabOpen).toBe(false);
    await advance(1);
    expect(result.current).toEqual({ canvasReady: false, fontsReady: false, otherTabOpen: true });
    await advance(10_000);
    expect(runEditorStartup).not.toHaveBeenCalled();

    otherTab.close();
    await advance(0);

    expect(result.current).toEqual({ canvasReady: true, fontsReady: true, otherTabOpen: false });
    expect(runEditorStartup).toHaveBeenCalledTimes(1);
    await otherTab.closed;
  });

  it('shows no notice when the lock is released within the delay, as on a reload', async () => {
    const previousPage = openOtherTab();
    const { result } = renderHook(useEditorStartup, { wrapper: StrictMode });
    const noticeShown: boolean[] = [];

    await advance(200);
    noticeShown.push(result.current.otherTabOpen);
    previousPage.close();
    await advance(1000);
    noticeShown.push(result.current.otherTabOpen);

    expect(noticeShown).toEqual([false, false]);
    expect(result.current.canvasReady).toBe(true);
    await previousPage.closed;
  });

  it('starts nothing after unmounting while it waited for the lock', async () => {
    const otherTab = openOtherTab();
    const { unmount } = renderHook(useEditorStartup);
    await advance(500);

    unmount();
    otherTab.close();
    await advance(1000);

    expect(runEditorStartup).not.toHaveBeenCalled();
    await otherTab.closed;
  });
});
