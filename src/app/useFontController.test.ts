import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { UploadedFont } from '../editor/document/documentTypes';
import type { UploadedFontPersistenceService } from '../editor/persistence/uploadedFontPersistenceService';
import { parseGoogleFontVariant } from '../editor/fonts/googleFonts/googleFontVariants';
import { useFontController } from './useFontController';

const { mockDownload, mockRegisterFontFile, mockSave } = vi.hoisted(() => ({
  mockDownload: vi.fn(),
  mockRegisterFontFile: vi.fn(),
  mockSave: vi.fn(),
}));

vi.mock(import('../editor/fonts/browserFontLoader'), () => ({
  registerFontFile: mockRegisterFontFile,
}));

vi.mock(import('../editor/fonts/googleFonts/googleFontImport'), () => ({
  downloadGoogleFontVariants: mockDownload,
}));
vi.mock(import('../editor/persistence/uploadedFontPersistenceService'), () => ({
  defaultUploadedFontPersistenceService: { save: mockSave } as unknown as UploadedFontPersistenceService,
}));

function variant(key: string) {
  const parsed = parseGoogleFontVariant(key);
  if (!parsed) {
    throw new Error(`Not a style key: ${key}`);
  }
  return parsed;
}

function download(family: string, sourceName: string, key: string) {
  const font: UploadedFont = { family, sourceName, weight: '400', style: 'normal', kind: 'uploaded' };
  return { variant: variant(key), font, bytes: new ArrayBuffer(4) };
}

function createController() {
  const registerAvailableFont = vi.fn();
  const setErrorMessage = vi.fn();
  const { result } = renderHook(() => useFontController({ registerAvailableFont, setErrorMessage }));
  return { ...result.current, registerAvailableFont, setErrorMessage };
}

const REQUEST = { apiKey: 'test-key', family: 'Roboto', variants: [variant('regular')] };

beforeEach(() => {
  mockDownload.mockReset();
  mockRegisterFontFile.mockReset();
  mockSave.mockReset();
  mockSave.mockResolvedValue(undefined);
});

describe('useFontController: Google fonts', () => {
  it('adds each downloaded style to the font list and stores its file', async () => {
    const regular = download('Roboto', 'Roboto-Regular.ttf', 'regular');
    const light = download('Roboto Light', 'Roboto-Light.ttf', '300');
    mockDownload.mockResolvedValue({ downloaded: [regular, light], failed: [] });
    const { handleGoogleFontImport, registerAvailableFont, setErrorMessage } = createController();

    const outcome = await handleGoogleFontImport(REQUEST);

    expect(mockDownload).toHaveBeenCalledWith(REQUEST);
    expect(registerAvailableFont.mock.calls).toEqual([[regular.font], [light.font]]);
    expect(mockSave.mock.calls).toEqual([
      [regular.font, regular.bytes],
      [light.font, light.bytes],
    ]);
    expect(outcome).toEqual({ added: 2, failed: [] });
    expect(setErrorMessage).toHaveBeenCalledWith(null);
  });

  it('leaves the error message alone after an import nobody asked for, but still says when a font cannot be stored', async () => {
    const regular = download('Roboto', 'Roboto-Regular.ttf', 'regular');
    mockDownload.mockResolvedValue({ downloaded: [regular], failed: [] });
    const { handleGoogleFontImport, registerAvailableFont, setErrorMessage } = createController();

    await handleGoogleFontImport(REQUEST, { clearError: false });

    expect(registerAvailableFont).toHaveBeenCalledWith(regular.font);
    expect(mockSave).toHaveBeenCalledWith(regular.font, regular.bytes);
    expect(setErrorMessage).not.toHaveBeenCalled();

    mockSave.mockRejectedValue(new Error('Quota exceeded'));
    await handleGoogleFontImport(REQUEST, { clearError: false });

    expect(setErrorMessage.mock.calls).toEqual([
      ['Imported fonts are ready for this session, but failed to persist: Quota exceeded'],
    ]);
  });

  it('names the styles that could not be downloaded', async () => {
    mockDownload.mockResolvedValue({
      downloaded: [download('Roboto', 'Roboto-Regular.ttf', 'regular')],
      failed: [variant('300italic'), variant('700')],
    });
    const { handleGoogleFontImport } = createController();

    await expect(handleGoogleFontImport(REQUEST)).resolves.toEqual({
      added: 1,
      failed: ['Light Italic', 'Bold'],
    });
  });

  it('keeps a font usable when it cannot be stored, and says so', async () => {
    const regular = download('Roboto', 'Roboto-Regular.ttf', 'regular');
    mockDownload.mockResolvedValue({ downloaded: [regular], failed: [] });
    mockSave.mockRejectedValue(new Error('Quota exceeded'));
    const { handleGoogleFontImport, registerAvailableFont, setErrorMessage } = createController();

    const outcome = await handleGoogleFontImport(REQUEST);

    expect(registerAvailableFont).toHaveBeenCalledWith(regular.font);
    expect(outcome).toEqual({ added: 1, failed: [] });
    expect(setErrorMessage).toHaveBeenCalledWith(
      'Imported fonts are ready for this session, but failed to persist: Quota exceeded',
    );
  });

  it('rejects, and changes nothing, when the family cannot be looked up', async () => {
    mockDownload.mockRejectedValue(new Error('Google Fonts answered with an error (403).'));
    const { handleGoogleFontImport, registerAvailableFont, setErrorMessage } = createController();

    await expect(handleGoogleFontImport(REQUEST)).rejects.toThrow('(403)');
    expect(registerAvailableFont).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    expect(setErrorMessage).not.toHaveBeenCalled();
  });
});

describe('useFontController: font files', () => {
  function fontFiles(file: File) {
    return { 0: file, length: 1, item: () => file } as unknown as FileList;
  }

  it('adds a font file to the font list and stores it', async () => {
    const font: UploadedFont = { family: 'Acme', sourceName: 'Acme.ttf', weight: '400', style: 'normal', kind: 'uploaded' };
    mockRegisterFontFile.mockResolvedValue(font);
    const file = new File(['font'], 'Acme.ttf');
    Object.defineProperty(file, 'arrayBuffer', { configurable: true, value: async () => new ArrayBuffer(4) });
    const { handleFontUpload, registerAvailableFont, setErrorMessage } = createController();

    await handleFontUpload(fontFiles(file));

    expect(registerAvailableFont).toHaveBeenCalledWith(font);
    expect(mockSave).toHaveBeenCalledOnce();
    expect(setErrorMessage).toHaveBeenCalledWith(null);
  });

  it('names a file the browser cannot use as a font, instead of passing on its bare error', async () => {
    const failure = new DOMException('A network error occurred.', 'NetworkError');
    mockRegisterFontFile.mockRejectedValue(failure);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { handleFontUpload, registerAvailableFont, setErrorMessage } = createController();

    await handleFontUpload(fontFiles(new File(['not a font'], 'notes.ttf')));

    expect(registerAvailableFont).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    expect(setErrorMessage).toHaveBeenCalledWith('Failed to add font: “notes.ttf” is not a font the browser can use.');
    // The bare error is still logged: it may be another failure, such as the file not being readable.
    expect(warn).toHaveBeenCalledWith('The font file “notes.ttf” could not be added.', failure);
    warn.mockRestore();
  });
});
