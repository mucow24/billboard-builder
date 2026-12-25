import fs from 'node:fs/promises';

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createImageFixture, createProjectDocument } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { clickToolbarPopoverItem, openPropertiesTab } from './support/panels';
import { captureDownload, saveAndReadProject, uploadProject } from './support/files';
import { canvasPointsToPage } from './support/harness';
import { clickItem } from './support/canvas';

/**
 * An image's Saturation: 0% grey, 100% the image as it is, 200% its colour
 * pushed twice as far from grey. The canvas, Export > PNG and Export > SVG
 * use one matrix, SVG's feColorMatrix "saturate".
 *
 * The image is two flat halves over an opaque black background: an opaque
 * orange-red on the left, a blue at 50% alpha on the right (the half that
 * B106's clamp keeps from drawing too bright at 200%).
 */

const IMAGE = { x: 200, y: 200, width: 400, height: 200 };
const OPAQUE = { x: 300, y: 300 };
const SEE_THROUGH = { x: 500, y: 300 };

function twoHalvesImage() {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">' +
    '<rect width="100" height="100" fill="#c83c28"/>' +
    '<rect x="100" width="100" height="100" fill="#2864c8" fill-opacity="0.5"/></svg>';
  const image = createImageFixture({
    id: 'saturation-image',
    name: 'Saturation Image',
    ...IMAGE,
    originalWidth: 200,
    originalHeight: 100,
    crop: { x: 0, y: 0, width: 200, height: 100 },
    src: `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`,
  });
  // Saved before Saturation existed: the file has no such field.
  const adjustments = { ...(image.adjustments as Record<string, unknown>) };
  delete adjustments.saturation;
  return { ...image, adjustments };
}

type Rgb = [number, number, number];

/** The colour on screen at each canvas point. */
async function stagePixels(page: Page, points: Array<{ x: number; y: number }>): Promise<Rgb[]> {
  const pagePoints = await canvasPointsToPage(page, points);
  const screenshot = await page.screenshot({ scale: 'css' });
  return page.evaluate(
    async ({ base64, samplePoints }) => {
      const context = await window.__bbDecodeImage!(`data:image/png;base64,${base64}`);
      return samplePoints.map(({ x, y }) => {
        const [r, g, b] = context.getImageData(Math.round(x), Math.round(y), 1, 1).data;
        return [r, g, b] as [number, number, number];
      });
    },
    { base64: screenshot.toString('base64'), samplePoints: pagePoints },
  );
}

/** Export > PNG and Export > SVG (drawn by the browser), read at each canvas point. */
async function exportedPixels(page: Page, points: Array<{ x: number; y: number }>) {
  const pngDownload = await captureDownload(page, () => clickToolbarPopoverItem(page, 'Export', 'PNG'));
  const png = await fs.readFile(await pngDownload.path());
  const svgDownload = await captureDownload(page, () => clickToolbarPopoverItem(page, 'Export', 'SVG'));
  const svg = await fs.readFile(await svgDownload.path(), 'utf8');
  return {
    svg,
    ...(await page.evaluate(
      async ({ svgText, pngBase64, samplePoints }) => {
        const fromSvg = await window.__bbDecodeImage!(`data:image/svg+xml;utf8,${encodeURIComponent(svgText)}`);
        const fromPng = await window.__bbDecodeImage!(`data:image/png;base64,${pngBase64}`);
        const read = (context: CanvasRenderingContext2D) =>
          samplePoints.map(({ x, y }) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3) as [number, number, number]);
        return { png: read(fromPng), svgPixels: read(fromSvg) };
      },
      { svgText: svg, pngBase64: png.toString('base64'), samplePoints: points },
    )),
  };
}

/** How far a colour's channels are from each other. */
const spread = ([r, g, b]: Rgb) => Math.max(r, g, b) - Math.min(r, g, b);
const farthest = (a: Rgb, b: Rgb) => Math.max(...a.map((value, channel) => Math.abs(value - b[channel])));

