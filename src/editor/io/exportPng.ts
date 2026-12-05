import { downloadUrl } from './download';

/** Downloads a PNG the stage exported (`StageHandle.exportToDataURL`) as `fileName`. */
export function downloadPng(dataUrl: string, fileName: string): void {
  downloadUrl(dataUrl, fileName);
}

/**
 * Writes to the system clipboard the PNG `picture` resolves to (a data URL the
 * stage exported), starting the write at once: a browser may refuse a write
 * that starts seconds after the click that asked for it (B46). Where the
 * browser's ClipboardItem takes no promise, it writes once the picture is there.
 */
export function copyPngToClipboard(picture: Promise<string>): Promise<void> {
  const png = picture.then(async (dataUrl) => (await fetch(dataUrl)).blob());
  // The write reports a picture that fails; one refused first leaves it unwatched.
  png.catch(() => {});
  let item: ClipboardItem;
  try {
    item = new ClipboardItem({ 'image/png': png });
  } catch {
    return png.then((blob) => navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]));
  }
  return navigator.clipboard.write([item]);
}
