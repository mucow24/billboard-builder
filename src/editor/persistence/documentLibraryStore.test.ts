import { describe, expect, it } from 'vitest';

import { deleteDatabase, freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import { createDefaultProjectDocument } from '../document/documentDefaults';
import { DocumentLibraryService, type DocumentLibraryEntry } from './documentLibraryService';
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

  it('writes an entry only while its document is stored', async () => {
    const store = new IndexedDbDocumentLibraryStore();
    await store.write('a', entry('a', 'First'), '{"a":1}', null);
    await store.remove('a');

    await store.writeEntry('a', entry('a', 'Renamed'));
    await store.writeEntry('never-saved', entry('never-saved', 'Orphan'));

    await expect(store.readEntries()).resolves.toEqual([]);
    await expect(deleteDatabase(EDITOR_DATABASE_NAME)).resolves.toBe('deleted');
  });
});

describe('DocumentLibraryService on IndexedDB', () => {
  it('writes nothing for a rename queued behind the delete of the same document', async () => {
    const service = new DocumentLibraryService(new IndexedDbDocumentLibraryStore());
    const saved: DocumentLibraryEntry = {
      id: 'a',
      name: 'Before',
      createdAt: 1,
      updatedAt: 1,
      fonts: [],
    };
    await service.save(saved, createDefaultProjectDocument(), null);

    // Not awaited: the rename is asked for while the delete is under way.
    const removed = service.remove('a');
    const renamed = service.updateEntry({ ...saved, name: 'After' });
    await Promise.all([removed, renamed]);

    await expect(service.listEntries()).resolves.toEqual({ entries: [], complete: true });
  });
});
