import { IDBObjectStore } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';

import { createDatabase, deleteDatabase, freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import {
  CANVAS_STORE_NAME,
  createDefaultRawCanvasStore,
  IndexedDbCanvasStore,
  NoopCanvasStore,
} from './indexedDbCanvasStore';
import { EDITOR_DATABASE_NAME } from './indexedDbEditorDatabase';

// Real timers throughout: fake-indexeddb completes requests on macrotasks.
freshIndexedDbPerTest();

describe('indexedDbCanvasStore', () => {
  it('uses a noop store when IndexedDB is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);

    const store = createDefaultRawCanvasStore();

    expect(store).toBeInstanceOf(NoopCanvasStore);
    await expect(store.read()).resolves.toBeNull();
  });

  it('reads nothing from a new database', async () => {
    const store = new IndexedDbCanvasStore();

    await expect(store.read()).resolves.toBeNull();
    await expect(store.readDocumentId()).resolves.toBeNull();
  });

  it('round-trips the working copy and the id of its library document, and clears both', async () => {
    const store = new IndexedDbCanvasStore();

    await store.write('first', 'document-1');
    await store.write('next', 'document-7');
    await expect(store.read()).resolves.toBe('next');
    await expect(store.readDocumentId()).resolves.toBe('document-7');

    // Clearing takes the id of the library document with the working copy, so
    // a canvas stored later is never tied to the previous one's document.
    await store.clear();
    await expect(store.read()).resolves.toBeNull();
    await expect(store.readDocumentId()).resolves.toBeNull();
    await expect(deleteDatabase(EDITOR_DATABASE_NAME)).resolves.toBe('deleted');
  });

  it('stores the working copy and the id of its library document together or not at all', async () => {
    const store = new IndexedDbCanvasStore();
    await store.write('saved', 'document-1');

    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (key === 'current-library-id') {
        throw new DOMException('Quota exceeded.', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    });

    await expect(store.write('next', 'document-7')).rejects.toMatchObject({
      name: 'QuotaExceededError',
    });
    vi.restoreAllMocks();

    await expect(store.read()).resolves.toBe('saved');
    await expect(store.readDocumentId()).resolves.toBe('document-1');
    await expect(deleteDatabase(EDITOR_DATABASE_NAME)).resolves.toBe('deleted');
  });

  it('rejects when the database cannot be opened', async () => {
    // A newer build's database: this build cannot open it at its own version.
    await createDatabase(EDITOR_DATABASE_NAME, 3, [CANVAS_STORE_NAME]);

    await expect(new IndexedDbCanvasStore().read()).rejects.toMatchObject({
      name: 'VersionError',
    });
  });
});
