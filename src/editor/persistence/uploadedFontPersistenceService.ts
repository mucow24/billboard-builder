import { z } from 'zod';

import type { DocumentFontReference, UploadedFont } from '../document/documentTypes';
import type { PersistedUploadedFont } from '../fonts/fontModel';
import {
  CANVAS_STORE_NAME,
  UPLOADED_FONT_STORE_NAME,
  runTransaction,
  runTransactionOnStores,
} from './indexedDbEditorDatabase';
import { describeUnreadable, putSetAsideRecord } from './setAsideStore';

export interface RawUploadedFontStore {
  clear(): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
  read(key: string): Promise<unknown>;
  /**
   * Moves the record at `key` into a set-aside record (`setAsideStore`), in
   * one transaction, when `unreadable` gives a reason it cannot be read, as
   * it is stored then. Resolves with whether it did.
   */
  setAsideIfUnreadable(key: string, unreadable: (value: unknown) => string | null): Promise<boolean>;
  write(key: string, value: PersistedUploadedFont): Promise<void>;
}

const persistedUploadedFontSchema = z.object({
  family: z.string(),
  sourceName: z.string(),
  weight: z.enum(['400', '700']),
  style: z.enum(['normal', 'italic']),
  kind: z.literal('uploaded'),
  bytes: z.custom<ArrayBuffer>((value) => value instanceof ArrayBuffer),
});

function isUploadedReference(
  reference: DocumentFontReference,
): reference is Extract<DocumentFontReference, { kind: 'uploaded' }> {
  return reference.kind === 'uploaded';
}

function dedupeUploadedFontKeys(references: DocumentFontReference[]): string[] {
  return [...new Set(references.filter(isUploadedReference).map(toUploadedFontPersistenceKey))];
}

export function toUploadedFontPersistenceKey(
  font: Pick<DocumentFontReference, 'kind' | 'sourceName'>,
): string {
  return `${font.kind}:${font.sourceName}`;
}

/**
 * The font stored at `key`, as `value`; or why it cannot be read: it fails
 * its schema, or it is another font than its key says. Null when nothing is stored.
 */
function readPersistedUploadedFont(
  key: string,
  value: unknown,
): PersistedUploadedFont | { unreadable: string } | null {
  if (value === undefined || value === null) {
    return null;
  }
  const result = persistedUploadedFontSchema.safeParse(value);
  if (!result.success) {
    return { unreadable: describeUnreadable(result.error) };
  }
  const storedKey = toUploadedFontPersistenceKey(result.data);
  return storedKey === key
    ? result.data
    : { unreadable: `It holds the font "${storedKey}", not the one its key names.` };
}

/** Why the value stored at `key` cannot be read; null when it can, or nothing is stored. */
function unreadableReason(key: string): (value: unknown) => string | null {
  return (value) => {
    const read = readPersistedUploadedFont(key, value);
    return read !== null && 'unreadable' in read ? read.unreadable : null;
  };
}

const setAsideListeners = new Set<() => void>();

/**
 * Calls `listener` each time a stored imported font that could not be read
 * has been set aside, so what is set aside can be listed again. Returns a
 * function that stops the calls.
 */
export function onUploadedFontSetAside(listener: () => void): () => void {
  setAsideListeners.add(listener);
  return () => {
    setAsideListeners.delete(listener);
  };
}

export class IndexedDbUploadedFontStore implements RawUploadedFontStore {
  async clear(): Promise<void> {
    await runTransaction(UPLOADED_FONT_STORE_NAME, 'readwrite', (store) => store.clear());
  }

  async delete(key: string): Promise<void> {
    await runTransaction(UPLOADED_FONT_STORE_NAME, 'readwrite', (store) =>
      store.delete(key),
    );
  }

  async keys(): Promise<string[]> {
    const result = await runTransaction(UPLOADED_FONT_STORE_NAME, 'readonly', (store) =>
      store.getAllKeys(),
    );
    return result.flatMap((key) => (typeof key === 'string' ? [key] : []));
  }

  async read(key: string): Promise<unknown> {
    return runTransaction<unknown>(UPLOADED_FONT_STORE_NAME, 'readonly', (store) =>
      store.get(key),
    );
  }

