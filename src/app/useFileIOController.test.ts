import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createImageItem } from '../editor/document/documentDefaults';
import type { ProjectDocument } from '../editor/document/documentTypes';
import type { StageHandle } from '../editor/rendering/interaction/stageTypes';
import type { SvgExportWarning } from '../editor/io/svg/svgExportTypes';
import { runSvgExport } from '../editor/io/svg/browserSvgExport';
import { downloadBlob, downloadUrl } from '../editor/io/download';
import { downloadProject } from '../editor/io/projectFile';
import { useFileIOController } from './useFileIOController';

vi.mock(import('../editor/io/svg/browserSvgExport'), () => ({ runSvgExport: vi.fn() }));
vi.mock(import('../editor/io/download'), () => ({ downloadBlob: vi.fn(), downloadUrl: vi.fn() }));
vi.mock(import('../editor/io/projectFile'), () => ({ downloadProject: vi.fn() }));
vi.mock(import('../editor/rendering/stage/items/imageStore'), async (importOriginal) => ({
  ...(await importOriginal()),
  isImageBroken: vi.fn((src: string) => src === '/broken.png'),
}));

const runSvgExportMock = vi.mocked(runSvgExport);
const downloadBlobMock = vi.mocked(downloadBlob);
const downloadUrlMock = vi.mocked(downloadUrl);
const downloadProjectMock = vi.mocked(downloadProject);

// useFileIOController is a plain factory (no React hooks), so it can be called directly.
function makeController(document: ProjectDocument) {
  const setErrorMessage = vi.fn();
  // useFileIOController is a plain factory despite its name — it calls no React hooks.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const controller = useFileIOController({
    document,
    addImageItem: vi.fn(),
    setActiveTool: vi.fn(),
    setErrorMessage,
  });
  return { controller, setErrorMessage };
}

function rendererHandle(exportToDataURL: StageHandle['exportToDataURL']): StageHandle {
  return {
    getSceneRoot: () => null,
    pickSceneNode: () => null,
    getCanvasElement: () => null,
    exportToDataURL,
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
});

describe('handleExport', () => {
  it('downloads a .png named from the document', async () => {
    const { controller, setErrorMessage } = makeController({
      ...createDefaultProjectDocument(),
      name: 'banner',
    });

    const ok = await controller.handleExport(rendererHandle(async () => 'data:image/png;base64,abc'));

    expect(ok).toBe(true);
    expect(downloadUrlMock).toHaveBeenCalledWith('data:image/png;base64,abc', 'banner.png');
    expect(setErrorMessage).toHaveBeenCalledWith(null);
  });

  it('says why when the renderer cannot draw the canvas', async () => {
    const { controller, setErrorMessage } = makeController(createDefaultProjectDocument());

    const ok = await controller.handleExport(
      rendererHandle(() => Promise.reject(new Error('The canvas is not ready.'))),
    );

    expect(ok).toBe(false);
    expect(downloadUrlMock).not.toHaveBeenCalled();
    expect(setErrorMessage).toHaveBeenCalledWith('Failed to export PNG: The canvas is not ready.');
  });

  it('does nothing without a renderer', async () => {
    const { controller, setErrorMessage } = makeController(createDefaultProjectDocument());

    await expect(controller.handleExport(null)).resolves.toBe(false);
    expect(setErrorMessage).not.toHaveBeenCalled();
  });
});

