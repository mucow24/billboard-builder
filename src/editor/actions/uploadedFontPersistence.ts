import { registerUploadedFontBytes } from '../fonts/browserFontLoader';
import { fontList, listAvailableFont } from '../fonts/fontRegistry';
import { fontEntriesForFile } from '../document/fontEntries';
import type {
  DocumentFontReference,
  UploadedFont,
} from '../document/documentTypes';
import type { StoredFavorite } from '../persistence/favoriteLibraryService';
import {
  defaultUploadedFontPersistenceService,
  toUploadedFontPersistenceKey,
} from '../persistence/uploadedFontPersistenceService';

function isUploadedFontReference(
  reference: DocumentFontReference,
): reference is Extract<DocumentFontReference, { kind: 'uploaded' }> {
  return reference.kind === 'uploaded';
}

function hasAvailableUploadedFont(
  reference: Extract<DocumentFontReference, { kind: 'uploaded' }>,
  availableFonts: readonly UploadedFont[],
): boolean {
  const referenceKey = toUploadedFontPersistenceKey(reference);
  return availableFonts.some(
    (font) => font.kind === 'uploaded' && toUploadedFontPersistenceKey(font) === referenceKey,
  );
}

function dedupeUploadedFontReferences(
  references: DocumentFontReference[],
): Array<Extract<DocumentFontReference, { kind: 'uploaded' }>> {
  const seen = new Set<string>();
  return references.filter(isUploadedFontReference).filter((reference) => {
    const key = toUploadedFontPersistenceKey(reference);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

export function collectRetainedUploadedFontReferences(
  documentFonts: DocumentFontReference[],
  favorites: StoredFavorite[],
): DocumentFontReference[] {
  return dedupeUploadedFontReferences([
    ...documentFonts,
    ...favorites.flatMap((favorite) => favorite.fonts),
  ]);
}

/**
 * Registers and lists the stored imported files `references` name that the
 * font list does not have yet. Resolves with the families restored.
 */
export async function restoreUploadedFontsForReferences(
  references: DocumentFontReference[],
): Promise<Set<string>> {
  const restoredFamilies = new Set<string>();
  const missingReferences = dedupeUploadedFontReferences(references).filter(
    (reference) => !hasAvailableUploadedFont(reference, fontList()),
  );
  if (missingReferences.length === 0) {
    return restoredFamilies;
  }

  const persistedFonts = await defaultUploadedFontPersistenceService.loadByReferences(
    missingReferences,
  );

  for (const persistedFont of persistedFonts) {
    try {
      const restoredFont = await registerUploadedFontBytes(persistedFont);
      listAvailableFont(restoredFont);
      // A Bold file is its family's "<Family> Bold" entry too.
      for (const entry of fontEntriesForFile(restoredFont)) {
        restoredFamilies.add(entry.family);
      }
    } catch (error) {
      console.warn('Skipping persisted uploaded font that failed to restore.', error);
    }
  }
  return restoredFamilies;
}
