import type { StageHandle } from '../editor/rendering/interaction/stageTypes';

import { copyPngToClipboard, downloadPng } from '../editor/io/exportPng';
import { refuseBrokenImages } from './brokenImages';
import { downloadBlob } from '../editor/io/download';
import { runSvgExport } from '../editor/io/svg/browserSvgExport';
import { formatSvgExportWarnings } from '../editor/io/svg/svgExportMessages';
import { sanitizeBasename } from '../editor/io/filename';
import { importImageFile } from '../editor/io/images';
import { downloadProject } from '../editor/io/projectFile';
import { createImageItem, DEFAULT_CANVAS_NAME } from '../editor/document/documentDefaults';
import type { ProjectDocument } from '../editor/document/documentTypes';
import { getErrorMessage } from './errorUtils';

interface UseFileIOControllerParams {
  document: ProjectDocument;
  addImageItem: (item: ReturnType<typeof createImageItem>) => void;
  setActiveTool: (tool: 'select') => void;
  setErrorMessage: (message: string | null) => void;
}

/**
 * Bringing images in and getting the canvas out as a file. Opening, starting
 * and saving documents is the library's business: `useDocumentLibraryController`.
 */
export function useFileIOController({
  document,
  addImageItem,
  setActiveTool,
  setErrorMessage,
}: UseFileIOControllerParams) {
  async function handleImageFile(file: File) {
    try {
      const image = await importImageFile(file);
      const imageItem = createImageItem({
        src: image.src,
        mimeType: image.mimeType,
        originalWidth: image.width,
        originalHeight: image.height,
        name: image.sourceName,
        x: 60,
        y: 120,
      });
      addImageItem(imageItem);
      setActiveTool('select');
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(`Failed to import image: ${getErrorMessage(error, 'Unknown error.')}`);
    }
  }

  async function handleImageUpload(files: FileList | null) {
    const file = files?.[0];
    if (!file) {
      return;
    }
    await handleImageFile(file);
  }

  /**
   * The canvas as a PNG data URL, one image pixel per canvas pixel. Refuses,
   * saying which, when an image the canvas shows could not be loaded.
   */
  async function canvasPng(handle: StageHandle): Promise<string> {
    const dataUrl = await handle.exportToDataURL({
      contentWidth: document.canvas.width,
      contentHeight: document.canvas.height,
      pixelRatio: 1,
      mimeType: 'image/png',
    });
    // After the export, which waits for the images still loading to settle.
    refuseBrokenImages(document);
    return dataUrl;
  }
  async function handleExport(handle: StageHandle | null): Promise<boolean> {
    if (!handle) {
      return false;
    }
    try {
      const basename = sanitizeBasename(document.name, DEFAULT_CANVAS_NAME);
      downloadPng(await canvasPng(handle), `${basename}.png`);
      setErrorMessage(null);
      return true;
    } catch (error) {
      setErrorMessage(`Failed to export PNG: ${getErrorMessage(error, 'Unknown error.')}`);
      return false;
    }
  }

  async function handleExportToClipboard(handle: StageHandle | null): Promise<boolean> {
    if (!handle) {
      return false;
    }
    try {
      await copyPngToClipboard(await canvasPng(handle));
      setErrorMessage(null);
      return true;
    } catch (error) {
      setErrorMessage(`Failed to copy to clipboard: ${getErrorMessage(error, 'Unknown error.')}`);
      return false;
    }
  }

  // SVG export works from the document model (not the renderer handle). If any
  // text layer can't be vectorized we block the export and name the layers,
  // rather than ship a degraded file.
  async function handleExportSvg(): Promise<boolean> {
    try {
      refuseBrokenImages(document);
      const { svg, warnings } = await runSvgExport(document);
      if (warnings.length > 0) {
        setErrorMessage(formatSvgExportWarnings(warnings));
        return false;
      }
      const basename = sanitizeBasename(document.name, DEFAULT_CANVAS_NAME);
      downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `${basename}.svg`);
      setErrorMessage(null);
      return true;
    } catch (error) {
      setErrorMessage(`Failed to export SVG: ${getErrorMessage(error, 'Unknown error.')}`);
      return false;
    }
  }

  /** Canvas > Save > To JSON: downloads the document as it is in the editor, unsaved changes included. */
  function handleExportJson() {
    try {
      const basename = sanitizeBasename(document.name, DEFAULT_CANVAS_NAME);
      downloadProject(document, `${basename}.json`);
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(`Failed to save to JSON: ${getErrorMessage(error, 'Unknown error.')}`);
    }
  }

  return {
    handleImageFile,
    handleImageUpload,
    handleExport,
    handleExportToClipboard,
    handleExportSvg,
    handleExportJson,
  };
}
