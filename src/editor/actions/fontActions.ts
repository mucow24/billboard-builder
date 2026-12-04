import { registerFontFile } from '../editor/fonts/browserFontLoader';
import {
  downloadGoogleFontVariants,
  type GoogleFontDownloadRequest,
} from '../editor/fonts/googleFonts/googleFontImport';
import { describeGoogleFontVariant } from '../editor/fonts/googleFonts/googleFontVariants';
import { defaultUploadedFontPersistenceService } from '../editor/persistence/uploadedFontPersistenceService';
import type { UploadedFont } from '../editor/document/documentTypes';
import { useEditorStore } from '../editor/state/store';
import { clearError, reportError } from './appStatus';
import { getErrorMessage } from './errorUtils';

/** What became of a request to import styles of a Google Fonts family. */
export interface GoogleFontImportOutcome {
  /** How many styles are now in the font list. */
  added: number;
  /** The names of the styles that could not be imported ("Light Italic"). */
  failed: string[];
}

async function readBlobArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  return new Response(blob).arrayBuffer();
}

function registerAvailableFont(font: UploadedFont) {
  useEditorStore.getState().registerAvailableFont(font);
}

// Choosing a font for text needs nothing here: the reducer references the family
// of any text in the document (`reconcileFontReferences`).

/**
 * The font file picker: adds the first file picked to the font list and
 * stores it in this browser. Clears the app's error message as it begins.
 */
export async function uploadFont(files: FileList | null) {
  const file = files?.[0];
  if (!file) {
    return;
  }
  clearError();
  let uploadedFont: UploadedFont;
  try {
    uploadedFont = await registerFontFile(file);
  } catch (error) {
    // The browser rejects a file it cannot use as a font with a bare
    // DOMException ("A network error occurred."), which says nothing useful
    // to the user. It is logged all the same: the failure may be another,
    // such as a file that could not be read.
    console.warn(`The font file “${file.name}” could not be added.`, error);
    reportError(`Failed to add font: “${file.name}” is not a font the browser can use.`);
    return;
  }
  registerAvailableFont(uploadedFont);
  try {
    await defaultUploadedFontPersistenceService.save(
      uploadedFont,
      await readBlobArrayBuffer(file),
    );
  } catch (error) {
    reportError(
      `Uploaded font is ready for this session, but failed to persist it: ${getErrorMessage(error, 'Unknown error.')}`,
    );
  }
}

/**
 * Imports styles of a Google Fonts family: each is downloaded, added to the
 * font list and stored like a font file the user picked. Rejects when the
 * family cannot be looked up or the request is aborted; styles that failed
 * on their own are named in the outcome.
 *
 * An import the user asked for clears the app's error message as it begins.
 * One they did not ask for (`userStarted: false`, for the fonts a canvas is
 * missing) leaves alone a message it did not cause; it still reports fonts
 * that could not be stored.
 */
export async function importGoogleFont(
  request: GoogleFontDownloadRequest,
  { userStarted = true }: { userStarted?: boolean } = {},
): Promise<GoogleFontImportOutcome> {
  if (userStarted) {
    clearError();
  }
  const { downloaded, failed } = await downloadGoogleFontVariants(request);
  let persistError: unknown = null;
  for (const { font, bytes } of downloaded) {
    registerAvailableFont(font);
    try {
      await defaultUploadedFontPersistenceService.save(font, bytes);
    } catch (error) {
      persistError = error;
    }
  }
  if (persistError) {
    reportError(
      `Imported fonts are ready for this session, but failed to persist: ${getErrorMessage(persistError, 'Unknown error.')}`,
    );
  }
  return { added: downloaded.length, failed: failed.map(describeGoogleFontVariant) };
}
