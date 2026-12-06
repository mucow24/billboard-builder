import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createProjectDocument, createRectangleFixture } from './support/fixtures';
import { uploadProject } from './support/files';
import { readState } from './support/harness';
import { openFreshEditor } from './support/startup';

/**
 * An export draws the document as it is when the export starts, whatever
 * changed just before it: a delete, an undo, a paste (B45). Each change is
 * made by its shortcut and the export started in the same task, with no frame
 * drawn in between (requestAnimationFrame stopped for good first), so nothing
 * but the change reaching the stage can make the file right. The scene commits
 * a change made from a keydown, copy or paste in a later task than the change
 * itself (`@pixi/react` gives such an update default priority).
 */

const CANVAS = { width: 600, height: 400 };
const RECT = { x: 120, y: 120, width: 240, height: 160 };
const rectangle = createRectangleFixture({ id: 'rect', ...RECT, fill: '#2563eb' });
const AREA = RECT.width * RECT.height;

/** Frames stop; `change` is made by its shortcut; the export starts at once. The file's blue pixels. */
function changeThenExport(page: Page, change: 'delete' | 'undo' | 'paste'): Promise<number> {
  return page.evaluate(
    async ({ change, canvas }) => {
      window.requestAnimationFrame = () => 0;
      const key = (init: KeyboardEventInit) =>
        document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
      if (change === 'delete') key({ key: 'Delete' });
      if (change === 'undo') key({ key: 'z', ctrlKey: true });
      if (change === 'paste') {
        const clipboardData = new DataTransfer();
        document.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }));
        document.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      }
      const url = await window.__BB_TEST__!.proof!.capture({ rect: { x: 0, y: 0, ...canvas }, pixelRatio: 1 });
      const context = await window.__bbDecodeImage!(url);
      const { data } = context.getImageData(0, 0, context.canvas.width, context.canvas.height);
      let blue = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] > 0 && data[i] < 60 && data[i + 2] > 200) blue += 1;
      }
      return blue;
    },
    { change, canvas: CANVAS },
  );
}

const selectAll = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true })));

test.describe('an export started right after a change draws the changed document', () => {
  test.beforeEach(async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, { ...createProjectDocument([rectangle]), canvas: CANVAS });
    await selectAll(page);
    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['rect']);
  });

  test('a delete', async ({ page }) => {
    expect(await changeThenExport(page, 'delete')).toBe(0);
  });

  test('an undo', async ({ page }) => {
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })));
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(0);
    expect(await changeThenExport(page, 'undo')).toBeGreaterThan(AREA * 0.95);
  });

  test('a paste', async ({ page }) => {
    // The copy, 24 px right and down: together they cover the two areas less their overlap.
    const both = 2 * AREA - (RECT.width - 24) * (RECT.height - 24);
    expect(await changeThenExport(page, 'paste')).toBeGreaterThan(both * 0.95);
  });
});
