import { expect, test } from './support/test';

import { createNgonFixture, createProjectDocument } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { clickItem, dragEmptyCanvas } from './support/canvas';
import { openLayersTab, openPropertiesTab, selectTool } from './support/panels';
import { saveAndReadProject, uploadProject } from './support/files';

test.describe('ngon tool flows', () => {
  test('selects N-gon tool from toolbar, drags out an n-gon, and it appears in layers', async ({ page }) => {
    await openFreshEditor(page);

    await selectTool(page, 'N-gon');
    await dragEmptyCanvas(page, { x: 200, y: 200 }, { x: 400, y: 400 });

    await openLayersTab(page);
    await expect(page.getByRole('button', { name: /^N-gon \(/ })).toBeVisible();
  });

  test('activates n-gon tool via G hotkey', async ({ page }) => {
    await openFreshEditor(page);

    await page.keyboard.press('g');
    await dragEmptyCanvas(page, { x: 150, y: 150 }, { x: 350, y: 350 });

    await openLayersTab(page);
    await expect(page.getByRole('button', { name: /^N-gon \(/ })).toBeVisible();
  });

  test('ngon properties: sides slider, value persistence, and gradient', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createNgonFixture({ id: 'ngon-props-test' })]),
      'ngon-properties.json',
    );

    await clickItem(page, 'ngon-props-test');
    await openPropertiesTab(page);

    await test.step('shows Sides slider in properties panel', async () => {
      // Sides has its own section, open from the start: nothing to expand first.
      await expect(
        page.getByTestId('properties-tab-body').getByRole('button', { name: 'N-gon', exact: true }),
      ).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByRole('slider', { name: 'Sides' })).toBeVisible();
      await expect(page.getByRole('spinbutton', { name: 'Sides' })).toBeVisible();
    });

    await test.step('updates Sides value and persists through save', async () => {
      await page.getByRole('spinbutton', { name: 'Sides' }).fill('5');

      const saved = await saveAndReadProject(page);
      expect(saved.nodes).toEqual([
        expect.objectContaining({ id: 'ngon-props-test', sides: 5 }),
      ]);
    });

    await test.step('enables gradient and persists through save', async () => {
      await page.getByRole('button', { name: 'Toggle gradient' }).click();

      const saved = await saveAndReadProject(page);
      expect(saved.nodes).toEqual([
        expect.objectContaining({ id: 'ngon-props-test', sides: 5, gradientEnabled: true }),
      ]);
    });
  });
});
