import { expect, test, type Page } from '@playwright/test';

import { canvasPointsToPage, openFreshEditor, openToolbarPopover, readStageDebug } from './support/editor';

// The checkerboard behind a transparent canvas: white at alpha 0.025 on every
// other 20 px cell, the top-left cell lit, partial cells cut at the right and
// bottom edges. It is editor chrome, not content, so Export leaves it out and
// these tests read it from the screen.

const CELL_SIZE = 20;
const CELL_ALPHA = 0.025;
/** CANVAS_SURFACE_FILL, #0b1220, which a transparent canvas shows. */
const SURFACE = [0x0b, 0x12, 0x20];
const LIT = SURFACE.map((channel) => channel + CELL_ALPHA * (255 - channel));
/**
 * Pixels this close to a cell boundary are left out: they are antialiased
 * between a lit and an unlit cell. Small enough to see an edge blurred by
 * magnifying a texture (at 1600% a 20 px cell is 320 screen px).
 */
const EDGE_INSET = 2;

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface PixelRegion extends Rect {
  /** The colour every pixel in the region should have. */
  expected: number[];
  label: string;
}

async function openCanvasSizeMenu(page: Page) {
  await openToolbarPopover(page, 'Canvas');
  await page.getByRole('group', { name: 'Canvas actions' }).getByRole('button', { name: 'Size', exact: true }).hover();
  await expect(page.getByLabel('Canvas width')).toBeVisible();
}

async function setCanvasSize(page: Page, width: number, height: number) {
  await openCanvasSizeMenu(page);
  await page.getByLabel('Canvas width').fill(String(width));
  await page.getByLabel('Canvas height').fill(String(height));
  await expect(page.getByTestId('canvas-size')).toHaveText(`${width} x ${height}`);
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Canvas width')).toBeHidden();
}

async function fitCanvas(page: Page) {
  await page.getByRole('button', { name: 'Fit canvas to viewport' }).click();
}

async function typeZoom(page: Page, percent: number) {
  await page.getByTestId('viewport-zoom').click();
  await page.getByTestId('viewport-zoom-input').fill(String(percent));
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('viewport-zoom')).toHaveText(`Zoom: ${percent}%`);
}

/** The canvas's rectangle on the page, in CSS px. */
async function canvasScreenRect(page: Page, width: number, height: number): Promise<Rect> {
  const [topLeft, bottomRight] = await canvasPointsToPage(page, [
    { x: 0, y: 0 },
    { x: width, y: height },
  ]);
  return {
    left: topLeft.x,
    top: topLeft.y,
    right: bottomRight.x,
    bottom: bottomRight.y,
  };
}

function intersect(a: Rect, b: Rect): Rect | null {
  const rect = {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
  return rect.right > rect.left && rect.bottom > rect.top ? rect : null;
}

/**
 * The regions of the screen inside `clear` that the checkerboard decides, each
 * with the colour it must have: the inside of every cell, lit or not, and a
 * band just right of and below the canvas, where nothing of it may show.
 */
async function checkerboardRegions(page: Page, width: number, height: number, clear: Rect) {
  const { zoom } = (await readStageDebug(page)).viewport;
  const canvas = await canvasScreenRect(page, width, height);
  const regions: PixelRegion[] = [];
  const columns = Math.ceil(width / CELL_SIZE);
  const rows = Math.ceil(height / CELL_SIZE);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const cell = {
        left: canvas.left + column * CELL_SIZE * zoom + EDGE_INSET,
        top: canvas.top + row * CELL_SIZE * zoom + EDGE_INSET,
        right: canvas.left + Math.min((column + 1) * CELL_SIZE, width) * zoom - EDGE_INSET,
        bottom: canvas.top + Math.min((row + 1) * CELL_SIZE, height) * zoom - EDGE_INSET,
      };
      const visible = intersect(cell, clear);
      if (!visible) continue;
      regions.push({
        ...visible,
        expected: (row + column) % 2 === 0 ? LIT : SURFACE,
        label: `cell ${row},${column}`,
      });
    }
  }
  return { canvas, regions };
}

/**
 * Takes a screenshot of `clip` and returns, for each region, the largest
 * difference of any of its pixels from the region's expected colour.
 */
