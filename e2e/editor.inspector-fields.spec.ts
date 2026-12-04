import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createProjectDocument, createRectangleFixture, createTextFixture } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { clickItem } from './support/canvas';
import { chooseCanvasPreset, openPropertiesTab } from './support/panels';
import { saveAndReadProject, uploadProject } from './support/files';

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
  test('PI-19 Escape in a number box discards the typed value', async ({ page }) => {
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

  test('PI-20 Enter in a number box records one undo step', async ({ page }) => {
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

  test('PI-20 focusing a number box and leaving it without typing records nothing', async ({ page }) => {
    await openRectangleGeometry(page);
    await expect(undoButton(page)).toBeDisabled();

    await page.getByRole('spinbutton', { name: 'Y', exact: true }).click();
    await page.keyboard.press('Tab');
    await page.getByRole('spinbutton', { name: 'Corner radius value' }).click();
    await page.getByRole('button', { name: 'Geometry' }).focus();

    await expect(undoButton(page)).toBeDisabled();
  });

  test('PI-21 typing in Text content is one undo step', async ({ page }) => {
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

  test('PI-21 Ctrl+Z while Text content still has focus undoes typing in the field', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createTextFixture({ id: 't1', x: 180, y: 180, width: 320, height: 96, text: 'Hi' }),
      ]),
      'inspector-text-focused.json',
    );
    await clickItem(page, 't1');
    await openPropertiesTab(page);

    const field = page.getByLabel('Text content');
    await field.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' there');
    await expect(field).toHaveValue('Hi there');

    // In a text field Ctrl+Z is the browser's own undo of the typing, which
    // takes back as much as the browser groups (here, the last character).
    await page.keyboard.press('ControlOrMeta+z');
    await expect(field).not.toHaveValue('Hi there');
    expect(await field.inputValue()).toMatch(/^Hi/);
    await expect(field).toBeFocused();

    // Leaving the field still makes the session one canvas undo step.
    await page.getByRole('button', { name: 'Geometry' }).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(field).toHaveValue('Hi');
    await expect(undoButton(page)).toBeDisabled();
  });

  test('PI-21 typing in Text content and undoing it in the field records no undo step', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createTextFixture({ id: 't1', x: 180, y: 180, width: 320, height: 96, text: 'Hi' }),
      ]),
      'inspector-text-round-trip.json',
    );
    await clickItem(page, 't1');
    await openPropertiesTab(page);
    await expect(undoButton(page)).toBeDisabled();

    const field = page.getByLabel('Text content');
    await field.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' there');
    await expect(field).toHaveValue('Hi there');

    // The field's own undo takes back as much as the browser groups at a
    // time, so press it until the text is back where it started.
    await expect(async () => {
      await page.keyboard.press('ControlOrMeta+z');
      expect(await field.inputValue()).toBe('Hi');
    }).toPass({ intervals: [0], timeout: 5_000 });
    await expect(field).toBeFocused();

    await page.getByRole('button', { name: 'Geometry' }).focus();
    await expect(undoButton(page)).toBeDisabled();
  });

  test('PI-22 clearing a canvas size box and typing a new size gives that size', async ({ page }) => {
    await openFreshEditor(page);
    await chooseCanvasPreset(page, '1024 x 1024');
    const width = page.getByLabel('Canvas width');
    await expect(width).toHaveValue('1024');

    await width.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await expect(width).toHaveValue('');
    await page.keyboard.type('640');
    await expect(width).toHaveValue('640');

    // A box left empty goes back to the canvas size.
    const height = page.getByLabel('Canvas height');
    await height.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await expect(height).toHaveValue('');
    await width.click();
    await expect(height).toHaveValue('1024');

    // Close the Canvas menu, as the toolbar spec does, before saving.
    await page.mouse.click(24, 220);
    const saved = await saveAndReadProject(page);
    expect(saved.canvas).toEqual(expect.objectContaining({ width: 640, height: 1024 }));
  });
});
