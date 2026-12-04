import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  createGroupedProjectDocument,
  createGroupNodeFixture,
  createRectangleFixture,
} from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { clickItem } from './support/canvas';
import { openFavoritesTab, openLayersTab } from './support/panels';
import { saveAndReadProject, uploadProject } from './support/files';

test.describe('layer drag autoscroll', () => {
  test('dropping after autoscrolling with a still pointer lands at the gap under the pointer', async ({ page }) => {
    const rectangles = Array.from({ length: 60 }, (_, index) =>
      createRectangleFixture({
        id: `scroll-${index}`,
        name: `Layer ${index}`,
        x: 20,
        y: 20,
        width: 40,
        height: 40,
      }),
    );
    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument(rectangles), 'layers-autoscroll.json');
    await openLayersTab(page);

    const list = page.getByTestId('layers-layer-list');
    const listBox = await list.boundingBox();
    expect(listBox).toBeTruthy();
    // The front layer is listed first. Drag its grip to the bottom edge of the
    // list and hold the pointer still while the list scrolls under it.
    const grip = page.getByRole('button', { name: 'Reorder Layer 59' });
    const gripBox = await grip.boundingBox();
    expect(gripBox).toBeTruthy();
    const x = gripBox!.x + gripBox!.width / 2;
    await page.mouse.move(x, gripBox!.y + gripBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, listBox!.y + listBox!.height - 4, { steps: 8 });
    await expect
      .poll(() => list.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2), {
        timeout: 10_000,
      })
      .toBe(true);
    await page.mouse.up();

    // The dragged layer lands near the back of the list, not at the gap that was
    // under the pointer before the list scrolled.
    const names = await page
      .locator('.layer-grip')
      .evaluateAll((grips) => grips.map((grip) => grip.getAttribute('aria-label')));
    expect(names).toHaveLength(60);
    expect(names.indexOf('Reorder Layer 59')).toBeGreaterThan(50);
  });
});

test.describe('favorite rename', () => {
  async function startRename(page: Page) {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([
        createRectangleFixture({ id: 'fav-rect', x: 180, y: 180, width: 220, height: 120 }),
      ]),
      'favorite-rename.json',
    );
    await clickItem(page, 'fav-rect');
    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await expect(page.getByRole('status')).toHaveText('Added to favorites');
    await openFavoritesTab(page);
    await page.getByRole('button', { name: 'Rename Rectangle favorite' }).click();
    const input = page.locator('.favorite-name-input');
    await input.fill('Renamed favorite');
    return input;
  }

  // A real press: the name field loses focus on mouse down, and the click lands
  // some time later.
  async function slowClick(page: Page, name: string) {
    const box = await page.getByRole('button', { name }).boundingBox();
    expect(box).toBeTruthy();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(150);
    await page.mouse.up();
  }

  async function expectOnlyOneRectangleLayer(page: Page) {
    await openLayersTab(page);
    await expect(page.getByRole('button', { name: 'Rectangle', exact: true })).toHaveCount(1);
  }

  test('clicking the swatch to finish a rename saves the name and inserts nothing', async ({ page }) => {
    const input = await startRename(page);
    await slowClick(page, 'Swatch color for Rectangle favorite');
    await expect(input).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Insert Renamed favorite' })).toBeVisible();
    await expectOnlyOneRectangleLayer(page);
  });

  test('clicking the pencil to finish a rename saves the name and does not re-open editing', async ({ page }) => {
    const input = await startRename(page);
    await slowClick(page, 'Rename Rectangle favorite');
    await expect(input).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Insert Renamed favorite' })).toBeVisible();
    await page.waitForTimeout(100);
    await expect(page.locator('.favorite-name-input')).toHaveCount(0);
  });
});
async function openGroupProject(page: Page) {
  const document = createGroupedProjectDocument([
    createGroupNodeFixture(
      [createRectangleFixture({ id: 'kb-rect', x: 180, y: 200, width: 200, height: 120 })],
      { id: 'kb-group', name: 'Keyboard Group' },
    ),
  ]);
  await openFreshEditor(page);
  await uploadProject(page, document, 'layers-keyboard.json');
  await openLayersTab(page);
}

test.describe('layer row buttons', () => {
  test('Enter on a row button activates it instead of selecting the row', async ({ page }) => {
    await openGroupProject(page);
    const groupRow = page.getByTestId('layers-row-kb-group');
    const groupSelect = page.getByTestId('layers-row-select-kb-group');
    const rectRow = page.getByTestId('layers-row-kb-rect');
    await expect(groupSelect).toHaveAttribute('aria-pressed', 'false');

    await rectRow.getByRole('button', { name: 'Lock layer' }).focus();
    await page.keyboard.press('Enter');
    await expect(rectRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible();

    await rectRow.getByRole('button', { name: 'Hide layer' }).focus();
    await page.keyboard.press('Enter');
    await expect(rectRow.getByRole('button', { name: 'Show layer' })).toBeVisible();

    await groupRow.getByRole('button', { name: 'Rename group' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.layer-rename-input')).toBeVisible();
    await page.keyboard.press('Escape');

    await groupRow.getByRole('button', { name: 'Collapse Keyboard Group' }).focus();
    await page.keyboard.press('Enter');
    await expect(groupRow.getByRole('button', { name: 'Expand Keyboard Group' })).toBeVisible();
    await expect(rectRow).toHaveCount(0);

    // None of those activations selected a row.
    await expect(groupSelect).toHaveAttribute('aria-pressed', 'false');

    await groupRow.getByRole('button', { name: 'Delete layer' }).focus();
    await page.keyboard.press('Enter');
    await expect(groupRow).toHaveCount(0);
  });

  test('Enter on the select button over the row\'s label selects it', async ({ page }) => {
    await openGroupProject(page);
    const groupSelect = page.getByTestId('layers-row-select-kb-group');
    await groupSelect.focus();
    await page.keyboard.press('Enter');
    await expect(groupSelect).toHaveAttribute('aria-pressed', 'true');
  });

  test('double-clicking inside the rename field selects a word and keeps the rename going', async ({ page }) => {
    await openGroupProject(page);
    const groupRow = page.getByTestId('layers-row-kb-group');
    await groupRow.getByRole('button', { name: 'Rename group' }).click();
    const input = page.locator('.layer-rename-input');
    await input.fill('Alpha Beta');
    await input.dblclick();

    await expect(page.getByTestId('layers-tab-body')).toBeVisible();
    await expect(input).toBeVisible();
    await input.press('Enter');
    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([expect.objectContaining({ id: 'kb-group', name: 'Alpha Beta' })]);
  });

  test('double-clicking a row button does not jump to the Properties tab', async ({ page }) => {
    await openGroupProject(page);
    await page.getByTestId('layers-row-kb-rect').getByRole('button', { name: 'Lock layer' }).dblclick();
    await expect(page.getByTestId('layers-tab-body')).toBeVisible();
    await expect(page.getByTestId('properties-tab-body')).toHaveCount(0);
  });
});
