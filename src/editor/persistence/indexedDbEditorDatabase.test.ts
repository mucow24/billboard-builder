import { describe, expect, it, vi } from 'vitest';

import { createDatabase, deleteDatabase, freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import {
  CANVAS_STORE_NAME,
  EDITOR_DATABASE_NAME,
  onUpgradeBlockedChange,
  runTransaction,
  UPLOADED_FONT_STORE_NAME,
} from './indexedDbEditorDatabase';

// Real timers throughout: fake-indexeddb completes requests on macrotasks.
freshIndexedDbPerTest();

function readCanvasKey(key: string): Promise<unknown> {
  return runTransaction<unknown>(CANVAS_STORE_NAME, 'readonly', (store) => store.get(key));
}

/** No connection is left open when the database can be deleted without a `blocked` event. */
async function expectDatabaseClosed() {
  await expect(deleteDatabase(EDITOR_DATABASE_NAME)).resolves.toBe('deleted');
}

describe('runTransaction', () => {
  it('resolves a write only once its transaction has committed, and closes the database', async () => {
    const events: string[] = [];

    const write = runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
      store.transaction.addEventListener('complete', () => events.push('complete'));
      const request = store.put('saved', 'current');
      request.onsuccess = () => events.push('request succeeded');
    });
    void write.then(() => events.push('resolved'));
    await write;

    expect(events).toEqual(['request succeeded', 'complete', 'resolved']);
    await expect(readCanvasKey('current')).resolves.toBe('saved');
    await expectDatabaseClosed();
  });

  it("resolves with a request's result, or with nothing when operations return nothing", async () => {
    await expect(
      runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
        store.put('a', 'first');
        store.put('b', 'second');
      }),
    ).resolves.toBeUndefined();

    await expect(
      runTransaction(CANVAS_STORE_NAME, 'readonly', (store) => store.getAllKeys()),
    ).resolves.toEqual(['first', 'second']);
    await expectDatabaseClosed();
  });

  it('reads, then writes what it read, in one transaction, and resolves with what the function returns', async () => {
    await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
      store.put('unreadable', 'current');
    });

    const moved = runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
      let found: unknown = null;
      const request = store.get('current');
      request.onsuccess = () => {
        found = request.result;
        store.put(found, 'set-aside');
        store.delete('current');
      };
      return () => found;
    });

    await expect(moved).resolves.toBe('unreadable');
    await expect(readCanvasKey('current')).resolves.toBeUndefined();
    await expect(readCanvasKey('set-aside')).resolves.toBe('unreadable');
    await expectDatabaseClosed();
  });

  it('rejects with what operations throw, stores none of their writes, and closes the database', async () => {
    const failure = new Error('operations failed');

    await expect(
      runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
        store.put('half', 'current');
        throw failure;
      }),
    ).rejects.toBe(failure);

    await expect(readCanvasKey('current')).resolves.toBeUndefined();
    await expectDatabaseClosed();
  });

  it('rejects with the error of a failed request, rolls back the transaction and closes the database', async () => {
    await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
      store.put('kept', 'existing');
    });

    await expect(
      runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
        store.put('rolled back', 'current');
        // `add` fails on a key that exists, which aborts the transaction.
        store.add('duplicate', 'existing');
      }),
    ).rejects.toMatchObject({ name: 'ConstraintError' });

    await expect(readCanvasKey('current')).resolves.toBeUndefined();
    await expect(readCanvasKey('existing')).resolves.toBe('kept');
    await expectDatabaseClosed();
  });

  it('rejects when operations abort the transaction, and closes the database', async () => {
    await expect(
      runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
        store.put('aborted', 'current');
        store.transaction.abort();
      }),
    ).rejects.toThrow('IndexedDB transaction aborted.');

    await expect(readCanvasKey('current')).resolves.toBeUndefined();
    await expectDatabaseClosed();
  });

  it('rejects when the outcome function throws after the commit, and closes the database', async () => {
    const failure = new Error('outcome failed');

    await expect(
      runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
        store.put('committed', 'current');
        return () => {
          throw failure;
        };
      }),
    ).rejects.toBe(failure);

    await expect(readCanvasKey('current')).resolves.toBe('committed');
    await expectDatabaseClosed();
  });

  it('rejects when the database has no such store, and closes the database', async () => {
    // A database at the current version that lacks a store is never upgraded.
    await createDatabase(EDITOR_DATABASE_NAME, 3, [CANVAS_STORE_NAME]);

    await expect(
      runTransaction(UPLOADED_FONT_STORE_NAME, 'readonly', (store) => store.getAllKeys()),
    ).rejects.toMatchObject({ name: 'NotFoundError' });
    await expectDatabaseClosed();
  });

  it('rejects when IndexedDB is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);

    await expect(readCanvasKey('current')).rejects.toThrow('IndexedDB is unavailable.');
  });

  it('upgrades a version-1 database: adds the uploaded-fonts store and keeps the canvas records', async () => {
    await createDatabase(EDITOR_DATABASE_NAME, 1, [CANVAS_STORE_NAME], { current: 'version 1' });

    await expect(readCanvasKey('current')).resolves.toBe('version 1');
    await expect(
      runTransaction(UPLOADED_FONT_STORE_NAME, 'readonly', (store) => store.getAllKeys()),
    ).resolves.toEqual([]);
    await expectDatabaseClosed();
  });
});

