import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  collectRetainedUploadedFontReferences,
  restoreUploadedFontsForReferences,
} from './uploadedFontPersistence';
import type { DocumentFontReference, UploadedFont } from '../document/documentTypes';
import type { PersistedUploadedFont } from '../fonts/fontModel';
import * as fontRegistry from '../fonts/fontRegistry';
import type { StoredFavorite } from '../persistence/favoriteLibraryService';
import type { UploadedFontPersistenceService } from '../persistence/uploadedFontPersistenceService';

const { mockLoadByReferences, mockRegisterUploadedFontBytes } = vi.hoisted(() => ({
  mockLoadByReferences: vi.fn(),
  mockRegisterUploadedFontBytes: vi.fn(),
}));

vi.mock(import('../persistence/uploadedFontPersistenceService'), async () => {
  const actual =
    await vi.importActual<typeof import('../persistence/uploadedFontPersistenceService')>(
      '../persistence/uploadedFontPersistenceService',
    );
  return {
    ...actual,
    defaultUploadedFontPersistenceService: {
      loadByReferences: mockLoadByReferences,
    } as unknown as UploadedFontPersistenceService,
  };
});

vi.mock(import('../fonts/browserFontLoader'), async () => {
  const actual = await vi.importActual<typeof import('../fonts/browserFontLoader')>('../fonts/browserFontLoader');
  return {
    ...actual,
    registerUploadedFontBytes: mockRegisterUploadedFontBytes,
  };
});

const boldFont: UploadedFont = {
  family: 'Persist Probe',
  sourceName: 'PersistProbe-Bold.otf',
  weight: '700',
  style: 'normal',
  kind: 'uploaded',
};
const regularFont: UploadedFont = {
  family: 'Persist Probe',
  sourceName: 'PersistProbe-Regular.otf',
  weight: '400',
  style: 'normal',
  kind: 'uploaded',
};

function reference({ family, sourceName, kind }: UploadedFont): DocumentFontReference {
  return { family, sourceName, kind };
}

function stored(font: UploadedFont, byte: number): PersistedUploadedFont {
  return { ...font, kind: 'uploaded', bytes: new Uint8Array([byte]).buffer };
}

function favoriteWithFonts(fonts: DocumentFontReference[]): StoredFavorite {
  return {
    id: 'favorite',
    name: 'Favorite',
    nodes: [],
    fonts,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('collectRetainedUploadedFontReferences', () => {
  it('retains each uploaded file of a family once, whether the canvas or a favorite references it', () => {
    const bundled: DocumentFontReference = {
      family: 'Bundled Sans',
      sourceName: 'BundledSans-Regular.ttf',
      kind: 'bundled',
    };

    expect(
      collectRetainedUploadedFontReferences(
        [bundled, reference(boldFont)],
        [favoriteWithFonts([reference(boldFont), reference(regularFont)])],
      ),
    ).toEqual([reference(boldFont), reference(regularFont)]);
  });
});

describe('restoreUploadedFontsForReferences', () => {
  beforeEach(() => {
    mockLoadByReferences.mockReset();
    mockRegisterUploadedFontBytes.mockReset();
    mockRegisterUploadedFontBytes.mockImplementation(
      async ({ family, sourceName, weight, style, kind }: PersistedUploadedFont) => ({
        family,
        sourceName,
        weight,
        style,
        kind,
      }),
    );
  });

  it('restores every referenced file of a family that was uploaded as several files', async () => {
    mockLoadByReferences.mockResolvedValue([stored(boldFont, 7), stored(regularFont, 4)]);
    const listAvailableFont = vi.spyOn(fontRegistry, 'listAvailableFont');

    const restoredFamilies = await restoreUploadedFontsForReferences([reference(boldFont), reference(regularFont)]);

    expect(mockLoadByReferences).toHaveBeenCalledWith([
      reference(boldFont),
      reference(regularFont),
    ]);
    expect(listAvailableFont.mock.calls).toEqual([[boldFont], [regularFont]]);
    // The Bold file is its family's "Persist Probe Bold" entry too.
    expect(restoredFamilies).toEqual(new Set(['Persist Probe', 'Persist Probe Bold']));
  });

  it('asks only for the files of a family that are not available yet', async () => {
    mockLoadByReferences.mockResolvedValue([stored(regularFont, 4)]);
    const listAvailableFont = vi.spyOn(fontRegistry, 'listAvailableFont');

    // The Bold file is in the font list already.
    fontRegistry.listAvailableFont(boldFont);
    listAvailableFont.mockClear();

    await restoreUploadedFontsForReferences([reference(boldFont), reference(regularFont)]);

    expect(mockLoadByReferences).toHaveBeenCalledWith([reference(regularFont)]);
    expect(listAvailableFont.mock.calls).toEqual([[regularFont]]);
  });

  it('still restores the rest of a family when one of its files fails to register', async () => {
    mockLoadByReferences.mockResolvedValue([stored(boldFont, 7), stored(regularFont, 4)]);
    mockRegisterUploadedFontBytes.mockRejectedValueOnce(new Error('corrupt font'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const listAvailableFont = vi.spyOn(fontRegistry, 'listAvailableFont');

    await restoreUploadedFontsForReferences([reference(boldFont), reference(regularFont)]);

    expect(listAvailableFont.mock.calls).toEqual([[regularFont]]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
