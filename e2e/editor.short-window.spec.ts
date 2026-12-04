import { expect, test } from './support/test';

import { openFreshEditor } from './support/startup';
import { openToolbarPopover } from './support/panels';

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

  for (const height of [650, 540]) {
    test(`fits the tool palette and its generator list in a window ${height}px tall`, async ({ page }) => {
      await page.setViewportSize({ width: 1400, height });
      await openFreshEditor(page);
      await page.getByRole('button', { name: 'Add generator' }).click();

      const popup = page.locator('.tool-palette-popup');
      await expect(popup).toBeVisible();
      const items = page.locator('.tool-palette-popup-item');
      const itemCount = await items.count();
      expect(itemCount).toBeGreaterThan(0);
      const popupBox = await popup.boundingBox();
      expect(popupBox!.y).toBeGreaterThanOrEqual(0);
      expect(popupBox!.y + popupBox!.height).toBeLessThanOrEqual(height);
      // Every generator is in the window, whether or not the list scrolls.
      await items.last().scrollIntoViewIfNeeded();
      for (let index = 0; index < itemCount; index++) {
        const box = await items.nth(index).boundingBox();
        expect(box!.y + box!.height, `generator ${index} ends inside the window`).toBeLessThanOrEqual(height);
      }

      const palette = await page.locator('.tool-palette').boundingBox();
      const readout = await page.locator('.canvas-hud-pill').first().boundingBox();
      expect(palette!.y + palette!.height).toBeLessThanOrEqual(readout!.y);
    });
  }
});
