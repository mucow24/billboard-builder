import fs from 'node:fs/promises';

import { expect, test, type Page } from '@playwright/test';

import {
  captureDownload,
  clickToolbarPopoverItem,
  createProjectDocument,
  createRectangleFixture,
  createTextFixture,
  openFreshEditor,
  uploadProject,
  waitForBundledFonts,
} from './support/editor';

/**
 * Drop shadows as the canvas draws them, read back from Export > PNG, the
 * canvas as Pixi drew it, on a white background.
 */

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Export > PNG and, in each box, the darkest pixel: the lowest mean of its red, green and blue. */
async function darkestIn(page: Page, boxes: Box[]): Promise<number[]> {
  const download = await captureDownload(page, async () => {
    await clickToolbarPopoverItem(page, 'Export', 'PNG');
  });
  const png = await fs.readFile(await download.path());
  // Kept with the test's output: what to look at when a check fails.
  await fs.writeFile(test.info().outputPath('export.png'), png);
  return page.evaluate(
    async ({ base64, regions }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2d context');
      context.drawImage(image, 0, 0);
      return regions.map((box) => {
        const { data } = context.getImageData(box.left, box.top, box.right - box.left, box.bottom - box.top);
        let darkest = 255;
        for (let i = 0; i < data.length; i += 4) {
          darkest = Math.min(darkest, (data[i] + data[i + 1] + data[i + 2]) / 3);
        }
        return darkest;
      });
    },
    { base64: png.toString('base64'), regions: boxes },
  );
}

test.describe('Drop shadow', () => {
  // Bug #27: every canvas path drew the shadow with Opacity alone and dropped
  // the colour's own alpha, so a see-through colour came out fully opaque.
  // The SVG export multiplies the two.
  test('draws a see-through shadow colour see-through, for shapes and every kind of text', async ({ page }) => {
    // Black at 20%, Opacity 1, falling 120 px below each item and clear of it.
    const shadow = { color: '#00000033', blur: 0, offsetX: 0, offsetY: 120, opacity: 1 };
    const text = { fontFamily: 'Barlow', fontSize: 70, fill: '#ff0000', width: 240, height: 100, shadow };
    const columns = [60, 360, 660, 960];
    const items = [
      createRectangleFixture({ id: 'shape', x: columns[0], y: 100, width: 200, height: 80, fill: '#ff0000', shadow }),
      createTextFixture({ id: 'plain-text', ...text, x: columns[1], y: 100, text: 'HO' }),
      createTextFixture({ id: 'outlined-text', ...text, x: columns[2], y: 100, text: 'HO', stroke: '#ff0000', strokeWidth: 8 }),
      createTextFixture({ id: 'tagged-text', ...text, x: columns[3], y: 100, text: 'H<b>O</b>' }),
    ];
    await openFreshEditor(page);
    await waitForBundledFonts(page);
    await uploadProject(page, {
      ...createProjectDocument(items),
      canvas: { width: 1260, height: 400 },
      background: '#ffffffff',
    });

    // Below each item, where only its shadow is.
    const darkest = await darkestIn(
      page,
      columns.map((left) => ({ left, top: 205, right: left + 240, bottom: 330 })),
    );
    // 20% black over white is 255 * 0.8 = 204.
    for (const [index, value] of darkest.entries()) {
      expect(value, `${items[index].id}: darkest pixel of its shadow`).toBeGreaterThan(195);
      expect(value, `${items[index].id}: darkest pixel of its shadow`).toBeLessThan(212);
    }
  });
});
