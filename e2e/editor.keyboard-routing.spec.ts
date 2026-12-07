import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  collectLeafNodes,
  createProjectDocument,
  createRectangleFixture,
  createTextFixture,
} from './support/fixtures';
import { openFreshEditor, waitForBundledFonts } from './support/startup';
import { clickEmptyCanvas, clickItem } from './support/canvas';
import { openFavoritesTab, openLayersTab, openPropertiesTab, openToolbarPopover } from './support/panels';
import {
  copySelectionToClipboardPayload,
  pasteClipboardPayloadOnActiveElement,
  saveAndReadProject,
  uploadProject,
} from './support/files';
import { canvasPointsToPage, readState } from './support/harness';
import { mockGoogleFonts } from './support/googleFonts';

/**
 * A key pressed for a field, a menu or a dialog belongs to it, and a key the
 * canvas takes does not reach it (KB-14 to KB-18, CB-13).
 */

async function selectedIds(page: Page) {
  return ((await readState(page)).selectedItems ?? []).map((item) => item.id);
}

async function geometryOf(page: Page, id: string) {
  const snapshot = await readState(page);
  const item = snapshot.selectedItems.find((candidate) => candidate.id === id);
  if (!item) {
    throw new Error(`${id} is not selected.`);
  }
  const { x, y, width } = item;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width) };
}

async function savedLeaves(page: Page) {
  const project = await saveAndReadProject(page);
  return collectLeafNodes(project.nodes as Array<Record<string, unknown>>);
}

/** The names of the Layers rows, top first, read from their reorder grips. */
async function layerOrder(page: Page) {
  const labels = await page.getByTestId('layers-tab-body').getByRole('button', { name: /^Reorder / }).evaluateAll(
    (grips) => grips.map((grip) => grip.getAttribute('aria-label') ?? ''),
  );
  return labels.map((label) => label.replace(/^Reorder /, ''));
}

function selectTool(page: Page) {
  return page.getByRole('button', { name: 'Select (V)' });
}

