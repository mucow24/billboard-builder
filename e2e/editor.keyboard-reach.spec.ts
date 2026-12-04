import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { clickItem } from './support/canvas';
import { createGroupNodeFixture, createGroupedProjectDocument, createRectangleFixture } from './support/fixtures';
import { uploadProject } from './support/files';
import { openFavoritesTab, openLayersTab } from './support/panels';
import { openFreshEditor } from './support/startup';

/** The name of the focused element: its aria-label, else its text. */
async function focusedName(page: Page) {
  return page.evaluate(() => {
    const element = document.activeElement;
    return element?.getAttribute('aria-label') ?? element?.textContent?.trim() ?? '';
  });
}

/** What the focus is on now and after each of `presses` presses of Tab. */
async function tabOrder(page: Page, presses: number) {
  const names = [await focusedName(page)];
  for (let press = 0; press < presses; press += 1) {
    await page.keyboard.press('Tab');
    names.push(await focusedName(page));
  }
  return names;
}

// Each control of a row is one Tab stop of its own, none inside another
// (step D6): the jsdom tests check the structure, this the browser's order.
test.describe('keyboard reach', () => {
  test('Tab reaches each control of a Layers row in turn, the select button over the label among them', async ({
    page,
  }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([
        createGroupNodeFixture(
          [createRectangleFixture({ id: 'reach-rect', name: 'Reach Rect', x: 180, y: 200, width: 200, height: 120 })],
          { id: 'reach-group', name: 'Reach Group' },
        ),
      ]),
      'keyboard-reach.json',
    );
    await openLayersTab(page);

    await page.getByRole('button', { name: 'Reorder Reach Group' }).focus();
    expect(await tabOrder(page, 7)).toEqual([
      'Reorder Reach Group',
      'Collapse Reach Group',
      'Reach Group',
      'Rename group',
      'Lock layer',
      'Hide layer',
      'Delete layer',
      // The next row, the group's child.
      'Reorder Reach Rect',
    ]);
    expect(await tabOrder(page, 4)).toEqual([
      'Reorder Reach Rect',
      'Rectangle',
      'Lock layer',
      'Hide layer',
      'Delete layer',
    ]);

    // The select button reached by the keyboard selects its row.
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    expect(await focusedName(page)).toBe('Rectangle');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('layers-row-select-reach-rect')).toHaveAttribute('aria-pressed', 'true');
  });

  test('Tab reaches each control of a favourite row in turn, and the name field while renaming', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([
        createRectangleFixture({ id: 'fav-rect', x: 180, y: 180, width: 220, height: 120 }),
      ]),
      'keyboard-reach-favorite.json',
    );
    await clickItem(page, 'fav-rect');
    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await expect(page.getByRole('status')).toHaveText('Added to favorites');
    await openFavoritesTab(page);

    // The colour field beside the swatch takes no Tab stop. The swatch opens it
    // while the row is renamed (Shift+Tab from the name field, then Enter);
    // otherwise Enter on the swatch inserts the favourite.
    await page.getByRole('button', { name: 'Swatch color for Rectangle favorite' }).focus();
    expect(await tabOrder(page, 3)).toEqual([
      'Swatch color for Rectangle favorite',
      'Insert Rectangle favorite',
      'Rename Rectangle favorite',
      'Delete favorite Rectangle favorite',
    ]);

    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    const nameField = page.getByRole('textbox', { name: 'Name of Rectangle favorite' });
    await expect(nameField).toBeFocused();
    // The swatch, reached from the name field, keeps the rename going.
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Swatch color for Rectangle favorite' })).toBeFocused();
    await expect(nameField).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(nameField).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(nameField).toHaveCount(0);
  });
});
