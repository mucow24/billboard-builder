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

/** Has the browser download `blob` as a file named `fileName`. */
export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  try {
    downloadUrl(url, fileName);
  } finally {
    URL.revokeObjectURL(url);
  }
}
