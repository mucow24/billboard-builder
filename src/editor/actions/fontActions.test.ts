import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createTextItem } from '../document/documentDefaults';
import type { UploadedFont } from '../document/documentTypes';
import { parseFontSourceName } from '../fonts/fontModel';
import { parseGoogleFontVariant } from '../fonts/googleFonts/googleFontVariants';
import { fontList } from '../fonts/fontRegistry';
import { UPLOADED_FONT_STORE_NAME } from '../persistence/indexedDbEditorDatabase';
import { IndexedDbUploadedFontStore } from '../persistence/uploadedFontPersistenceService';
import { useEditorStore } from '../state/store';
import { resetEditorStore } from '../../test/editorStore';
import { freshIndexedDbPerTest } from '../../test/fakeIndexedDb';
import { reportError, resetAppStatus, useAppStatus } from './appStatus';
import { followFontList, importGoogleFont, uploadFont } from './fontActions';

const { mockDownload, mockRegisterFontFile } = vi.hoisted(() => ({
  mockDownload: vi.fn(),
  mockRegisterFontFile: vi.fn(),
}));

vi.mock(import('../fonts/browserFontLoader'), () => ({
  registerFontFile: mockRegisterFontFile,
}));

vi.mock(import('../fonts/googleFonts/googleFontImport'), () => ({
  downloadGoogleFontVariants: mockDownload,
}));

function variant(key: string) {
  const parsed = parseGoogleFontVariant(key);
  if (!parsed) {
    throw new Error(`Not a style key: ${key}`);
  }
  return parsed;
}

function download(family: string, sourceName: string, key: string, byte = 1) {
  const font: UploadedFont = { family, sourceName, weight: '400', style: 'normal', kind: 'uploaded' };
  return { variant: variant(key), font, bytes: new Uint8Array([byte, 0, 0, 0]).buffer };
}

function errorMessage() {
  return useAppStatus.getState().errorMessage;
}

/** The imported fonts stored in this browser, by key, each with its bytes. */
async function storedFonts(): Promise<Array<[string, number[]]>> {
  const store = new IndexedDbUploadedFontStore();
  const keys = await store.keys();
  return Promise.all(
    keys.map(async (key) => {
      const { bytes } = (await store.read(key)) as { bytes: ArrayBuffer };
      return [key, [...new Uint8Array(bytes)]] as [string, number[]];
    }),
  );
}

/**
 * Makes every write to the store of imported fonts fail, as a full disk does.
 * A browser's DOMException is an Error; jsdom's is not, so the failure is
 * thrown as an Error with the browser's name for it.
 */
function failFontWrites() {
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey,
  ) {
    if (this.name === UPLOADED_FONT_STORE_NAME) {
      throw Object.assign(new Error('Quota exceeded.'), { name: 'QuotaExceededError' });
    }
    return put.call(this, value, key);
  });
}

const REQUEST = { apiKey: 'test-key', family: 'Roboto', variants: [variant('regular')] };

freshIndexedDbPerTest();

beforeEach(() => {
  resetAppStatus();
  mockDownload.mockReset();
  mockRegisterFontFile.mockReset();
  vi.restoreAllMocks();
});

