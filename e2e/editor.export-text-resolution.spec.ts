import type { Browser, Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createProjectDocument, createTextFixture } from './support/fixtures';
import { captureDownload } from './support/files';
import { readState } from './support/harness';
import { clickToolbarPopoverItem } from './support/panels';
import { installImageDecoder } from './support/pixels';
import { openEditorWithSavedCanvas, waitForBundledFonts } from './support/startup';

/**
 * B3: Export draws text at the export's own resolution (at least 1), whatever
 * the screen shows. The screen draws a text at max(1, zoom) x the device pixel
 * ratio; for the export its own text is drawn again at the export's
 * resolution and put back afterwards. So a file is the same at every zoom and
 * on every display, the screen is as it was once the export is made, and so is
 * the memory its text takes.
 *
 * The document is text alone: the generators and SVG images are drawn for the
 * zoom and the display too, and are not this test's matter. Its texts take
 * every path the stage draws text by: plain, outlined and shadowed (shown as
 * one picture below 100%, B26), tagged with a see-through shadow (one shadow
 * image), a see-through gradient (an alpha mask), and faked bold with an
 * outline under a see-through fill (an outline image from the contours).
 */

const CANVAS = { width: 1024, height: 640 };
const RECT = { x: 0, y: 0, ...CANVAS };

const TEXTS = [
  createTextFixture({ id: 'plain', text: 'Hamburgefonstiv', x: 40, y: 30, width: 600, height: 70, fontFamily: 'Barlow', fontSize: 44, fill: '#1f2937' }),
  createTextFixture({
    id: 'outlined',
    text: 'Outlined shadow',
    x: 40,
    y: 130,
    width: 600,
    height: 80,
    fontFamily: 'Barlow',
    fontSize: 48,
    fill: '#1f2937',
    stroke: '#2563ebff',
    strokeWidth: 3,
    shadow: { color: '#000000', blur: 4, offsetX: 4, offsetY: 4, opacity: 0.7 },
  }),
  createTextFixture({
    id: 'tagged',
    text: 'Tagged <b>bold</b> <color=#16a34a>green</color>',
    x: 40,
    y: 250,
    width: 700,
    height: 80,
    fontFamily: 'Barlow',
    fontSize: 44,
    fill: '#dc2626',
    shadow: { color: '#000000', blur: 6, offsetX: 5, offsetY: 6, opacity: 0.5 },
  }),
  createTextFixture({
    id: 'gradient',
    text: 'Fading gradient',
    x: 40,
    y: 370,
    width: 600,
    height: 80,
    fontFamily: 'Barlow',
    fontSize: 52,
    fill: '#7c3aed',
    secondaryFill: '#7c3aed00',
    gradientEnabled: true,
    gradientAngle: 0,
  }),
  createTextFixture({
    id: 'faked-bold',
    text: '<b>Sarina bold</b>',
    x: 40,
    y: 490,
    width: 700,
    height: 110,
    fontFamily: 'Sarina',
    fontSize: 56,
    fill: '#f59e0b80',
    stroke: '#0f172aff',
    strokeWidth: 3,
  }),
];

const DOCUMENT = { ...createProjectDocument(TEXTS), canvas: CANVAS, background: '#ffffffff' };

/** Opens the document in `page` with every bundled font in. */
async function openDocument(page: Page): Promise<void> {
  await openEditorWithSavedCanvas(page, DOCUMENT);
  await waitForBundledFonts(page);
  await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(TEXTS.length);
}

/**
 * Types `percent` into the HUD's zoom and waits until the stage has drawn for
 * it, and its pictures (B26) too. The zoom lands within a percent of it (at a
 * device scale of 0.8, 50% lands on 51%).
 */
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
  await frames(page, 3);
}

const frames = (page: Page, count: number) =>
  page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        let left = n;
        const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      }),
    count,
  );

/** The whole canvas through the export's path (`exportToDataURL`, as Export > PNG takes it), at `pixelRatio`. */
const exported = (page: Page, pixelRatio: number): Promise<string> =>
  page.evaluate(({ rect, ratio }) => window.__BB_TEST__!.proof!.capture({ rect, pixelRatio: ratio }), { rect: RECT, ratio: pixelRatio });

