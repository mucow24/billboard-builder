/** Files, downloads and the clipboard: opening projects, uploading images and fonts, exports, saving to JSON, clipboard events. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { Download, FileChooser, Page } from '@playwright/test';

import { expect } from './test';
import { readState } from './harness';
import { buildSvgFixture } from './fixtures';
import { type UnsavedChangesAnswer, clickCanvasLoadItem, clickCanvasSaveItem, clickToolbarPopoverItem, waitForLibraryIdle } from './panels';

export const APP_CLIPBOARD_MIME_TYPE = 'application/x-billboard-builder-selection+json';

export interface BrowserClipboardEventResult {
  defaultPrevented: boolean;
  payload: Record<string, string>;
}

/** Starts Canvas > Load > From JSON and returns its file chooser. */
export async function startProjectFileChooser(page: Page): Promise<FileChooser> {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    clickCanvasLoadItem(page, 'From JSON...'),
  ]);
  return chooser;
}

function countVisibleLeafNodes(nodes: unknown[]): number {
  let count = 0;
  for (const node of nodes) {
    const n = node as { kind?: string; children?: unknown[]; hidden?: boolean };
    if (n.hidden) {
      continue;
    }
    if (n.kind === 'group' && Array.isArray(n.children)) {
      count += countVisibleLeafNodes(n.children);
    } else {
      count += 1;
    }
  }
  return count;
}

/**
 * Opens `document` through Canvas > Load > From JSON. If the open canvas has
 * unsaved changes, the question about them is answered with `unsavedChanges`.
 */
export async function uploadProject(
  page: Page,
  document: Record<string, unknown>,
  fileName = 'fixture.json',
  unsavedChanges: UnsavedChangesAnswer = 'Discard',
) {
  const chooser = await startProjectFileChooser(page);
  await chooser.setFiles({
    name: fileName,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(document), 'utf8'),
  });
  await waitForLibraryIdle(page, unsavedChanges);

  // Wait for the canvas to finish rendering the uploaded nodes.
  // Without this, fast canvas interactions right after upload can race
  // against the React render cycle.
  const leafCount = countVisibleLeafNodes(
    (document as { nodes?: unknown[] }).nodes ?? [],
  );
  if (leafCount > 0) {
    await expect
      .poll(async () => (await readState(page)).renderedItemCount, {
        message: `waiting for ${leafCount} rendered leaf items after upload`,
        timeout: 10_000,
      })
      .toBeGreaterThanOrEqual(leafCount);
  }
}

export async function uploadSvgImage(page: Page, name = 'fixture.svg', svgMarkup?: string) {
  const svg = svgMarkup ?? buildSvgFixture();

  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Add image', exact: true }).click(),
  ]);
  await chooser.setFiles({
    name,
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(svg, 'utf8'),
  });
}

export async function uploadFont(page: Page, filePath: string) {
  await page.getByTestId('font-family-picker-trigger').click();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Import font from file…' }).click(),
  ]);
  await chooser.setFiles(filePath);
}

export async function captureDownload(page: Page, action: () => Promise<void>) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    action(),
  ]);
  return download;
}

export interface ExportedPixel {
  r: number;
  g: number;
  b: number;
  a: number;
}

/**
 * Export > PNG and read the pixel at each canvas point. The export is the only
 * pixel-accurate readback of what Pixi drew.
 */
export async function exportPngPixels(
  page: Page,
  points: Array<{ x: number; y: number }>,
): Promise<ExportedPixel[]> {
  const download = await captureDownload(page, async () => {
    await clickToolbarPopoverItem(page, 'Export', 'PNG');
  });
  const buffer = await fs.readFile(await download.path());
  const dataUrl = `data:image/png;base64,${buffer.toString('base64')}`;

  return page.evaluate(
    async ({ url, samplePoints }) => {
      const ctx = await window.__bbDecodeImage!(url);

      return samplePoints.map(({ x, y }) => {
        const [r, g, b, a] = ctx.getImageData(x, y, 1, 1).data;
        return { r, g, b, a };
      });
    },
    { url: dataUrl, samplePoints: points },
  );
}

/** Downloads the canvas as it is in the editor (Canvas > Save > To JSON) and reads the file. */
export async function saveAndReadProject(page: Page) {
  return readDownloadedJson(
    await captureDownload(page, async () => {
      await clickCanvasSaveItem(page, 'To JSON');
    }),
  );
}

async function dispatchBrowserClipboardEvent(
  page: Page,
  type: 'copy' | 'cut' | 'paste',
  payload: Record<string, string> = {}
): Promise<BrowserClipboardEventResult> {
  return page.evaluate(({ nextType, nextPayload }) => {
    const dataTransfer = new DataTransfer();
    for (const [mimeType, value] of Object.entries(nextPayload)) {
      dataTransfer.setData(mimeType, value);
    }

    const event = new ClipboardEvent(nextType, {
      bubbles: true,
      cancelable: true,
      clipboardData: dataTransfer,
    });
    document.dispatchEvent(event);

    const serializedPayload = Object.fromEntries(
      Array.from(dataTransfer.types, (mimeType) => [mimeType, dataTransfer.getData(mimeType)])
    );

    return {
      defaultPrevented: event.defaultPrevented,
      payload: serializedPayload,
    };
  }, { nextType: type, nextPayload: payload });
}

