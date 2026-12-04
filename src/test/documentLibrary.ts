import { resetDocumentLibrarySession } from '../editor/actions/documentLibrarySession';
import { defaultDocumentLibraryService } from '../editor/persistence/documentLibraryService';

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
