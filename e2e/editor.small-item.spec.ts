import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { collectLeafNodes, createGroupedProjectDocument, createImageFixture } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { clickEmptyCanvas, clickItem, doubleClickItem, dragEmptyCanvas, dragHandle, dragItemTo } from './support/canvas';
import { saveAndReadProject, uploadProject } from './support/files';
import { hasGroupOverlay, hasShapeHandles, readState } from './support/harness';

// Selection handles take presses within 12px of their centres. These items
// are a few pixels across at the zoom the editor opens at (a loaded 1024
// canvas is fitted to the window, about 58%), so every handle of a selected
// one reaches over its centre.
const HANDLE_REACH_PX = 12;

async function expectSmallOnScreen(page: Page, width: number, height: number) {
  const { zoom } = (await readState(page)).viewport;
  expect(width * zoom).toBeLessThan(HANDLE_REACH_PX);
  expect(height * zoom).toBeLessThan(HANDLE_REACH_PX);
}

/**
 * A double-click on the item's centre whose second click comes once the
 * selection handles are up, as in a double-click by hand: the page gets
 * 100 ms after the first click. A plain `doubleClickItem` is quicker than
 * that.
 */
async function slowDoubleClickItem(page: Page, id: string) {
  await doubleClickItem(page, id, { waitMs: 100 });
}

async function readSavedItems(page: Page) {
  const saved = await saveAndReadProject(page);
  const leaves = collectLeafNodes(saved.nodes as Array<Record<string, unknown>>);
  return (id: string) => leaves.find((item) => item.id === id);
}

async function expectCropModeFor(page: Page, id: string) {
  await expect.poll(async () => (await readState(page)).sessionKind ?? null).toBe('image-crop');
  expect((await readState(page)).selectedItems?.map((item) => item.id)).toEqual([id]);
}

async function leaveCropMode(page: Page) {
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();
}

test.describe('editor items small on screen', () => {
  test('a small image is double-clicked into crop mode and dragged by its middle, selected or not', async ({
    page,
  }) => {
    const image = createImageFixture({
      id: 'small-image',
      name: 'Small Image',
      x: 520,
      y: 320,
      width: 16,
      height: 12,
    });

    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([image]), 'small-image.json');
    await expectSmallOnScreen(page, 16, 12);

    // Not selected: the first click selects it and brings up its handles.
    expect((await readState(page)).selectedItems ?? []).toEqual([]);
    await slowDoubleClickItem(page, 'small-image');
    await expectCropModeFor(page, 'small-image');
    await leaveCropMode(page);

    // Already selected, handles up from the start.
    await clickEmptyCanvas(page, { x: 120, y: 120 });
    await clickItem(page, 'small-image');
    expect(hasShapeHandles(await readState(page))).toBe(true);
    await slowDoubleClickItem(page, 'small-image');
    await expectCropModeFor(page, 'small-image');
    await leaveCropMode(page);

    // A drag from its middle moves it; it used to resize it.
    await dragItemTo(page, 'small-image', 800, 500);
    const moved = (await readSavedItems(page))('small-image');
    expect(moved).toMatchObject({ width: 16, height: 12 });
    expect(Number(moved?.x)).toBeGreaterThan(700);
    expect(Number(moved?.y)).toBeGreaterThan(400);

    // The handles are still there to be dragged.
    await dragHandle(page, 'small-image', 'bottom-right', 100, 80);
    const resized = (await readSavedItems(page))('small-image');
    expect(Number(resized?.width)).toBeGreaterThan(100);
    expect(Number(resized?.height)).toBeGreaterThan(80);
  });

  test('a small multi-selection is dragged by its middle', async ({ page }) => {
    // Overlapping, so that the middle of their shared box is on an item.
    const left = createImageFixture({ id: 'small-left', name: 'Small Left', x: 520, y: 320, width: 9, height: 12 });
    const right = createImageFixture({ id: 'small-right', name: 'Small Right', x: 527, y: 320, width: 9, height: 12 });

    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([left, right]), 'small-pair.json');
    await expectSmallOnScreen(page, 16, 12);

    // Marquee around both.
    await dragEmptyCanvas(page, { x: 400, y: 250 }, { x: 700, y: 450 });
    await expect
      .poll(async () => (await readState(page)).selectedItems?.map((item) => item.id).sort())
      .toEqual(['small-left', 'small-right']);
    expect(hasGroupOverlay(await readState(page))).toBe(true);

    await dragEmptyCanvas(page, { x: 528, y: 326 }, { x: 828, y: 526 });

    const savedItem = await readSavedItems(page);
    for (const id of ['small-left', 'small-right']) {
      const item = savedItem(id);
      expect(item).toMatchObject({ width: 9, height: 12 });
      expect(Number(item?.x)).toBeGreaterThan(700);
      expect(Number(item?.y)).toBeGreaterThan(400);
    }
  });
});