/** How many pixels of two PNG data URLs of one size differ, decoded in `page`. */
function differingPixels(page: Page, a: string, b: string): Promise<number> {
  return page.evaluate(
    async ([first, second]) => {
      const [x, y] = await Promise.all([window.__bbDecodeImage!(first), window.__bbDecodeImage!(second)]);
      const { width, height } = x.canvas;
      if (y.canvas.width !== width || y.canvas.height !== height) return -1;
      const [p, q] = [x.getImageData(0, 0, width, height).data, y.getImageData(0, 0, width, height).data];
      let differing = 0;
      for (let i = 0; i < p.length; i += 4) {
        if (p[i] !== q[i] || p[i + 1] !== q[i + 1] || p[i + 2] !== q[i + 2] || p[i + 3] !== q[i + 3]) differing += 1;
      }
      return differing;
    },
    [a, b],
  );
}

/** A page of its own at `deviceScaleFactor`, with the document open. */
async function pageAtScale(browser: Browser, baseURL: string | undefined, deviceScaleFactor: number) {
  const context = await browser.newContext({ baseURL, deviceScaleFactor, viewport: { width: 1600, height: 1200 } });
  await context.addInitScript(installImageDecoder);
  const page = await context.newPage();
  await openDocument(page);
  return { page, close: () => context.close() };
}