describe('importGoogleFont', () => {
  it('adds each downloaded style to the font list and stores its file, clearing an earlier message', async () => {
    const regular = download('Roboto', 'Roboto-Regular.ttf', 'regular', 1);
    const light = download('Roboto Light', 'Roboto-Light.ttf', '300', 2);
    mockDownload.mockResolvedValue({ downloaded: [regular, light], failed: [] });
    reportError('An earlier failure.');

    const outcome = await importGoogleFont(REQUEST);

    expect(mockDownload).toHaveBeenCalledWith(REQUEST);
    expect(fontList()).toEqual([regular.font, light.font]);
    expect(await storedFonts()).toEqual([
      ['uploaded:Roboto-Light.ttf', [2, 0, 0, 0]],
      ['uploaded:Roboto-Regular.ttf', [1, 0, 0, 0]],
    ]);
    expect(outcome).toEqual({ added: 2, failed: [] });
    expect(errorMessage()).toBeNull();
  });

  it('leaves the error message alone after an import nobody asked for, but still says when a font cannot be stored', async () => {
    const regular = download('Roboto', 'Roboto-Regular.ttf', 'regular');
    mockDownload.mockResolvedValue({ downloaded: [regular], failed: [] });
    reportError('An earlier failure.');

    await importGoogleFont(REQUEST, { userStarted: false });

    expect(fontList()).toContainEqual(regular.font);
    expect(await storedFonts()).toEqual([['uploaded:Roboto-Regular.ttf', [1, 0, 0, 0]]]);
    expect(errorMessage()).toBe('An earlier failure.');

    failFontWrites();
    await importGoogleFont(REQUEST, { userStarted: false });

    expect(errorMessage()).toBe('Imported fonts are ready for this session, but failed to persist: Quota exceeded.');
  });

  it('names the styles that could not be downloaded', async () => {
    mockDownload.mockResolvedValue({
      downloaded: [download('Roboto', 'Roboto-Regular.ttf', 'regular')],
      failed: [variant('300italic'), variant('700')],
    });

    await expect(importGoogleFont(REQUEST)).resolves.toEqual({
      added: 1,
      failed: ['Light Italic', 'Bold'],
    });
  });

  it('keeps a font usable when it cannot be stored, and says so', async () => {
    const regular = download('Roboto', 'Roboto-Regular.ttf', 'regular');
    mockDownload.mockResolvedValue({ downloaded: [regular], failed: [] });
    failFontWrites();

    const outcome = await importGoogleFont(REQUEST);

    vi.restoreAllMocks();
    expect(fontList()).toContainEqual(regular.font);
    expect(await storedFonts()).toEqual([]);
    expect(outcome).toEqual({ added: 1, failed: [] });
    expect(errorMessage()).toBe('Imported fonts are ready for this session, but failed to persist: Quota exceeded.');
  });

  it('rejects, and changes nothing, when the family cannot be looked up', async () => {
    mockDownload.mockRejectedValue(new Error('Google Fonts answered with an error (403).'));

    await expect(importGoogleFont(REQUEST)).rejects.toThrow('(403)');
    expect(fontList()).toEqual([]);
    expect(await storedFonts()).toEqual([]);
    // The dialog says why: the message here is not its to show.
    expect(errorMessage()).toBeNull();
  });
});