  setAsideIfUnreadable(key: string, unreadable: (value: unknown) => string | null): Promise<boolean> {
    return runTransactionOnStores(
      [UPLOADED_FONT_STORE_NAME, CANVAS_STORE_NAME],
      'readwrite',
      (transaction) => {
        const fonts = transaction.objectStore(UPLOADED_FONT_STORE_NAME);
        const request = fonts.get(key);
        let moved = false;
        request.onsuccess = () => {
          const value: unknown = request.result;
          const reason = unreadable(value);
          if (reason === null) {
            return;
          }
          putSetAsideRecord(transaction.objectStore(CANVAS_STORE_NAME), {
            source: 'uploaded-font-record',
            raw: value,
            documentId: null,
            name: key.slice(key.indexOf(':') + 1),
            // The key first: a long reason is cut short.
            reason: describeUnreadable(`The record "${key}" could not be read: ${reason}`),
          });
          fonts.delete(key);
          moved = true;
        };
        return () => moved;
      },
    );
  }

  async write(key: string, value: PersistedUploadedFont): Promise<void> {
    await runTransaction(UPLOADED_FONT_STORE_NAME, 'readwrite', (store) =>
      store.put(value, key),
    );
  }
}

export class UploadedFontPersistenceService {
  private readonly store: RawUploadedFontStore;
  /** Keys saved since this page loaded. See `pruneUnreferenced`. */
  private readonly keysSavedThisSession = new Set<string>();

  /** Without IndexedDB every operation rejects: there is nowhere else to keep fonts. */
  constructor(store: RawUploadedFontStore = new IndexedDbUploadedFontStore()) {
    this.store = store;
  }

  async save(font: UploadedFont, bytes: ArrayBuffer): Promise<void> {
    if (font.kind !== 'uploaded') {
      throw new Error('Only uploaded fonts can be persisted.');
    }

    const key = toUploadedFontPersistenceKey(font);
    this.keysSavedThisSession.add(key);
    await this.store.write(key, {
      family: font.family,
      sourceName: font.sourceName,
      weight: font.weight,
      style: font.style,
      kind: 'uploaded',
      bytes,
    });
  }

  /**
   * The stored fonts `references` name. One that is stored but cannot be read
   * is set aside (`setAsideStore`), never skipped and left for the prune: it
   * is then missing, as in a file opened without it.
   */
  async loadByReferences(references: DocumentFontReference[]): Promise<PersistedUploadedFont[]> {
    const keys = dedupeUploadedFontKeys(references);
    const loadedFonts = await Promise.all(
      keys.map(async (key) => {
        const read = readPersistedUploadedFont(key, await this.store.read(key));
        if (read !== null && 'unreadable' in read) {
          await this.setAside(key);
          return null;
        }
        return read;
      }),
    );

    return loadedFonts.flatMap((font) => (font ? [font] : []));
  }

  /**
   * Delete the stored fonts that nothing references, except those saved since
   * this page loaded. The prune starts when the editor appears and reads the
   * store before it deletes from it: a font imported in the meantime is not
   * referenced until it is applied to text, and must not be deleted from under
   * the session. One that cannot be read is set aside instead: what could not
   * be read is never deleted.
   */
  async pruneUnreferenced(references: DocumentFontReference[]): Promise<void> {
    const retainedKeys = new Set(dedupeUploadedFontKeys(references));
    const existingKeys = await this.store.keys();
    await Promise.all(
      existingKeys
        .filter((key) => !retainedKeys.has(key) && !this.keysSavedThisSession.has(key))
        .map(async (key) => {
          if (!(await this.setAside(key))) {
            await this.store.delete(key);
          }
        }),
    );
  }

  /** Sets aside the font stored at `key` if it cannot be read. Resolves with whether it did. */
  private async setAside(key: string): Promise<boolean> {
    const moved = await this.store.setAsideIfUnreadable(key, unreadableReason(key));
    if (moved) {
      for (const listener of setAsideListeners) {
        listener();
      }
    }
    return moved;
  }

  async clear(): Promise<void> {
    this.keysSavedThisSession.clear();
    await this.store.clear();
  }
}

export const defaultUploadedFontPersistenceService = new UploadedFontPersistenceService();
