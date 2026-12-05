import { isSvgImageFile, normalizeSvgForImport, svgTextToDataUrl } from './svgImageImport';

export interface ImportedImageAsset {
  src: string;
  mimeType: string;
  width: number;
  height: number;
  sourceName: string;
}

export function getFirstImageFileFromClipboardData(data: DataTransfer | null): File | null {
  if (!data) {
    return null;
  }

  for (const item of Array.from(data.items)) {
    if (item.kind !== 'file') {
      continue;
    }
    // SVG files dragged from some file managers arrive with an empty type, so
    // fall back to the extension check on the materialized file.
    if (!item.type.startsWith('image/') && item.type !== '') {
      continue;
    }

    const file = item.getAsFile();
    if (file && (file.type.startsWith('image/') || isSvgImageFile(file))) {
      return file;
    }
  }

  for (const file of Array.from(data.files)) {
    if (file.type.startsWith('image/') || isSvgImageFile(file)) {
      return file;
    }
  }

  return null;
}

/** The name of the file made from SVG markup pasted as text: the image's layer name. */
export const PASTED_SVG_FILE_NAME = 'pasted.svg';

/**
 * Markup that starts as an SVG document does: an optional XML declaration,
 * comments and doctype (with or without an internal subset), then the `<svg`
 * root. Whether the rest is well formed is for the import to say. A
 * comment's body and the internal subset never run past their own ends: a
 * lazy body could, and text starting with a run of comments then took
 * time exponential in their number to reject.
 */
const SVG_MARKUP_START =
  /^(?:\s|<\?xml[^>]*\?>|<!--(?:(?!-->)[\s\S])*-->|<!DOCTYPE[^[>]*(?:\[[^\]]*\])?\s*>)*<svg[\s>/]/;

/**
 * SVG copied as markup rather than as a file ("Copy as SVG" in a design
 * tool, or the source copied from an editor), as an .svg file to import;
 * null when the clipboard holds no such text.
 */
export function getSvgMarkupFileFromClipboardData(data: DataTransfer | null): File | null {
  if (!data) {
    return null;
  }
  for (const type of ['image/svg+xml', 'text/plain']) {
    const raw = data.getData(type);
    // A byte order mark some editors copy along with the text.
    const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
    if (SVG_MARKUP_START.test(text)) {
      return new File([text], PASTED_SVG_FILE_NAME, { type: 'image/svg+xml' });
    }
  }
  return null;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(unreadableFileError(file));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

async function readFileAsText(file: File): Promise<string> {
  try {
    return await file.text();
  } catch {
    throw unreadableFileError(file);
  }
}

function unreadableFileError(file: File) {
  return new Error(`“${file.name}” could not be read.`);
}

/**
 * How long an imported image may fire neither load nor error before the import
 * fails. The same as the canvas's `IMAGE_LOAD_DEADLINE_MS` (image store), which
 * this layer may not import.
 */
export const IMPORT_IMAGE_LOAD_DEADLINE_MS = 10_000;

function getImageDimensions(file: File, src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const settle = () => {
      clearTimeout(deadline);
      image.onload = null;
      image.onerror = null;
    };
    const deadline = setTimeout(() => {
      settle();
      reject(new Error(`“${file.name}” did not finish loading within ${IMPORT_IMAGE_LOAD_DEADLINE_MS / 1000} s.`));
    }, IMPORT_IMAGE_LOAD_DEADLINE_MS);
    image.onload = () => {
      settle();
      resolve({
        width: image.naturalWidth,
        height: image.naturalHeight,
      });
    };
    image.onerror = () => {
      settle();
      reject(new Error(`“${file.name}” is not an image the browser can open.`));
    };
    image.src = src;
  });
}

export async function importImageFile(file: File): Promise<ImportedImageAsset> {
  if (isSvgImageFile(file)) {
    return importSvgImageFile(file);
  }

  const src = await readFileAsDataUrl(file);
  const dimensions = await getImageDimensions(file, src);

  return {
    src,
    mimeType: file.type || 'image/png',
    width: dimensions.width,
    height: dimensions.height,
    sourceName: file.name,
  };
}

// SVG sizing comes from parsing the markup, not from the browser-reported
// natural size — files without explicit dimensions report browser-dependent
// (or zero) natural sizes. The Image load stays as a renderability check.
async function importSvgImageFile(file: File): Promise<ImportedImageAsset> {
  const normalized = normalizeSvgForImport(await readFileAsText(file));
  const src = svgTextToDataUrl(normalized.svgText);
  await getImageDimensions(file, src);

  return {
    src,
    mimeType: 'image/svg+xml',
    width: normalized.width,
    height: normalized.height,
    sourceName: file.name,
  };
}