/** Drags the slider's thumb to the place of `target` on its track. */
async function dragSliderThumbToValue(page: Page, slider: Locator, target: number) {
  const box = await slider.boundingBox();
  if (!box) throw new Error('Expected the slider to have a box.');
  const { min, max, value } = await slider.evaluate((element: HTMLInputElement) => ({
    min: Number(element.min),
    max: Number(element.max),
    value: Number(element.value),
  }));
  // The thumb's centre travels the track less one thumb width.
  const thumbWidth = box.height;
  const xOf = (at: number) => box.x + thumbWidth / 2 + ((at - min) / (max - min)) * (box.width - thumbWidth);
  const y = box.y + box.height / 2;
  await page.mouse.move(xOf(value), y);
  await page.mouse.down();
  await page.mouse.move(xOf(target), y, { steps: 8 });
  await page.mouse.up();
}

test.describe('image Saturation', () => {
  test('PI-48 the Saturation slider greys and boosts an image alike on the canvas, in PNG and in SVG, and undoes', async ({
    page,
  }) => {
    await openFreshEditor(page);
    await uploadProject(page, { ...createProjectDocument([twoHalvesImage()]), background: '#000000ff' }, 'saturation.json');
    const [untouched] = await stagePixels(page, [OPAQUE]);

    await clickItem(page, 'saturation-image');
    await openPropertiesTab(page);
    const slider = page.getByRole('slider', { name: 'Saturation' });
    const box = page.getByRole('spinbutton', { name: 'Saturation value' });
    // A file saved before Saturation opens at 100.
    await expect(slider).toHaveValue('100');

    // To 0 from the keyboard on the focused slider: grey.
    await slider.focus();
    await page.keyboard.press('Home');
    await expect(slider).toHaveValue('0');
    await expect.poll(async () => spread((await stagePixels(page, [OPAQUE]))[0])).toBeLessThanOrEqual(2);

    // Undo from the slider puts the colour back.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(slider).toHaveValue('100');
    await expect.poll(async () => farthest((await stagePixels(page, [OPAQUE]))[0], untouched)).toBeLessThanOrEqual(2);

    // To 200 in the box: the colour is pushed further from grey.
    await box.fill('200');
    await box.press('Enter');
    await expect(slider).toHaveValue('200');
    await expect.poll(async () => spread((await stagePixels(page, [OPAQUE]))[0])).toBeGreaterThan(spread(untouched) + 40);

    // The PNG and the SVG agree, the half-transparent half too.
    const boosted = await exportedPixels(page, [OPAQUE, SEE_THROUGH]);
    expect(boosted.svg).toContain('<feColorMatrix');
    for (const [index, name] of ['opaque', 'half transparent'].entries()) {
      expect(
        farthest(boosted.png[index], boosted.svgPixels[index]),
        `${name}: PNG ${boosted.png[index]}, SVG ${boosted.svgPixels[index]}`,
      ).toBeLessThanOrEqual(2);
    }
    // At 200% the matrix takes #c83c28 (200, 60, 40) to (311, 32, -8),
    // clamped to (255, 32, 0).
    expect(farthest(boosted.png[0], [255, 32, 0]), `PNG ${boosted.png[0]}`).toBeLessThanOrEqual(2);

    // A drag of the thumb that ends just past 100 catches at 100, and the
    // image is drawn and exported as it was, with no filter in the SVG.
    await dragSliderThumbToValue(page, slider, 102);
    await expect(slider).toHaveValue('100');
    await expect(box).toHaveValue('100');
    const neutral = await exportedPixels(page, [OPAQUE]);
    expect(neutral.svg).not.toContain('<filter');
    expect(farthest(neutral.png[0], untouched)).toBeLessThanOrEqual(2);

    // The drag was one undo step: back to 200.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(slider).toHaveValue('200');

    // Duplicate keeps it, and it is saved.
    await clickItem(page, 'saturation-image');
    await page.keyboard.press('ControlOrMeta+d');
    const saved = await saveAndReadProject(page);
    const saturations = (saved.nodes as Array<{ adjustments: { saturation: number } }>).map(
      (node) => node.adjustments.saturation,
    );
    expect(saturations).toEqual([200, 200]);
  });
});