async function regionDeviations(page: Page, clip: Rect, regions: PixelRegion[]) {
  const screenshot = await page.screenshot({
    clip: {
      x: clip.left,
      y: clip.top,
      width: clip.right - clip.left,
      height: clip.bottom - clip.top,
    },
    scale: 'css',
  });
  return page.evaluate(
    async ({ base64, origin, regions }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2d context');
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      return regions.map((region) => {
        // Whole pixels inside the region.
        const x0 = Math.ceil(region.left - origin.x);
        const y0 = Math.ceil(region.top - origin.y);
        const x1 = Math.min(canvas.width, Math.floor(region.right - origin.x));
        const y1 = Math.min(canvas.height, Math.floor(region.bottom - origin.y));
        let worst = 0;
        let pixels = 0;
        let worstPixel: number[] = [];
        for (let y = Math.max(0, y0); y < y1; y += 1) {
          for (let x = Math.max(0, x0); x < x1; x += 1) {
            const index = (y * canvas.width + x) * 4;
            const pixel = [data[index], data[index + 1], data[index + 2]];
            const deviation = Math.max(...pixel.map((channel, i) => Math.abs(channel - region.expected[i])));
            pixels += 1;
            if (deviation > worst) {
              worst = deviation;
              worstPixel = pixel;
            }
          }
        }
        return { label: region.label, pixels, worst, worstPixel };
      });
    },
    {
      base64: screenshot.toString('base64'),
      origin: { x: clip.left, y: clip.top },
      regions,
    },
  );
}

/**
 * Across `band`, a strip just outside the canvas, nothing steps at the cell
 * boundaries: the brightness a few pixels before each boundary (in `axis`)
 * matches the brightness a few pixels after it. A checkerboard that spilled
 * past the canvas would step by some 6 levels there; the page's background is
 * a smooth gradient, so it is not uniform, but changes far less than that over
 * a few pixels.
 */
async function expectNoCellEdges(page: Page, band: Rect, axis: 'x' | 'y', boundaries: number[]) {
  const screenshot = await page.screenshot({
    clip: {
      x: band.left,
      y: band.top,
      width: band.right - band.left,
      height: band.bottom - band.top,
    },
    scale: 'css',
  });
  const steps = await page.evaluate(
    async ({ base64, axis, boundaries }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2d context');
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      const length = axis === 'y' ? canvas.height : canvas.width;
      const across = axis === 'y' ? canvas.width : canvas.height;
      /** Mean of each channel over the line of pixels at `at` along `axis`. */
      const line = (at: number) => {
        const sum = [0, 0, 0];
        for (let i = 0; i < across; i += 1) {
          const index = (axis === 'y' ? at * canvas.width + i : i * canvas.width + at) * 4;
          for (let channel = 0; channel < 3; channel += 1) sum[channel] += data[index + channel];
        }
        return sum.map((value) => value / across);
      };
      return boundaries
        .map((boundary) => ({
          before: Math.floor(boundary) - 3,
          after: Math.ceil(boundary) + 3,
          boundary,
        }))
        .filter(({ before, after }) => before >= 0 && after < length)
        .map(({ before, after, boundary }) => {
          const [a, b] = [line(before), line(after)];
          return {
            boundary,
            step: Math.max(...a.map((value, channel) => Math.abs(value - b[channel]))),
          };
        });
    },
    {
      base64: screenshot.toString('base64'),
      axis,
      boundaries: boundaries.map((boundary) => boundary - (axis === 'y' ? band.top : band.left)),
    },
  );
  expect(steps.length).toBeGreaterThan(2);
  expect(steps.filter(({ step }) => step > 2.5)).toEqual([]);
}

