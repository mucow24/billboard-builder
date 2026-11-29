import { expect, test } from '@playwright/test';

import { openFreshEditor, openToolbarPopover } from './support/editor';

test.describe('a short window', () => {
  test('keeps the Canvas background picker inside the window, alpha slider included', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 650 });
    await openFreshEditor(page);
    await openToolbarPopover(page, 'Canvas');
    await page.getByRole('button', { name: 'Canvas background', exact: true }).hover();

    const panel = page.locator('.color-picker-panel-inline');
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    const alpha = await page.getByLabel('Canvas background alpha').boundingBox();
    expect(box).toBeTruthy();
    expect(alpha).toBeTruthy();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(650);
    expect(alpha!.y + alpha!.height).toBeLessThanOrEqual(650);
  });
});
