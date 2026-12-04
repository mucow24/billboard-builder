import { IDBObjectStore } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';

import { freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import { CANVAS_STORE_NAME, runTransaction } from './indexedDbEditorDatabase';
import {
  describeUnreadable,
  discardSetAside,
  listSetAside,
  moveAside,
  putSetAsideRecord,
  readSetAside,
  type SetAsideInput,
} from './setAsideStore';

// Real timers throughout: fake-indexeddb completes requests on macrotasks.
freshIndexedDbPerTest();

const favorites: SetAsideInput = {
  source: 'favorites',
  raw: '{oops',
  documentId: null,
  reason: 'Unexpected token',
};

function putRecord(input: SetAsideInput, at: string) {
  return runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
    const summary = putSetAsideRecord(store, input, new Date(at));
    return () => summary;
  });
}

/** One stored value, as localStorage holds one: read and remove. */
function storedValue(initial: string | null) {
  let value = initial;
  return {
    read: () => value,
    write: (next: string) => {
      value = next;
    },
    remove: vi.fn(() => {
      value = null;
    }),
  };
}

describe('setAsideStore', () => {
  it('lists nothing in a new database, and rejects where there is no IndexedDB', async () => {
    await expect(listSetAside()).resolves.toEqual([]);
    vi.stubGlobal('indexedDB', undefined);
    await expect(listSetAside()).rejects.toThrow('IndexedDB is unavailable.');
  });

  it('lists what was set aside oldest first, without the values, and reads one with its value', async () => {
    await putRecord({ ...favorites, raw: 'second' }, '2026-12-03T10:00:00.000Z');
    await putRecord({ ...favorites, source: 'favorite-fonts', raw: 'first' }, '2026-12-02T10:00:00.000Z');

    const listed = await listSetAside();

    expect(listed).toEqual([
      expect.objectContaining({ source: 'favorite-fonts', at: '2026-12-02T10:00:00.000Z' }),
      expect.objectContaining({ source: 'favorites', at: '2026-12-03T10:00:00.000Z' }),
    ]);
    expect(listed[0]).not.toHaveProperty('raw');
    await expect(readSetAside(listed[0]!.id)).resolves.toMatchObject({ raw: 'first' });
  });

  it('discards one record and leaves the others', async () => {
    const kept = await putRecord({ ...favorites, raw: 'kept' }, '2026-12-02T10:00:00.000Z');
    const discarded = await putRecord(favorites, '2026-12-03T10:00:00.000Z');

    await discardSetAside(discarded.id);

    await expect(listSetAside()).resolves.toEqual([kept]);
    await expect(readSetAside(discarded.id)).resolves.toBeNull();
  });

  it('moves a value aside: the record first, then the value is removed from where it was', async () => {
    const stored = storedValue('{oops');

    await moveAside(favorites, stored.read, stored.remove);

    expect(stored.read()).toBeNull();
    const [record] = await listSetAside();
    await expect(readSetAside(record!.id)).resolves.toMatchObject({ source: 'favorites', raw: '{oops' });
  });

  it('leaves a value written since it was read, and keeps the record', async () => {
    const stored = storedValue('{oops');

    const moving = moveAside(favorites, stored.read, stored.remove);
    stored.write('{"version":1,"favorites":[]}');
    await moving;

    expect(stored.read()).toBe('{"version":1,"favorites":[]}');
    expect(stored.remove).not.toHaveBeenCalled();
    await expect(listSetAside()).resolves.toHaveLength(1);
  });

  it('leaves the value where it was when the record cannot be written', async () => {
    const stored = storedValue('{oops');
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('Quota exceeded.', 'QuotaExceededError');
    });
    try {
      await expect(moveAside(favorites, stored.read, stored.remove)).rejects.toMatchObject({
        name: 'QuotaExceededError',
      });
    } finally {
      vi.restoreAllMocks();
    }

    expect(stored.read()).toBe('{oops');
    await expect(listSetAside()).resolves.toEqual([]);
  });

  it('stores one record when the same value is set aside twice at once, as StrictMode does', async () => {
    const stored = storedValue('{oops');

    await Promise.all([
      moveAside(favorites, stored.read, stored.remove),
      moveAside(favorites, stored.read, stored.remove),
    ]);

    await expect(listSetAside()).resolves.toHaveLength(1);
  });

  it('keeps the reason short', () => {
    expect(describeUnreadable(new Error('x'.repeat(2000)))).toHaveLength(503);
    expect(describeUnreadable('plain')).toBe('plain');
  });
});
