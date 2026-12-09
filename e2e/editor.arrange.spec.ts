import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { collectLeafNodes, createProjectDocument, createRectangleFixture } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { clickItem } from './support/canvas';
import { saveAndReadProject, uploadProject } from './support/files';

// The canvas is the fixtures' 1024 x 1024. Items are picked on the canvas and
// arranged from the toolbar's Align and Distribute menus.

const a = createRectangleFixture({ id: 'a', x: 100, y: 100, width: 200, height: 100 });
const b = createRectangleFixture({ id: 'b', x: 500, y: 300, width: 100, height: 100 });
const c = createRectangleFixture({ id: 'c', x: 340, y: 600, width: 100, height: 200 });

/** Every item's place, as Save writes it. */
async function positions(page: Page) {
  const project = (await saveAndReadProject(page)) as { nodes: Array<Record<string, unknown>> };
  return Object.fromEntries(collectLeafNodes(project.nodes).map((node) => [node.id, { x: node.x, y: node.y }]));
}

async function open(page: Page) {
  await openFreshEditor(page);
  await uploadProject(page, createProjectDocument([a, b, c]), 'arrange.json');
}

const arrangeControls = (page: Page) => page.getByRole('group', { name: 'Arrange controls' });
const menuButton = (page: Page, name: 'Align' | 'Distribute') =>
  arrangeControls(page).getByRole('button', { name, exact: true });
const menu = (page: Page, name: 'Align' | 'Distribute') => arrangeControls(page).getByRole('group', { name, exact: true });

/** Opens the toolbar's Align or Distribute menu and presses one of its options. */
async function choose(page: Page, menuName: 'Align' | 'Distribute', option: string | RegExp) {
  await menuButton(page, menuName).click();
  await menu(page, menuName).getByRole('button', { name: option }).click();
  // A choice closes the menu.
  await expect(menu(page, menuName)).toHaveCount(0);
}

test.describe('Arrange menus', () => {
  test('PI-36 aligns one item to the canvas, several to their bounds, in one undo step each', async ({ page }) => {
    await open(page);

    // Nothing selected: nothing can be arranged.
    await expect(menuButton(page, 'Align')).toBeDisabled();
    await expect(menuButton(page, 'Distribute')).toBeDisabled();

    await clickItem(page, 'b');
    await choose(page, 'Align', 'Align horizontal centres to the canvas');
    await expect.poll(() => positions(page)).toMatchObject({ b: { x: 462, y: 300 } });

    await clickItem(page, 'a');
    await clickItem(page, 'c', { shiftKey: true });
    await choose(page, 'Align', 'Align bottom edges to the selection');
    // The selection's bottom is c's, at 800.
    await expect.poll(() => positions(page)).toMatchObject({ a: { x: 100, y: 700 }, c: { x: 340, y: 600 } });

    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => positions(page)).toMatchObject({ a: { y: 100 }, b: { x: 462 } });
  });

  test('PI-37 distributes three or more with equal gaps, the outermost two staying', async ({ page }) => {
    await open(page);
    await clickItem(page, 'a');
    await clickItem(page, 'b', { shiftKey: true });
    // Two selected: Distribute is shown but cannot run, and says why.
    await expect(menuButton(page, 'Distribute')).toBeDisabled();
    await expect(menuButton(page, 'Distribute')).toHaveAttribute('title', 'Distribute (select three or more)');

    await clickItem(page, 'c', { shiftKey: true });
    await choose(page, 'Distribute', /^Distribute horizontally/);
    // Span 100 to 600, widths 400: gaps of 50. Ordered by centre: a, c, b. c goes to 350.
    await expect.poll(() => positions(page)).toEqual({
      a: { x: 100, y: 100 },
      b: { x: 500, y: 300 },
      c: { x: 350, y: 600 },
    });
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => positions(page)).toMatchObject({ c: { x: 340 } });
  });

  test('PI-38 with To canvas on in the Align menu, several align to the canvas', async ({ page }) => {
    await open(page);
    await clickItem(page, 'a');
    await clickItem(page, 'b', { shiftKey: true });
    await menuButton(page, 'Align').click();
    await menu(page, 'Align').getByRole('checkbox', { name: 'To canvas' }).check();
    await menu(page, 'Align').getByRole('button', { name: 'Align right edges to the canvas' }).click();
    await expect(menu(page, 'Align')).toHaveCount(0);
    await expect.poll(() => positions(page)).toMatchObject({ a: { x: 824 }, b: { x: 924 } });
  });

  test('PI-36 the Align menu stays inside the window and closes on Escape and on an outside click', async ({ page }) => {
    // The default 1280 x 720 window: the narrowest the whole toolbar fits (UI-14).
    await open(page);
    await clickItem(page, 'a');
    await clickItem(page, 'b', { shiftKey: true });

    await menuButton(page, 'Align').click();
    const box = await menu(page, 'Align').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(1280);
    expect(box!.y + box!.height).toBeLessThanOrEqual(720);

    await page.keyboard.press('Escape');
    await expect(menu(page, 'Align')).toHaveCount(0);
    await expect(menuButton(page, 'Align')).toBeFocused();

    await menuButton(page, 'Align').click();
    await expect(menu(page, 'Align')).toBeVisible();
    await page.mouse.click(5, 710);
    await expect(menu(page, 'Align')).toHaveCount(0);
    // Nothing moved.
    await expect.poll(() => positions(page)).toMatchObject({ a: { x: 100, y: 100 }, b: { x: 500, y: 300 } });
  });

  test('PI-36 a menu the selection took away does not come back by itself', async ({ page }) => {
    await open(page);
    await clickItem(page, 'a');
    await menuButton(page, 'Align').click();
    await expect(menu(page, 'Align')).toBeVisible();

    // Delete, the focus on the Align button: nothing is left to align.
    await page.keyboard.press('Delete');
    await expect(menuButton(page, 'Align')).toBeDisabled();
    await clickItem(page, 'b');
    await expect(menuButton(page, 'Align')).toBeEnabled();
    await expect(menu(page, 'Align')).toHaveCount(0);
  });
});

