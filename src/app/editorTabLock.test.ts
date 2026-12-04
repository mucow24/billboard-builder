import { describe, expect, it, vi } from 'vitest';

import { FakeLockManager } from '../test/fakeWebLocks';
import { EDITOR_TAB_LOCK_NAME, holdEditorTabLock } from './editorTabLock';

describe('holdEditorTabLock', () => {
  it('asks for the lock once per page, however often it is called', async () => {
    const locks = new FakeLockManager();

    const first = holdEditorTabLock(locks.asLockManager());
    const second = holdEditorTabLock(locks.asLockManager());

    expect(second).toBe(first);
    await expect(first).resolves.toBeUndefined();
    expect(locks.requested).toEqual([EDITOR_TAB_LOCK_NAME]);
  });

  it('waits while another tab holds the lock, and resolves when that tab lets go', async () => {
    const locks = new FakeLockManager();
    let closeOtherTab = () => {};
    const otherTab = locks.request(
      EDITOR_TAB_LOCK_NAME,
      () => new Promise<void>((resolve) => (closeOtherTab = resolve)),
    );
    let held = false;

    const holding = holdEditorTabLock(locks.asLockManager()).then(() => (held = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(held).toBe(false);

    closeOtherTab();
    await Promise.all([otherTab, holding]);
    expect(held).toBe(true);
  });

  it('resolves with a warning when the request fails, so the editor still starts', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failure = new DOMException('Locks are not allowed here.', 'SecurityError');
    const locks = { request: vi.fn().mockRejectedValue(failure) } as unknown as LockManager;

    await expect(holdEditorTabLock(locks)).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      'The editor started without the lock that keeps it to one tab.',
      failure,
    );
    warn.mockRestore();
  });

  it('resolves with one warning where the browser has no Web Locks, so the editor still starts', async () => {
    // An insecure context, such as the dev server opened over http by LAN address.
    vi.stubGlobal('navigator', { ...navigator, locks: undefined });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(holdEditorTabLock()).resolves.toBeUndefined();
    // StrictMode's second mount asks again.
    await expect(holdEditorTabLock()).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      'The editor started without the lock that keeps it to one tab: this browser has no Web Locks here.',
    );
    warn.mockRestore();
    vi.unstubAllGlobals();
  });
});
