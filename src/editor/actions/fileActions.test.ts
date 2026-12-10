import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createImageItem, createTextItem } from '../document/documentDefaults';
import { noteBundledFontLoad } from '../fonts/fontRegistry';
import { EXPORT_FONT_WAIT_MS } from './exportFonts';
import type { ProjectDocument } from '../document/documentTypes';
import type { SvgExportWarning } from '../io/svg/svgExportTypes';
import { runSvgExport } from '../io/svg/browserSvgExport';
import { downloadBlob } from '../io/download';
import { downloadProject } from '../io/projectFile';
import { isImageBroken, retryImages } from '../state/imageLoadStatus';
import { useEditorStore } from '../state/store';
import { copyPngToClipboard as writePngToClipboard } from '../io/exportPng';
import { reportError, resetAppStatus, useAppStatus } from './appStatus';
import { answerBrokenImages, useBrokenImagesRequest } from './brokenImages';
import { copyPngToClipboard, exportPng, exportSvg, importImageFiles, saveToJson } from './fileActions';
import { collectLeafItems } from '../document/sceneGraph';
import { importImageFile } from '../io/images';
import { makeFileList } from '../../test/clipboard';

vi.mock(import('../io/images'), async (importOriginal) => ({ ...(await importOriginal()), importImageFile: vi.fn() }));
vi.mock(import('../io/svg/browserSvgExport'), () => ({ runSvgExport: vi.fn() }));
vi.mock(import('../io/download'), () => ({ downloadBlob: vi.fn(), downloadUrl: vi.fn() }));
vi.mock(import('../io/projectFile'), () => ({ downloadProject: vi.fn() }));
// The stand-in stage hands over a canvas that carries its picture (`rendererHandle`).
vi.mock(import('../io/exportPng'), async (importOriginal) => ({
  ...(await importOriginal()),
  copyPngToClipboard: vi.fn(),
  encodePng: vi.fn(async (canvas: HTMLCanvasElement) => (canvas as unknown as { picture: Blob }).picture),
}));
vi.mock(import('../state/imageLoadStatus'), async (importOriginal) => ({
  ...(await importOriginal()),
  isImageBroken: vi.fn((src: string) => src === '/broken.png'),
  retryImages: vi.fn(async () => {}),
}));

const runSvgExportMock = vi.mocked(runSvgExport);
const downloadBlobMock = vi.mocked(downloadBlob);
const downloadProjectMock = vi.mocked(downloadProject);
const writePngToClipboardMock = vi.mocked(writePngToClipboard);
// As a browser does: the write ends with the picture it was handed (B46).
writePngToClipboardMock.mockImplementation(async (picture) => void (await picture));
/** The picture the clipboard was handed by its `index`th write. */
const pictureWritten = (index = 0) => writePngToClipboardMock.mock.calls[index][0];
// A browser's DOMException is an Error there; jsdom's is not.
const refusal = Object.assign(new Error('Write permission denied.'), { name: 'NotAllowedError' });
const refusalMessage = 'Failed to copy to clipboard: Write permission denied.';
/**
 * The next write is refused by the browser when `refuse` is called, before
 * its picture is there (headless Chromium refused one at once, B46).
 */
function refuseNextWrite() {
  let refuse!: () => void;
  writePngToClipboardMock.mockImplementationOnce((picture) => {
    picture.catch(() => {});
    return new Promise((_, reject) => (refuse = () => reject(refusal)));
  });
  return { refuse: () => refuse() };
}
/** The next write is refused at once by the browser, before its picture is there. */
function refuseNextWriteAtOnce() {
  writePngToClipboardMock.mockImplementationOnce(async (picture) => {
    picture.catch(() => {});
    throw refusal;
  });
}
/** The next write waits for its picture, then the browser refuses it with an error of its own. */
function refuseNextWriteAfterPicture() {
  writePngToClipboardMock.mockImplementationOnce(async (picture) => {
    await picture.catch(() => {});
    throw new Error('The write was refused.');
  });
}
const aTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Puts `document` in the editor, with an earlier failure on the error surface. */
function openInEditor(document: ProjectDocument) {
  useEditorStore.getState().loadDocument(document);
  reportError('An earlier failure.');
}