describe('uploadFont', () => {
  function fontFiles(file: File) {
    return { 0: file, length: 1, item: () => file } as unknown as FileList;
  }

  it('adds a font file to the font list and stores it, clearing an earlier message', async () => {
    const font: UploadedFont = { family: 'Acme', sourceName: 'Acme.ttf', weight: '400', style: 'normal', kind: 'uploaded' };
    mockRegisterFontFile.mockResolvedValue(font);
    const file = new File(['font'], 'Acme.ttf');
    Object.defineProperty(file, 'arrayBuffer', {
      configurable: true,
      value: async () => new Uint8Array([5, 4, 3]).buffer,
    });
    reportError('An earlier failure.');

    await uploadFont(fontFiles(file));

    expect(fontList()).toContainEqual(font);
    expect(await storedFonts()).toEqual([['uploaded:Acme.ttf', [5, 4, 3]]]);
    expect(errorMessage()).toBeNull();
  });

  it('keeps a font usable when it cannot be stored, and says so', async () => {
    const font: UploadedFont = { family: 'Acme', sourceName: 'Acme.ttf', weight: '400', style: 'normal', kind: 'uploaded' };
    mockRegisterFontFile.mockResolvedValue(font);
    failFontWrites();

    await uploadFont(fontFiles(new File(['font'], 'Acme.ttf')));

    vi.restoreAllMocks();
    expect(fontList()).toContainEqual(font);
    expect(await storedFonts()).toEqual([]);
    expect(errorMessage()).toBe('Uploaded font is ready for this session, but failed to persist it: Quota exceeded.');
  });

  it('does nothing, and leaves an earlier message, when no file was picked', async () => {
    reportError('An earlier failure.');

    await uploadFont(null);
    await uploadFont({ length: 0, item: () => null } as unknown as FileList);

    expect(mockRegisterFontFile).not.toHaveBeenCalled();
    expect(errorMessage()).toBe('An earlier failure.');
  });

  it('names a file the browser cannot use as a font, instead of passing on its bare error', async () => {
    const failure = new DOMException('A network error occurred.', 'NetworkError');
    mockRegisterFontFile.mockRejectedValue(failure);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await uploadFont(fontFiles(new File(['not a font'], 'notes.ttf')));

    expect(fontList()).toEqual([]);
    expect(await storedFonts()).toEqual([]);
    expect(errorMessage()).toBe('Failed to add font: “notes.ttf” is not a font the browser can use.');
    // The bare error is still logged: it may be another failure, such as the file not being readable.
    expect(warn).toHaveBeenCalledWith('The font file “notes.ttf” could not be added.', failure);
    warn.mockRestore();
  });

  describe('a family uploaded as several files', () => {
    const boldReference = { family: 'Persist Probe', sourceName: 'PersistProbe-Bold.otf', kind: 'uploaded' as const };
    const regularReference = { family: 'Persist Probe', sourceName: 'PersistProbe-Regular.otf', kind: 'uploaded' as const };
    const boldFont: UploadedFont = { ...boldReference, weight: '700', style: 'normal' };
    const regularFont: UploadedFont = { ...regularReference, weight: '400', style: 'normal' };
    // The font list also has the Bold file as an entry of its own.
    const boldEntry: UploadedFont = { ...boldFont, family: 'Persist Probe Bold', weight: '400' };
    let stopFollowingFontList = () => {};

    beforeEach(() => {
      // As in the real loader, the family, weight and style come from the file name.
      mockRegisterFontFile.mockImplementation(async (file: File) => ({ ...parseFontSourceName(file.name), kind: 'uploaded' }));
      const textItem = createTextItem({ id: 'font-target' });
      resetEditorStore({
        document: { ...createDefaultProjectDocument(), nodes: [textItem] },
        session: { selectedNodeIds: [textItem.id] },
      });
      // The session's font list is the registry's, as startup leaves it.
      stopFollowingFontList = followFontList();
    });

    afterEach(() => {
      stopFollowingFontList();
      resetEditorStore();
    });

    function upload(fileName: string) {
      return uploadFont(fontFiles(new File(['font'], fileName, { type: 'font/otf' })));
    }

    function chooseFamilyForSelectedText() {
      useEditorStore.getState().updateSelectionItems({ fontFamily: 'Persist Probe' });
    }

    function documentFonts() {
      return useEditorStore.getState().editor.document.fonts;
    }

    it('references every uploaded file of the family chosen for the selected text', async () => {
      await upload('PersistProbe-Bold.otf');
      await upload('PersistProbe-Regular.otf');
      expect(useEditorStore.getState().editor.session.availableFonts).toEqual([boldFont, boldEntry, regularFont]);
      // Uploading alone does not put a font in the document.
      expect(documentFonts()).toEqual([]);

      chooseFamilyForSelectedText();

      expect(documentFonts()).toEqual([boldReference, regularReference]);
    });

    it('references a file uploaded after its family was chosen, and stores each file', async () => {
      await upload('PersistProbe-Bold.otf');
      chooseFamilyForSelectedText();
      expect(documentFonts()).toEqual([boldReference]);

      await upload('PersistProbe-Regular.otf');

      expect(documentFonts()).toEqual([boldReference, regularReference]);
      expect((await storedFonts()).map(([key]) => key)).toEqual([
        'uploaded:PersistProbe-Bold.otf',
        'uploaded:PersistProbe-Regular.otf',
      ]);
    });
  });
});
