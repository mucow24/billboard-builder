import { promises as fs } from 'node:fs';

import { expect, test } from './support/test';

import { createImageFixture, createProjectDocument, createRectangleFixture } from './support/fixtures';
import { captureDownload, uploadProject } from './support/files';
import { readState } from './support/harness';
import { clickToolbarPopoverItem } from './support/panels';
import { openFreshEditor } from './support/startup';

// An image whose source the browser cannot decode: the canvas draws the
// broken-image marker in its place, and an export asks to remove it.
const brokenImage = createImageFixture({
  id: 'broken',
  name: 'Logo',
  src: 'data:image/png;base64,AAAA',
  mimeType: 'image/png',
});
const rectangle = createRectangleFixture({ id: 'rect', x: 120, y: 120, width: 240, height: 160, fill: '#2563eb' });

test('a broken image blocks the export until it is removed, in one step undo takes back', async ({ page }) => {
  await openFreshEditor(page);
  await uploadProject(page, createProjectDocument([rectangle, brokenImage]));
  const dialog = page.getByRole('alertdialog', { name: 'A broken image blocks the export' });

  // Cancel has the focus, so Enter removes nothing; the broken image is selected.
  await clickToolbarPopoverItem(page, 'Export', 'PNG');
  await expect(dialog).toContainText('An image could not be loaded: “Logo”.');
  await expect(dialog).toContainText('shown as a red box with a cross');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['broken']);
  expect((await readState(page)).renderedItemCount).toBe(2);
  await expect(page.getByRole('alert')).toHaveCount(0);

  // Remove and export: the PNG holds the rectangle and no marker.
  await clickToolbarPopoverItem(page, 'Export', 'PNG');
  const download = await captureDownload(page, async () => {
    await dialog.getByRole('button', { name: 'Remove 1 broken image and export' }).click();
  });
  await expect(dialog).toBeHidden();
  const buffer = await fs.readFile(await download.path());
  const { red, blue } = await page.evaluate(async (url) => {
    const ctx = await window.__bbDecodeImage!(url);
    const { data } = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
    let red = 0;
    let blue = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      if (data[i] > 150 && data[i + 1] < 90 && data[i + 2] < 90) red += 1;
      if (data[i] < 60 && data[i + 2] > 200) blue += 1;
    }
    return { red, blue };
  }, `data:image/png;base64,${buffer.toString('base64')}`);
  expect(red).toBe(0);
  expect(blue).toBeGreaterThan(240 * 160 * 0.9);
  expect((await readState(page)).renderedItemCount).toBe(1);

  // One undo brings the image back.
  await page.getByRole('button', { name: /^Undo/ }).click();
  await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(2);
});
