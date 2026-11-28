import { expect, test } from '@playwright/test';

import {
  createGroupedProjectDocument,
  createRectangleFixture,
  openFreshEditor,
  openLayersTab,
  uploadProject,
} from './support/editor';

test.describe('layer drag autoscroll', () => {
  test('dropping after autoscrolling with a still pointer lands at the gap under the pointer', async ({ page }) => {
    const rectangles = Array.from({ length: 60 }, (_, index) =>
      createRectangleFixture({
        id: `scroll-${index}`,
        name: `Layer ${index}`,
        x: 20,
        y: 20,
        width: 40,
        height: 40,
        zIndex: index,
      }),
    );
    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument(rectangles), 'layers-autoscroll.json');
    await openLayersTab(page);

    const list = page.getByTestId('layers-layer-list');
    const listBox = await list.boundingBox();
    expect(listBox).toBeTruthy();
    // The front layer is listed first. Drag its grip to the bottom edge of the
    // list and hold the pointer still while the list scrolls under it.
    const grip = page.getByRole('button', { name: 'Reorder Layer 59' });
    const gripBox = await grip.boundingBox();
    expect(gripBox).toBeTruthy();
    const x = gripBox!.x + gripBox!.width / 2;
    await page.mouse.move(x, gripBox!.y + gripBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, listBox!.y + listBox!.height - 4, { steps: 8 });
    await expect
      .poll(() => list.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2), {
        timeout: 10_000,
      })
      .toBe(true);
    await page.mouse.up();

    // The dragged layer lands near the back of the list, not at the gap that was
    // under the pointer before the list scrolled.
    const names = await page
      .locator('.layer-grip')
      .evaluateAll((grips) => grips.map((grip) => grip.getAttribute('aria-label')));
    expect(names).toHaveLength(60);
    expect(names.indexOf('Reorder Layer 59')).toBeGreaterThan(50);
  });
});
