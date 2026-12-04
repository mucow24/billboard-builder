import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createImageFixture, createProjectDocument, createRectangleFixture } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { clickItem } from './support/canvas';
import { openPropertiesTab } from './support/panels';
import { saveAndReadProject, uploadProject } from './support/files';

test.describe('editor dimensions widget', () => {
  async function openGeometry(page: Page) {
    await openPropertiesTab(page);
    await page.getByRole('button', { name: 'Geometry' }).click();
  }

  test('DIM-01 dimensions widget shows 4 inputs and lock button', async ({ page }) => {
    const rect = createRectangleFixture({ id: 'dim-rect', x: 120, y: 120 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rect]), 'dim-01.json');
    await clickItem(page, 'dim-rect');
    await openGeometry(page);

    await expect(page.getByRole('spinbutton', { name: 'Width', exact: true })).toBeVisible();
    await expect(page.getByRole('spinbutton', { name: 'Height', exact: true })).toBeVisible();
    await expect(page.getByRole('spinbutton', { name: 'Width %' })).toBeVisible();
    await expect(page.getByRole('spinbutton', { name: 'Height %' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Lock aspect ratio' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Lock aspect ratio' }),
    ).toHaveAttribute('aria-pressed', 'false');
  });

  test('DIM-02 editing absolute width updates item width', async ({ page }) => {
    const rect = createRectangleFixture({ id: 'dim-rect', x: 120, y: 120 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rect]), 'dim-02.json');
    await clickItem(page, 'dim-rect');
    await openGeometry(page);

    await page.getByRole('spinbutton', { name: 'Width', exact: true }).fill('300');
    await page.getByRole('spinbutton', { name: 'Width', exact: true }).press('Tab');

    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([
      expect.objectContaining({ id: 'dim-rect', width: 300, scaleX: 1 }),
    ]);
  });

  test('DIM-03 editing width % sets scaleX without changing raw width', async ({ page }) => {
    const rect = createRectangleFixture({ id: 'dim-rect', x: 120, y: 120, width: 200 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rect]), 'dim-03.json');
    await clickItem(page, 'dim-rect');
    await openGeometry(page);

    await page.getByRole('spinbutton', { name: 'Width %' }).fill('50');
    await page.getByRole('spinbutton', { name: 'Width %' }).press('Tab');

    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([
      expect.objectContaining({ id: 'dim-rect', width: 200, scaleX: 0.5 }),
    ]);
  });

  test('DIM-04 lock state persists to document', async ({ page }) => {
    const rect = createRectangleFixture({ id: 'dim-rect', x: 120, y: 120 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rect]), 'dim-04.json');
    await clickItem(page, 'dim-rect');
    await openGeometry(page);

    await page.getByRole('button', { name: 'Lock aspect ratio' }).click();

    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([
      expect.objectContaining({ id: 'dim-rect', lockAspectRatio: true }),
    ]);
  });

  test('DIM-05 lock on: editing width updates height proportionally', async ({ page }) => {
    const rect = createRectangleFixture({
      id: 'dim-rect',
      x: 120,
      y: 120,
      width: 400,
      height: 200,
    });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rect]), 'dim-05.json');
    await clickItem(page, 'dim-rect');
    await openGeometry(page);

    await page.getByRole('button', { name: 'Lock aspect ratio' }).click();
    await page.getByRole('spinbutton', { name: 'Width', exact: true }).fill('200');
    await page.getByRole('spinbutton', { name: 'Width', exact: true }).press('Tab');

    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([
      expect.objectContaining({ id: 'dim-rect', width: 200, height: 100 }),
    ]);
  });

  test('DIM-06 lock on: editing width % updates both scaleX and scaleY', async ({ page }) => {
    const rect = createRectangleFixture({ id: 'dim-rect', x: 120, y: 120 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rect]), 'dim-06.json');
    await clickItem(page, 'dim-rect');
    await openGeometry(page);

    await page.getByRole('button', { name: 'Lock aspect ratio' }).click();
    await page.getByRole('spinbutton', { name: 'Width %' }).fill('50');
    await page.getByRole('spinbutton', { name: 'Width %' }).press('Tab');

    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([
      expect.objectContaining({ id: 'dim-rect', scaleX: 0.5, scaleY: 0.5 }),
    ]);
  });

  test('DIM-07 image shows Reset to original size button', async ({ page }) => {
    const image = createImageFixture({
      id: 'dim-image',
      x: 100,
      y: 100,
      width: 800,
      height: 600,
      originalWidth: 800,
      originalHeight: 600,
    });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([image]), 'dim-07.json');
    await clickItem(page, 'dim-image');
    await openGeometry(page);

    await expect(page.getByRole('button', { name: 'Reset to original size' })).toBeVisible();
  });

  test('DIM-08 image reset restores original dimensions', async ({ page }) => {
    const image = createImageFixture({
      id: 'dim-image',
      x: 100,
      y: 100,
      width: 400,
      height: 300,
      originalWidth: 800,
      originalHeight: 600,
    });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([image]), 'dim-08.json');
    await clickItem(page, 'dim-image');
    await openGeometry(page);

    await page.getByRole('button', { name: 'Reset to original size' }).click();

    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([
      expect.objectContaining({
        id: 'dim-image',
        width: 800,
        height: 600,
        scaleX: 1,
        scaleY: 1,
      }),
    ]);
  });

  test('PI-25 typing W for an image with "Preserve aspect ratio" ticked keeps its proportions', async ({ page }) => {
    // 160 by 90, the checkbox ticked (the default). The file's
    // `lockAspectRatio` is false: for an image the chain beside W and H
    // shows the checkbox's setting instead.
    const image = createImageFixture({ id: 'dim-image', x: 100, y: 100 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([image]), 'dim-09.json');
    await clickItem(page, 'dim-image');
    await openGeometry(page);

    await expect(page.getByLabel('Preserve aspect ratio')).toBeChecked();
    await expect(page.getByRole('button', { name: 'Lock aspect ratio' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await page.getByRole('spinbutton', { name: 'Width', exact: true }).fill('320');
    await page.getByRole('spinbutton', { name: 'Width', exact: true }).press('Tab');

    await expect(page.getByRole('spinbutton', { name: 'Width', exact: true })).toHaveValue('320');
    await expect(page.getByRole('spinbutton', { name: 'Height', exact: true })).toHaveValue('180');

    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([
      expect.objectContaining({ id: 'dim-image', width: 320, height: 180, scaleX: 1, scaleY: 1 }),
    ]);
  });

  test('PI-25 typing W for an image with "Preserve aspect ratio" unticked changes only the width', async ({ page }) => {
    const image = createImageFixture({ id: 'dim-image', x: 100, y: 100 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([image]), 'dim-10.json');
    await clickItem(page, 'dim-image');
    await openGeometry(page);

    await page.getByLabel('Preserve aspect ratio').uncheck();
    await page.getByRole('spinbutton', { name: 'Width', exact: true }).fill('320');
    await page.getByRole('spinbutton', { name: 'Width', exact: true }).press('Tab');

    await expect(page.getByRole('spinbutton', { name: 'Width', exact: true })).toHaveValue('320');
    await expect(page.getByRole('spinbutton', { name: 'Height', exact: true })).toHaveValue('90');

    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([
      expect.objectContaining({ id: 'dim-image', width: 320, height: 90 }),
    ]);
  });

  test('PI-25 for an image the chain beside W and H and "Preserve aspect ratio" are one setting', async ({ page }) => {
    const image = createImageFixture({ id: 'dim-image', x: 100, y: 100 });
    const chain = page.getByRole('button', { name: 'Lock aspect ratio' });
    const checkbox = page.getByLabel('Preserve aspect ratio');
    const box = (name: string) => page.getByRole('spinbutton', { name, exact: true });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([image]), 'dim-11.json');
    await clickItem(page, 'dim-image');
    await openGeometry(page);

    await test.step('the chain unlocks the image and unticks the checkbox', async () => {
      await expect(checkbox).toBeChecked();
      await expect(chain).toHaveAttribute('aria-pressed', 'true');
      await chain.click();
      await expect(chain).toHaveAttribute('aria-pressed', 'false');
      await expect(checkbox).not.toBeChecked();

      await box('Height').fill('180');
      await box('Height').press('Tab');
      await expect(box('Height')).toHaveValue('180');
      await expect(box('Width')).toHaveValue('160');
      expect((await saveAndReadProject(page)).nodes).toEqual([
        expect.objectContaining({ id: 'dim-image', preserveAspectRatio: false, width: 160, height: 180 }),
      ]);
    });

    await test.step('the checkbox locks the image and the chain shows it', async () => {
      await checkbox.check();
      await expect(chain).toHaveAttribute('aria-pressed', 'true');

      // 160 by 180 at Width % 50: both sides halve.
      await box('Width %').fill('50');
      await box('Width %').press('Tab');
      await expect(box('Width')).toHaveValue('80');
      await expect(box('Height')).toHaveValue('90');
      await expect(box('Height %')).toHaveValue('50');
      expect((await saveAndReadProject(page)).nodes).toEqual([
        expect.objectContaining({ id: 'dim-image', preserveAspectRatio: true, scaleX: 0.5, scaleY: 0.5 }),
      ]);
    });
  });
});