/** Opens the database as another tab would; at `version` when given. The caller closes it. */
function openConnection(version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(EDITOR_DATABASE_NAME, version);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Every record of every store, by store name, as `[key, value]` pairs; and the version. */
async function readEverything() {
  const database = await openConnection();
  try {
    const stores: Record<string, Array<[IDBValidKey, unknown]>> = {};
    for (const storeName of [...database.objectStoreNames]) {
      stores[storeName] = await new Promise((resolve, reject) => {
        const store = database.transaction(storeName, 'readonly').objectStore(storeName);
        const keys = store.getAllKeys();
        const values = store.getAll();
        values.onsuccess = () => resolve(keys.result.map((key, index) => [key, values.result[index]]));
        values.onerror = () => reject(values.error);
      });
    }
    return { version: database.version, stores };
  } finally {
    database.close();
  }
}

async function putRecords(storeName: string, records: Record<string, unknown>) {
  const database = await openConnection();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    for (const [key, value] of Object.entries(records)) {
      transaction.objectStore(storeName).put(value, key);
    }
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  database.close();
}

const CANVAS_RECORDS = {
  current: '{"saved":"canvas"}',
  'current-library-id': 'doc-1',
  'library-entry:doc-1': { id: 'doc-1', name: 'Kept' },
  'library-document:doc-1': '{"library":"document"}',
  'unreadable:1': { raw: 'not json' },
};

describe('database version 3', () => {
  it('repairs a version-2 database that lacks the uploaded-fonts store, and keeps every record', async () => {
    await createDatabase(EDITOR_DATABASE_NAME, 2, [CANVAS_STORE_NAME], CANVAS_RECORDS);
    const before = await readEverything();

    await expect(
      runTransaction(UPLOADED_FONT_STORE_NAME, 'readonly', (store) => store.getAllKeys()),
    ).resolves.toEqual([]);

    expect(await readEverything()).toEqual({
      version: 3,
      stores: { ...before.stores, [UPLOADED_FONT_STORE_NAME]: [] },
    });
    await expectDatabaseClosed();
  });

  it('changes nothing but the version of a healthy version-2 database', async () => {
    await createDatabase(
      EDITOR_DATABASE_NAME,
      2,
      [CANVAS_STORE_NAME, UPLOADED_FONT_STORE_NAME],
      CANVAS_RECORDS,
    );
    await putRecords(UPLOADED_FONT_STORE_NAME, { 'uploaded:Font.ttf': new Uint8Array([1, 2, 3]) });
    const before = await readEverything();
    expect(before.version).toBe(2);

    await expect(readCanvasKey('current')).resolves.toBe(CANVAS_RECORDS.current);

    expect(await readEverything()).toEqual({ ...before, version: 3 });
    await expectDatabaseClosed();
  });

  it('closes its connection when a newer version asks for the database, so that open is not blocked', async () => {
    const events: string[] = [];
    let newerOpen: Promise<IDBDatabase> | null = null;

    await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
      store.put('written', 'current');
      newerOpen = new Promise((resolve, reject) => {
        const request = indexedDB.open(EDITOR_DATABASE_NAME, 4);
        request.onblocked = () => events.push('blocked');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      // Keeps the transaction, and with it the connection, busy for a while
      // after the newer version has asked for the database.
      let reads = 0;
      const readAgain = () => {
        reads += 1;
        if (reads < 20) {
          store.get('current').onsuccess = readAgain;
        }
      };
      readAgain();
    });

    const newer = await newerOpen!;
    expect(newer.version).toBe(4);
    newer.close();
    expect(events).toEqual([]);
    expect((await readEverything()).stores[CANVAS_STORE_NAME]).toEqual([['current', 'written']]);
  });

  it('reports an upgrade blocked by an older connection, and goes on by itself once it closes', async () => {
    await createDatabase(EDITOR_DATABASE_NAME, 2, [CANVAS_STORE_NAME], { current: 'saved' });
    // A tab of an older build, which never closes its connection when asked.
    const olderTab = await openConnection(2);
    const reports: boolean[] = [];
    const stopListening = onUpgradeBlockedChange((blocked) => reports.push(blocked));

    let settled = false;
    const read = readCanvasKey('current').finally(() => {
      settled = true;
    });
    await vi.waitFor(() => expect(reports).toEqual([true]));
    expect(settled).toBe(false);

    olderTab.close();

    await expect(read).resolves.toBe('saved');
    expect(reports).toEqual([true, false]);
    stopListening();
    await expectDatabaseClosed();
  });

  it('reports nothing when no upgrade is blocked', async () => {
    const reports: boolean[] = [];
    const stopListening = onUpgradeBlockedChange((blocked) => reports.push(blocked));

    await readCanvasKey('current');

    expect(reports).toEqual([]);
    stopListening();
  });
});
