import type { CanvasRendererHandle } from '../rendering/renderer/canvasRendererTypes';
import { downloadUrl } from './download';

/** The canvas as a PNG data URL, one image pixel per canvas pixel. */
function canvasPngDataUrl(handle: CanvasRendererHandle, contentWidth: number, contentHeight: number) {
  return handle.exportToDataURL({
    contentWidth,
    contentHeight,
    pixelRatio: 1,
    mimeType: 'image/png',
  });
}

export async function downloadCanvasAsPng(
  handle: CanvasRendererHandle,
  contentWidth: number,
  contentHeight: number,
  fileName = 'billboard-export.png',
) {
  downloadUrl(await canvasPngDataUrl(handle, contentWidth, contentHeight), fileName);
}

export async function copyCanvasToClipboard(
  handle: CanvasRendererHandle,
  contentWidth: number,
  contentHeight: number,
) {
  const dataUrl = await canvasPngDataUrl(handle, contentWidth, contentHeight);
  const blob = await (await fetch(dataUrl)).blob();
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}
