import { downloadUrl } from './download';

/** Downloads a PNG the stage exported (`StageHandle.exportToDataURL`) as `fileName`. */
export function downloadPng(dataUrl: string, fileName: string): void {
  downloadUrl(dataUrl, fileName);
}

/** Writes a PNG the stage exported to the system clipboard. */
export async function copyPngToClipboard(dataUrl: string): Promise<void> {
  const blob = await (await fetch(dataUrl)).blob();
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}