/** The stage showing the canvas, as the PNG export reads it. */
type CanvasPngSource = NonNullable<Parameters<typeof exportPng>[0]>;

function errorMessage() {
  return useAppStatus.getState().errorMessage;
}

/**
 * A stage whose export is the picture `exportPicture` resolves to (a string
 * standing for the PNG), carried on the canvas it hands over.
 */
function rendererHandle(
  exportPicture: (options: Parameters<CanvasPngSource['exportToCanvas']>[0]) => Promise<string>,
): CanvasPngSource {
  return {
    exportToCanvas: async (options) => ({ picture: await exportPicture(options) }) as unknown as HTMLCanvasElement,
  };
}

const warning: SvgExportWarning = {
  kind: 'unvectorizable-text',
  itemId: 't',
  itemName: 'Headline',
  fontFamily: 'Arial',
  reason: 'system-font',
};

beforeEach(() => {
  vi.clearAllMocks();
  resetAppStatus();
});

describe('exportPng', () => {
  it('downloads a .png named from the document, clearing an earlier message', async () => {
    openInEditor({ ...createDefaultProjectDocument(), name: 'banner' });

    const ok = await exportPng(rendererHandle(async () => 'data:image/png;base64,abc'));

    expect(ok).toBe(true);
    expect(downloadBlobMock).toHaveBeenCalledWith('data:image/png;base64,abc', 'banner.png');
    expect(errorMessage()).toBeNull();
  });

  it('says why when the renderer cannot draw the canvas', async () => {
    openInEditor(createDefaultProjectDocument());

    const ok = await exportPng(rendererHandle(() => Promise.reject(new Error('The canvas is not ready.'))));

    expect(ok).toBe(false);
    expect(downloadBlobMock).not.toHaveBeenCalled();
    expect(errorMessage()).toBe('Failed to export PNG: The canvas is not ready.');
  });

  it('does nothing without a renderer', async () => {
    openInEditor(createDefaultProjectDocument());

    await expect(exportPng(null)).resolves.toBe(false);
    expect(errorMessage()).toBe('An earlier failure.');
  });
});

describe('exportSvg', () => {
  it('downloads a .svg named from the document when there are no warnings', async () => {
    runSvgExportMock.mockResolvedValue({ svg: '<svg/>', warnings: [] });
    openInEditor({ ...createDefaultProjectDocument(), name: 'banner' });

    const ok = await exportSvg();

    expect(ok).toBe(true);
    expect(downloadBlobMock).toHaveBeenCalledOnce();
    const [blob, fileName] = downloadBlobMock.mock.calls[0];
    expect(fileName).toBe('banner.svg');
    expect(blob.type).toBe('image/svg+xml');
    expect(blob.size).toBe('<svg/>'.length);
    expect(errorMessage()).toBeNull();
  });

  it('blocks the download and says why, naming the layers', async () => {
    runSvgExportMock.mockResolvedValue({ svg: '<svg/>', warnings: [warning] });
    openInEditor(createDefaultProjectDocument());

    const ok = await exportSvg();

    expect(ok).toBe(false);
    expect(downloadBlobMock).not.toHaveBeenCalled();
    expect(errorMessage()).toBe(
      "Can't export to SVG. “Headline” (Arial) uses a system font, which cannot be put into an SVG: " +
        'switch it to a bundled or uploaded font. You can still export as PNG.',
    );
  });

  it('leaves the PNG export working while the SVG export is blocked', async () => {
    runSvgExportMock.mockResolvedValue({ svg: '<svg/>', warnings: [warning] });
    openInEditor(createDefaultProjectDocument());

    await exportSvg();
    const ok = await exportPng(rendererHandle(async () => 'data:image/png;base64,abc'));

    expect(ok).toBe(true);
    expect(downloadBlobMock).toHaveBeenCalledOnce();
  });

  it('reports an error when export throws', async () => {
    runSvgExportMock.mockRejectedValue(new Error('boom'));
    openInEditor(createDefaultProjectDocument());

    const ok = await exportSvg();

    expect(ok).toBe(false);
    expect(errorMessage()).toBe('Failed to export SVG: boom');
  });
});

