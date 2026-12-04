// @vitest-environment node
// Under jsdom, the bytes fake-indexeddb gives back are an ArrayBuffer of
// another realm, which the font schema's instanceof check rejects.
import { describe, expect, it } from 'vitest';

import { deleteDatabase, freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import type { PersistedUploadedFont } from '../fonts/fontModel';
import { EDITOR_DATABASE_NAME } from './indexedDbEditorDatabase';
import {
  IndexedDbUploadedFontStore,
  UploadedFontPersistenceService,
} from './uploadedFontPersistenceService';

// Real timers throughout: fake-indexeddb completes requests on macrotasks.
freshIndexedDbPerTest();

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
});
