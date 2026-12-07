/**
 * Has the browser download `href` as a file named `fileName`. The only place
 * the editor makes a download link: every file it gives out goes through here.
 */
export function downloadUrl(href: string, fileName: string) {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = fileName;
  anchor.click();
}

/**
 * How long a download's object URL is kept after its link is clicked. The
 * click only starts the download: a browser may still be reading the URL
 * once the click has returned, and some have failed a download whose URL
 * was revoked in the same task (B90).
 */
export const DOWNLOAD_URL_LIFETIME_MS = 40_000;

/** Has the browser download `blob` as a file named `fileName`. */
export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  try {
    downloadUrl(url, fileName);
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
}