export async function copySelectionToClipboardPayload(page: Page) {
  return dispatchBrowserClipboardEvent(page, 'copy');
}

export async function cutSelectionToClipboardPayload(page: Page) {
  return dispatchBrowserClipboardEvent(page, 'cut');
}

export async function pasteClipboardPayload(page: Page, payload: Record<string, string>) {
  return dispatchBrowserClipboardEvent(page, 'paste', payload);
}

export async function pasteClipboardPayloadOnActiveElement(
  page: Page,
  payload: Record<string, string>,
) {
  return page.evaluate(({ nextPayload }) => {
    const dataTransfer = new DataTransfer();
    for (const [mimeType, value] of Object.entries(nextPayload)) {
      dataTransfer.setData(mimeType, value);
    }
    const event = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dataTransfer,
    });
    const target = (document.activeElement as HTMLElement | null) ?? document.body;
    target.dispatchEvent(event);

    return {
      defaultPrevented: event.defaultPrevented,
      payload: Object.fromEntries(
        Array.from(dataTransfer.types, (mimeType) => [mimeType, dataTransfer.getData(mimeType)]),
      ),
    };
  }, { nextPayload: payload }) as Promise<BrowserClipboardEventResult>;
}

export async function pasteImageClipboardFile(page: Page, name = 'clipboard-image.svg') {
  const svg = buildSvgFixture();
  return page.evaluate(({ nextName, nextSvg }) => {
    const dataTransfer = new DataTransfer();
    const file = new File([nextSvg], nextName, { type: 'image/svg+xml' });
    dataTransfer.items.add(file);

    const event = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dataTransfer,
    });
    document.dispatchEvent(event);

    return {
      defaultPrevented: event.defaultPrevented,
      payload: Object.fromEntries(
        Array.from(dataTransfer.types, (mimeType) => [mimeType, dataTransfer.getData(mimeType)]),
      ),
    };
  }, { nextName: name, nextSvg: svg }) as Promise<BrowserClipboardEventResult>;
}

export async function pasteClipboardPayloadWithImageFile(
  page: Page,
  payload: Record<string, string>,
  name = 'clipboard-image.svg',
) {
  const svg = buildSvgFixture();
  return page.evaluate(({ nextPayload, nextName, nextSvg }) => {
    const dataTransfer = new DataTransfer();
    for (const [mimeType, value] of Object.entries(nextPayload)) {
      dataTransfer.setData(mimeType, value);
    }
    const file = new File([nextSvg], nextName, { type: 'image/svg+xml' });
    dataTransfer.items.add(file);

    const event = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dataTransfer,
    });
    document.dispatchEvent(event);

    return {
      defaultPrevented: event.defaultPrevented,
      payload: Object.fromEntries(
        Array.from(dataTransfer.types, (mimeType) => [mimeType, dataTransfer.getData(mimeType)]),
      ),
    };
  }, { nextPayload: payload, nextName: name, nextSvg: svg }) as Promise<BrowserClipboardEventResult>;
}

async function materializeDownload(download: Download) {
  const existingPath = await download.path();
  if (existingPath) {
    return existingPath;
  }
  const tempPath = path.join(os.tmpdir(), `bb-download-${Date.now()}-${download.suggestedFilename()}`);
  await download.saveAs(tempPath);
  return tempPath;
}

export async function readDownloadedJson(download: Download) {
  const filePath = await materializeDownload(download);
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw) as Record<string, unknown>;
}

export async function readDownloadedSvg(download: Download) {
  const filePath = await materializeDownload(download);
  return fs.readFile(filePath, 'utf8');
}

export async function readDownloadedPngSize(download: Download) {
  const filePath = await materializeDownload(download);
  const buffer = await fs.readFile(filePath);
  const pngSignature = '89504e470d0a1a0a';
  if (buffer.subarray(0, 8).toString('hex') !== pngSignature) {
    throw new Error('Downloaded file is not a PNG.');
  }
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

/**
 * Drags a file over the canvas and drops it there, as a file dragged from the
 * desktop arrives: dragover, then drop, on the canvas element. By default an
 * SVG image. Says whether the page took each (prevented the browser's own
 * handling, which for a dropped file is to open it in the tab).
 */
export async function dropFileOnCanvas(
  page: Page,
  file: { name: string; type: string; content: string } = {
    name: 'dropped-image.svg',
    type: 'image/svg+xml',
    content: buildSvgFixture(),
  },
) {
  return page.evaluate((nextFile) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([nextFile.content], nextFile.name, { type: nextFile.type }));
    const target = document.querySelector('.canvas-stage canvas') ?? document.querySelector('canvas');
    if (!target) throw new Error('no canvas to drop on');
    const over = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer });
    target.dispatchEvent(over);
    const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer });
    target.dispatchEvent(drop);
    return { dragoverTaken: over.defaultPrevented, dropTaken: drop.defaultPrevented };
  }, file);
}
