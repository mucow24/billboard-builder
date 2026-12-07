import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createProjectDocument, createTextFixture } from './support/fixtures';
import { readState } from './support/harness';
import { openEditorWithSavedCanvas, waitForBundledFonts } from './support/startup';

/**
 * B91 (survey S15): text drawn for a zoom is drawn again for the next one, and
 * Pixi's text gives the old picture back to its pools, where it stayed: 50
 * texts held 262 MB at 92% after a visit to 394%, where 17.5 MB is needed.
 * Once the text is drawn for a settled zoom, what the pools gained is freed,
 * as an export frees what it added (`exportTextRedraw`).
 */

const PLAIN = Array.from({ length: 25 }, (_, index) =>
  createTextFixture({
    id: `plain-${index}`,
    text: `Plain text ${index}`,
    x: 40 + (index % 5) * 190,
    y: 30 + Math.floor(index / 5) * 60,
    width: 180,
    height: 50,
    fontFamily: 'Barlow',
    fontSize: 28,
    fill: '#1f2937',
  }),
);
const OUTLINED = Array.from({ length: 25 }, (_, index) =>
  createTextFixture({
    id: `outlined-${index}`,
    text: `Outlined ${index}`,
    x: 40 + (index % 5) * 190,
    y: 340 + Math.floor(index / 5) * 60,
    width: 180,
    height: 50,
    fontFamily: 'Barlow',
    fontSize: 28,
    fill: '#1f2937',
    stroke: '#2563ebff',
    strokeWidth: 3,
    shadow: { color: '#000000', blur: 4, offsetX: 3, offsetY: 3, opacity: 0.6 },
  }),
);
const TEXTS = [...PLAIN, ...OUTLINED];
const DOCUMENT = { ...createProjectDocument(TEXTS), canvas: { width: 1024, height: 680 }, background: '#ffffffff' };

async function openDocument(page: Page): Promise<void> {
  await openEditorWithSavedCanvas(page, DOCUMENT);
  await waitForBundledFonts(page);
  await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(TEXTS.length);
}

/** Types `percent` into the HUD's zoom and waits until the zoom has settled and a few frames are drawn. */
async function zoomTo(page: Page, percent: number): Promise<void> {
  await page.getByTestId('viewport-zoom').click();
  await page.getByTestId('viewport-zoom-input').fill(String(percent));
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => {
      const { viewport } = await readState(page);
      return viewport.rasterZoom === viewport.zoom && Math.abs(viewport.zoom * 100 - percent) <= 1;
    })
    .toBe(true);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let left = 5;
        const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      }),
  );
}

/** What text takes: its textures, in use or idle in Pixi's pool, and the canvases idle in Pixi's pool, in bytes. */
async function textMemory(page: Page) {
  const { mipmappedBytes, pooledCanvasBytes } = await page.evaluate(() => window.__BB_TEST__!.rendererStats!.textureStats());
  return { mipmappedBytes, pooledCanvasBytes };
}

const megabytes = (bytes: number) => Math.round(bytes / 1e5) / 10;

test.describe('memory of text after a zoom (B91)', () => {
  test('VP-26 back at a zoom after a visit to a larger one, text takes what it took there before', async ({ page }) => {
    await openDocument(page);
    await zoomTo(page, 92);
    const before = await textMemory(page);
    await zoomTo(page, 394);
    const zoomedIn = await textMemory(page);
    await zoomTo(page, 92);
    const after = await textMemory(page);

    test.info().annotations.push({
      type: 'text memory (MB): textures, pooled canvases',
      description: [before, zoomedIn, after]
        .map(({ mipmappedBytes, pooledCanvasBytes }) => `${megabytes(mipmappedBytes)}, ${megabytes(pooledCanvasBytes)}`)
        .join(' -> '),
    });
    console.log('B91', JSON.stringify({ before, zoomedIn, after }));
    // The visit drew every text larger: there was something to give back.
    expect(zoomedIn.mipmappedBytes).toBeGreaterThan(before.mipmappedBytes * 4);
    expect(after.mipmappedBytes).toBeLessThanOrEqual(before.mipmappedBytes * 1.1);
    expect(after.pooledCanvasBytes).toBeLessThanOrEqual(before.pooledCanvasBytes * 1.1 + 1e6);
  });
});
