import type { CanvasRendererHandle } from '../editor/rendering/renderer/canvasRendererTypes';

import { copyCanvasToClipboard, downloadCanvasAsPng } from '../editor/io/exportPng';
import { downloadBlob } from '../editor/io/download';
import { runSvgExport } from '../editor/io/svg/browserSvgExport';
import { formatSvgExportWarnings } from '../editor/io/svg/svgExportMessages';
import { sanitizeBasename } from '../editor/io/filename';
import { importImageFile } from '../editor/io/images';
import { downloadProject } from '../editor/io/projectFile';
import { createImageItem, DEFAULT_CANVAS_NAME } from '../editor/document/documentDefaults';
import { useEditorStore } from '../editor/state/store';
import { clearError, reportError } from './appStatus';
import { getErrorMessage } from './errorUtils';

/*
 * Bringing images in and getting the canvas out as a file: each works on the
 * document in the editor as it is when called. Opening, starting and saving
 * documents is the library's business: `useDocumentLibraryController`. Each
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

/** Export > PNG: downloads what `handle` draws. False when there is no renderer or it failed. */
export async function exportPng(handle: CanvasRendererHandle | null): Promise<boolean> {
  if (!handle) {
    return false;
  }
  clearError();
  try {
    const { canvas } = currentDocument();
    await downloadCanvasAsPng(handle, canvas.width, canvas.height, `${documentBasename()}.png`);
    return true;
  } catch (error) {
    reportError(`Failed to export PNG: ${getErrorMessage(error, 'Unknown error.')}`);
    return false;
  }
}

/** Export > Copy to clipboard. False when there is no renderer or it failed. */
export async function copyPngToClipboard(handle: CanvasRendererHandle | null): Promise<boolean> {
  if (!handle) {
    return false;
  }
  clearError();
  try {
    const { canvas } = currentDocument();
    await copyCanvasToClipboard(handle, canvas.width, canvas.height);
    return true;
  } catch (error) {
    reportError(`Failed to copy to clipboard: ${getErrorMessage(error, 'Unknown error.')}`);
    return false;
  }
}

/**
 * Export > SVG, from the document model (not the renderer). If any text layer
 * cannot be vectorized the export is blocked and the layers are named, rather
 * than shipping a degraded file.
 */
export async function exportSvg(): Promise<boolean> {
  clearError();
  try {
    const document = currentDocument();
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
