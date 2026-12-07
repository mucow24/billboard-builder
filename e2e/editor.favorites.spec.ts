import path from 'node:path';

import { expect, test } from './support/test';

import {
  createGroupedProjectDocument,
  createProjectDocument,
  createRectangleFixture,
  createTextFixture,
} from './support/fixtures';
import { openFreshEditor, waitForEditor } from './support/startup';
import { clickEmptyCanvas, clickItem } from './support/canvas';
import { clickLayerRow, openFavoritesTab, openLayersTab, openPropertiesTab } from './support/panels';
import { saveAndReadProject, uploadProject } from './support/files';
import {
  expectPersistedCanvasFontFiles,
  expectPersistedCanvasToReferenceFontFamily,
  uploadNamedFontFromPath,
} from './support/persistence';

test.describe('editor favorite library flows', () => {
  test('TL-01 TL-02 TL-03 TL-04 saves, inserts, persists, and deletes favorites from the real inspector flow', async ({
    page,
  }) => {
    const rectangle = createRectangleFixture({
      id: 'favorite-rectangle',
      x: 180,
      y: 180,
      width: 220,
      height: 120,
    });

    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([rectangle]),
      'favorite-library.json',
    );

    await clickItem(page, 'favorite-rectangle');
    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await expect(page.getByRole('status')).toHaveText('Added to favorites');

    await openFavoritesTab(page);
    await expect(page.getByRole('button', { name: 'Insert Rectangle favorite' })).toBeVisible();

    await page.getByRole('button', { name: 'Insert Rectangle favorite' }).click();
    await expect(page.getByRole('tab', { name: /Favorites/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    await openLayersTab(page);
    await expect(page.getByRole('button', { name: 'Rectangle', exact: true })).toHaveCount(2);

    await page.reload();
    await waitForEditor(page);
    await openFavoritesTab(page);
    await expect(page.getByRole('button', { name: 'Insert Rectangle favorite' })).toBeVisible();

    await page.getByRole('button', { name: 'Delete favorite Rectangle favorite' }).click();
    await expect(page.getByText('No favorites yet')).toBeVisible();

    await page.reload();
    await waitForEditor(page);
    await openFavoritesTab(page);
    await expect(page.getByText('No favorites yet')).toBeVisible();
  });

  test('TL-11 names a text favorite by its words, without its markup tags', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createTextFixture({ id: 'favorite-tagged-text', text: 'BEASTERN <color=white>BUNNY</color> <b>sale</b>' }),
      ]),
      'favorite-tagged-text.json',
    );

    await clickItem(page, 'favorite-tagged-text');
    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await expect(page.getByRole('status')).toHaveText('Added to favorites');

    await openFavoritesTab(page);
    await expect(page.getByRole('button', { name: 'Insert Text:BEASTERN BUNNY sale', exact: true })).toBeVisible();
    await expect(page.getByText(/<color|<b>/)).toHaveCount(0);
  });

  test('TL-10 places a favorite saved from a locked item unlocked', async ({ page }) => {
    const rectangle = createRectangleFixture({
      id: 'favorite-locked-rectangle',
      x: 180,
      y: 180,
      width: 220,
      height: 120,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rectangle]), 'favorite-locked.json');

    await openLayersTab(page);
    const originalRow = page.getByTestId('layers-row-favorite-locked-rectangle');
    await originalRow.getByRole('button', { name: 'Lock layer' }).click();
    await clickLayerRow(page, 'Rectangle');
    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await expect(page.getByRole('status')).toHaveText('Added to favorites');

    await openFavoritesTab(page);
    await page.getByRole('button', { name: 'Insert Rectangle favorite' }).click();

    // Only the original's row shows the locked state: the placed copy starts unlocked.
    await openLayersTab(page);
    await expect(page.getByRole('button', { name: 'Rectangle', exact: true })).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Unlock layer' })).toHaveCount(1);
    await expect(originalRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible();

    const nodes = (await saveAndReadProject(page)).nodes as Array<{ id: string; locked: boolean }>;
    expect(nodes).toEqual([
      expect.objectContaining({ id: 'favorite-locked-rectangle', locked: true }),
      expect.objectContaining({ locked: false }),
    ]);
    expect(nodes[1]?.id).not.toBe('favorite-locked-rectangle');
  });

  test('TL-06 reorders favorites via drag and persists the new order', async ({ page }) => {
    const rectA = createRectangleFixture({ id: 'rect-a', x: 100, y: 100, width: 80, height: 80 });
    const rectB = createRectangleFixture({ id: 'rect-b', x: 300, y: 300, width: 80, height: 80 });

    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([rectA, rectB]),
      'reorder-test.json',
    );

    // Save first item as favorite
    await clickItem(page, 'rect-a');
    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await expect(page.getByRole('status')).toHaveText('Added to favorites');

    // Deselect, then save second item as favorite
    await clickEmptyCanvas(page, { x: 500, y: 500 });
    await clickItem(page, 'rect-b');
    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await expect(page.getByRole('status')).toHaveText('Added to favorites');

    await openFavoritesTab(page);
    const grips = page.getByRole('button', { name: /Reorder/ });
    await expect(grips).toHaveCount(2);

    // Read initial order
    const insertButtons = page.getByRole('button', { name: /^Insert / });
    const namesBefore = await insertButtons.allInnerTexts();
    expect(namesBefore).toHaveLength(2);

    // Drag second grip above the first
    const secondGrip = grips.nth(1);
    const firstGrip = grips.nth(0);

    const secondBox = await secondGrip.boundingBox();
    const firstBox = await firstGrip.boundingBox();
    expect(secondBox).toBeTruthy();
    expect(firstBox).toBeTruthy();

    await page.mouse.move(secondBox!.x + secondBox!.width / 2, secondBox!.y + secondBox!.height / 2);
    await page.mouse.down();
    // Move above the first grip with enough distance to pass threshold
    await page.mouse.move(firstBox!.x + firstBox!.width / 2, firstBox!.y - 2, { steps: 5 });
    await page.mouse.up();

    // The new order is shown once it is stored, a moment after the drop:
    // wait for it rather than read the list at once.
    await expect.poll(() => insertButtons.allInnerTexts()).toEqual([namesBefore[1], namesBefore[0]]);

    // Verify persistence after reload. The favorites are read after the
    // editor appears, so this waits for them too.
    await page.reload();
    await waitForEditor(page);
    await openFavoritesTab(page);
    await expect.poll(() => insertButtons.allInnerTexts()).toEqual([namesBefore[1], namesBefore[0]]);
  });

  test('TL-07 reorders favorites via keyboard and persists the new order', async ({ page }) => {
    const rectA = createRectangleFixture({ id: 'rect-c', x: 100, y: 100, width: 80, height: 80 });
    const rectB = createRectangleFixture({ id: 'rect-d', x: 300, y: 300, width: 80, height: 80 });

    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([rectA, rectB]),
      'kb-reorder-test.json',
    );

    // Save first item as favorite
    await clickItem(page, 'rect-c');
    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await expect(page.getByRole('status')).toHaveText('Added to favorites');

    // Deselect, then save second item as favorite
    await clickEmptyCanvas(page, { x: 500, y: 500 });
    await clickItem(page, 'rect-d');
    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await expect(page.getByRole('status')).toHaveText('Added to favorites');

    await openFavoritesTab(page);
    const insertButtons = page.getByRole('button', { name: /^Insert / });
    await expect(insertButtons).toHaveCount(2);
    const namesBefore = await insertButtons.allInnerTexts();

    // Focus first grip and press Alt+ArrowDown
    const firstGrip = page.getByRole('button', { name: /Reorder/ }).nth(0);
    await firstGrip.focus();
    await page.keyboard.press('Alt+ArrowDown');

    // The new order is shown once it is stored, a moment after the key press:
    // wait for it rather than read the list at once.
    await expect.poll(() => insertButtons.allInnerTexts()).toEqual([namesBefore[1], namesBefore[0]]);

    // Verify persistence. The favorites are read after the editor appears,
    // so this waits for them too.
    await page.reload();
    await waitForEditor(page);
    await openFavoritesTab(page);
    await expect.poll(() => insertButtons.allInnerTexts()).toEqual([namesBefore[1], namesBefore[0]]);
  });

  test('TL-08 filter and sort toolbar filters, sorts, and gates manual drag', async ({ page }) => {
    const rectA = createRectangleFixture({ id: 'rect-e', x: 80, y: 80, width: 80, height: 80 });
    const rectB = createRectangleFixture({ id: 'rect-f', x: 240, y: 240, width: 80, height: 80 });
    const rectC = createRectangleFixture({ id: 'rect-g', x: 420, y: 420, width: 80, height: 80 });

    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([rectA, rectB, rectC]),
      'toolbar-test.json',
    );

    // Save three rectangles as favorites. uniquifyFavoriteName produces:
    //   "Rectangle favorite", "Rectangle favorite (2)", "Rectangle favorite (3)".
    for (const id of ['rect-e', 'rect-f', 'rect-g']) {
      await clickEmptyCanvas(page, { x: 600, y: 600 }); // deselect
      await clickItem(page, id);
      await page.getByRole('button', { name: 'Save as favorite' }).click();
      await expect(page.getByRole('status')).toHaveText('Added to favorites');
    }

    await openFavoritesTab(page);

    const toolbar = page.getByRole('toolbar', { name: /Favorites filter and sort/ });
    await expect(toolbar).toBeVisible();

    const search = page.getByRole('searchbox', { name: /Filter favorites by name/ });
    const sortSelect = page.getByRole('combobox', { name: 'Sort favorites' });
    const insertButtons = page.getByRole('button', { name: /^Insert Rectangle favorite/ });
    const grips = page.getByRole('button', { name: /^Reorder Rectangle favorite/ });

    await expect(insertButtons).toHaveCount(3);
    await expect(sortSelect).toHaveValue('manual');
    // Manual order has no direction, so no order button.
    await expect(toolbar.getByTitle('Reverse the order')).toHaveCount(0);

    // Filter: type "(3)" to isolate the third favorite
    await search.fill('(3)');
    await expect(insertButtons).toHaveCount(1);
    await expect(insertButtons.first()).toHaveText(/\(3\)/);

    // Grips go inert while filtering (search non-empty)
    for (let i = 0; i < (await grips.count()); i += 1) {
      await expect(grips.nth(i)).toHaveAttribute('aria-disabled', 'true');
    }

    // Clear button restores the full list and refocuses the search box
    await page.getByRole('button', { name: /Clear search/ }).click();
    await expect(insertButtons).toHaveCount(3);
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('');

    // Switch to Name sort → the order button appears, grips become inert
    await sortSelect.selectOption('name');
    await expect(toolbar.getByRole('button', { name: 'A to Z' })).toBeVisible();
    const namesAscending = await insertButtons.allInnerTexts();
    expect(namesAscending).toEqual([...namesAscending].sort());
    for (let i = 0; i < 3; i += 1) {
      await expect(grips.nth(i)).toHaveAttribute('aria-disabled', 'true');
    }

    // Reverse the order → order reverses
    await toolbar.getByRole('button', { name: 'A to Z' }).click();
    await expect(toolbar.getByRole('button', { name: 'Z to A' })).toBeVisible();
    const namesDescending = await insertButtons.allInnerTexts();
    expect(namesDescending).toEqual([...namesAscending].reverse());

    // Switch back to Manual → the order button goes, grips re-enabled
    await sortSelect.selectOption('manual');
    await expect(sortSelect).toHaveValue('manual');
    await expect(toolbar.getByTitle('Reverse the order')).toHaveCount(0);
    for (let i = 0; i < 3; i += 1) {
      await expect(grips.nth(i)).not.toHaveAttribute('aria-disabled', 'true');
    }

    // Sort selection persists across reload (the direction was kept through Manual); search resets
    await sortSelect.selectOption('name');
    await expect(toolbar.getByRole('button', { name: 'Z to A' })).toBeVisible();
    await search.fill('favorite');
    await page.reload();
    await waitForEditor(page);
    await openFavoritesTab(page);
    await expect(page.getByRole('combobox', { name: 'Sort favorites' })).toHaveValue('name');
    await expect(page.getByRole('button', { name: 'Z to A' })).toBeVisible();
    await expect(page.getByRole('searchbox', { name: /Filter favorites by name/ })).toHaveValue('');
  });

  test('TL-05 lazily restores a favorite-only uploaded font after reload', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createTextFixture({ id: 'favorite-font-text' })]),
      'favorite-font-library.json',
    );

    await openLayersTab(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await openPropertiesTab(page);

    const fontPath = path.join(process.cwd(), 'src/assets/fonts/CalSans-Regular.ttf');
    await uploadNamedFontFromPath(page, fontPath, 'Uploaded-Favorite-Regular.ttf');
    await page.getByTestId('font-family-picker-trigger').click();
    await page.getByRole('option', { name: 'Uploaded Favorite' }).first().click();
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Uploaded Favorite');

    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await openFavoritesTab(page);
    await expect(
      page.getByRole('button', { name: 'Insert Text:Integration text' }),
    ).toBeVisible();

    await openLayersTab(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await openPropertiesTab(page);
    await page.getByTestId('font-family-picker-trigger').click();
    await page.getByRole('option', { name: 'Arial' }).first().click();
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Arial');
    await expectPersistedCanvasToReferenceFontFamily(page, 'Arial', []);

    await page.reload();
    await waitForEditor(page);
    await openLayersTab(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await openPropertiesTab(page);
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Arial');
    await page.getByTestId('font-family-picker-trigger').click();
    await expect(page.getByRole('option', { name: 'Uploaded Favorite' })).toHaveCount(0);
    // Closed as a user closes it: open, the menu may cover the panel's tabs.
    await page.keyboard.press('Escape');
    await expect(page.locator('.font-family-picker-popover')).toHaveCount(0);

    await openFavoritesTab(page);
    await page.getByRole('button', { name: 'Insert Text:Integration text' }).click();
    await openPropertiesTab(page);
    await expect(page.getByText('Missing fonts')).toHaveCount(0);
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Uploaded Favorite');
  });

  // Regression: a favorite kept only the first file of an uploaded family, so the
  // family's other files were deleted on reload and could not be restored.
  test('TL-09 lazily restores every file of a favorite-only uploaded font family after reload', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createTextFixture({ id: 'favorite-family-text' })]),
      'favorite-font-family.json',
    );

    await openLayersTab(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await openPropertiesTab(page);

    // The family name, weight and style of an imported font come from its file name.
    const fontsDir = path.join(process.cwd(), 'src/assets/fonts');
    await uploadNamedFontFromPath(page, path.join(fontsDir, 'Barlow-Regular.ttf'), 'FavoriteFamily-Regular.otf');
    await uploadNamedFontFromPath(page, path.join(fontsDir, 'Barlow-Bold.ttf'), 'FavoriteFamily-Bold.otf');
    await page.getByTestId('font-family-picker-trigger').click();
    // The family has its Bold as a weight of its own, so its row opens a submenu.
    await page.getByRole('option', { name: 'Favorite Family', exact: true }).click();
    await page
      .getByTestId('font-family-picker-submenu')
      .getByRole('option', { name: 'Favorite Family Regular' })
      .click();
    await expect(page.getByTestId('font-family-picker-trigger')).toHaveText('Favorite Family');
    await expectPersistedCanvasFontFiles(page, ['FavoriteFamily-Regular.otf', 'FavoriteFamily-Bold.otf']);

    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await openFavoritesTab(page);
    await expect(
      page.getByRole('button', { name: 'Insert Text:Integration text' }),
    ).toBeVisible();

    // Take the family off the canvas, so that only the favorite still uses it.
    await openLayersTab(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await openPropertiesTab(page);
    await page.getByTestId('font-family-picker-trigger').click();
    await page.getByRole('option', { name: 'Arial' }).first().click();
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Arial');
    await expectPersistedCanvasToReferenceFontFamily(page, 'Arial', []);

    await page.reload();
    await waitForEditor(page);
    await openFavoritesTab(page);
    await page.getByRole('button', { name: 'Insert Text:Integration text' }).click();
    await openPropertiesTab(page);
    await expect(page.getByText('Missing fonts')).toHaveCount(0);
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Favorite Family');
    // The inserted text is regular weight; the family's bold file is back as well.
    await expectPersistedCanvasFontFiles(page, ['FavoriteFamily-Regular.otf', 'FavoriteFamily-Bold.otf']);
  });
});
