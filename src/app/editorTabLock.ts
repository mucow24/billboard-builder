/**
 * The Web Lock held by the one tab that works on the stored canvas and the
 * library. Every tab autosaves to the same working copy, so two at once would
 * overwrite each other's work.
 */
export const EDITOR_TAB_LOCK_NAME = 'billboard-builder-editor';

/** How long startup waits for the lock before it says another tab has it. A reload's old page lets go sooner. */
export const OTHER_TAB_NOTICE_DELAY_MS = 300;

const granted = new WeakMap<LockManager, Promise<void>>();

/**
 * Resolves once this tab holds the editor's lock, which it then keeps until
 * the page goes away. The request is queued: while another tab holds the lock
 * this waits, and resolves by itself when that tab closes.
 *
 * Asks once per page, whoever calls: StrictMode mounts the app twice in
 * development, and a second request would queue behind the first and wait
 * for this very tab. Both mounts get the same promise.
 *
 * When the request itself fails, it resolves with a warning: an editor that
 * never starts would be worse than two tabs.
 */
export function holdEditorTabLock(locks: LockManager = navigator.locks): Promise<void> {
  let held = granted.get(locks);
  if (!held) {
    held = new Promise<void>((resolve) => {
      locks
        .request(EDITOR_TAB_LOCK_NAME, () => {
          resolve();
          // Never settles, so the lock is released only with the page.
          return new Promise<never>(() => {});
        })
        .catch((error: unknown) => {
          console.warn('The editor started without the lock that keeps it to one tab.', error);
          resolve();
        });
    });
    granted.set(locks, held);
  }
  return held;
}
