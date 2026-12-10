import type { Page } from '@playwright/test';

import { expect, test } from './support/test';

import { openFreshEditor } from './support/startup';
import { addGenerator, clickLayerRow, openLayersTab, openPropertiesTab } from './support/panels';
import { exportPngPixels, saveAndReadProject } from './support/files';

// Settings the generators gained in 2026-12: Shapes' Count up to 1024 on its
// slider, the Diagonal Bands moved up and down, the Perspective Grid's
// Front and Back height, Width, offsets and Rotation, the Vignette's Shape
// and Size, and the Scanlines' gradient. Each is set in the
// Properties panel and read back from the exported PNG.

/** Adds a generator and opens its settings in the Properties panel. */
async function addAndOpen(page: Page, name: string) {
  await openFreshEditor(page);
  await addGenerator(page, name);
  await openLayersTab(page);
  await clickLayerRow(page, name);
  await openPropertiesTab(page);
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

async function canvasSize(page: Page) {
  return (await saveAndReadProject(page)).canvas as { width: number; height: number };
}

/** Whether an exported pixel is the grid's colour, #30f2ff. */
const isGrid = (p: { r: number; g: number; b: number; a: number }) => p.a > 128 && p.g > p.r + 60 && p.b > p.r + 60;

test.describe('generator settings', () => {
  test('PI-41 a Perspective Grid lists Front height then Back height, and Back height puts the horizon where it says', async ({ page }) => {
    await addAndOpen(page, 'Perspective Grid');

    const labels = await page
      .getByTestId('properties-tab-body')
      .getByRole('slider')
      .evaluateAll((sliders) => sliders.map((slider) => slider.getAttribute('aria-label')));
    expect(labels.slice(0, 4)).toEqual(['Front height', 'Back height', 'Depth Lines', 'Depth']);
    expect(labels).toEqual(expect.arrayContaining(['Width', 'Offset X', 'Offset Y', 'Rotation']));
    await expect(page.getByLabel('Back height value', { exact: true })).toHaveValue('0');
    await expect(page.getByLabel('Front height value', { exact: true })).toHaveValue('-1');

    // With Depth 1 the centre line runs from the front edge all the way to
    // the horizon, so the top of it is the horizon: a quarter of the way
    // down for a Back height of 0.5 (1 is the top, -1 the bottom).
    await typeSetting(page, 'Depth', '1');
    await typeSetting(page, 'Back height', '0.5');
    const { width, height } = await canvasSize(page);
    const column = Array.from({ length: height }, (_, y) => ({ x: Math.floor(width / 2), y }));
    const top = (await exportPngPixels(page, column)).findIndex(isGrid);
    expect(Math.abs(top - height / 4), `top of the centre line at ${top}`).toBeLessThanOrEqual(4);
  });

  test('PI-42 a Perspective Grid is narrowed by Width, and moved and turned by Offset Y and Rotation', async ({ page }) => {
    await addAndOpen(page, 'Perspective Grid');
    await typeSetting(page, 'Depth', '1');
    // The front edge at nine tenths of the way down: 0 is the horizon (the middle), -1 the bottom.
    await typeSetting(page, 'Front height', '-0.8');
    const { width, height } = await canvasSize(page);
    const frontRow = Array.from({ length: width }, (_, x) => ({ x, y: Math.round(height * 0.9) }));
    const centreColumn = Array.from({ length: height }, (_, y) => ({ x: Math.floor(width / 2), y }));

    // Width is the front edge's share of the canvas width, centred.
    await typeSetting(page, 'Width', '0.5');
    const left = (await exportPngPixels(page, frontRow)).findIndex(isGrid);
    expect(Math.abs(left - width / 4), `left end of the front edge at ${left}`).toBeLessThanOrEqual(4);

    // Moved up a quarter of the canvas, the horizon is a quarter of the way down.
    await typeSetting(page, 'Offset Y', String(-height / 4));
    const movedTop = (await exportPngPixels(page, centreColumn)).findIndex(isGrid);
    expect(Math.abs(movedTop - height / 4), `top of the centre line at ${movedTop}`).toBeLessThanOrEqual(4);

    // Back in place and turned half a turn about the canvas centre, the
    // grid hangs from the top: its centre line runs from the top edge to the
    // middle, and nothing of it is below.
    await typeSetting(page, 'Offset Y', '0');
    await typeSetting(page, 'Rotation', '180');
    const turned = (await exportPngPixels(page, centreColumn)).map(isGrid);
    expect(turned.slice(Math.round(height * 0.15), Math.round(height * 0.45)).every(Boolean), 'centre line above the middle').toBe(true);
    expect(turned.slice(Math.round(height * 0.55)).some(Boolean), 'grid below the middle').toBe(false);
  });

  test('PI-43 Diagonal Bands move up and down with Offset Y', async ({ page }) => {
    await addAndOpen(page, 'Diagonal Bands');
    // Horizontal bands, so moving them down shows down a column.
    await typeSetting(page, 'Band Angle', '90');
    const { width, height } = await canvasSize(page);
    const shift = 120;
    const column = Array.from({ length: height / 2 }, (_, i) => ({ x: Math.floor(width / 2), y: Math.floor(height / 4) + i }));
    const before = await exportPngPixels(page, column);

    await typeSetting(page, 'Offset Y', String(shift));
    const shifted = column.map(({ x, y }) => ({ x, y: y + shift }));
    const after = await exportPngPixels(page, shifted);

    const differs = (a: (typeof before)[number], b: (typeof before)[number]) =>
      Math.abs(a.r - b.r) > 3 || Math.abs(a.g - b.g) > 3 || Math.abs(a.b - b.b) > 3;
    const moved = before.filter((pixel, i) => differs(pixel, after[i])).length;
    expect(moved, 'pixels that did not move down with the bands').toBeLessThanOrEqual(before.length * 0.02);
    // And the column is not one colour, so the comparison means something.
    expect(before.some((pixel) => differs(pixel, before[0]))).toBe(true);
  });

  test('PI-44 Shapes Count reaches 1024 on its slider', async ({ page }) => {
    await addAndOpen(page, 'Shapes');
    const slider = page.getByRole('slider', { name: 'Count' });
    await expect(slider).toHaveAttribute('max', '1024');
    await slider.focus();
    await page.keyboard.press('End');
    await expect(page.getByLabel('Count value', { exact: true })).toHaveValue('1024');
    const saved = await saveAndReadProject(page);
    const nodes = saved.nodes as Array<{ generatorParams?: { count?: number } }>;
    expect(nodes.map((node) => node.generatorParams?.count)).toContain(1024);
  });

  test('PI-45 a Vignette darkens in from the edges, in square corners or rounded ones', async ({ page }) => {
    await addAndOpen(page, 'Vignette');
    await typeSetting(page, 'Intensity', '1');
    await typeSetting(page, 'Size', '0.25');
    const { width, height } = await canvasSize(page);
    // Size is a share of the shorter side; half way into that reach a side is half dark.
    const half = Math.min(width, height) * 0.125;
    const points = [
      { x: Math.round(half), y: Math.round(half) }, // a corner, half way in from both edges
      { x: Math.round(half), y: Math.round(height / 2) }, // a side, half way in
      { x: Math.round(width / 2), y: Math.round(height / 2) }, // the middle
      { x: 2, y: 2 }, // the canvas's corner
    ];
    // Black on a transparent canvas: how dark is how opaque.
    const darkness = async () => (await exportPngPixels(page, points)).map((p) => p.a / 255);

    await page.getByRole('button', { name: 'Edges', exact: true }).click();
    const [edgesCorner, edgesSide, edgesMiddle] = await darkness();
    expect(edgesSide).toBeCloseTo(0.5, 1);
    expect(edgesCorner, 'square corner: as dark as the side').toBeCloseTo(0.5, 1);
    expect(edgesMiddle).toBe(0);

    await page.getByRole('button', { name: 'Rounded', exact: true }).click();
    const [roundedCorner, roundedSide, roundedMiddle, canvasCorner] = await darkness();
    expect(roundedSide).toBeCloseTo(0.5, 1);
    expect(roundedCorner, 'rounded corner: darker than the side').toBeCloseTo(Math.SQRT1_2, 1);
    expect(roundedMiddle).toBe(0);
    expect(canvasCorner).toBeGreaterThan(0.98);

    const saved = await saveAndReadProject(page);
    const nodes = saved.nodes as Array<{ generatorParams?: { vignetteShape?: string } }>;
    expect(nodes.map((node) => node.generatorParams?.vignetteShape)).toContain('rounded');
  });

  test('PI-46 Scanlines take the fill gradient, across the canvas or across each line', async ({ page }) => {
    await addAndOpen(page, 'Scanlines');
    // Lines 20 px high with no gap, so every row of the canvas is a line.
    await typeSetting(page, 'Height', '20');
    await typeSetting(page, 'Spacing', '0');
    await expect(page.getByLabel('Gradient per line')).toBeDisabled();
    // The default colors: black, and #30f2ff as the second.
    await page.getByRole('button', { name: 'Toggle gradient' }).click();
    await expect(page.getByLabel('Gradient per line')).toBeEnabled();
    const { width, height } = await canvasSize(page);
    const x = Math.floor(width / 2);
    // How far each point is from black toward #30f2ff (green 242).
    const towardSecond = async (ys: number[]) => (await exportPngPixels(page, ys.map((y) => ({ x, y })))).map((p) => p.g / 242);

    // Across the canvas: black at the top, the second color at the bottom.
    const [top, middle, bottom] = await towardSecond([1, height / 2, height - 2]);
    expect(top).toBeLessThan(0.05);
    expect(middle).toBeCloseTo(0.5, 1);
    expect(bottom).toBeGreaterThan(0.95);

    // Across each line: black at the top of every line, the second color at its bottom, high or low on the canvas.
    await page.getByLabel('Gradient per line').check();
    const lineTop = 20 * Math.floor(height / 40);
    const [firstTop, firstBottom, midTop, midBottom, lastTop] = await towardSecond([0, 19, lineTop, lineTop + 19, 20 * Math.floor((height - 20) / 20)]);
    expect(firstTop).toBeLessThan(0.1);
    expect(firstBottom).toBeGreaterThan(0.9);
    expect(midTop).toBeLessThan(0.1);
    expect(midBottom).toBeGreaterThan(0.9);
    expect(lastTop).toBeLessThan(0.1);
  });
});

