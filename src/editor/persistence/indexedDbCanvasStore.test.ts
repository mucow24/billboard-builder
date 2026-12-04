import { IDBObjectStore } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';

import { createDatabase, deleteDatabase, freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import {
  CANVAS_STORE_NAME,
  createDefaultRawCanvasStore,
  IndexedDbCanvasStore,
  NoopCanvasStore,
  readStoredWorkingCopy,
  setAsideWorkingCopy,
} from './indexedDbCanvasStore';
import { EDITOR_DATABASE_NAME } from './indexedDbEditorDatabase';
import { listSetAside, readSetAside } from './setAsideStore';

// Real timers throughout: fake-indexeddb completes requests on macrotasks.
freshIndexedDbPerTest();

const asText = (serializedDocument: string) => serializedDocument;

describe('indexedDbCanvasStore', () => {
  it('uses a noop store when IndexedDB is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);

    const store = createDefaultRawCanvasStore();

    expect(store).toBeInstanceOf(NoopCanvasStore);
    await expect(store.readWorkingCopy(asText)).resolves.toEqual({ kind: 'none' });
  });

  it('reads nothing from a new database', async () => {
    const store = new IndexedDbCanvasStore();

    await expect(store.readWorkingCopy(asText)).resolves.toEqual({ kind: 'none' });
    await expect(store.readDocumentId()).resolves.toBeNull();
  });

  it('round-trips the working copy and the id of its library document', async () => {
    const store = new IndexedDbCanvasStore();

    await store.write('first', 'document-1');
    await store.write('next', 'document-7');
    await expect(store.readWorkingCopy(asText)).resolves.toEqual({ kind: 'ok', value: 'next' });
    await expect(store.readDocumentId()).resolves.toBe('document-7');
    await expect(deleteDatabase(EDITOR_DATABASE_NAME)).resolves.toBe('deleted');
  });

  it('sets aside a working copy that cannot be parsed, with its id, and removes both in one go', async () => {
    const store = new IndexedDbCanvasStore();
    await store.write('{oops', 'document-1');

    const result = await store.readWorkingCopy((raw) => JSON.parse(raw) as unknown);

    expect(result).toEqual({
      kind: 'unreadable',
      setAside: expect.objectContaining({ source: 'working-copy', documentId: 'document-1' }),
    });
    await expect(store.readWorkingCopy(asText)).resolves.toEqual({ kind: 'none' });
    await expect(store.readDocumentId()).resolves.toBeNull();
    const [summary] = await listSetAside();
    await expect(readSetAside(summary!.id)).resolves.toMatchObject({ raw: '{oops' });
    await expect(deleteDatabase(EDITOR_DATABASE_NAME)).resolves.toBe('deleted');
  });

  it('keeps the working copy where it is when it cannot be set aside', async () => {
    const store = new IndexedDbCanvasStore();
    await store.write('{oops', 'document-1');
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('Quota exceeded.', 'QuotaExceededError');
    });
    try {
      // Thrown in a request's callback, the error aborts the transaction.
      await expect(store.readWorkingCopy((raw) => JSON.parse(raw) as unknown)).rejects.toMatchObject({
        name: 'AbortError',
      });
    } finally {
      vi.restoreAllMocks();
    }

    await expect(store.readWorkingCopy(asText)).resolves.toEqual({ kind: 'ok', value: '{oops' });
    await expect(store.readDocumentId()).resolves.toBe('document-1');
    await expect(listSetAside()).resolves.toEqual([]);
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

    await expect(store.readWorkingCopy(asText)).resolves.toEqual({ kind: 'ok', value: 'saved' });
    await expect(store.readDocumentId()).resolves.toBe('document-1');
    await expect(deleteDatabase(EDITOR_DATABASE_NAME)).resolves.toBe('deleted');
  });

  it('sets a readable working copy aside for Start blank, with its id, and removes both in one go', async () => {
    const store = new IndexedDbCanvasStore();
    await store.write('{"fine":true}', 'document-1');

    const setAside = await setAsideWorkingCopy('The editor stopped working: boom');

    expect(setAside).toMatchObject({
      source: 'crashed-working-copy',
      documentId: 'document-1',
      reason: 'The editor stopped working: boom',
    });
    await expect(store.readWorkingCopy(asText)).resolves.toEqual({ kind: 'none' });
    await expect(store.readDocumentId()).resolves.toBeNull();
    await expect(readSetAside(setAside!.id)).resolves.toMatchObject({ raw: '{"fine":true}' });
    await expect(deleteDatabase(EDITOR_DATABASE_NAME)).resolves.toBe('deleted');
  });

  it('sets nothing aside for Start blank when no working copy is stored', async () => {
    await expect(setAsideWorkingCopy('boom')).resolves.toBeNull();
    await expect(listSetAside()).resolves.toEqual([]);
  });

  it('reads the working copy exactly as stored', async () => {
    await expect(readStoredWorkingCopy()).resolves.toBeUndefined();
    await new IndexedDbCanvasStore().write('{oops', 'document-1');

    await expect(readStoredWorkingCopy()).resolves.toBe('{oops');
  });

  it('rejects when the database cannot be opened', async () => {
    // A newer build's database: this build cannot open it at its own version.
    await createDatabase(EDITOR_DATABASE_NAME, 3, [CANVAS_STORE_NAME]);

    await expect(new IndexedDbCanvasStore().readWorkingCopy(asText)).rejects.toMatchObject({
      name: 'VersionError',
    });
  });
});
