import { useEffect, useRef } from 'react';

import { reportFailure } from '../editor/actions/appStatus';
import { collectRetainedUploadedFontReferences } from '../editor/actions/uploadedFontPersistence';
import type { DocumentFontReference } from '../editor/document/documentTypes';
import { defaultUploadedFontPersistenceService } from '../editor/persistence/uploadedFontPersistenceService';
import type { StoredFavorite } from '../editor/persistence/favoriteLibraryService';

interface UseUploadedFontPersistenceArgs {
  documentFonts: DocumentFontReference[];
  /** The imported font files behind the fonts starred in the font menu. */
  favoriteFontFiles: DocumentFontReference[];
  favorites: StoredFavorite[];
  favoritesReady: boolean;
  /** The fonts used by the saved versions of the documents in the library. */
  libraryFonts: DocumentFontReference[];
  /** False when it is not known what the library holds: nothing is pruned then. */
  libraryReady: boolean;
  /**
   * False when something stored could not be read at startup (the saved
   * canvas, the favorites, the favorite fonts), or something is set aside: it
   * may be the only user of a font, so nothing is pruned this session.
   */
  storageRead: boolean;
}

export function useUploadedFontPersistence({
  documentFonts,
  favoriteFontFiles,
  favorites,
  favoritesReady,
  libraryFonts,
  libraryReady,
  storageRead,
}: UseUploadedFontPersistenceArgs) {
  const hasPrunedOnBootstrapRef = useRef(false);

  useEffect(() => {
    if (!favoritesReady || !libraryReady || hasPrunedOnBootstrapRef.current) {
      return;
    }

    // Prune persisted uploaded fonts once, when the favorites and the library are
    // known. The editor mounts with the saved canvas already loaded, so
    // `documentFonts` is complete.
    // During the active session, explicit uploads must remain usable even if the user
    // temporarily removes all canvas references before closing the window.
    // Decided once: data discarded later in the session does not start a prune
    // against fonts that may have been in use when the session began.
    hasPrunedOnBootstrapRef.current = true;
    if (!storageRead) {
      return;
    }
    defaultUploadedFontPersistenceService
      .pruneUnreferenced(
        collectRetainedUploadedFontReferences(
          [...documentFonts, ...libraryFonts, ...favoriteFontFiles],
          favorites,
        ),
      )
      .catch(reportFailure('Failed to remove unused imported fonts from this browser'));
  }, [
    documentFonts,
    favoriteFontFiles,
    favorites,
    favoritesReady,
    libraryFonts,
    libraryReady,
    storageRead,
  ]);
}
