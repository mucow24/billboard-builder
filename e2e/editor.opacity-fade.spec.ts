import fs from 'node:fs/promises';

import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createProjectDocument, createRectangleFixture, createTextFixture } from './support/fixtures';
import { openFreshEditor, waitForBundledFonts } from './support/startup';
import { clickToolbarPopoverItem } from './support/panels';
import { captureDownload, readDownloadedSvg, uploadProject } from './support/files';
import { readState } from './support/harness';

/**
 * An item's Opacity fades the item as one picture: its fill, its stroke or
 * outline and its shadow are not seen through each other. The SVG export has
 * always drawn it so (`<g opacity>`); the canvas multiplied the opacity into
 * each layer apart. Export > PNG is the readback of what the canvas draws.
 */

const SHADOW = { color: '#00ff00', blur: 0, offsetX: 30, offsetY: 30, opacity: 1 };

/** A rectangle whose 40 px stroke runs 20 px into its fill, over its shadow. */
const RECTANGLE = createRectangleFixture({
  id: 'faded-rectangle',
  x: 100,
  y: 100,
  width: 300,
  height: 200,
  fill: '#ff0000',
  stroke: '#0000ff',
  strokeWidth: 40,
  opacity: 0.5,
  shadow: SHADOW,
});

/** Big bold letters whose outline runs into their fill, over their shadow. */
const TEXT = createTextFixture({
  id: 'faded-text',
  x: 100,
  y: 500,
  width: 800,
  height: 400,
  text: 'HI',
  fontFamily: 'Barlow',
  fontWeight: 'bold',
  fontSize: 300,
  fill: '#ff0000',
  stroke: '#0000ff',
  strokeWidth: 30,
  opacity: 0.5,
  shadow: SHADOW,
});

/** Where each layer of the rectangle shows, alone or over another. */
const RECTANGLE_POINTS = {
  'fill over shadow': { x: 250, y: 200 },
  'stroke over fill': { x: 110, y: 200 },
  'stroke alone': { x: 90, y: 200 },
  'stroke over shadow': { x: 410, y: 200 },
  'shadow alone': { x: 440, y: 320 },
};
const TEXT_CELL = { x: 80, y: 480, width: 500, height: 420 };

async function exportBoth(page: Page): Promise<{ png: string; svg: string }> {
  const png = await captureDownload(page, () => clickToolbarPopoverItem(page, 'Export', 'PNG'));
  const pngBytes = await fs.readFile(await png.path());
  await fs.writeFile(test.info().outputPath('export.png'), pngBytes);
  const svg = await readDownloadedSvg(await captureDownload(page, () => clickToolbarPopoverItem(page, 'Export', 'SVG')));
  await fs.writeFile(test.info().outputPath('export.svg'), svg);
  return { png: `data:image/png;base64,${pngBytes.toString('base64')}`, svg: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` };
}

test.describe('Opacity of an item of several layers', () => {
  test('PI-31 fades the item as one picture, on the canvas, in Export > PNG and in Export > SVG', async ({ page }) => {
    await openFreshEditor(page);
    await waitForBundledFonts(page);
    await uploadProject(page, createProjectDocument([RECTANGLE, TEXT]), 'faded-layers.json');
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(2);

    const { png, svg } = await exportBoth(page);
    const result = await page.evaluate(
      async ({ png, svg, points, cell }) => {
        const fromPng = await window.__bbDecodeImage!(png, { willReadFrequently: true });
        const fromSvg = await window.__bbDecodeImage!(svg, { willReadFrequently: true });
        const at = (context: CanvasRenderingContext2D, { x, y }: { x: number; y: number }) =>
          Array.from(context.getImageData(x, y, 1, 1).data);
        const samples = Object.fromEntries(
          Object.entries(points).map(([name, point]) => [name, { canvas: at(fromPng, point), svg: at(fromSvg, point) }]),
        );
        // The text: its pixels painted another colour in one than in the other.
        const a = fromPng.getImageData(cell.x, cell.y, cell.width, cell.height).data;
        const b = fromSvg.getImageData(cell.x, cell.y, cell.width, cell.height).data;
        let inked = 0;
        let off = 0;
        for (let i = 0; i < a.length; i += 4) {
          if (a[i + 3] < 8 && b[i + 3] < 8) continue;
          inked += 1;
          if ([0, 1, 2, 3].some((c) => Math.abs(a[i + c] - b[i + c]) > 24)) off += 1;
        }
        return { samples, text: { inked, off } };
      },
      { png, svg, points: RECTANGLE_POINTS, cell: TEXT_CELL },
    );

    for (const [name, { canvas, svg: inSvg }] of Object.entries(result.samples)) {
      // Each layer is half its colour over nothing, whatever is under it in the item.
      expect.soft(canvas[3], `${name}: canvas alpha`).toBeGreaterThanOrEqual(124);
      expect.soft(canvas[3], `${name}: canvas alpha`).toBeLessThanOrEqual(131);
      for (const channel of [0, 1, 2, 3]) {
        expect.soft(Math.abs(canvas[channel] - inSvg[channel]), `${name}: canvas ${canvas} against SVG ${inSvg}`).toBeLessThanOrEqual(4);
      }
    }
    // Only where the two renderers place a glyph's edge a little apart: 5% of
    // the text's pixels. Seen through each other, the outline and shadow cover
    // a quarter of them.
    expect(result.text.inked).toBeGreaterThan(20_000);
    expect(result.text.off / result.text.inked).toBeLessThan(0.05);
  });

  test('PI-32 keeps the edges of a faded shape as smooth as at full opacity', async ({ page }) => {
    // Turned, so every edge is drawn with partly covered pixels; the second
    // copy is faded as one picture (it has a stroke), the first is not faded.
    const turned = { width: 200, height: 120, rotation: 17, fill: '#ff0000', stroke: '#0000ff', strokeWidth: 6 };
    const full = createRectangleFixture({ ...turned, id: 'full', x: 150, y: 150 });
    const faded = createRectangleFixture({ ...turned, id: 'faded', x: 550, y: 150, opacity: 0.99 });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([full, faded]), 'faded-edges.json');
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(2);

    const { png } = await exportBoth(page);
    const result = await page.evaluate(async (src) => {
      const context = await window.__bbDecodeImage!(src, { willReadFrequently: true });
      // The same 320 x 280 px around each copy, 400 px apart.
      const a = context.getImageData(100, 100, 320, 280).data;
      const b = context.getImageData(500, 100, 320, 280).data;
      let edge = 0;
      let worst = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (a[i + 3] === 0 || a[i + 3] === 255) continue;
        edge += 1;
        worst = Math.max(worst, Math.abs(b[i + 3] - a[i + 3] * 0.99));
      }
      return { edge, worst };
    }, png);

    expect(result.edge).toBeGreaterThan(300);
    // Every partly covered pixel is covered as much, faded by 0.99.
    expect(result.worst).toBeLessThanOrEqual(3);
  });
});
