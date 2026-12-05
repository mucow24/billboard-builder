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
import { askToRemoveBrokenImages, retryBrokenImages } from './brokenImages';
import { getErrorMessage } from './errorUtils';
import { fontsStillLoadingMessage, waitForDocumentFonts } from './exportFonts';

/** The stage showing the canvas, as the PNG export reads it (`StageHandle`). */
interface CanvasPngSource {
  exportToDataURL(options: {
    x: number;
    y: number;
    contentWidth: number;
    contentHeight: number;
    pixelRatio: number;
    mimeType: string;
    afterChange: boolean;
    screenText: boolean;
  }): Promise<string>;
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

/** One animation frame, or 100 ms where none comes (a hidden tab draws none). */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    const timeout = setTimeout(resolve, 100);
    requestAnimationFrame(() => {
      clearTimeout(timeout);
      resolve();
    });
  });
}

/**
 * Waits for the document's bundled fonts still loading (B43), which the canvas
 * draws a fallback for until they arrive. Null, with why on the error surface,
 * when some are still loading after the wait; `waited`: some were. Says
 * nothing once `stopped` (the export's clipboard write was refused, B46).
 */
async function fontsIn(what: string, stopped?: () => boolean): Promise<{ waited: boolean } | null> {
  const fonts = await waitForDocumentFonts(currentDocument());
  if (fonts.loading.length === 0) {
    // The canvas draws the text in its fonts in a task of its own, and only
    // then asks for the contours faked bold is outlined with: a frame lets it,
    // so that the export finds the reading under way (`fontOutlinesSettled`).
    if (fonts.waited) await nextFrame();
    return fonts;
  }
  if (!stopped?.()) reportError(fontsStillLoadingMessage(what, fonts.loading));
  return null;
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
 * The canvas as a PNG data URL, one image pixel per canvas pixel. When the
 * canvas shows an image that could not be loaded, the broken images dialog
 * asks instead whether to remove them and run `exportAgain`, and this
 * resolves with what the answer did (`askToRemoveBrokenImages`). Each such
 * image is tried once more first; the check comes after the export, which
 * waits for the images still loading to settle, and for the canvas to have
 * drawn the document (B45): after "Remove and export", the one without them.
 * `fontsArrived`: fonts of the document arrived while the export waited for
 * them (B43), which the canvas draws anew outside the document. Once
 * `stopped` (the copy's clipboard write was refused, B46), it resolves false
 * after the export, and the dialog, if open, neither removes nor exports.
 */
async function canvasPng(
  handle: CanvasPngSource,
  fontsArrived: boolean,
  exportAgain: () => Promise<boolean>,
  stopped?: () => boolean,
): Promise<string | boolean> {
  const retried = await retryBrokenImages(currentDocument());
  const document = currentDocument();
  const dataUrl = await handle.exportToDataURL({
    x: 0,
    y: 0,
    contentWidth: document.canvas.width,
    contentHeight: document.canvas.height,
    pixelRatio: 1,
    mimeType: 'image/png',
    afterChange: fontsArrived || retried,
    screenText: false,
  });
  if (stopped?.()) return false;
  return (await askToRemoveBrokenImages(currentDocument(), exportAgain, stopped)) ?? dataUrl;
}

/**
 * Export > PNG: downloads what `handle` draws. False when there is no
 * renderer or it failed; with a broken image, what the dialog's answer did.
 */
export async function exportPng(handle: CanvasPngSource | null): Promise<boolean> {
  if (!handle) {
    return false;
  }
  clearError();
  try {
    const fonts = await fontsIn('export the PNG');
    if (!fonts) return false;
    const png = await canvasPng(handle, fonts.waited, () => exportPng(handle));
    if (typeof png === 'boolean') return png;
    downloadPng(png, `${documentBasename()}.png`);
    return true;
  } catch (error) {
    reportError(`Failed to export PNG: ${getErrorMessage(error, 'Unknown error.')}`);
    return false;
  }
}

/**
 * Export > Copy to clipboard: true once it is copied, also after the broken
 * images dialog's "Remove and export", so the toolbar can say so.
 */
export async function copyPngToClipboard(handle: CanvasPngSource | null): Promise<boolean> {
  if (!handle) {
    return false;
  }
  clearError();
  // The write starts now, in the click, with the picture to come (B46): a
  // browser may refuse a clipboard write that starts seconds after the click,
  // and the picture waits for fonts, images and the canvas. When no picture
  // comes, what to answer, and the error to show unless one was shown already.
  let noPicture: { result: boolean; error?: unknown } | undefined;
  // Once the browser has refused the write, the picture stops at its next
  // step: no message, dialog, removal or write more for this copy.
  let refused = false;
  const stopped = () => refused;
  const picture = (async () => {
    const fonts = await fontsIn('copy the PNG', stopped);
    const png = fonts && !refused && (await canvasPng(handle, fonts.waited, () => copyPngToClipboard(handle), stopped));
    if (typeof png === 'string') return png;
    noPicture = { result: png === true };
    throw new Error('No picture to copy.');
  })().catch((error: unknown) => {
    noPicture ??= { result: false, error };
    throw error;
  });
  try {
    await writePngToClipboard(picture);
    return true;
  } catch (error) {
    if (noPicture && !('error' in noPicture)) return noPicture.result;
    refused = true;
    reportError(`Failed to copy to clipboard: ${getErrorMessage(noPicture?.error ?? error, 'Unknown error.')}`);
    return false;
  }
}

/**
 * Export > SVG, from the document model (not the renderer). If any text layer
 * cannot be vectorized the export is blocked and the layers are named, rather
 * than shipping a degraded file. When it shows an image that could not be
 * loaded (tried once more first), the broken images dialog opens instead.
 */
export async function exportSvg(): Promise<boolean> {
  clearError();
  try {
    await retryBrokenImages(currentDocument());
    const answered = await askToRemoveBrokenImages(currentDocument(), exportSvg);
    if (answered !== null) return answered;
    if (!(await fontsIn('export the SVG'))) return false;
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
