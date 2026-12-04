import { describe, expect, it } from 'vitest';

import { deleteDatabase, freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import { IndexedDbDocumentLibraryStore } from './documentLibraryStore';
import { IndexedDbCanvasStore } from './indexedDbCanvasStore';
import { EDITOR_DATABASE_NAME } from './indexedDbEditorDatabase';

// Real timers throughout: fake-indexeddb completes requests on macrotasks.
freshIndexedDbPerTest();

const entry = (id: string, name: string) => ({ id, name });

describe('IndexedDbDocumentLibraryStore', () => {
  it('reads back what it wrote: entries, documents and previews', async () => {
    const store = new IndexedDbDocumentLibraryStore();

    await store.write('a', entry('a', 'First'), '{"a":1}', 'data:image/png;base64,A');
    await store.write('b', entry('b', 'Second'), '{"b":2}', null);

    await expect(store.readEntries()).resolves.toEqual([entry('a', 'First'), entry('b', 'Second')]);
    await expect(store.readDocument('a')).resolves.toBe('{"a":1}');
    await expect(store.readDocument('missing')).resolves.toBeNull();
    await expect(store.readPreviews()).resolves.toEqual([
      { id: 'a', preview: 'data:image/png;base64,A' },
    ]);
    await expect(deleteDatabase(EDITOR_DATABASE_NAME)).resolves.toBe('deleted');
  });

  it('keeps the stored preview when written without one, and writeEntry replaces only the entry', async () => {
    const store = new IndexedDbDocumentLibraryStore();
    await store.write('a', entry('a', 'First'), '{"v":1}', 'data:image/png;base64,A');

    await store.write('a', entry('a', 'First'), '{"v":2}', null);
    await store.writeEntry('a', entry('a', 'Renamed'));

    await expect(store.readEntries()).resolves.toEqual([entry('a', 'Renamed')]);
    await expect(store.readDocument('a')).resolves.toBe('{"v":2}');
    await expect(store.readPreviews()).resolves.toEqual([
      { id: 'a', preview: 'data:image/png;base64,A' },
    ]);
  });

  it('stores the entry and its document together or not at all', async () => {
    const store = new IndexedDbDocumentLibraryStore();

    // A function cannot be cloned, so storing this entry throws after the document was queued.
    await expect(store.write('a', () => 'not storable', '{"a":1}', null)).rejects.toMatchObject({
      name: 'DataCloneError',
    });

    await expect(store.readDocument('a')).resolves.toBeNull();
    await expect(store.readEntries()).resolves.toEqual([]);
    await expect(deleteDatabase(EDITOR_DATABASE_NAME)).resolves.toBe('deleted');
  });

  it('removes the entry, the document and the preview', async () => {
    const store = new IndexedDbDocumentLibraryStore();
    await store.write('a', entry('a', 'First'), '{"a":1}', 'data:image/png;base64,A');
    await store.write('b', entry('b', 'Second'), '{"b":2}', 'data:image/png;base64,B');

    await store.remove('a');

    await expect(store.readEntries()).resolves.toEqual([entry('b', 'Second')]);
    await expect(store.readDocument('a')).resolves.toBeNull();
    await expect(store.readPreviews()).resolves.toEqual([
      { id: 'b', preview: 'data:image/png;base64,B' },
    ]);
  });

  it("keeps the library and the working copy out of each other's reads", async () => {
    const library = new IndexedDbDocumentLibraryStore();
    const workingCopy = new IndexedDbCanvasStore();

    await workingCopy.write('{"working":true}', 'a');
    await library.write('a', entry('a', 'First'), '{"saved":true}', 'data:image/png;base64,A');

    await expect(library.readEntries()).resolves.toEqual([entry('a', 'First')]);
    await expect(library.readPreviews()).resolves.toHaveLength(1);
    await expect(workingCopy.readWorkingCopy((raw) => raw)).resolves.toEqual({
      kind: 'ok',
      value: '{"working":true}',
    });
    await expect(workingCopy.readDocumentId()).resolves.toBe('a');
  });
});
