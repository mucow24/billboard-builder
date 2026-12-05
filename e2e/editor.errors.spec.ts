import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createProjectDocument, createRectangleFixture, createTextFixture } from './support/fixtures';
import { gotoEditor, openFreshEditor } from './support/startup';
import { clickItem } from './support/canvas';
import { openLayersTab, openPropertiesTab } from './support/panels';
import { startProjectFileChooser, uploadProject } from './support/files';

// What the editor says when it cannot use a file, and that it changes nothing
// when it cannot: the canvas keeps its layers and there is nothing to undo.

const undoButton = (page: Page) => page.getByRole('button', { name: /^Undo/ });

/** The editor with a rectangle and a text, freshly opened: two layers, nothing to undo. */
async function openWithTwoLayers(page: Page) {
  await openFreshEditor(page);
  await uploadProject(
    page,
    createProjectDocument([
      createRectangleFixture({ id: 'kept-rect', name: 'Kept Rectangle' }),
      createTextFixture({ id: 'kept-text', name: 'Kept Text' }),
    ]),
    'two-layers.json',
  );
  await openLayersTab(page);
  await expect(page.locator('.layer-row')).toHaveCount(2);
  await expect(undoButton(page)).toBeDisabled();
}

async function expectNothingChanged(page: Page) {
  await openLayersTab(page);
  await expect(page.locator('.layer-row')).toHaveCount(2);
  await expect(page.getByTestId('layers-row-kept-rect')).toBeVisible();
  await expect(undoButton(page)).toBeDisabled();
}

async function openProjectFile(page: Page, name: string, text: string) {
  const chooser = await startProjectFileChooser(page);
  await chooser.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
}

/**
 * The message of the app's error alert, without the alert's Dismiss button,
 * whose name is part of the alert's own text.
 */
function errorMessage(page: Page) {
  return page.getByRole('alert').getByRole('paragraph');
}

test.describe('editor failure messages', () => {
  test('a file that is not JSON is refused with its reason, and the canvas is kept', async ({ page }) => {
    await openWithTwoLayers(page);

    await openProjectFile(page, 'notes.json', 'these are notes, not a project');

    await expect(errorMessage(page)).toHaveText('Failed to open project: The file is not valid JSON.');
    await expectNothingChanged(page);
  });

  test('JSON that is not a valid project is refused with the place of its first problem', async ({ page }) => {
    await openWithTwoLayers(page);

    const broken = createProjectDocument([createRectangleFixture({ id: 'bad', width: 'wide' })]);
    await openProjectFile(page, 'broken.json', JSON.stringify(broken));

    await expect(errorMessage(page)).toHaveText(/^Failed to open project: The file has a problem at nodes\[0\]/);
    await expectNothingChanged(page);
  });

  test('an empty font file is refused, and the text keeps its font', async ({ page }) => {
    await openWithTwoLayers(page);
    await clickItem(page, 'kept-text');
    await openPropertiesTab(page);
    const trigger = page.getByTestId('font-family-picker-trigger');
    const fontBefore = await trigger.textContent();

    await trigger.click();
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Import font from file…' }).click(),
    ]);
    await chooser.setFiles({ name: 'empty.ttf', mimeType: 'font/ttf', buffer: Buffer.alloc(0) });

    await expect(errorMessage(page)).toHaveText(
      'Failed to add font: “empty.ttf” is not a font the browser can use.',
    );
    await page.keyboard.press('Escape');
    await expect(trigger).toHaveText(fontBefore ?? '');
    await expectNothingChanged(page);
  });

  test('an image file that cannot be decoded is refused, and no layer is added', async ({ page }) => {
    await openWithTwoLayers(page);

    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Add image', exact: true }).click(),
    ]);
    await chooser.setFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not a png at all') });

    await expect(errorMessage(page)).toHaveText(/^Failed to import image: /);
    await expectNothingChanged(page);
  });

  test('an error the app does not catch shows the banner that offers to reload', async ({ page, allowPageErrors }) => {
    // Thrown on purpose, outside rendering, as the canvas's drawing loop would.
    allowPageErrors(/e2e: an uncaught failure/);
    await openWithTwoLayers(page);

    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error('e2e: an uncaught failure');
      }, 0);
    });

    await expect(page.getByText(/^Something went wrong \(.*e2e: an uncaught failure.*\)\. The canvas may have stopped responding/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  });

  // B33: Pixi's renderer is a chunk of its own, loaded as the canvas starts. If
  // it fails to download, nothing catches it and the stage never draws: the
  // page must say so and offer to reload, not a banner that can be dismissed.
  test('a renderer that fails to download shows the banner that offers to reload', async ({
    page,
    allowPageErrors,
    allowFailedRequest,
  }) => {
    allowPageErrors(/dynamically imported module|Importing a module script failed/);
    // The renderer chunk is failed on purpose: not a failure of the test server.
    allowFailedRequest(/\/(WebGLRenderer|WebGPURenderer|CanvasRenderer)-[^/]*\.js$/);
    await page.route(/\/(WebGLRenderer|WebGPURenderer|CanvasRenderer)-[^/]*\.js$/, (route) => route.abort('failed'));
    await gotoEditor(page);

    const banner = page.getByTestId('uncaught-error-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('The canvas may have stopped responding');
    await expect(banner.getByRole('button', { name: 'Reload' })).toBeVisible();
  });
});
