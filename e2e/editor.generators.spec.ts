import { expect, test } from './support/test';

import { openFreshEditor, waitForEditor } from './support/startup';
import { addGenerator, clickLayerRow, openLayersTab, openPropertiesTab } from './support/panels';
import { exportPngPixels, saveAndReadProject } from './support/files';
import { readPersistedCanvasDocument } from './support/persistence';

test.describe('generator layers', () => {
  test('adds a Diagonal Bands generator from the toolbar and shows its properties', async ({ page }) => {
    await openFreshEditor(page);

    await addGenerator(page,'Diagonal Bands');

    await openLayersTab(page);
    await expect(page.getByRole('button', { name: 'Diagonal Bands', exact: true })).toBeVisible();

    await clickLayerRow(page, 'Diagonal Bands');
    await openPropertiesTab(page);
    await expect(page.getByTestId('properties-tab-body')).toBeVisible();
    await expect(page.getByText('Band Color A')).toBeVisible();
    await expect(page.getByText('Band Count')).toBeVisible();
    await expect(page.getByText('Band Angle')).toBeVisible();
  });

  test('text input accepts values beyond slider range but clamps to correctness bounds', async ({ page }) => {
    await openFreshEditor(page);

    // Scanlines is cheap to render — height=1 and spacing=0 fills every row
    await addGenerator(page,'Scanlines');
    await openLayersTab(page);
    await clickLayerRow(page, 'Scanlines');
    await openPropertiesTab(page);

    await expect(page.getByText('Scanline Color')).toBeVisible();
    // Line opacity is a setting of its own, starting fully opaque.
    await expect(page.getByLabel('Line opacity value')).toHaveValue('1');
    await expect(page.getByText('Height:')).toBeVisible();

    const spacingInput = page.getByLabel('Spacing value');
    await expect(spacingInput).toBeVisible();

    // Type 0 — below slider min (1) but accepted (textMin is 0)
    await spacingInput.fill('0');
    await spacingInput.blur();
    await expect(spacingInput).toHaveValue('0');

    // Type -1 — below textMin (0), clamped
    await spacingInput.fill('-1');
    await spacingInput.blur();
    await expect(spacingInput).toHaveValue('0');

    // Type 100 — beyond slider max (20) but accepted (textMax is Infinity)
    await spacingInput.fill('100');
    await spacingInput.blur();
    await expect(spacingInput).toHaveValue('100');
  });

  test('text input takes values past the slider range where nothing but the slider limits them', async ({ page }) => {
    await openFreshEditor(page);

    await addGenerator(page, 'Burst Rays');
    await openLayersTab(page);
    await clickLayerRow(page, 'Burst Rays');
    await openPropertiesTab(page);

    // The sliders stop at 48 rays and three quarters of the canvas.
    for (const [label, typed] of [
      ['Ray Count value', '100'],
      ['Offset X value', '5000'],
      ['Offset Y value', '-5000'],
    ]) {
      const input = page.getByLabel(label);
      await input.fill(typed);
      await input.blur();
      await expect(input).toHaveValue(typed);
    }

    // A ray count still cannot go below 1.
    const rays = page.getByLabel('Ray Count value');
    await rays.fill('0');
    await rays.blur();
    await expect(rays).toHaveValue('1');
  });

  test('PI-18 a decimal typed into a whole-number setting is stored as the whole number shown, and the canvas survives a reload', async ({ page }) => {
    await openFreshEditor(page);

    await addGenerator(page, 'Diagonal Bands');
    await openLayersTab(page);
    await clickLayerRow(page, 'Diagonal Bands');
    await openPropertiesTab(page);
    const bandCount = page.getByLabel('Band Count value');
    await bandCount.fill('5.5');
    await bandCount.press('Enter');
    await expect(bandCount).toHaveValue('6');

    // Scanline height and spacing are whole pixels.
    await addGenerator(page, 'Scanlines');
    await openLayersTab(page);
    await clickLayerRow(page, 'Scanlines');
    await openPropertiesTab(page);
    for (const [label, typed, shown] of [
      ['Height value', '2.5', '3'],
      ['Spacing value', '3.4', '3'],
    ]) {
      const input = page.getByLabel(label);
      await input.fill(typed);
      await input.blur();
      await expect(input).toHaveValue(shown);
    }

    // The autosaved canvas holds what the boxes show.
    const savedGeneratorParams = async () => {
      const saved = await readPersistedCanvasDocument(page);
      const nodes = (saved?.nodes ?? []) as Array<{ generatorParams?: Record<string, unknown> }>;
      return nodes.map((node) => node.generatorParams);
    };
    await expect
      .poll(savedGeneratorParams, { message: 'waiting for the typed settings to be autosaved' })
      .toEqual([
        expect.objectContaining({ generatorType: 'bands', stripeCount: 6 }),
        expect.objectContaining({ generatorType: 'scanlines', scanlineHeight: 3, scanlineSpacing: 3 }),
      ]);

    await page.reload();
    await waitForEditor(page);
    await openLayersTab(page);
    await expect(page.getByRole('button', { name: 'Scanlines', exact: true })).toBeVisible();
    await clickLayerRow(page, 'Diagonal Bands');
    await openPropertiesTab(page);
    await expect(page.getByLabel('Band Count value')).toHaveValue('6');
  });

  test('shapes generator shows toggle buttons for shape types', async ({ page }) => {
    await openFreshEditor(page);

    await addGenerator(page,'Shapes');
    await openLayersTab(page);
    await clickLayerRow(page, 'Shapes');
    await openPropertiesTab(page);

    // All 5 shape toggles should be visible and pressed
    for (const name of ['Rect', 'Diamond', 'Tri', 'Circle', 'Bar']) {
      const btn = page.getByRole('button', { name, exact: true });
      await expect(btn).toBeVisible();
      await expect(btn).toHaveAttribute('aria-pressed', 'true');
    }

    // Toggle Circle off
    await page.getByRole('button', { name: 'Circle', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Circle', exact: true })).toHaveAttribute('aria-pressed', 'false');

    // Toggle Circle back on
    await page.getByRole('button', { name: 'Circle', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Circle', exact: true })).toHaveAttribute('aria-pressed', 'true');
  });

  test('a shape type toggled off is saved off, and the others stay on', async ({ page }) => {
    await openFreshEditor(page);
    await addGenerator(page, 'Shapes');
    await openLayersTab(page);
    await clickLayerRow(page, 'Shapes');
    await openPropertiesTab(page);

    await page.getByRole('button', { name: 'Circle', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Circle', exact: true })).toHaveAttribute('aria-pressed', 'false');

    const [shapes] = (await saveAndReadProject(page)).nodes as Array<{ generatorParams?: Record<string, unknown> }>;
    expect(shapes.generatorParams?.shapeTypes).toEqual({
      rect: true,
      diamond: true,
      triangle: true,
      circle: false,
      bar: true,
    });
  });

  test('Diagonal Bands draws its bands in the export, from Band Color A to Band Color B', async ({ page }) => {
    await openFreshEditor(page);
    await addGenerator(page, 'Diagonal Bands');

    // A row across the middle of the canvas. The bands blend from #8d1fff
    // (purple: red and blue well above green) to #30f2ff (cyan: green and
    // blue well above red), so both kinds of pixel lie along it.
    const { width, height } = (await saveAndReadProject(page)).canvas as { width: number; height: number };
    const row = Array.from({ length: 128 }, (_, index) => ({
      x: Math.floor(((index + 0.5) * width) / 128),
      y: Math.floor(height / 2),
    }));
    const pixels = await exportPngPixels(page, row);
    const purple = pixels.filter((p) => p.a === 255 && p.r > p.g + 60 && p.b > p.g + 60);
    const cyan = pixels.filter((p) => p.a === 255 && p.g > p.r + 60 && p.b > p.r + 60);
    expect(purple.length, 'pixels near Band Color A').toBeGreaterThan(0);
    expect(cyan.length, 'pixels near Band Color B').toBeGreaterThan(0);
  });

  // A new Perspective Grid had its near edge on the horizon (Near Point 0),
  // so every row fell on one line. It starts at the bottom of the canvas now
  // (Near Point is called Front height since).
  test('PI-30 a new Perspective Grid draws a grid, its rows apart, not one line (B85)', async ({ page }) => {
    await openFreshEditor(page);
    await addGenerator(page, 'Perspective Grid');
    await openLayersTab(page);
    await clickLayerRow(page, 'Perspective Grid');
    await openPropertiesTab(page);
    await expect(page.getByLabel('Front height value')).toHaveValue('-1');

    // A column a little right of the centre, from top to bottom: each row of
    // the grid crosses it, so its grid-coloured pixels (#30f2ff) come in runs.
    const { width, height } = (await saveAndReadProject(page)).canvas as { width: number; height: number };
    const column = Array.from({ length: height / 2 }, (_, index) => ({ x: Math.floor(width / 2) + 20, y: index * 2 }));
    const pixels = await exportPngPixels(page, column);
    const grid = pixels.map((p) => p.a > 128 && p.g > p.r + 60 && p.b > p.r + 60);
    const runs = grid.filter((on, index) => on && !grid[index - 1]).length;
    expect(runs, 'rows of the grid the column crosses').toBeGreaterThanOrEqual(8);
  });

  test('generator layer row shows G icon with primary and secondary colors', async ({ page }) => {
    await openFreshEditor(page);

    await addGenerator(page,'Diagonal Bands');
    await openLayersTab(page);

    const icon = page.locator('.layer-row-generator-icon').first();
    await expect(icon).toBeVisible();
    await expect(icon).toHaveText('G');

    // Primary color (bandColorA #8d1fff) → rgb(141, 31, 255)
    const textColor = await icon.evaluate((el) => getComputedStyle(el).color);
    expect(textColor).toBe('rgb(141, 31, 255)');

    // Secondary color (bandColorB #30f2ff) as background on parent swatch
    const swatch = page.locator('.layer-row-type-generator').first();
    const bgColor = await swatch.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bgColor).toBe('rgb(48, 242, 255)');
  });

  test('colorless generator shows muted fallback G icon', async ({ page }) => {
    await openFreshEditor(page);

    await addGenerator(page,'Noise');
    await openLayersTab(page);

    const icon = page.locator('.layer-row-generator-icon').first();
    await expect(icon).toBeVisible();
    await expect(icon).toHaveText('G');

    // EA/E2E-11: Noise has no colour setting, so the icon takes the muted
    // fallbacks of getLayerPreviewStyle, not a colour of its own.
    const textColor = await icon.evaluate((el) => getComputedStyle(el).color);
    expect(textColor).toBe('rgba(147, 168, 201, 0.7)');
    const swatch = page.locator('.layer-row-type-generator').first();
    expect(await swatch.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(12, 19, 32, 0.92)');
  });

  test('generator layer icon updates when color parameter changes', async ({ page }) => {
    await openFreshEditor(page);

    await addGenerator(page,'Diagonal Bands');
    await openLayersTab(page);

    const icon = page.locator('.layer-row-generator-icon').first();
    const initialColor = await icon.evaluate((el) => getComputedStyle(el).color);
    expect(initialColor).toBe('rgb(141, 31, 255)');

    // Select and change Band Color A
    await clickLayerRow(page, 'Diagonal Bands');
    await openPropertiesTab(page);

    // Open the Band Color A picker and change the hex value
    await page.getByRole('button', { name: 'Band Color A', exact: true }).click();
    const hexInput = page.getByLabel('Band Color A hex');
    await hexInput.fill('#ff0000');
    await hexInput.press('Enter');

    // Check layer icon updated
    await openLayersTab(page);
    const updatedColor = await icon.evaluate((el) => getComputedStyle(el).color);
    expect(updatedColor).toBe('rgb(255, 0, 0)');
  });
});