test.describe('canvas checkerboard', () => {
  test('VP-19 a transparent canvas shows a 20 px checkerboard from its top-left corner, cut at its right and bottom edges, at every zoom', async ({
    page,
  }) => {
    await openFreshEditor(page);
    // 250 = 12 cells + 10 px, 135 = 6 cells + 15 px: partial cells at both edges.
    const width = 250;
    const height = 135;
    await setCanvasSize(page, width, height);
    await fitCanvas(page);

    // At the fitted zoom the canvas sits in the room clear of the toolbar, the
    // tool palette, the properties panel and the HUD. Only that room is read
    // at the other zooms too.
    const fitted = await canvasScreenRect(page, width, height);
    expect(fitted.right - fitted.left).toBeGreaterThan(width * 2);
    const clear = {
      left: Math.ceil(fitted.left),
      top: Math.ceil(fitted.top),
      right: Math.floor(fitted.right),
      bottom: Math.floor(fitted.bottom),
    };

    // Nothing of the checkerboard past the canvas's right and bottom edges
    // (clear of the canvas border's glow).
    const { zoom } = (await readStageDebug(page)).viewport;
    const rowBoundaries = Array.from(
      { length: Math.ceil(height / CELL_SIZE) },
      (_, row) => fitted.top + row * CELL_SIZE * zoom,
    );
    const columnBoundaries = Array.from(
      { length: Math.ceil(width / CELL_SIZE) },
      (_, column) => fitted.left + column * CELL_SIZE * zoom,
    );
    await expectNoCellEdges(
      page,
      {
        left: Math.ceil(fitted.right) + 6,
        top: clear.top,
        right: Math.ceil(fitted.right) + 16,
        bottom: clear.bottom,
      },
      'y',
      rowBoundaries,
    );
    await expectNoCellEdges(
      page,
      {
        left: clear.left,
        top: Math.ceil(fitted.bottom) + 6,
        right: clear.right,
        bottom: Math.ceil(fitted.bottom) + 16,
      },
      'x',
      columnBoundaries,
    );

    for (const zoomPercent of [null, 100, 1600] as const) {
      if (zoomPercent !== null) await typeZoom(page, zoomPercent);
      const { regions } = await checkerboardRegions(page, width, height, clear);
      const results = await regionDeviations(page, clear, regions);
      const at = zoomPercent === null ? 'fitted zoom' : `${zoomPercent}%`;
      expect(results.length, `cells read at ${at}`).toBeGreaterThan(0);
      if (zoomPercent !== 1600) {
        // Every cell, the partial ones at the right and bottom included.
        expect(results.length, `cells read at ${at}`).toBe(13 * 7);
      }
      const wrong = results.filter((result) => result.pixels === 0 || result.worst > 1.5);
      expect(wrong, `cells drawn wrongly at ${at}`).toEqual([]);
    }
  });

  // Drawing the checkerboard must cost the same at every canvas size: drawn a
  // rectangle per cell, a size change at 16384 x 16384 blocked the page for a
  // third of a second, and for seconds past that.
  test('VP-19a changing the size of a 16384 x 16384 canvas is as quick as of a 1024 x 1024 one', async ({ page }) => {
    await openFreshEditor(page);

    /** Median time, in ms, from a change of Canvas height to the second frame after it. */
    async function timeHeightChanges(base: number) {
      const times = await page.evaluate(async (base) => {
        const input = document.querySelector<HTMLInputElement>('input[aria-label="Canvas height"]');
        if (!input) throw new Error('no Canvas height box');
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (!setValue) throw new Error('no value setter');
        const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const times: number[] = [];
        for (let i = 0; i < 7; i += 1) {
          await frame();
          const start = performance.now();
          setValue.call(input, String(i % 2 === 0 ? base - 1 : base));
          input.dispatchEvent(new Event('input', { bubbles: true }));
          await frame();
          await frame();
          times.push(performance.now() - start);
        }
        return times;
      }, base);
      return times.sort((a, b) => a - b)[Math.floor(times.length / 2)];
    }

    await setCanvasSize(page, 1024, 1024);
    await openCanvasSizeMenu(page);
    const small = await timeHeightChanges(1024);

    await page.getByLabel('Canvas width').fill('16384');
    await page.getByLabel('Canvas height').fill('16384');
    await expect(page.getByTestId('canvas-size')).toHaveText('16384 x 16384');
    const large = await timeHeightChanges(16384);

    // Two frames are some 33 ms, and a change takes about that at either size
    // now. Drawing a rectangle per cell made a change at 16384 x 16384 take
    // some 170 ms more than one at 1024 x 1024. Allow three frames of jitter
    // on a busy machine.
    expect(
      large - small,
      `ms more per change at 16384 x 16384 than at 1024 x 1024 (${small.toFixed(1)} ms)`,
    ).toBeLessThan(50);
  });
});