describe('saveToJson', () => {
  it('downloads the document as a .json named from it', () => {
    openInEditor({ ...createDefaultProjectDocument(), name: 'banner' });

    saveToJson();

    expect(downloadProjectMock).toHaveBeenCalledWith(useEditorStore.getState().editor.document, 'banner.json');
    expect(errorMessage()).toBeNull();
  });

  it('says why when the file cannot be made', () => {
    downloadProjectMock.mockImplementationOnce(() => {
      throw new Error('Out of memory.');
    });
    openInEditor(createDefaultProjectDocument());

    saveToJson();

    expect(errorMessage()).toBe('Failed to save to JSON: Out of memory.');
  });
});

describe('a document showing an image that could not be loaded', () => {
  const document = {
    ...createDefaultProjectDocument(),
    name: 'banner',
    nodes: [
      createImageItem({ src: '/broken.png', mimeType: 'image/png', originalWidth: 10, originalHeight: 10, name: 'Logo' }),
      createImageItem({ src: '/fine.png', mimeType: 'image/png', originalWidth: 10, originalHeight: 10, name: 'Photo' }),
    ],
  };
  const request = () => useBrokenImagesRequest.getState().request;
  const layerNames = () => useEditorStore.getState().editor.document.nodes.map((node) => node.name);

  beforeEach(() => {
    useBrokenImagesRequest.setState({ request: null });
  });

  /** Starts `run`, waits for the broken images dialog, answers it, and resolves with what `run` resolved with. */
  async function answered(run: () => Promise<boolean>, answer: 'remove' | 'cancel') {
    const result = run();
    await vi.waitFor(() => expect(request()).not.toBeNull());
    await answerBrokenImages(answer);
    return result;
  }

  it('is not exported as a PNG or copied: the broken images dialog asks instead, with no banner', async () => {
    openInEditor(document);
    const handle = rendererHandle(vi.fn(async () => 'data:image/png;base64,abc'));

    const exported = exportPng(handle);
    await vi.waitFor(() => expect(request()?.images.map((image) => image.name)).toEqual(['Logo']));
    expect(errorMessage()).toBeNull();
    await answerBrokenImages('cancel');
    expect(await exported).toBe(false);
    expect(await answered(() => copyPngToClipboard(handle), 'cancel')).toBe(false);
    // The write started in the click got no picture, and nothing is said of it.
    await expect(pictureWritten()).rejects.toThrow();
    expect(errorMessage()).toBeNull();
    expect(downloadBlobMock).not.toHaveBeenCalled();
  });

  it('removing the broken images exports the PNG again, as any export after a change', async () => {
    openInEditor(document);
    const exportPicture = vi.fn(async () => 'data:image/png;base64,abc');

    expect(await answered(() => exportPng(rendererHandle(exportPicture)), 'remove')).toBe(true);
    expect(layerNames()).toEqual(['Photo']);
    // No image is tried again; the stage waits for the canvas to draw the
    // document without the removed ones, as it does for every export (B45).
    expect(exportPicture).toHaveBeenLastCalledWith(expect.objectContaining({ afterChange: false }));
    expect(downloadBlobMock).toHaveBeenCalledExactlyOnceWith('data:image/png;base64,abc', 'banner.png');
  });

  it('removing the broken images copies to the clipboard when that was asked for', async () => {
    openInEditor(document);

    expect(await answered(() => copyPngToClipboard(rendererHandle(async () => 'data:image/png;base64,abc')), 'remove')).toBe(true);
    await expect(pictureWritten(writePngToClipboardMock.mock.calls.length - 1)).resolves.toBe('data:image/png;base64,abc');
    expect(downloadBlobMock).not.toHaveBeenCalled();
  });
  it('tries the shown broken image and loads the hidden one together, so the dialog opens within one 10 s deadline', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(isImageBroken).mockImplementation((src) => src === '/broken.png' || src === '/hidden.png');
      // Both fire nothing: each settles at the image store's 10 s deadline.
      vi.mocked(retryImages).mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 10_000)));
      const withHidden = {
        ...document,
        nodes: [
          ...document.nodes,
          { ...createImageItem({ src: '/hidden.png', mimeType: 'image/png', originalWidth: 10, originalHeight: 10, name: 'Old' }), hidden: true },
        ],
      };
      openInEditor(withHidden);
      const exported = exportPng(rendererHandle(async () => 'data:image/png;base64,abc'));

      await vi.advanceTimersByTimeAsync(10_000);
      expect(request()).toMatchObject({ images: [{ name: 'Logo' }], hiddenCount: 1 });
      expect(retryImages).toHaveBeenCalledExactlyOnceWith(['/broken.png', '/hidden.png']);
      await answerBrokenImages('cancel');
      expect(await exported).toBe(false);
    } finally {
      vi.useRealTimers();
      vi.mocked(isImageBroken).mockImplementation((src) => src === '/broken.png');
      vi.mocked(retryImages).mockImplementation(async () => {});
    }
  });
  it('resolves the copy with what the answer to the dialog did, so the toolbar can say it was copied', async () => {
    openInEditor(document);
    const handle = rendererHandle(async () => 'data:image/png;base64,abc');

    const cancelled = copyPngToClipboard(handle);
    await vi.waitFor(() => expect(request()).not.toBeNull());
    await answerBrokenImages('cancel');
    expect(await cancelled).toBe(false);

    const copied = copyPngToClipboard(handle);
    await vi.waitFor(() => expect(request()).not.toBeNull());
    await answerBrokenImages('remove');
    expect(await copied).toBe(true);
  });
  // B46, review 1: once the browser has refused the write, nothing more is
  // done for that copy: no dialog, no deletion, no write, no later message.
  it('opens no dialog when the browser refused the write at once', async () => {
    openInEditor(document);
    refuseNextWriteAtOnce();

    expect(await copyPngToClipboard(rendererHandle(async () => 'data:image/png;base64,abc'))).toBe(false);
    await aTurn();
    expect(request()).toBeNull();
    await expect(pictureWritten()).rejects.toThrow('No picture to copy.');
    expect(layerNames()).toEqual(['Logo', 'Photo']);
    expect(writePngToClipboardMock).toHaveBeenCalledOnce();
    expect(errorMessage()).toBe(refusalMessage);
  });
  it('opens no dialog after an export that was under way when the browser refused the write', async () => {
    openInEditor(document);
    const { refuse } = refuseNextWrite();
    let draw!: () => void;
    const exportPicture = vi.fn(() => new Promise<string>((resolve) => (draw = () => resolve('data:image/png;base64,abc'))));

    const copied = copyPngToClipboard(rendererHandle(exportPicture));
    await vi.waitFor(() => expect(exportPicture).toHaveBeenCalled());
    refuse();
    expect(await copied).toBe(false);
    draw();
    await aTurn();
    expect(request()).toBeNull();
    await expect(pictureWritten()).rejects.toThrow('No picture to copy.');
    expect(layerNames()).toEqual(['Logo', 'Photo']);
    expect(writePngToClipboardMock).toHaveBeenCalledOnce();
    expect(errorMessage()).toBe(refusalMessage);
  });
  // B52: a browser may refuse the first write once the dialog's answer starts a second.
  describe('when the browser refuses the first write as "Remove and export" starts a second', () => {
    it('resolves the copy with what the second write did, and says nothing of the first', async () => {
      openInEditor(document);
      writePngToClipboardMock.mockImplementationOnce((picture) => {
        picture.catch(() => {});
        return new Promise((_, reject) => {
          writePngToClipboardMock.mockImplementationOnce(async (second) => {
            reject(refusal);
            await second;
          });
        });
      });

      expect(await answered(() => copyPngToClipboard(rendererHandle(async () => 'data:image/png;base64,abc')), 'remove')).toBe(true);
      await expect(pictureWritten(1)).resolves.toBe('data:image/png;base64,abc');
      await aTurn();
      expect(errorMessage()).toBeNull();
    });
  });

  describe('when the browser refuses the write while the dialog is open', () => {
    /** Opens the dialog for a copy whose write the browser then refuses; resolves once the copy has. */
    async function refusedWithDialogOpen() {
      openInEditor(document);
      const { refuse } = refuseNextWrite();
      const copied = copyPngToClipboard(rendererHandle(async () => 'data:image/png;base64,abc'));
      await vi.waitFor(() => expect(request()).not.toBeNull());
      refuse();
      expect(await copied).toBe(false);
      expect(request()).not.toBeNull();
    }

    it('"Remove and export" closes the dialog and neither deletes nor copies', async () => {
      await refusedWithDialogOpen();

      expect(await answerBrokenImages('remove')).toBe(false);
      expect(request()).toBeNull();
      expect(layerNames()).toEqual(['Logo', 'Photo']);
      expect(writePngToClipboardMock).toHaveBeenCalledOnce();
      await expect(pictureWritten()).rejects.toThrow('No picture to copy.');
    });
    it.each(['remove', 'cancel'] as const)('the browser\'s message is still there once "%s" has closed the dialog', async (answer) => {
      await refusedWithDialogOpen();
      expect(errorMessage()).toBe(refusalMessage);

      await answerBrokenImages(answer);
      await pictureWritten().catch(() => {});
      expect(request()).toBeNull();
      expect(errorMessage()).toBe(refusalMessage);
    });
  });
  it('is not exported as an SVG until the broken images are removed', async () => {
    runSvgExportMock.mockResolvedValue({ svg: '<svg/>', warnings: [] });
    openInEditor(document);

    const exported = exportSvg();
    await vi.waitFor(() => expect(request()).not.toBeNull());
    expect(runSvgExportMock).not.toHaveBeenCalled();
    expect(errorMessage()).toBeNull();

    expect(await answerBrokenImages('remove')).toBe(true);
    expect(await exported).toBe(true);
    expect(runSvgExportMock).toHaveBeenCalledWith(expect.objectContaining({ nodes: [expect.objectContaining({ name: 'Photo' })] }));
    expect(downloadBlobMock).toHaveBeenCalledTimes(1);
  });
});

