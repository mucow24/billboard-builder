import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createEllipseFixture, createGroupedProjectDocument } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { clickEmptyCanvas, clickItem } from './support/canvas';
import { openPropertiesTab } from './support/panels';
import { exportPngPixels, saveAndReadProject, uploadProject } from './support/files';
import { readState } from './support/harness';

/**
 * An ellipse's Arc length and Closed, read back from Export > PNG (the canvas
 * as Pixi drew it) and from where a click lands.
 *
 * The ellipse is 400 x 400 at (300, 300): its centre is (500, 500) and its
 * radius 200. A quarter arc runs from 12 to 3 o'clock, over the top-right
 * quarter of its box.
 */
const ARC_BOX = { x: 300, y: 300, width: 400, height: 400 };
const TOP_RIGHT = { x: 600, y: 400 };
const TOP_LEFT = { x: 400, y: 400 };
const BOTTOM_RIGHT = { x: 600, y: 600 };
// On the curve, halfway from 12 to 3 o'clock.
const ON_CURVE = { x: 641, y: 359 };
// On the radius from the centre to 12 o'clock, which only a wedge draws.
const ON_RADIUS = { x: 500, y: 400 };

async function openWithEllipse(page: Page, overrides: Record<string, unknown>, background = '#ffffff00') {
  await openFreshEditor(page);
  await uploadProject(
    page,
    createGroupedProjectDocument([createEllipseFixture({ id: 'arc', ...ARC_BOX, ...overrides })], { background }),
  );
  await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(1);
}

const selection = async (page: Page) => (await readState(page)).selectedNodeIds;

test.describe('Ellipse arc', () => {
  test('PI-26 Arc length 90 draws a quarter wedge, and only the wedge takes a click', async ({ page }) => {
    await openWithEllipse(page, { fill: '#ff0000' });
    await clickItem(page, 'arc');
    await openPropertiesTab(page);

    // Arc has a section of its own, open from the start.
    await expect(
      page.getByTestId('properties-tab-body').getByRole('button', { name: 'Arc', exact: true }),
    ).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('spinbutton', { name: 'Arc length' }).fill('90');
    await page.keyboard.press('Enter');

    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([expect.objectContaining({ id: 'arc', arcLength: 90, arcClosed: true })]);

    const [inside, notDrawnLeft, notDrawnBelow] = await exportPngPixels(page, [TOP_RIGHT, TOP_LEFT, BOTTOM_RIGHT]);
    expect(inside).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    expect(notDrawnLeft.a).toBe(0);
    expect(notDrawnBelow.a).toBe(0);

    // Inside the frame, where the rest of the ellipse would be: empty canvas.
    await clickEmptyCanvas(page, TOP_LEFT);
    await expect.poll(() => selection(page)).toEqual([]);
    await clickEmptyCanvas(page, TOP_RIGHT);
    await expect.poll(() => selection(page)).toEqual(['arc']);
  });

  test('PI-27 Unticking Closed draws the curve alone: no fill and no radii', async ({ page }) => {
    await openWithEllipse(page, { fill: '#ff0000', stroke: '#0000ffff', strokeWidth: 24, arcLength: 90 });
    await clickItem(page, 'arc');
    await openPropertiesTab(page);

    await page.getByRole('checkbox', { name: 'Closed' }).uncheck();
    // An open arc is never filled, so its fill cannot be set.
    await expect(page.getByRole('button', { name: 'Toggle gradient' })).toBeDisabled();

    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([expect.objectContaining({ id: 'arc', arcLength: 90, arcClosed: false })]);

    const [curve, inside, radius] = await exportPngPixels(page, [ON_CURVE, TOP_RIGHT, ON_RADIUS]);
    expect(curve).toEqual({ r: 0, g: 0, b: 255, a: 255 });
    expect(inside.a).toBe(0);
    expect(radius.a).toBe(0);

    // An open arc takes a click along its curve, as a line does, not inside it.
    await clickEmptyCanvas(page, TOP_RIGHT);
    await expect.poll(() => selection(page)).toEqual([]);
    await clickEmptyCanvas(page, ON_CURVE);
    await expect.poll(() => selection(page)).toEqual(['arc']);
  });

  test('PI-27 Unticking Closed on an ellipse with no stroke gives it a line\'s, so it stays visible', async ({ page }) => {
    // A new ellipse has no stroke: opened as it is, it would draw nothing.
    await openWithEllipse(page, { fill: '#ff0000', stroke: '#0000ffff', strokeWidth: 0, arcLength: 90 });
    // `clickItem` presses the middle of the box: the wedge's centre corner,
    // which an unstroked wedge does not cover. Press inside the wedge.
    await clickEmptyCanvas(page, TOP_RIGHT);
    await expect.poll(() => selection(page)).toEqual(['arc']);
    await openPropertiesTab(page);

    await page.getByRole('checkbox', { name: 'Closed' }).uncheck();

    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([expect.objectContaining({ id: 'arc', arcClosed: false, strokeWidth: 6 })]);
    const [curve] = await exportPngPixels(page, [ON_CURVE]);
    expect(curve).toEqual({ r: 0, g: 0, b: 255, a: 255 });
  });

  test('PI-28 A wedge casts a wedge-shaped shadow', async ({ page }) => {
    // The shadow falls 300 px to the left: a quarter wedge centred on (200, 500).
    const shadow = { color: '#000000', blur: 0, offsetX: -300, offsetY: 0, opacity: 1 };
    await openWithEllipse(page, { fill: '#ff0000', arcLength: 90, shadow }, '#ffffffff');

    const [inShadow, besideShadow, belowShadow] = await exportPngPixels(page, [
      { x: 300, y: 400 },
      // Where a whole ellipse's shadow would fall, but not a quarter's.
      { x: 150, y: 400 },
      { x: 300, y: 600 },
    ]);
    const dark = (p: { r: number; g: number; b: number }) => p.r + p.g + p.b < 60;
    expect({ inShadow: dark(inShadow), besideShadow: dark(besideShadow), belowShadow: dark(belowShadow) }).toEqual({
      inShadow: true,
      besideShadow: false,
      belowShadow: false,
    });
  });
});
