import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetAppStatus } from '../editor/actions/appStatus';
import { useEditorUnderTest } from '../test/editorView';
import { createDefaultProjectDocument, createTextItem } from '../editor/document/documentDefaults';
import type { DocumentFontReference, UploadedFont } from '../editor/document/documentTypes';
import { addFailedFont, findFontForVariant, fontList, listAvailableFont, registeredFonts } from '../editor/fonts/fontRegistry';
import type { GoogleFontDownloadRequest } from '../editor/fonts/googleFonts/googleFontImport';
import { parseGoogleFontVariant, toImportedFontMetadata } from '../editor/fonts/googleFonts/googleFontVariants';
import type { CanvasPersistenceService } from '../editor/persistence/canvasPersistenceService';
import type { defaultFavoriteLibraryService } from '../editor/persistence/favoriteLibraryService';
import type { UploadedFontPersistenceService } from '../editor/persistence/uploadedFontPersistenceService';
import { clearDocumentLibrary } from '../test/documentLibrary';
import { resetEditorStore } from '../test/editorStore';
import { useEditorStore } from '../editor/state/store';
import { freshIndexedDbPerTest } from '../test/fakeIndexedDb';
import { registerTestFont } from '../test/registerTestFont';
import { resetFavorites } from '../editor/actions/favorites';

// What the editor does about a bundled font file that failed to load: it gets
// a font from Google Fonts only for a variant the document references and the
// session has no file for. A failed file of another variant downloads, saves
// and registers nothing, so the bundled faces the canvas draws with stay.

const {
  mockCanvasPersistenceService,
  mockDownloadGoogleFontVariants,
  mockFavoriteLibraryService,
  mockLoadCatalog,
  mockUploadedFontPersistenceService,
} = vi.hoisted(() => ({
  mockCanvasPersistenceService: {
    load: vi.fn(),
    save: vi.fn(),
    loadDocumentId: vi.fn(),
  },
  mockDownloadGoogleFontVariants: vi.fn(),
  mockFavoriteLibraryService: {
    load: vi.fn(),
    save: vi.fn(),
    setAside: vi.fn(),
  },
  mockLoadCatalog: vi.fn(),
  mockUploadedFontPersistenceService: {
    loadByReferences: vi.fn(),
    pruneUnreferenced: vi.fn(),
    save: vi.fn(),
  },
}));

vi.mock(import('../editor/persistence/canvasPersistenceService'), () => ({
  defaultCanvasPersistenceService: mockCanvasPersistenceService as unknown as CanvasPersistenceService,
}));

vi.mock(import('../editor/persistence/favoriteLibraryService'), () => ({
  defaultFavoriteLibraryService: mockFavoriteLibraryService as unknown as typeof defaultFavoriteLibraryService,
}));

vi.mock(import('../editor/persistence/uploadedFontPersistenceService'), async () => {
  const actual =
    await vi.importActual<typeof import('../editor/persistence/uploadedFontPersistenceService')>(
      '../editor/persistence/uploadedFontPersistenceService',
    );
  return {
    ...actual,
    defaultUploadedFontPersistenceService:
      mockUploadedFontPersistenceService as unknown as UploadedFontPersistenceService,
  };
});

vi.mock(import('../editor/fonts/browserFontLoader'), async () => {
  const actual = await vi.importActual<typeof import('../editor/fonts/browserFontLoader')>('../editor/fonts/browserFontLoader');
  return {
    ...actual,
    loadBundledFonts: vi.fn(() => ({ first: Promise.resolve(), all: Promise.resolve([]) })),
  };
});

vi.mock(import('../editor/fonts/googleFonts/googleFontsApi'), async () => {
  const actual =
    await vi.importActual<typeof import('../editor/fonts/googleFonts/googleFontsApi')>(
      '../editor/fonts/googleFonts/googleFontsApi',
    );
  return {
    ...actual,
    getGoogleFontsApiKey: () => 'test-key',
    loadGoogleFontCatalog: mockLoadCatalog,
  };
});

vi.mock(import('../editor/fonts/googleFonts/googleFontImport'), () => ({
  downloadGoogleFontVariants: mockDownloadGoogleFontVariants,
}));

const getRendererHandle = () => null;

const barlowRegular: UploadedFont = {
  family: 'Barlow',
  sourceName: 'Barlow-Regular.ttf',
  weight: '400',
  style: 'normal',
  kind: 'bundled',
};
const barlowItalic: UploadedFont = { ...barlowRegular, sourceName: 'Barlow-Italic.ttf', style: 'italic' };
const barlowBold: UploadedFont = { ...barlowRegular, sourceName: 'Barlow-Bold.ttf', weight: '700' };
const regularReference: DocumentFontReference = { family: 'Barlow', sourceName: 'Barlow-Regular.ttf', kind: 'bundled' };

