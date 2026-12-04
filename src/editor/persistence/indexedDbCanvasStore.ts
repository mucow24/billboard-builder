import {
  CANVAS_STORE_NAME,
  hasIndexedDb,
  UPLOADED_FONT_STORE_NAME,
  runTransaction,
} from './indexedDbEditorDatabase';
import { describeUnreadable, putSetAsideRecord, type SetAsideSummary } from './setAsideStore';

/** What reading the working copy found. */
export type WorkingCopyRead<T> =
  | { kind: 'none' }
  | { kind: 'ok'; value: T }
  /** It could not be read, and was set aside: nothing is stored in its place. */
  | { kind: 'unreadable'; setAside: SetAsideSummary };

/**
 * Holds the working copy: the document in the editor as it was last autosaved,
 * and the id of the library document it is a working copy of.
 */
export interface RawCanvasStore {
  /**
   * Reads the working copy with `parse`. When `parse` throws, the working copy
   * and the id of its library document are set aside, in the same
   * transaction: they are moved into one record (`setAsideStore`) and removed,
   * so a working copy is still never stored beside another document's id.
   * Rejects only when storage itself fails, and then changes nothing.
   */
  readWorkingCopy<T>(parse: (serializedDocument: string) => T): Promise<WorkingCopyRead<T>>;
  /** Stores the working copy and the id of its library document together: both or neither. */
  write(serializedDocument: string, documentId: string): Promise<void>;
  readDocumentId(): Promise<string | null>;
}

const CURRENT_DOCUMENT_KEY = 'current';
const CURRENT_DOCUMENT_ID_KEY = 'current-library-id';

export { CANVAS_STORE_NAME, UPLOADED_FONT_STORE_NAME };

export class IndexedDbCanvasStore implements RawCanvasStore {
  async readWorkingCopy<T>(parse: (serializedDocument: string) => T): Promise<WorkingCopyRead<T>> {
    return runTransaction<WorkingCopyRead<T>>(CANVAS_STORE_NAME, 'readwrite', (store) => {
      let outcome: WorkingCopyRead<T> = { kind: 'none' };
      const documentRequest = store.get(CURRENT_DOCUMENT_KEY);
      const idRequest = store.get(CURRENT_DOCUMENT_ID_KEY);
      // Requests complete in order: the document has been read by now.
      idRequest.onsuccess = () => {
        const raw: unknown = documentRequest.result;
        if (raw === undefined) {
          return;
        }
        try {
          if (typeof raw !== 'string') {
            throw new Error('The stored working copy is not text.');
          }
          outcome = { kind: 'ok', value: parse(raw) };
        } catch (error) {
          const documentId: unknown = idRequest.result;
          const setAside = putSetAsideRecord(store, {
            source: 'working-copy',
            raw,
            documentId: typeof documentId === 'string' && documentId.length > 0 ? documentId : null,
            reason: describeUnreadable(error),
          });
          store.delete(CURRENT_DOCUMENT_KEY);
          store.delete(CURRENT_DOCUMENT_ID_KEY);
          outcome = { kind: 'unreadable', setAside };
        }
      };
      return () => outcome;
    });
  }

  async write(serializedDocument: string, documentId: string): Promise<void> {
    await runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
      store.put(serializedDocument, CURRENT_DOCUMENT_KEY);
      store.put(documentId, CURRENT_DOCUMENT_ID_KEY);
    });
  }

  async readDocumentId(): Promise<string | null> {
    const result = await runTransaction<unknown>(CANVAS_STORE_NAME, 'readonly', (store) =>
      store.get(CURRENT_DOCUMENT_ID_KEY),
    );
    return typeof result === 'string' && result.length > 0 ? result : null;
  }
}

export class NoopCanvasStore implements RawCanvasStore {
  async readWorkingCopy<T>(): Promise<WorkingCopyRead<T>> {
    return { kind: 'none' };
  }

  async write(serializedDocument: string, documentId: string): Promise<void> {
    void serializedDocument;
    void documentId;
  }

  async readDocumentId(): Promise<string | null> {
    return null;
  }
}

export function createDefaultRawCanvasStore(): RawCanvasStore {
  return hasIndexedDb() ? new IndexedDbCanvasStore() : new NoopCanvasStore();
}
