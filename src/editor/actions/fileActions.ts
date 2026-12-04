import { copyPngToClipboard as writePngToClipboard, downloadPng } from '../io/exportPng';
import { downloadBlob } from '../io/download';
import { runSvgExport } from '../io/svg/browserSvgExport';
import { formatSvgExportWarnings } from '../io/svg/svgExportMessages';
import { sanitizeBasename } from '../io/filename';
import { importImageFile } from '../io/images';
import { downloadProject } from '../io/projectFile';
import { createImageItem, DEFAULT_CANVAS_NAME } from '../document/documentDefaults';
import { useEditorStore } from '../state/store';
import { clearError, reportError } from './appStatus';
import { refuseBrokenImages } from './brokenImages';
import { getErrorMessage } from './errorUtils';

/** The stage showing the canvas, as the PNG export reads it (`StageHandle`). */
interface CanvasPngSource {
  exportToDataURL(options: { contentWidth: number; contentHeight: number; pixelRatio: number; mimeType: string }): Promise<string>;
}

/*
 * Bringing images in and getting the canvas out as a file: each works on the
 * document in the editor as it is when called. Opening, starting and saving
 * documents is the library's business: `documentLibrary`. Each
 * clears the app's error message as it begins and shows its own failure there.
 */

function currentDocument() {
  return useEditorStore.getState().editor.document;
}

function documentBasename() {
  return sanitizeBasename(currentDocument().name, DEFAULT_CANVAS_NAME);
}

/** Adds the image in `file` to the canvas and goes back to the select tool. */
export async function importImage(file: File) {
  clearError();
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
    const { addImageItem, setActiveTool } = useEditorStore.getState();
    addImageItem(imageItem);
    setActiveTool('select');
  } catch (error) {
    reportError(`Failed to import image: ${getErrorMessage(error, 'Unknown error.')}`);
  }
}

/** The image picker: adds the first file picked, if any. */
export async function importImageFiles(files: FileList | null) {
  const file = files?.[0];
  if (!file) {
    return;
  }
  await importImage(file);
}

/**
 * The canvas as a PNG data URL, one image pixel per canvas pixel. Refuses,
 * saying which, when an image the canvas shows could not be loaded: checked
 * after the export, which waits for the images still loading to settle.
 */
async function canvasPng(handle: CanvasPngSource): Promise<string> {
  const document = currentDocument();
  const dataUrl = await handle.exportToDataURL({
    contentWidth: document.canvas.width,
    contentHeight: document.canvas.height,
    pixelRatio: 1,
    mimeType: 'image/png',
  });
  refuseBrokenImages(document);
  return dataUrl;
}

/** Export > PNG: downloads what `handle` draws. False when there is no renderer or it failed. */
export async function exportPng(handle: CanvasPngSource | null): Promise<boolean> {
  if (!handle) {
    return false;
  }
  clearError();
  try {
    downloadPng(await canvasPng(handle), `${documentBasename()}.png`);
    return true;
  } catch (error) {
    reportError(`Failed to export PNG: ${getErrorMessage(error, 'Unknown error.')}`);
    return false;
  }
}

/** Export > Copy to clipboard. False when there is no renderer or it failed. */
export async function copyPngToClipboard(handle: CanvasPngSource | null): Promise<boolean> {
  if (!handle) {
    return false;
  }
  clearError();
  try {
    await writePngToClipboard(await canvasPng(handle));
    return true;
  } catch (error) {
    reportError(`Failed to copy to clipboard: ${getErrorMessage(error, 'Unknown error.')}`);
    return false;
  }
}

/**
 * Export > SVG, from the document model (not the renderer). If any text layer
 * cannot be vectorized the export is blocked and the layers are named, rather
 * than shipping a degraded file; so it is when an image could not be loaded.
 */
export async function exportSvg(): Promise<boolean> {
  clearError();
  try {
    const document = currentDocument();
    refuseBrokenImages(document);
    const { svg, warnings } = await runSvgExport(document);
    if (warnings.length > 0) {
      reportError(formatSvgExportWarnings(warnings));
      return false;
    }
    const basename = sanitizeBasename(document.name, DEFAULT_CANVAS_NAME);
    downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `${basename}.svg`);
    return true;
  } catch (error) {
    reportError(`Failed to export SVG: ${getErrorMessage(error, 'Unknown error.')}`);
    return false;
  }
}

/** Canvas > Save > To JSON: downloads the document as it is in the editor, unsaved changes included. */
export function saveToJson() {
  clearError();
  try {
    downloadProject(currentDocument(), `${documentBasename()}.json`);
  } catch (error) {
    reportError(`Failed to save to JSON: ${getErrorMessage(error, 'Unknown error.')}`);
  }
}
