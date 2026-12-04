// @vitest-environment node
// Under jsdom, the bytes fake-indexeddb gives back are an ArrayBuffer of
// another realm, which the font schema's instanceof check rejects.
import { describe, expect, it, vi } from 'vitest';

import { deleteDatabase, freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import type { PersistedUploadedFont } from '../fonts/fontModel';
import { EDITOR_DATABASE_NAME, UPLOADED_FONT_STORE_NAME, runTransaction } from './indexedDbEditorDatabase';
import { listSetAside, readSetAside } from './setAsideStore';
import {
  IndexedDbUploadedFontStore,
  UploadedFontPersistenceService,
  onUploadedFontSetAside,
} from './uploadedFontPersistenceService';

// Real timers throughout: fake-indexeddb completes requests on macrotasks.
freshIndexedDbPerTest();

/** Stores `value` as it is at `key`, readable or not. */
async function putRecord(key: string, value: unknown): Promise<void> {
  await runTransaction(UPLOADED_FONT_STORE_NAME, 'readwrite', (store) => {
    store.put(value, key);
  });
}

function persistedFont(sourceName: string, byte: number): PersistedUploadedFont {
  return {
    family: 'Session Sans',
    sourceName,
    weight: '400',
    style: 'normal',
    kind: 'uploaded',
    bytes: new Uint8Array([byte]).buffer,
  };
}

describe('IndexedDbUploadedFontStore', () => {
  it('round-trips a font with its bytes, lists keys, deletes one and clears all', async () => {
    const store = new IndexedDbUploadedFontStore();

    await store.write('uploaded:A.ttf', persistedFont('A.ttf', 1));
    await store.write('uploaded:B.ttf', persistedFont('B.ttf', 2));

    const read = (await store.read('uploaded:A.ttf')) as PersistedUploadedFont;
    expect(read).toMatchObject({ sourceName: 'A.ttf', kind: 'uploaded' });
    expect([...new Uint8Array(read.bytes)]).toEqual([1]);
    await expect(store.keys()).resolves.toEqual(['uploaded:A.ttf', 'uploaded:B.ttf']);

    await store.delete('uploaded:A.ttf');
    await expect(store.read('uploaded:A.ttf')).resolves.toBeUndefined();
    await expect(store.keys()).resolves.toEqual(['uploaded:B.ttf']);

    await store.clear();
    await expect(store.keys()).resolves.toEqual([]);
    await expect(deleteDatabase(EDITOR_DATABASE_NAME)).resolves.toBe('deleted');
  });

  it('gives the service back a font it saved, its bytes still an ArrayBuffer', async () => {
    const service = new UploadedFontPersistenceService(new IndexedDbUploadedFontStore());
    const { bytes, ...font } = persistedFont('A.ttf', 7);

    await service.save(font, bytes);
    const [loaded] = await service.loadByReferences([
      { family: 'Session Sans', sourceName: 'A.ttf', kind: 'uploaded' },
    ]);

    expect(loaded).toMatchObject({ family: 'Session Sans', sourceName: 'A.ttf' });
    expect([...new Uint8Array(loaded.bytes)]).toEqual([7]);
  });

  describe('a stored font that cannot be read', () => {
    it('is set aside as stored when it is loaded, never skipped', async () => {
      const service = new UploadedFontPersistenceService(new IndexedDbUploadedFontStore());
      const damaged = { family: 'Session Sans', sourceName: 'A.ttf', kind: 'uploaded' };
      await putRecord('uploaded:A.ttf', damaged);
      // Readable, but another font than its key says.
      await putRecord('uploaded:B.ttf', persistedFont('C.ttf', 3));
      const listener = vi.fn();
      const stopListening = onUploadedFontSetAside(listener);

      const loaded = await service.loadByReferences([
        { family: 'Session Sans', sourceName: 'A.ttf', kind: 'uploaded' },
        { family: 'Session Sans', sourceName: 'B.ttf', kind: 'uploaded' },
      ]);
      stopListening();

      expect(loaded).toEqual([]);
      await expect(new IndexedDbUploadedFontStore().keys()).resolves.toEqual([]);
      const setAside = await listSetAside();
      expect(setAside).toEqual([
        expect.objectContaining({ source: 'uploaded-font-record' }),
        expect.objectContaining({ source: 'uploaded-font-record' }),
      ]);
      const records = await Promise.all(setAside.map((record) => readSetAside(record.id)));
      expect(records.map((record) => record?.name).sort()).toEqual(['A.ttf', 'B.ttf']);
      expect(records.find((record) => record?.name === 'A.ttf')?.raw).toEqual(damaged);
      expect(records.find((record) => record?.name === 'B.ttf')?.reason).toContain('C.ttf');
      expect(listener).toHaveBeenCalledTimes(2);
    });

    it('is set aside by the prune, never deleted, while a readable one nothing uses is', async () => {
      const service = new UploadedFontPersistenceService(new IndexedDbUploadedFontStore());
      await putRecord('uploaded:A.ttf', { sourceName: 'A.ttf' });
      await putRecord('uploaded:B.ttf', persistedFont('B.ttf', 2));

      await service.pruneUnreferenced([]);

      await expect(new IndexedDbUploadedFontStore().keys()).resolves.toEqual([]);
      const [record] = await listSetAside();
      await expect(readSetAside(record!.id)).resolves.toMatchObject({
        source: 'uploaded-font-record',
        name: 'A.ttf',
        raw: { sourceName: 'A.ttf' },
      });
    });
  });
});