test.describe('PNG export of text, at the export\'s own resolution (B3)', () => {
  test('is the same at every zoom, and at pixel ratio 2 with the screen at 100%', async ({ page }) => {
    await openDocument(page);
    await zoomTo(page, 100);
    const atHundred = { one: await exported(page, 1), two: await exported(page, 2) };
    await zoomTo(page, 300);
    const atThreeHundred = await exported(page, 1);
    // At 200% the screen draws its text at 2 itself.
    await zoomTo(page, 200);
    const twoAtTwoHundred = await exported(page, 2);
    await zoomTo(page, 50);
    const atFifty = await exported(page, 1);

    expect.soft(await differingPixels(page, atHundred.one, atThreeHundred), 'pixel ratio 1: 300% against 100%').toBe(0);
    expect.soft(await differingPixels(page, atHundred.two, twoAtTwoHundred), 'pixel ratio 2: 100% against 200%').toBe(0);
    expect.soft(await differingPixels(page, atHundred.one, atFifty), 'pixel ratio 1: 50% against 100%').toBe(0);
  });

  test('is the same on a display at 0.8, 1 and 1.5, zoomed in or out', async ({ page, browser, baseURL }) => {
    await openDocument(page);
    await zoomTo(page, 100);
    const reference = await exported(page, 1);

    for (const scale of [0.8, 1.5]) {
      const other = await pageAtScale(browser, baseURL, scale);
      try {
        for (const percent of [100, 50]) {
          await zoomTo(other.page, percent);
          const file = await exported(other.page, 1);
          expect.soft(await differingPixels(page, reference, file), `device scale ${scale} at ${percent}%`).toBe(0);
        }
      } finally {
        await other.close();
      }
    }
  });

  // The export draws the screen's own text again and puts it back: once it is
  // made, every text is drawn at the screen's resolution again, the one
  // picture of a text's layers below 100% (B26) is the very texture it was
  // (neither drawn from the export's text nor drawn again), the screen shows
  // what it showed, and the textures and canvases text takes are what they
  // were. The screen's pixels are compared above 1:1 only: below it, on the
  // NVIDIA card the suite runs on, two captures of an unchanged screen differ
  // along quad diagonals by themselves (runs of 3 to 5 pixels, 46 to 61
  // levels; B6, docs/reviews/b6-shimmer-measurement.md).
  for (const { scale, percent } of [
    { scale: 1.5, percent: 50 },
    { scale: 1.5, percent: 300 },
  ]) {
    test(`leaves the screen and the memory of text as they were, at device scale ${scale} and ${percent}%`, async ({ browser, baseURL }) => {
      const other = await pageAtScale(browser, baseURL, scale);
      try {
        const { page } = other;
        await zoomTo(page, percent);
        const read = () =>
          page.evaluate(async () => ({
            screen: await window.__BB_TEST__!.proof!.screen(),
            textures: window.__BB_TEST__!.rendererStats!.textureStats(),
            objects: window.__BB_TEST__!.rendererStats!.textObjects(),
          }));
        const before = await read();
        // Below 100%: the outlined, the shadowed tagged and the outlined faked-bold text.
        expect(before.objects.pictureTextures, 'pictures of text layers shown').toHaveLength(percent < 100 ? 3 : 0);
        expect(new Set(before.objects.textResolutions), 'resolutions text is drawn at').toEqual(new Set([Math.max(1, percent / 100) * scale]));
        await exported(page, 1);
        await frames(page, 3);
        const after = await read();

        expect.soft(after.objects, 'text resolutions and picture textures').toEqual(before.objects);
        if (percent >= 100) {
          expect.soft(await differingPixels(page, before.screen, after.screen), 'screen pixels that changed').toBe(0);
        }
        // Text's textures are mipmapped, in use or idle in Pixi's pool; its
        // canvases go back to Pixi's canvas pool. (Filters' scratch textures,
        // which every export leaves in the pool as it always has, have no mipmaps.)
        const memory = ({ mipmappedCount, mipmappedBytes, pooledCanvases, pooledCanvasBytes }: typeof before.textures) => ({
          mipmappedCount,
          mipmappedBytes,
          pooledCanvases,
          pooledCanvasBytes,
        });
        expect.soft(memory(after.textures), 'text textures and pooled canvases').toEqual(memory(before.textures));
      } finally {
        await other.close();
      }
    });
  }

  // Review finding 1 of #289: the screen's own text is drawn at the export's
  // resolution for the export and back, each in a React render of its own, so
  // a frame could be drawn between them, showing the text at the export's
  // resolution, enlarged (1 against 2.5 here). No frame is drawn while it is.
  test('draws no frame while the text is at the export resolution', async ({ browser, baseURL }) => {
    const other = await pageAtScale(browser, baseURL, 1.25);
    try {
      const { page } = other;
      await zoomTo(page, 200);
      await page.evaluate(() => {
        const stats = window.__BB_TEST__!.rendererStats!;
        const screen = Math.max(...stats.textObjects().textResolutions);
        const probe = { lower: [] as number[], running: true };
        Object.assign(window, { exportProbe: probe });
        // Every animation frame: whether the text is below the screen's resolution then.
        const tick = () => {
          if (stats.textObjects().textResolutions.some((resolution) => resolution < screen)) probe.lower.push(performance.now());
          if (probe.running) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        stats.startFrames();
      });
      await captureDownload(page, () => clickToolbarPopoverItem(page, 'Export', 'PNG'));
      await frames(page, 5);
      const { lower, drawn } = await page.evaluate(() => {
        const probe = (window as unknown as { exportProbe: { lower: number[]; running: boolean } }).exportProbe;
        probe.running = false;
        // The ticks of Pixi's ticker: the stage draws a frame in those in which something changed.
        const ticks = window.__BB_TEST__!.rendererStats!.stopFrames();
        // A frame drawn in an animation frame that found the text below the screen's resolution.
        const drawnThen = ticks.filter((tick) => tick.drawn && probe.lower.some((at) => Math.abs(tick.start - at) < 8));
        return { lower: probe.lower.length, drawn: drawnThen.map((frame) => Math.round(frame.start)) };
      });
      expect(drawn, `Pixi frames drawn while the text was at the export resolution (${lower} animation frames found it so)`).toEqual([]);
    } finally {
      await other.close();
    }
  });

  // Review finding 2 of #289: below 100% an export holds the one picture of
  // each text's layers (B26) as it is. A change to a text made while the
  // export runs (here bold, by Ctrl+B, the moment the texts are drawn for the
  // export) is a change to its picture: once the export is made the picture
  // shows it, drawn again.
  test('draws the picture of a text changed during an export again, below 100%', async ({ browser, baseURL }) => {
    const other = await pageAtScale(browser, baseURL, 1.5);
    try {
      const { page } = other;
      await zoomTo(page, 50);
      await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true })));
      await expect.poll(async () => (await readState(page)).selectedNodeIds.length).toBe(TEXTS.length);
      const before = await page.evaluate(() => window.__BB_TEST__!.rendererStats!.textObjects().pictureTextures);
      expect(before, 'pictures of text layers shown').toHaveLength(3);

      const pressed = await page.evaluate(async () => {
        const harness = window.__BB_TEST__!;
        // Between tasks, as soon as the texts are drawn for the export: Ctrl+B.
        let pressedAt: number | null = null;
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          if (pressedAt === null && harness.rendererStats!.textObjects().textResolutions.includes(1)) {
            pressedAt = performance.now();
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true }));
          }
          if (pressedAt === null) channel.port2.postMessage(null);
        };
        channel.port2.postMessage(null);
        await harness.proof!.capture({ rect: { x: 0, y: 0, width: 1024, height: 640 }, pixelRatio: 1 });
        return pressedAt !== null;
      });
      expect(pressed, 'Ctrl+B pressed while the texts were drawn for the export').toBe(true);
      await frames(page, 5);

      const after = await page.evaluate(() => window.__BB_TEST__!.rendererStats!.textObjects().pictureTextures);
      expect(after).toHaveLength(3);
      expect(after.filter((texture) => before.includes(texture)), 'pictures not drawn again for the bold text').toEqual([]);
    } finally {
      await other.close();
    }
  });
});
