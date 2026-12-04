import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, vi } from 'vitest';

/**
 * Gives each test of the calling file an empty in-memory IndexedDB
 * (`fake-indexeddb`), in place of the one the file shares (`setup.ts`).
 * Stores open the database through `indexedDB` on every operation, so the
 * default services use it too.
 *
 * Use real timers in these tests. `fake-indexeddb` completes requests on
 * macrotasks (`setImmediate`), which `vi.useFakeTimers()` freezes.
 */
export function freshIndexedDbPerTest() {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });
}

/**
 * Deletes the database `name` and says whether that had to wait: `blocked`
 * when a connection to it is still open, `deleted` when none is. A connection
 * left open is never closed, so a blocked delete is reported, not awaited.
 */
export function deleteDatabase(name: string): Promise<'deleted' | 'blocked'> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onblocked = () => resolve('blocked');
    request.onsuccess = () => resolve('deleted');
    request.onerror = () => reject(request.error);
  });
}

/** Creates the database `name` at `version` with `storeNames`, with `records` in the first store. */
export function createDatabase(
  name: string,
  version: number,
  storeNames: string[],
  records: Record<string, unknown> = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = () => {
      const stores = storeNames.map((storeName) => request.result.createObjectStore(storeName));
      for (const [key, value] of Object.entries(records)) {
        stores[0].put(value, key);
      }
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}
