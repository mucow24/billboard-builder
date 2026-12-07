import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { collectLeafNodes, createProjectDocument, createRectangleFixture } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { clickItem } from './support/canvas';
import { saveAndReadProject, uploadProject } from './support/files';
import { openPropertiesTab } from './support/panels';

// The canvas is the fixtures' 1024 x 1024. Items are picked on the canvas and
// arranged from the Properties panel's Arrange row.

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

const arrangeButton = (page: Page, name: string | RegExp) =>
  page.getByRole('group', { name: 'Arrange' }).getByRole('button', { name });

test.describe('Arrange row', () => {
  test('PI-33 aligns one item to the canvas, several to their bounds, in one undo step each', async ({ page }) => {
    await open(page);

    await clickItem(page, 'b');
    await openPropertiesTab(page);
    await arrangeButton(page, 'Align horizontal centres to the canvas').click();
    await expect.poll(() => positions(page)).toMatchObject({ b: { x: 462, y: 300 } });

    await clickItem(page, 'a');
    await clickItem(page, 'c', { shiftKey: true });
    await arrangeButton(page, 'Align bottom edges to the selection').click();
    // The selection's bottom is c's, at 800.
    await expect.poll(() => positions(page)).toMatchObject({ a: { x: 100, y: 700 }, c: { x: 340, y: 600 } });

    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => positions(page)).toMatchObject({ a: { y: 100 }, b: { x: 462 } });
  });

  test('PI-34 distributes three or more with equal gaps, the outermost two staying', async ({ page }) => {
    await open(page);
    await clickItem(page, 'a');
    await clickItem(page, 'b', { shiftKey: true });
    await openPropertiesTab(page);
    // Two selected: distribute is offered but cannot run.
    await expect(arrangeButton(page, /^Distribute horizontally/)).toBeDisabled();

    await clickItem(page, 'c', { shiftKey: true });
    await arrangeButton(page, /^Distribute horizontally/).click();
    // Span 100 to 600, widths 400: gaps of 50. Ordered by centre: a, c, b. c goes to 350.
    await expect.poll(() => positions(page)).toEqual({
      a: { x: 100, y: 100 },
      b: { x: 500, y: 300 },
      c: { x: 350, y: 600 },
    });
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => positions(page)).toMatchObject({ c: { x: 340 } });
  });

  test('PI-35 with To canvas on, several align to the canvas', async ({ page }) => {
    await open(page);
    await clickItem(page, 'a');
    await clickItem(page, 'b', { shiftKey: true });
    await openPropertiesTab(page);
    await page.getByRole('checkbox', { name: 'To canvas' }).check();
    await arrangeButton(page, 'Align right edges to the canvas').click();
    await expect.poll(() => positions(page)).toMatchObject({ a: { x: 824 }, b: { x: 924 } });
  });
});
