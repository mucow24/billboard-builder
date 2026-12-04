import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument } from '../document/documentDefaults';
import type { ProjectDocument } from '../document/documentTypes';
import type { downloadCanvasAsPng } from '../io/exportPng';
import type { SvgExportWarning } from '../io/svg/svgExportTypes';
import { runSvgExport } from '../io/svg/browserSvgExport';
import { downloadBlob, downloadUrl } from '../io/download';
import { downloadProject } from '../io/projectFile';
import { useEditorStore } from '../state/store';
import { reportError, resetAppStatus, useAppStatus } from './appStatus';
import { exportPng, exportSvg, saveToJson } from './fileActions';

vi.mock(import('../io/svg/browserSvgExport'), () => ({ runSvgExport: vi.fn() }));
vi.mock(import('../io/download'), () => ({ downloadBlob: vi.fn(), downloadUrl: vi.fn() }));
vi.mock(import('../io/projectFile'), () => ({ downloadProject: vi.fn() }));

const runSvgExportMock = vi.mocked(runSvgExport);
const downloadBlobMock = vi.mocked(downloadBlob);
const downloadUrlMock = vi.mocked(downloadUrl);
const downloadProjectMock = vi.mocked(downloadProject);

/** Puts `document` in the editor, with an earlier failure on the error surface. */
function openInEditor(document: ProjectDocument) {
  useEditorStore.getState().loadDocument(document);
  reportError('An earlier failure.');
}

/** The renderer showing the canvas, as the PNG export reads it. */
type CanvasRendererHandle = Parameters<typeof downloadCanvasAsPng>[0];

function errorMessage() {
  return useAppStatus.getState().errorMessage;
}

function rendererHandle(exportToDataURL: CanvasRendererHandle['exportToDataURL']): CanvasRendererHandle {
  return {
    getSceneRoot: () => null,
    pickSceneNode: () => null,
    getContainerElement: () => null,
    getPointerPosition: () => null,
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
  resetAppStatus();
});

describe('exportPng', () => {
  it('downloads a .png named from the document, clearing an earlier message', async () => {
    openInEditor({ ...createDefaultProjectDocument(), name: 'banner' });

    const ok = await exportPng(rendererHandle(async () => 'data:image/png;base64,abc'));

    expect(ok).toBe(true);
    expect(downloadUrlMock).toHaveBeenCalledWith('data:image/png;base64,abc', 'banner.png');
    expect(errorMessage()).toBeNull();
  });

  it('says why when the renderer cannot draw the canvas', async () => {
    openInEditor(createDefaultProjectDocument());

    const ok = await exportPng(rendererHandle(() => Promise.reject(new Error('The canvas is not ready.'))));

    expect(ok).toBe(false);
    expect(downloadUrlMock).not.toHaveBeenCalled();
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
    expect(downloadUrlMock).toHaveBeenCalledOnce();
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
