import { expect, test, type Page } from '@playwright/test';

import {
  chooseCanvasPreset,
  clickItem,
  createProjectDocument,
  createRectangleFixture,
  createTextFixture,
  openFreshEditor,
  openPropertiesTab,
  saveAndReadProject,
  uploadProject,
} from './support/editor';

const undoButton = (page: Page) => page.getByRole('button', { name: /^Undo/ });

async function openRectangleGeometry(page: Page) {
  await openFreshEditor(page);
  await uploadProject(
    page,
    createProjectDocument([
      createRectangleFixture({ id: 'r1', x: 100, y: 100, width: 200, height: 100, cornerRadius: 0 }),
    ]),
    'inspector-fields.json',
  );
  await clickItem(page, 'r1');
  await openPropertiesTab(page);
  await page.getByRole('button', { name: 'Geometry' }).click();
  await expect(page.getByRole('spinbutton', { name: 'X', exact: true })).toBeVisible();
}

test.describe('inspector fields', () => {
  test('PI-13 Escape in a number box discards the typed value', async ({ page }) => {
    await openRectangleGeometry(page);
    await expect(undoButton(page)).toBeDisabled();

    const x = page.getByRole('spinbutton', { name: 'X', exact: true });
    await x.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('150');
    await page.keyboard.press('Escape');
    await expect(x).toHaveValue('100');
    await expect(x).not.toBeFocused();

    // The text box beside a slider behaves the same way.
    const radius = page.getByRole('spinbutton', { name: 'Corner radius value' });
    await radius.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('30');
    await page.keyboard.press('Escape');
    await expect(radius).toHaveValue('0');
    await expect(page.getByRole('slider', { name: 'Corner radius' })).toHaveValue('0');

    await expect(undoButton(page)).toBeDisabled();
    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([expect.objectContaining({ id: 'r1', x: 100, cornerRadius: 0 })]);
  });

  test('PI-14 Enter in a number box records one undo step', async ({ page }) => {
    await openRectangleGeometry(page);
    const x = page.getByRole('spinbutton', { name: 'X', exact: true });
    await x.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('150');
    await page.keyboard.press('Enter');
    await expect(x).toHaveValue('150');
    await expect(x).not.toBeFocused();

    await page.keyboard.press('ControlOrMeta+z');
    await expect(x).toHaveValue('100');
    await expect(undoButton(page)).toBeDisabled();
  });

  test('PI-14 focusing a number box and leaving it without typing records nothing', async ({ page }) => {
    await openRectangleGeometry(page);
    await expect(undoButton(page)).toBeDisabled();

    await page.getByRole('spinbutton', { name: 'Y', exact: true }).click();
    await page.keyboard.press('Tab');
    await page.getByRole('spinbutton', { name: 'Corner radius value' }).click();
    await page.getByRole('button', { name: 'Geometry' }).focus();

    await expect(undoButton(page)).toBeDisabled();
  });

  test('PI-15 typing in Text content is one undo step', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createTextFixture({ id: 't1', x: 180, y: 180, width: 320, height: 96, text: 'Hi' }),
      ]),
      'inspector-text.json',
    );
    await clickItem(page, 't1');
    await openPropertiesTab(page);
    await expect(undoButton(page)).toBeDisabled();

    const field = page.getByLabel('Text content');
    await field.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' there');
    await expect(field).toHaveValue('Hi there');
    await page.getByRole('button', { name: 'Geometry' }).focus();

    await page.keyboard.press('ControlOrMeta+z');
    await expect(field).toHaveValue('Hi');
    await expect(undoButton(page)).toBeDisabled();
  });

});
