import { downloadBlob } from './download';

/**
 * The PNG of `canvas`, encoded with `toBlob`, which does the work away from
 * the page's own thread: `toDataURL` held the page for most of a second on a
 * 4096 px picture and built a string of tens of megabytes (B88).
 */
export function encodePng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('The browser could not encode the picture.'));
    }, 'image/png');
  });
}

/** Downloads a PNG as `fileName`. */
export function downloadPng(png: Blob, fileName: string): void {
  downloadBlob(png, fileName);
}

/**
 * Writes to the system clipboard the PNG `picture` resolves to, starting the
 * write at once: a browser may refuse a write that starts seconds after the
 * click that asked for it (B46). Where the browser's ClipboardItem takes no
 * promise, it writes once the picture is there.
 */
export function copyPngToClipboard(picture: Promise<Blob>): Promise<void> {
  // The write reports a picture that fails; one refused first leaves it unwatched.
  picture.catch(() => {});
  let item: ClipboardItem;
  try {
    item = new ClipboardItem({ 'image/png': picture });
  } catch {
    return picture.then((blob) => navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]));
  }
  return navigator.clipboard.write([item]);
}
