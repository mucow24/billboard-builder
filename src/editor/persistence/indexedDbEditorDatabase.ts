export const EDITOR_DATABASE_NAME = 'billboard-builder';
export const CANVAS_STORE_NAME = 'canvas';
export const UPLOADED_FONT_STORE_NAME = 'uploaded-fonts';
const OBJECT_STORE_NAMES = [CANVAS_STORE_NAME, UPLOADED_FONT_STORE_NAME] as const;
/**
 * Every upgrade creates the stores that are missing and touches nothing else.
 * Version 3 exists only to run that again: a version-2 database could lack a
 * store, and nothing upgraded it.
 */
const EDITOR_DATABASE_VERSION = 3;

export type EditorObjectStoreName = (typeof OBJECT_STORE_NAMES)[number];

/** Opens that wait for a connection to an older version to close. */
const blockedOpens = new Set<IDBOpenDBRequest>();
const upgradeBlockedListeners = new Set<(blocked: boolean) => void>();

function setOpenBlocked(request: IDBOpenDBRequest, blocked: boolean) {
  const wasBlocked = blockedOpens.size > 0;
  if (blocked) {
    blockedOpens.add(request);
  } else {
    blockedOpens.delete(request);
  }
  const isBlocked = blockedOpens.size > 0;
  if (isBlocked !== wasBlocked) {
    for (const listener of upgradeBlockedListeners) {
      listener(isBlocked);
    }
  }
}

/**
 * Calls `listener` with true when opening the database has to wait because
 * another tab holds a connection to an older version and does not close it
 * (a build from before version 3, which did not listen for that), and with
 * false once no open waits any more: the open then goes on by itself.
 * Returns a function that stops the calls.
 */
export function onUpgradeBlockedChange(listener: (blocked: boolean) => void): () => void {
  upgradeBlockedListeners.add(listener);
  return () => {
    upgradeBlockedListeners.delete(listener);
  };
}

export function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

/** Creates the stores the database lacks. Never deletes or rewrites a record. */
function ensureObjectStores(database: IDBDatabase) {
  for (const storeName of OBJECT_STORE_NAMES) {
    if (!database.objectStoreNames.contains(storeName)) {
      database.createObjectStore(storeName);
    }
  }
}

function openEditorDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB is unavailable.'));
      return;
    }

    const request = indexedDB.open(EDITOR_DATABASE_NAME, EDITOR_DATABASE_VERSION);
    request.onblocked = () => {
      setOpenBlocked(request, true);
    };
    request.onerror = () => {
      setOpenBlocked(request, false);
      reject(request.error ?? new Error('Failed to open IndexedDB database.'));
    };
    request.onupgradeneeded = () => {
      ensureObjectStores(request.result);
    };
    request.onsuccess = () => {
      setOpenBlocked(request, false);
      const database = request.result;
      // A newer build is upgrading the database: close, so that it is not kept
      // waiting. A transaction under way still finishes first.
      database.onversionchange = () => {
        database.close();
      };
      resolve(database);
    };
  });
}

/**
 * What `runTransaction` resolves with, as its `operations` return it:
 * - a request: the request's result;
 * - a function: what it returns, called once the transaction has committed.
 *   Use it when request callbacks decide the answer, as in a read, then a
 *   write that depends on what was read, in the same transaction;
 * - nothing: `undefined`.
 */
export type TransactionOutcome<T> = IDBRequest<T> | (() => T) | void;

function readOutcome<T>(outcome: TransactionOutcome<T>): T {
  if (typeof outcome === 'function') {
    return outcome();
  }
  return outcome === undefined ? (undefined as T) : outcome.result;
}

/**
 * Runs `operations` in one transaction on one object store of the editor
 * database, so every request they queue is stored or none is. The one way
 * the editor reads and writes IndexedDB.
 *
 * - Resolves when the transaction has committed, never earlier: once the
 *   promise resolves, every later transaction sees the write.
 * - Rejects when the database cannot be opened or has no such store, when
 *   `operations` throw (the transaction is aborted, so nothing is stored),
 *   when the transaction aborts (a failed request aborts it unless its
 *   `onerror` calls `preventDefault()`), or when the outcome function throws.
 * - Closes the database on every one of those paths.
 *
 * `operations` run synchronously while the transaction is active. Queue
 * further requests from a request's `onsuccess`, not after an `await`: the
 * transaction commits as soon as no request is pending.
 *
 * Tests: IndexedDB in Node is `fake-indexeddb`, which completes requests on
 * macrotasks, so tests that reach this run on real timers.
 */
export function runTransaction<T = void>(
  storeName: EditorObjectStoreName,
  mode: IDBTransactionMode,
  operations: (store: IDBObjectStore) => TransactionOutcome<T>,
): Promise<T> {
  return runTransactionOnStores([storeName], mode, (transaction) =>
    operations(transaction.objectStore(storeName)),
  );
}

/**
 * `runTransaction` on several object stores at once, for a change that must
 * be stored whole across them, such as moving a record of one into a
 * set-aside record of another: `operations` get the transaction, and each
 * store from it by name.
 */
export function runTransactionOnStores<T = void>(
  storeNames: readonly EditorObjectStoreName[],
  mode: IDBTransactionMode,
  operations: (transaction: IDBTransaction) => TransactionOutcome<T>,
): Promise<T> {
  return openEditorDatabase().then(
    (database) =>
      new Promise<T>((resolve, reject) => {
        let transaction: IDBTransaction;
        try {
          transaction = database.transaction([...storeNames], mode);
        } catch (error) {
          database.close();
          reject(error);
          return;
        }

        let outcome: TransactionOutcome<T>;
        let thrown: { error: unknown } | null = null;
        transaction.oncomplete = () => {
          database.close();
          try {
            resolve(readOutcome(outcome));
          } catch (error) {
            reject(error);
          }
        };
        transaction.onabort = () => {
          database.close();
          reject(
            thrown ? thrown.error : (transaction.error ?? new Error('IndexedDB transaction aborted.')),
          );
        };

        try {
          outcome = operations(transaction);
        } catch (error) {
          thrown = { error };
          try {
            transaction.abort();
          } catch {
            // `operations` aborted it themselves before throwing.
          }
        }
      }),
  );
}