describe('handleExportSvg', () => {
  it('downloads a .svg named from the document when there are no warnings', async () => {
    runSvgExportMock.mockResolvedValue({ svg: '<svg/>', warnings: [] });
    const { controller, setErrorMessage } = makeController({
      ...createDefaultProjectDocument(),
      name: 'banner',
    });

    const ok = await controller.handleExportSvg();

    expect(ok).toBe(true);
    expect(downloadBlobMock).toHaveBeenCalledOnce();
    const [blob, fileName] = downloadBlobMock.mock.calls[0];
    expect(fileName).toBe('banner.svg');
    expect(blob.type).toBe('image/svg+xml');
    expect(blob.size).toBe('<svg/>'.length);
    expect(setErrorMessage).toHaveBeenCalledWith(null);
  });

  it('blocks the download and says why, naming the layers', async () => {
    runSvgExportMock.mockResolvedValue({ svg: '<svg/>', warnings: [warning] });
    const { controller, setErrorMessage } = makeController(createDefaultProjectDocument());

    const ok = await controller.handleExportSvg();

    expect(ok).toBe(false);
    expect(downloadBlobMock).not.toHaveBeenCalled();
    expect(setErrorMessage).toHaveBeenCalledWith(
      "Can't export to SVG. “Headline” (Arial) uses a system font, which cannot be put into an SVG: " +
        'switch it to a bundled or uploaded font. You can still export as PNG.',
    );
  });

  it('leaves the PNG export working while the SVG export is blocked', async () => {
    runSvgExportMock.mockResolvedValue({ svg: '<svg/>', warnings: [warning] });
    const { controller } = makeController(createDefaultProjectDocument());

    await controller.handleExportSvg();
    const ok = await controller.handleExport(rendererHandle(async () => 'data:image/png;base64,abc'));

    expect(ok).toBe(true);
    expect(downloadUrlMock).toHaveBeenCalledOnce();
  });

  it('reports an error when export throws', async () => {
    runSvgExportMock.mockRejectedValue(new Error('boom'));
    const { controller, setErrorMessage } = makeController(createDefaultProjectDocument());

    const ok = await controller.handleExportSvg();

    expect(ok).toBe(false);
    expect(setErrorMessage).toHaveBeenCalledWith('Failed to export SVG: boom');
  });
});

describe('handleExportJson', () => {
  it('downloads the document as a .json named from it', () => {
    const document = { ...createDefaultProjectDocument(), name: 'banner' };
    const { controller, setErrorMessage } = makeController(document);

    controller.handleExportJson();

    expect(downloadProjectMock).toHaveBeenCalledWith(document, 'banner.json');
    expect(setErrorMessage).toHaveBeenCalledWith(null);
  });

  it('says why when the file cannot be made', () => {
    downloadProjectMock.mockImplementationOnce(() => {
      throw new Error('Out of memory.');
    });
    const { controller, setErrorMessage } = makeController(createDefaultProjectDocument());

    controller.handleExportJson();

    expect(setErrorMessage).toHaveBeenCalledWith('Failed to save to JSON: Out of memory.');
  });
});

describe('a document showing an image that could not be loaded', () => {
  const document = {
    ...createDefaultProjectDocument(),
    nodes: [createImageItem({ src: '/broken.png', mimeType: 'image/png', originalWidth: 10, originalHeight: 10, name: 'Logo' })],
  };
  const reason = 'An image could not be loaded: “Logo”. Replace or delete it, then export again.';

  it('is not exported as a PNG, or copied: the user is told which and what to do', async () => {
    const { controller, setErrorMessage } = makeController(document);
    const handle = rendererHandle(async () => 'data:image/png;base64,abc');

    expect(await controller.handleExport(handle)).toBe(false);
    expect(await controller.handleExportToClipboard(handle)).toBe(false);
    expect(downloadUrlMock).not.toHaveBeenCalled();
    expect(setErrorMessage).toHaveBeenCalledWith(`Failed to export PNG: ${reason}`);
    expect(setErrorMessage).toHaveBeenCalledWith(`Failed to copy to clipboard: ${reason}`);
  });

  it('is not exported as an SVG', async () => {
    runSvgExportMock.mockResolvedValue({ svg: '<svg/>', warnings: [] });
    const { controller, setErrorMessage } = makeController(document);

    expect(await controller.handleExportSvg()).toBe(false);
    expect(downloadBlobMock).not.toHaveBeenCalled();
    expect(setErrorMessage).toHaveBeenCalledWith(`Failed to export SVG: ${reason}`);
  });
});