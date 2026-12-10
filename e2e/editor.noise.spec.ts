import type { Page } from '@playwright/test';

import { expect, test } from './support/test';

import { openFreshEditor } from './support/startup';
import { addGenerator, clickLayerRow, openLayersTab, openPropertiesTab } from './support/panels';
import { exportPngPixels } from './support/files';
import { zoomTo } from './support/viewport';

// The Noise generator: its grain is a size in canvas pixels, whatever the
// zoom, so an export is the same at every zoom (B101).

/** Adds a Noise layer at full intensity and opens its settings. */
async function addNoise(page: Page) {
  await openFreshEditor(page);
  await addGenerator(page, 'Noise');
  await openLayersTab(page);
  await clickLayerRow(page, 'Noise');
  await openPropertiesTab(page);
  await typeSetting(page, 'Intensity', '1');
}

/** Types `value` into a setting's box and leaves it, as a person does. */
async function typeSetting(page: Page, label: string, value: string) {
  const box = page.getByLabel(`${label} value`, { exact: true });
  await box.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(value);
  await page.keyboard.press('Tab');
  await expect(box).toHaveValue(value);
}

/** A 24 x 24 block of canvas pixels near the top left, row by row. */
const BLOCK = Array.from({ length: 24 * 24 }, (_, i) => ({ x: 40 + (i % 24), y: 40 + Math.floor(i / 24) }));

test.describe('noise', () => {
  test('B101 a Noise layer exports the same grain zoomed in as at 100%', async ({ page }) => {
    await addNoise(page);

    await zoomTo(page, 100);
    const atHundred = await exportPngPixels(page, BLOCK);
    await zoomTo(page, 300);
    const atThreeHundred = await exportPngPixels(page, BLOCK);

    // The grain is there: neighbouring pixels differ.
    expect(new Set(atHundred.map((p) => p.r)).size).toBeGreaterThan(50);
    const differing = atHundred.filter((p, i) => Math.abs(p.r - atThreeHundred[i].r) > 2 || Math.abs(p.a - atThreeHundred[i].a) > 2);
    expect(differing.length, 'pixels that came out differently zoomed in').toBe(0);
  });

  test('PI-47 Noise grain is Pixel size canvas pixels square, and Color noise makes it colored', async ({ page }) => {
    await addNoise(page);
    await typeSetting(page, 'Pixel size', '8');
    // Four grains side by side, each read at all 64 of its pixels.
    const grains = Array.from({ length: 4 }, (_, g) =>
      Array.from({ length: 64 }, (_, i) => ({ x: 64 + g * 8 + (i % 8), y: 64 + Math.floor(i / 8) })),
    );
    const pixels = await exportPngPixels(page, grains.flat());
    const grainPixels = grains.map((_, g) => pixels.slice(g * 64, g * 64 + 64));
    for (const grain of grainPixels) {
      expect(new Set(grain.map((p) => `${p.r},${p.g},${p.b},${p.a}`)).size, 'colors in one grain').toBe(1);
    }
    expect(new Set(grainPixels.map((grain) => grain[0].r)).size, 'grains that differ').toBeGreaterThan(1);
    // Grey: every channel alike.
    expect(pixels.every((p) => p.r === p.g && p.g === p.b)).toBe(true);

    await page.getByLabel('Color noise').check();
    const colored = await exportPngPixels(page, grains.map((grain) => grain[0]));
    expect(colored.some((p) => p.r !== p.g || p.g !== p.b), 'a grain that is not grey').toBe(true);
  });
});