test.describe('keyboard routing between fields, menus and the canvas', () => {
  test('KB-14 undo and redo typed in a text or number field stay in the field', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createRectangleFixture({ id: 'r1', x: 100, y: 100, width: 200, height: 100 })]),
    );
    await clickItem(page, 'r1');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => geometryOf(page, 'r1')).toMatchObject({ x: 101 });

    await test.step('the canvas name field undoes its own typing', async () => {
      await page.getByRole('button', { name: 'Rename canvas' }).click();
      const name = page.getByTestId('canvas-name-input');
      const originalName = await name.inputValue();
      await name.press('ControlOrMeta+a');
      await page.keyboard.type('Hello');
      await page.keyboard.press('ControlOrMeta+z');
      await expect(name).toHaveValue(originalName);
      await page.keyboard.press('ControlOrMeta+y');
      await page.keyboard.press('ControlOrMeta+Shift+z');
      expect(await geometryOf(page, 'r1')).toMatchObject({ x: 101 });
      await name.press('Escape');
    });

    await test.step('outside the fields the canvas undoes and redoes', async () => {
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press('ControlOrMeta+z');
      await expect.poll(() => geometryOf(page, 'r1')).toMatchObject({ x: 100 });
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await expect.poll(() => geometryOf(page, 'r1')).toMatchObject({ x: 101 });
    });

    await test.step('a number box being typed in leaves the canvas history alone', async () => {
      await openPropertiesTab(page);
      await page.getByRole('button', { name: 'Geometry' }).click();
      const width = page.getByRole('spinbutton', { name: 'Width', exact: true });
      await width.fill('250');
      await page.keyboard.press('ControlOrMeta+z');
      await page.keyboard.press('ControlOrMeta+y');
      expect(await geometryOf(page, 'r1')).toMatchObject({ x: 101, width: 200 });
    });
  });

  for (const trigger of ['Export', 'Canvas']) {
    test(`KB-15 Escape that closes the ${trigger} menu leaves the selection and the tool alone`, async ({ page }) => {
      await openFreshEditor(page);
      await uploadProject(
        page,
        createProjectDocument([createRectangleFixture({ id: 'r1', x: 100, y: 100, width: 200, height: 100 })]),
      );
      await clickItem(page, 'r1');
      expect(await selectedIds(page)).toEqual(['r1']);

      await openToolbarPopover(page, trigger);
      const menuTrigger = page.getByRole('button', { name: trigger, exact: true });
      await expect(menuTrigger).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('Escape');
      await expect(menuTrigger).toHaveAttribute('aria-expanded', 'false');

      expect(await selectedIds(page)).toEqual(['r1']);
      await expect(selectTool(page)).toHaveAttribute('aria-pressed', 'true');
      // The next Escape is the canvas's again.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press('Escape');
      await expect.poll(() => selectedIds(page)).toEqual([]);
    });
  }

  test('KB-15 Escape on the Favorites sort select leaves the selection alone', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createRectangleFixture({ id: 'r1', x: 100, y: 100, width: 200, height: 100 })]),
    );
    await clickItem(page, 'r1');
    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await expect(page.getByRole('status')).toHaveText('Added to favorites');
    await openFavoritesTab(page);

    // A native select: its list is the browser's, and Escape there is the select's, not the canvas's.
    const sortSelect = page.getByTestId('favorites-tab-body').getByRole('combobox', { name: 'Sort favorites' });
    await sortSelect.focus();
    await page.keyboard.press('Escape');
    await expect(sortSelect).toBeFocused();
    expect(await selectedIds(page)).toEqual(['r1']);
  });

  test('KB-15 Escape that closes the Fill colour picker leaves the selection and the tool alone', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createRectangleFixture({ id: 'r1', x: 100, y: 100, width: 200, height: 100 })]),
    );
    await clickItem(page, 'r1');
    await openPropertiesTab(page);
    const fill = page.getByLabel('Fill', { exact: true });
    const hex = page.getByLabel('Fill hex');

    await test.step('with focus on the picker button', async () => {
      await fill.click();
      await expect(hex).toBeVisible();
      await expect(fill).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(hex).toHaveCount(0);
      await expect(fill).toHaveAttribute('aria-expanded', 'false');
      expect(await selectedIds(page)).toEqual(['r1']);
      await expect(selectTool(page)).toHaveAttribute('aria-pressed', 'true');
    });

    await test.step('after a click on the wheel, with focus on the page', async () => {
      await fill.click();
      const wheel = page.locator('.color-picker-wheel');
      const wheelBox = await wheel.boundingBox();
      if (!wheelBox) {
        throw new Error('Expected the colour wheel to have a box.');
      }
      await page.mouse.click(Math.round(wheelBox.x + wheelBox.width / 2 + 30), Math.round(wheelBox.y + wheelBox.height / 2));
      await expect(hex).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(hex).toHaveCount(0);
      expect(await selectedIds(page)).toEqual(['r1']);
      await expect(selectTool(page)).toHaveAttribute('aria-pressed', 'true');
    });

    await test.step('the next Escape is the canvas\'s again', async () => {
      await page.keyboard.press('Escape');
      await expect.poll(() => selectedIds(page)).toEqual([]);
    });
  });

  test('KB-15 Escape in the Canvas menu\'s colour picker leaves the selection alone', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createRectangleFixture({ id: 'r1', x: 100, y: 100, width: 200, height: 100 })]),
    );
    await clickItem(page, 'r1');
    await openToolbarPopover(page, 'Canvas');
    await page.getByRole('button', { name: 'Canvas background', exact: true }).hover();
    const panel = page.locator('.color-picker-panel-inline');
    await expect(panel).toBeVisible();
    const wheelBox = await panel.locator('.color-picker-wheel').boundingBox();
    if (!wheelBox) {
      throw new Error('Expected the colour wheel to have a box.');
    }
    await page.mouse.click(Math.round(wheelBox.x + wheelBox.width / 2 + 30), Math.round(wheelBox.y + wheelBox.height / 2));
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    expect(await selectedIds(page)).toEqual(['r1']);
    await expect(selectTool(page)).toHaveAttribute('aria-pressed', 'true');
  });

  test('KB-16 arrow keys on the Favorites sort select do not reach the canvas', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createRectangleFixture({ id: 'r1', x: 100, y: 100, width: 200, height: 100 })]),
    );
    await clickItem(page, 'r1');
    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await expect(page.getByRole('status')).toHaveText('Added to favorites');
    await openFavoritesTab(page);

    const sortSelect = page.getByTestId('favorites-tab-body').getByRole('combobox', { name: 'Sort favorites' });
    await sortSelect.focus();
    // On Windows and Linux an arrow on a closed select picks the next option;
    // on macOS it leaves the value as it is (B70).
    await page.keyboard.press('ArrowDown');
    await expect(sortSelect).toHaveValue(process.platform === 'darwin' ? 'manual' : 'name');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('ArrowUp');
    expect(await geometryOf(page, 'r1')).toMatchObject({ x: 100, y: 100 });
    await expect(page.getByRole('button', { name: /^Undo/ })).toBeDisabled();
  });

  test('KB-16 Alt+Arrow on a Layers grip moves that row and leaves the selected item where it is', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'a', name: 'Alpha', x: 100, y: 100, width: 150, height: 100 }),
        createRectangleFixture({ id: 'b', name: 'Bravo', x: 400, y: 100, width: 150, height: 100 }),
        createRectangleFixture({ id: 'c', name: 'Charlie', x: 700, y: 100, width: 150, height: 100 }),
      ]),
    );
    await clickItem(page, 'a');
    await openLayersTab(page);
    // Layers lists the top first: Charlie, Bravo, Alpha.
    await page.getByRole('button', { name: 'Reorder Bravo' }).focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(() => layerOrder(page)).toEqual(['Bravo', 'Charlie', 'Alpha']);

    // Bravo is at the top now: nothing moves, and the canvas does not take the key either.
    await page.getByRole('button', { name: 'Reorder Bravo' }).focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(() => layerOrder(page)).toEqual(['Bravo', 'Charlie', 'Alpha']);

    expect(await selectedIds(page)).toEqual(['a']);
    const leaves = await savedLeaves(page);
    expect(leaves.map((leaf: Record<string, unknown>) => leaf.id)).toEqual(['a', 'c', 'b']);
    expect(leaves.find((leaf: Record<string, unknown>) => leaf.id === 'a')).toMatchObject({ x: 100, y: 100 });
  });

  test('KB-16 Alt+Arrow on a Favorites grip leaves the selected item where it is', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'r1', x: 100, y: 100, width: 80, height: 80 }),
        createRectangleFixture({ id: 'r2', x: 300, y: 300, width: 80, height: 80 }),
      ]),
    );
    for (const id of ['r1', 'r2']) {
      await clickItem(page, id);
      await page.getByRole('button', { name: 'Save as favorite' }).click();
      await expect(page.getByRole('status')).toHaveText('Added to favorites');
      await clickEmptyCanvas(page, { x: 600, y: 600 });
    }
    await clickItem(page, 'r1');
    await openFavoritesTab(page);
    const insertButtons = page.getByRole('button', { name: /^Insert / });
    const namesBefore = await insertButtons.allInnerTexts();

    const firstGrip = page.getByRole('button', { name: /Reorder/ }).nth(0);
    await firstGrip.focus();
    // At the top already: no reorder, and no nudge either.
    await page.keyboard.press('Alt+ArrowUp');
    await page.keyboard.press('Alt+ArrowDown');
    await expect.poll(() => insertButtons.allInnerTexts()).toEqual([namesBefore[1], namesBefore[0]]);

    expect(await geometryOf(page, 'r1')).toMatchObject({ x: 100, y: 100 });
  });

  test('CB-13 cut and paste in the Google font dialog leave the canvas behind it alone', async ({ page }) => {
    await mockGoogleFonts(page, []);
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([createTextFixture({ id: 't1' })]));
    await waitForBundledFonts(page);
    await openLayersTab(page);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await openPropertiesTab(page);
    const { payload } = await copySelectionToClipboardPayload(page);

    await page.getByTestId('font-family-picker-trigger').click();
    await page.getByRole('button', { name: 'Import font from Google…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import font from Google' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).focus();

    await page.keyboard.press('ControlOrMeta+x');
    const pasted = await pasteClipboardPayloadOnActiveElement(page, payload);
    expect(pasted.defaultPrevented).toBe(false);

    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(1);
    expect(await selectedIds(page)).toEqual(['t1']);
    await expect(page.getByRole('button', { name: /^Undo/ })).toBeDisabled();
  });

  async function openWithLayersTab(page: Page) {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createRectangleFixture({ id: 'r1', x: 100, y: 100, width: 200, height: 100 })]),
    );
    await openLayersTab(page);
  }

  test('KB-19 Space on a focused toolbar button presses it, as Enter does', async ({ page }) => {
    await openWithLayersTab(page);

    const canvasMenu = page.getByRole('button', { name: 'Canvas', exact: true });
    await canvasMenu.focus();
    await page.keyboard.press('Space');
    await expect(page.getByRole('button', { name: 'Load', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Load', exact: true })).toHaveCount(0);
  });

  test('KB-19 Space on a focused Layers row button presses it, and on the row\'s select button selects it', async ({
    page,
  }) => {
    await openWithLayersTab(page);

    const row = page.getByTestId('layers-row-r1');
    await row.getByRole('button', { name: 'Hide layer' }).focus();
    await page.keyboard.press('Space');
    await expect(row.getByRole('button', { name: 'Show layer' })).toBeVisible();

    // The select button over the label takes Space as well: it selects the item.
    const select = page.getByTestId('layers-row-select-r1');
    await select.focus();
    await page.keyboard.press('Space');
    await expect(select).toHaveAttribute('aria-pressed', 'true');
  });

  test('KB-17 Ctrl+Z during a canvas drag is ignored, so the history keeps every step', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createRectangleFixture({ id: 'r1', x: 100, y: 100, width: 200, height: 100 })]),
    );

    async function drag(from: { x: number; y: number }, by: { x: number; y: number }, midKey?: string) {
      const [start, end] = await canvasPointsToPage(page, [from, { x: from.x + by.x, y: from.y + by.y }]);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      const steps = 10;
      for (let step = 1; step <= steps; step += 1) {
        await page.mouse.move(
          start.x + ((end.x - start.x) * step) / steps,
          start.y + ((end.y - start.y) * step) / steps,
        );
        if (midKey && step === 5) {
          await page.keyboard.press(midKey);
        }
      }
      await page.mouse.up();
    }

    async function position() {
      const { x, y } = await geometryOf(page, 'r1');
      return { x, y };
    }

    await drag({ x: 200, y: 150 }, { x: 300, y: 300 });
    await expect.poll(position).not.toEqual({ x: 100, y: 100 });
    const afterFirst = await position();

    await drag({ x: afterFirst.x + 100, y: afterFirst.y + 50 }, { x: 200, y: 100 }, 'ControlOrMeta+z');
    const afterSecond = await position();
    // The second drag lands where it was dropped (give or take the snapping).
    expect(Math.abs(afterSecond.x - (afterFirst.x + 200))).toBeLessThanOrEqual(2);
    expect(Math.abs(afterSecond.y - (afterFirst.y + 100))).toBeLessThanOrEqual(2);

    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(position).toEqual(afterFirst);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(position).toEqual({ x: 100, y: 100 });
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(position).toEqual(afterSecond);
  });
});
