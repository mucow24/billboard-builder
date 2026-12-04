import { parseProjectDocument, serializeProjectDocument } from '../document/documentSchema';
import type { ProjectDocument } from '../document/documentTypes';
import { IndexedDbCanvasStore, type RawCanvasStore } from './indexedDbCanvasStore';
import type { SetAsideSummary } from './setAsideStore';

export class CanvasPersistenceService {
  private readonly store: RawCanvasStore;

  /** Without IndexedDB every operation rejects: startup then starts blank, with autosave off. */
  constructor(store: RawCanvasStore = new IndexedDbCanvasStore()) {
    this.store = store;
  }

  /**
   * The saved canvas; null when there is none, or when it could not be read.
   * A saved canvas that cannot be read is set aside, never deleted: it stays
   * stored until the user discards it (`setAsideStore`), and `onSetAside` is
   * told of the record. Rejects only when storage itself fails.
   */
  async load(onSetAside?: (setAside: SetAsideSummary) => void): Promise<ProjectDocument | null> {
    const result = await this.store.readWorkingCopy((serializedDocument) =>
      parseProjectDocument(JSON.parse(serializedDocument)),
    );
    if (result.kind === 'unreadable') {
      console.warn('The saved canvas could not be read and was set aside.', result.setAside.reason);
      onSetAside?.(result.setAside);
    }
    return result.kind === 'ok' ? result.value : null;
  }

  /** The id of the library document the saved canvas is a working copy of, if recorded. */
  async loadDocumentId(): Promise<string | null> {
    return this.store.readDocumentId();
  }

  /** Stores `document` as the saved canvas: the working copy of the library document `documentId`. */
  async save(document: ProjectDocument, documentId: string): Promise<void> {
    await this.store.write(serializeProjectDocument(document), documentId);
  }
}

export const defaultCanvasPersistenceService = new CanvasPersistenceService();
