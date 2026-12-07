import { resetDocumentLibrarySession } from '../editor/actions/documentLibrarySession';
import { defaultDocumentLibraryService } from '../editor/persistence/documentLibraryService';
import { CANVAS_STORE_NAME, runTransaction } from '../editor/persistence/indexedDbEditorDatabase';

/**
 * Empties the document library and forgets which document is open, so a test
 * starts as the app does on first use. The library is in the IndexedDB the
 * whole test file shares (`setup.ts`), so call this before each test.
 */
export async function clearDocumentLibrary() {
  const { entries } = await defaultDocumentLibraryService.listEntries();
  for (const entry of entries) {
    await defaultDocumentLibraryService.remove(entry.id);
  }
  resetDocumentLibrarySession();
}

/**
 * The keys the library stores a document's records under, by kind, as
 * `documentLibraryStore.ts` writes them: for `failStorage` and the helpers here.
 */
export const LIBRARY_ENTRY = 'library-entry:';
export const LIBRARY_DOCUMENT = 'library-document:';
export const LIBRARY_PREVIEW = 'library-preview:';

/** Deletes the stored document `id` and leaves its entry, as storage that lost the one record would. */
export function removeStoredDocumentOnly(id: string): Promise<void> {
  return runTransaction(CANVAS_STORE_NAME, 'readwrite', (store) => {
    store.delete(`${LIBRARY_DOCUMENT}${id}`);
  });
}
