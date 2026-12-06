import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  collectRetainedUploadedFontReferences,
  restoreUploadedFontsForReferences,
} from './uploadedFontPersistence';
import type { DocumentFontReference, UploadedFont } from '../document/documentTypes';
import type { PersistedUploadedFont } from '../fonts/fontModel';
import * as fontRegistry from '../fonts/fontRegistry';
import type { StoredFavorite } from '../persistence/favoriteLibraryService';
import { defaultUploadedFontPersistenceService } from '../persistence/uploadedFontPersistenceService';
import { freshIndexedDbPerTest } from '../../test/fakeIndexedDb';

const { mockRegisterUploadedFontBytes } = vi.hoisted(() => ({
  mockRegisterUploadedFontBytes: vi.fn(),
}));

// The browser's FontFace is not there to register a font's bytes with.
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

/** Stores `font` in this browser, as an upload does, with one byte to tell it by. */
function store(font: UploadedFont, byte: number): Promise<void> {
  return defaultUploadedFontPersistenceService.save(font, new Uint8Array([byte]).buffer);
}

/** The files handed to the browser to register, by name and the byte they were stored with. */
function registeredFiles() {
  return mockRegisterUploadedFontBytes.mock.calls.map(([font]: PersistedUploadedFont[]) => [
    font.sourceName,
    new Uint8Array(font.bytes)[0],
  ]);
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
  freshIndexedDbPerTest();

  beforeEach(() => {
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
    await store(boldFont, 7);
    await store(regularFont, 4);
    const listAvailableFont = vi.spyOn(fontRegistry, 'listAvailableFont');

    const restoredFamilies = await restoreUploadedFontsForReferences([reference(boldFont), reference(regularFont)]);

    // Each with the bytes stored for it.
    expect(registeredFiles()).toEqual([
      ['PersistProbe-Bold.otf', 7],
      ['PersistProbe-Regular.otf', 4],
    ]);
    expect(listAvailableFont.mock.calls).toEqual([[boldFont], [regularFont]]);
    // The Bold file is its family's "Persist Probe Bold" entry too.
    expect(restoredFamilies).toEqual(new Set(['Persist Probe', 'Persist Probe Bold']));
  });

  it('asks only for the files of a family that are not available yet', async () => {
    await store(boldFont, 7);
    await store(regularFont, 4);
    const listAvailableFont = vi.spyOn(fontRegistry, 'listAvailableFont');

    // The Bold file is in the font list already.
    fontRegistry.listAvailableFont(boldFont);
    listAvailableFont.mockClear();

    await restoreUploadedFontsForReferences([reference(boldFont), reference(regularFont)]);

    expect(registeredFiles()).toEqual([['PersistProbe-Regular.otf', 4]]);
    expect(listAvailableFont.mock.calls).toEqual([[regularFont]]);
  });

  it('still restores the rest of a family when one of its files fails to register', async () => {
    await store(boldFont, 7);
    await store(regularFont, 4);
    mockRegisterUploadedFontBytes.mockRejectedValueOnce(new Error('corrupt font'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const listAvailableFont = vi.spyOn(fontRegistry, 'listAvailableFont');

    await restoreUploadedFontsForReferences([reference(boldFont), reference(regularFont)]);

    expect(listAvailableFont.mock.calls).toEqual([[regularFont]]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