/**
 * Downloads as the real import does as far as the registry is concerned: each
 * style's face is registered, after the bundled ones, as an uploaded font.
 */
function downloadAndRegister({ family, variants }: GoogleFontDownloadRequest) {
  const downloaded = variants.map((variant) => {
    const font = registerTestFont(family, { ...toImportedFontMetadata(family, variant), kind: 'uploaded' }, {
      bytes: new ArrayBuffer(4),
    });
    return { variant, font, bytes: new ArrayBuffer(4) };
  });
  return Promise.resolve({ downloaded, failed: [] });
}

/** Opens a canvas with regular Barlow text, in a session that has `registered`, and the controller over it. */
async function openBarlowCanvas(registered: UploadedFont[]) {
  for (const font of registered) {
    listAvailableFont(registerTestFont(font.family, font));
  }
  resetEditorStore({
    document: {
      ...createDefaultProjectDocument(),
      fonts: [regularReference],
      nodes: [createTextItem({ id: 'barlow-text', fontFamily: 'Barlow' })],
    },
  });
  // As startup leaves it: the session's font list is the registry's.
  useEditorStore.getState().setAvailableFonts(fontList());
  const controller = renderHook(() => useEditorUnderTest({ fontsReady: true, getRendererHandle }));
  await waitFor(() => expect(controller.result.current.state.favoriteFontNames).not.toBeNull());
  return controller;
}

describe('useEditorServices with a bundled font file that failed to load', () => {
  beforeEach(() => resetFavorites());
  freshIndexedDbPerTest();

  beforeEach(async () => {
    await clearDocumentLibrary();
    resetAppStatus({ setAside: [] });
    mockCanvasPersistenceService.load.mockReset().mockResolvedValue(null);
    mockCanvasPersistenceService.save.mockReset().mockResolvedValue(undefined);
    mockCanvasPersistenceService.loadDocumentId.mockReset().mockResolvedValue(null);
    mockFavoriteLibraryService.load.mockReset().mockResolvedValue({ favorites: [], skipped: 0, unreadable: [] });
    mockFavoriteLibraryService.save.mockReset().mockResolvedValue(undefined);
    mockFavoriteLibraryService.setAside.mockReset().mockResolvedValue(undefined);
    mockUploadedFontPersistenceService.loadByReferences.mockReset().mockResolvedValue([]);
    mockUploadedFontPersistenceService.pruneUnreferenced.mockReset().mockResolvedValue(undefined);
    mockUploadedFontPersistenceService.save.mockReset().mockResolvedValue(undefined);
    mockLoadCatalog.mockReset().mockResolvedValue([
      {
        family: 'Barlow',
        category: 'sans-serif',
        variants: ['regular', 'italic', '700', '700italic'].flatMap((key) => parseGoogleFontVariant(key) ?? []),
      },
    ]);
    mockDownloadGoogleFontVariants.mockReset().mockImplementation(downloadAndRegister);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('downloads, saves and registers nothing for a failed variant the document does not reference', async () => {
    addFailedFont(barlowItalic);
    await openBarlowCanvas([barlowRegular, barlowBold]);

    // Long enough for a catalog lookup and an import to have run, had either started.
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Regular Barlow is still drawn with the bundled file.
    expect(findFontForVariant(registeredFonts(), 'Barlow', '400', 'normal')).toEqual(barlowRegular);
    expect(mockUploadedFontPersistenceService.save).not.toHaveBeenCalled();
    expect(mockDownloadGoogleFontVariants).not.toHaveBeenCalled();
    expect(mockLoadCatalog).not.toHaveBeenCalled();
    expect(useEditorStore.getState().editor.session.missingFontFamilies).toEqual([]);
  });

  it('gets the referenced variant from Google Fonts where its own bundled file failed', async () => {
    addFailedFont(barlowRegular);
    await openBarlowCanvas([barlowBold]);

    await waitFor(() => expect(mockUploadedFontPersistenceService.save).toHaveBeenCalledTimes(1));
    expect(mockDownloadGoogleFontVariants).toHaveBeenCalledTimes(1);
    const [request] = mockDownloadGoogleFontVariants.mock.calls[0] as [GoogleFontDownloadRequest];
    expect(request.variants.map((variant) => variant.key)).toEqual(['regular']);
  });
});