// B43: a document's bundled font can still be loading when it is exported
// (opened, inserted or pasted soon after start-up). The canvas draws a
// fallback until it arrives, and SVG export took it for a font that failed.
describe('a document whose bundled font is still loading', () => {
  /** Notes a load of the bundled family "Late Sans"; returns what finishes it. */
  function holdLateFont(): () => void {
    let finish!: () => void;
    noteBundledFontLoad(['Late Sans'], new Promise<void>((resolve) => (finish = resolve)));
    return finish;
  }
  const lateDocument = (): ProjectDocument => ({
    ...createDefaultProjectDocument(),
    name: 'late',
    nodes: [createTextItem({ id: 'late-text', name: 'Headline', text: 'Hello', fontFamily: 'Late Sans' })],
  });
  const png = 'data:image/png;base64,abc';

  it('exports the SVG once the font is in', async () => {
    runSvgExportMock.mockResolvedValue({ svg: '<svg/>', warnings: [] });
    const finish = holdLateFont();
    openInEditor(lateDocument());

    const exported = exportSvg();
    await aTurn();
    expect(runSvgExportMock).not.toHaveBeenCalled();
    finish();
    expect(await exported).toBe(true);
    expect(downloadBlobMock).toHaveBeenCalledOnce();
  });

  it('exports the PNG once the font is in, after the canvas has drawn it', async () => {
    const exportPicture = vi.fn(async () => png);
    const finish = holdLateFont();
    openInEditor(lateDocument());

    const exported = exportPng(rendererHandle(exportPicture));
    await aTurn();
    expect(exportPicture).not.toHaveBeenCalled();
    finish();
    expect(await exported).toBe(true);
    // Drawing the arrived font is the stage's own wait now (B47), not two frames.
    expect(exportPicture).toHaveBeenCalledWith(expect.objectContaining({ afterChange: false }));
    expect(downloadBlobMock).toHaveBeenCalledWith(png, 'late.png');
  });

  it('copies the PNG once the font is in, after the canvas has drawn it', async () => {
    const exportPicture = vi.fn(async () => png);
    const finish = holdLateFont();
    openInEditor(lateDocument());

    const copied = copyPngToClipboard(rendererHandle(exportPicture));
    // B46: the clipboard is handed its write in the click, the picture to come.
    expect(writePngToClipboardMock).toHaveBeenCalledOnce();
    await aTurn();
    expect(exportPicture).not.toHaveBeenCalled();
    finish();
    expect(await copied).toBe(true);
    // Drawing the arrived font is the stage's own wait now (B47), not two frames.
    expect(exportPicture).toHaveBeenCalledWith(expect.objectContaining({ afterChange: false }));
    await expect(pictureWritten()).resolves.toBe(png);
  });

  it('keeps the browser\'s message when it refused the write before a font still loading after the wait', async () => {
    vi.useFakeTimers();
    try {
      const exportPicture = vi.fn(async () => png);
      holdLateFont();
      openInEditor(lateDocument());
      refuseNextWriteAtOnce();

      expect(await copyPngToClipboard(rendererHandle(exportPicture))).toBe(false);
      expect(errorMessage()).toBe(refusalMessage);
      await vi.advanceTimersByTimeAsync(EXPORT_FONT_WAIT_MS);
      await expect(pictureWritten()).rejects.toThrow('No picture to copy.');
      expect(errorMessage()).toBe(refusalMessage);
      expect(exportPicture).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('makes no picture once a font arrives after the browser refused the write', async () => {
    const exportPicture = vi.fn(async () => png);
    const finish = holdLateFont();
    openInEditor(lateDocument());
    refuseNextWriteAtOnce();

    expect(await copyPngToClipboard(rendererHandle(exportPicture))).toBe(false);
    finish();
    await expect(pictureWritten()).rejects.toThrow('No picture to copy.');
    expect(exportPicture).not.toHaveBeenCalled();
    expect(errorMessage()).toBe(refusalMessage);
  });

  it('says the font is still loading, and makes nothing, when it is not in after EXPORT_FONT_WAIT_MS', async () => {
    vi.useFakeTimers();
    try {
      const exportPicture = vi.fn(async () => png);
      holdLateFont();
      openInEditor(lateDocument());

      const exported = exportPng(rendererHandle(exportPicture));
      await vi.advanceTimersByTimeAsync(EXPORT_FONT_WAIT_MS - 1);
      expect(exportPicture).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(await exported).toBe(false);
      expect(exportPicture).not.toHaveBeenCalled();
      expect(downloadBlobMock).not.toHaveBeenCalled();
      expect(errorMessage()).toBe("Can't export the PNG yet: the font Late Sans is still loading. Try again in a moment.");
    } finally {
      vi.useRealTimers();
    }
  });

  it('still says a font that failed to load did not load, not that it is loading', async () => {
    runSvgExportMock.mockResolvedValue({
      svg: '',
      warnings: [{ ...warning, itemId: 'late-text', fontFamily: 'Late Sans', reason: 'font-missing' }],
    });
    const finish = holdLateFont();
    openInEditor(lateDocument());

    const exported = exportSvg();
    finish();
    expect(await exported).toBe(false);
    expect(errorMessage()).toContain('did not load in this session: reload the page or upload the font again');
  });
});

// B46: a browser may refuse a clipboard write that starts seconds after the
// click, so the copy hands the clipboard its write in the click itself.
describe('Copy to clipboard', () => {
  it('hands the clipboard its write in the same task as the click, before the picture exists', () => {
    openInEditor({ ...createDefaultProjectDocument(), name: 'banner' });

    const copied = copyPngToClipboard(rendererHandle(() => new Promise<string>(() => {})));

    expect(writePngToClipboardMock).toHaveBeenCalledOnce();
    expect(copied).toBeInstanceOf(Promise);
  });

  // Where ClipboardItem takes no promise, the write fails with the picture's
  // error; where it takes one, the browser rejects it with an error of its own.
  const writes = [
    ['fails with the picture', () => {}],
    ['is rejected with an error of its own', refuseNextWriteAfterPicture],
  ] as const;

  it.each(writes)("gives B45's message when the canvas has not drawn the change in time, when the write %s", async (_, write) => {
    const notDrawn = new Error('The canvas has not drawn the latest change yet. Try again in a moment.');
    openInEditor({ ...createDefaultProjectDocument(), name: 'banner' });
    write();

    expect(await copyPngToClipboard(rendererHandle(() => Promise.reject(notDrawn)))).toBe(false);
    expect(errorMessage()).toBe(`Failed to copy to clipboard: ${notDrawn.message}`);
  });

  it('says what the browser said when it refuses the write itself', async () => {
    refuseNextWriteAtOnce();
    openInEditor({ ...createDefaultProjectDocument(), name: 'banner' });

    expect(await copyPngToClipboard(rendererHandle(async () => 'data:image/png;base64,abc'))).toBe(false);
    expect(errorMessage()).toBe(refusalMessage);
  });

  it.each(writes)('says a font is still loading, not the write\'s error, when the write %s', async (_, write) => {
    vi.useFakeTimers();
    try {
      noteBundledFontLoad(['Late Sans'], new Promise<void>(() => {}));
      openInEditor({
        ...createDefaultProjectDocument(),
        nodes: [createTextItem({ id: 'late-text', name: 'Headline', text: 'Hello', fontFamily: 'Late Sans' })],
      });
      write();

      const copied = copyPngToClipboard(rendererHandle(vi.fn(async () => 'data:image/png;base64,abc')));
      await vi.advanceTimersByTimeAsync(EXPORT_FONT_WAIT_MS);
      expect(await copied).toBe(false);
      expect(errorMessage()).toBe("Can't copy the PNG yet: the font Late Sans is still loading. Try again in a moment.");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(writes)("says nothing when the broken images dialog's cancel ends the copy, when the write %s", async (_, write) => {
    openInEditor({
      ...createDefaultProjectDocument(),
      nodes: [createImageItem({ src: '/broken.png', mimeType: 'image/png', originalWidth: 10, originalHeight: 10, name: 'Logo' })],
    });
    write();

    const copied = copyPngToClipboard(rendererHandle(async () => 'data:image/png;base64,abc'));
    await vi.waitFor(() => expect(useBrokenImagesRequest.getState().request).not.toBeNull());
    await answerBrokenImages('cancel');
    expect(await copied).toBe(false);
    expect(errorMessage()).toBeNull();
  });
});
describe('importImageFiles, and what the PNG export asks of the canvas', () => {
  const importImageFileMock = vi.mocked(importImageFile);

  it('adds a picked image to the canvas, clearing an earlier message', async () => {
    const file = new File(['image'], 'poster.png', { type: 'image/png' });
    importImageFileMock.mockResolvedValue({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      width: 640,
      height: 320,
      sourceName: 'poster.png',
    });
    openInEditor(createDefaultProjectDocument());

    await importImageFiles(makeFileList(file));

    expect(importImageFileMock).toHaveBeenCalledWith(file);
    expect(useEditorStore.getState().editor.document.nodes.flatMap(collectLeafItems)).toEqual([
      expect.objectContaining({ kind: 'image', name: 'poster.png', originalWidth: 640, originalHeight: 320 }),
    ]);
    expect(errorMessage()).toBeNull();
  });

  it('says why, and adds nothing, when the picked image cannot be opened', async () => {
    importImageFileMock.mockRejectedValue(new Error('image nope'));
    openInEditor(createDefaultProjectDocument());

    await importImageFiles(makeFileList(new File(['image'], 'broken.png', { type: 'image/png' })));

    expect(useEditorStore.getState().editor.document.nodes).toEqual([]);
    expect(errorMessage()).toBe('Failed to import image: image nope');
  });

  it('asks for the whole canvas, one image pixel per canvas pixel, its text drawn at the export\'s resolution', async () => {
    const exportPicture = vi.fn(async () => 'data:image/png;base64,stage');
    openInEditor(createDefaultProjectDocument());

    await expect(exportPng(rendererHandle(exportPicture))).resolves.toBe(true);

    expect(exportPicture).toHaveBeenCalledExactlyOnceWith({
      x: 0,
      y: 0,
      contentWidth: 2048,
      contentHeight: 2048,
      pixelRatio: 1,
      afterChange: false,
      // A file: its text drawn at the export's resolution (B3).
      screenPictures: false,
    });
    expect(downloadBlobMock).toHaveBeenCalledExactlyOnceWith('data:image/png;base64,stage', 'Untitled canvas.png');
  });

  it('copies nothing, and leaves an earlier message, without a renderer', async () => {
    openInEditor(createDefaultProjectDocument());

    await expect(copyPngToClipboard(null)).resolves.toBe(false);

    expect(writePngToClipboardMock).not.toHaveBeenCalled();
    expect(errorMessage()).toBe('An earlier failure.');
  });
});
