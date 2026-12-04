export const EDITOR_DATABASE_NAME = 'billboard-builder';
export const CANVAS_STORE_NAME = 'canvas';
export const UPLOADED_FONT_STORE_NAME = 'uploaded-fonts';
const OBJECT_STORE_NAMES = [CANVAS_STORE_NAME, UPLOADED_FONT_STORE_NAME] as const;
const EDITOR_DATABASE_VERSION = 2;

export type EditorObjectStoreName = (typeof OBJECT_STORE_NAMES)[number];

export function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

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
    request.onerror = () => {
      reject(request.error ?? new Error('Failed to open IndexedDB database.'));
    };
    request.onupgradeneeded = () => {
      ensureObjectStores(request.result);
    };
    request.onsuccess = () => {
      resolve(request.result);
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
  return openEditorDatabase().then(
    (database) =>
      new Promise<T>((resolve, reject) => {
        let transaction: IDBTransaction;
        try {
          transaction = database.transaction(storeName, mode);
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
          outcome = operations(transaction.objectStore(storeName));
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

/**
 * Runs several requests against one object store in a single transaction, so
 * they are all stored or none is. Resolves once the transaction has completed.
 */
export function withEditorStoreTransaction(
  storeName: EditorObjectStoreName,
  operations: (store: IDBObjectStore) => void,
): Promise<void> {
  return openEditorDatabase().then(
    (database) =>
      new Promise<void>((resolve, reject) => {
        const fail = (error: unknown) => {
          database.close();
          reject(error);
        };
        let transaction: IDBTransaction;
        try {
          transaction = database.transaction(storeName, 'readwrite');
          transaction.oncomplete = () => {
            database.close();
            resolve();
          };
          transaction.onerror = () => {
            fail(transaction.error ?? new Error('IndexedDB transaction failed.'));
          };
          transaction.onabort = () => {
            fail(transaction.error ?? new Error('IndexedDB transaction aborted.'));
          };
          operations(transaction.objectStore(storeName));
        } catch (error) {
          fail(error);
        }
      }),
  );
}

export function withEditorObjectStore<T>(
  storeName: EditorObjectStoreName,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openEditorDatabase().then(
    (database) =>
      new Promise<T>((resolve, reject) => {
        const transaction = database.transaction(storeName, mode);
        const store = transaction.objectStore(storeName);
        const request = operation(store);

        request.onerror = () => {
          reject(request.error ?? new Error('IndexedDB request failed.'));
        };
        request.onsuccess = () => {
          resolve(request.result);
        };
        transaction.oncomplete = () => {
          database.close();
        };
        transaction.onerror = () => {
          reject(transaction.error ?? new Error('IndexedDB transaction failed.'));
        };
        transaction.onabort = () => {
          reject(transaction.error ?? new Error('IndexedDB transaction aborted.'));
        };
      }),
  );
}
