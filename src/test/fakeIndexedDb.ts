import { IDBFactory, IDBKeyRange, IDBObjectStore as FakeIDBObjectStore } from 'fake-indexeddb';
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

/** The requests of an object store that `failStorage` can make fail. */
type StoreRequest = 'get' | 'getAll' | 'getAllKeys' | 'getKey' | 'put' | 'delete' | 'count';

export interface StorageFault {
  /** The object store whose requests fail; any, unless given. */
  readonly store?: string;
  /**
   * Which requests fail, by the key or key range they name; every one,
   * unless given. A string matches a key that starts with it, and a key
   * range whose lower bound does.
   */
  readonly key?: string;
  /** How many requests fail before the store works again; all of them, unless given. */
  readonly times?: number;
  /** What the request throws. A quota error, unless given. */
  readonly error?: Error;
}

/**
 * The error a browser gives a write past its quota. A browser's DOMException
 * is an Error; jsdom's is not, so it is an Error with the browser's name.
 */
export function quotaExceeded(message = 'Quota exceeded.'): Error {
  return Object.assign(new Error(message), { name: 'QuotaExceededError' });
}

/**
 * Makes the `request` requests of the fake IndexedDB fail, where `fault` says,
 * standing in for storage that is full, gone or unreadable. A failure is put
 * here, under the persistence services, never on them (B66): they run as they
 * do in the app. Undone by `vi.restoreAllMocks()`, or by the returned spy's
 * `mockRestore()`.
 *
 * What it does is not quite what a browser does. The request throws when it
 * is made, so a request made in the transaction's own callback fails that
 * transaction with the given error, through `runTransaction`'s thrown-error
 * path. A browser out of quota fails later, by aborting the transaction with
 * `transaction.error` set: the other path. And a request made from another
 * request's `onsuccess` throws inside an event handler, which aborts the
 * transaction with an AbortError rather than the given error: fail an earlier
 * request of that transaction instead.
 */
export function failStorage(request: StoreRequest, fault: StorageFault = {}) {
  const original = FakeIDBObjectStore.prototype[request] as (this: IDBObjectStore, ...args: unknown[]) => unknown;
  let left = fault.times ?? Number.POSITIVE_INFINITY;
  const named = (key: unknown) => {
    if (fault.key === undefined) return true;
    if (typeof key === 'string') return key.startsWith(fault.key);
    return key instanceof IDBKeyRange && typeof key.lower === 'string' && key.lower.startsWith(fault.key);
  };
  // The key is the first argument of every request but put, whose is its second.
  const keyOf = (args: unknown[]) => (request === 'put' ? args[1] : args[0]);
  return vi.spyOn(FakeIDBObjectStore.prototype, request).mockImplementation(function (
    this: IDBObjectStore,
    ...args: unknown[]
  ) {
    if (left > 0 && (fault.store === undefined || this.name === fault.store) && named(keyOf(args))) {
      left -= 1;
      throw fault.error ?? quotaExceeded();
    }
    return original.apply(this, args);
  } as never);
}
