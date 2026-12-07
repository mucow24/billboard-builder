import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { clickEmptyCanvas, clickItem, doubleClickItem } from './support/canvas';
import { stageAtRest, stageFrames } from './support/drawnCanvas';
import { uploadProject } from './support/files';
import {
  createGroupedProjectDocument,
  createGroupNodeFixture,
  createImageFixture,
  createLineFixture,
  createPolygonFixture,
  createProjectDocument,
  createRectangleFixture,
  createTextFixture,
} from './support/fixtures';
import { canvasPointsToPage, readState } from './support/harness';
import { addGenerator, clickLayerRow, openLayersTab, openPropertiesTab } from './support/panels';
import { openFreshEditor, waitForBundledFonts } from './support/startup';

// The stage draws a frame only when what it shows has changed (`drawOnChange`;
// docs/rendering.md, "Frames"). Pixi records most changes itself. It does not
// record one list of filters given in place of another, a filter's settings
// changed in place, a texture's pixels drawn again in place, or its canvas
// emptied by a new size or a lost WebGL context: for those the stage asks for
// a frame (`requestFrame`). Each test below makes one such change as a user
// does, with nothing else changing on the stage, and looks at the screen as
// composited. Without its request the screen keeps the old picture.
//
// "Nothing else changing" rules out a change to the selected item: the outline
// of the selection is drawn again with every change to its item, which Pixi
// records, and that frame shows the rest. So a test sets a value in the
// inspector, deselects, and looks at what undoing it does. It rules out a
// shape too, which is drawn again with every change to it: the blur and the
// tint are an image's.
//
// The veil over what lies outside the canvas fades by a filter's setting too:
// its test is in editor.toolbar.spec.ts (the export-bounds cue).

interface CanvasRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The screen over a rectangle of the canvas, one pixel for each CSS pixel. */
async function screenOver(page: Page, rect: CanvasRect): Promise<Buffer> {
  const [from, to] = await canvasPointsToPage(page, [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
  ]);
  return page.screenshot({ clip: { x: from.x, y: from.y, width: to.x - from.x, height: to.y - from.y }, scale: 'css' });
}

/**
 * How many pixels differ between two screenshots of one size by more than a
 * tenth of the range in a channel: a change, not the few levels by which a GPU
 * may draw the same scene differently.
 */
function changedPixels(page: Page, one: Buffer, other: Buffer): Promise<number> {
  return page.evaluate(
    async (images) => {
      const [first, second] = await Promise.all(
        images.map((png) => window.__bbDecodeImage!(`data:image/png;base64,${png}`, { willReadFrequently: true })),
      );
      const { width, height } = first.canvas;
      const a = first.getImageData(0, 0, width, height).data;
      const b = second.getImageData(0, 0, width, height).data;
      let count = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (Math.abs(a[i] - b[i]) > 25 || Math.abs(a[i + 1] - b[i + 1]) > 25 || Math.abs(a[i + 2] - b[i + 2]) > 25) count += 1;
      }
      return count;
    },
    [one.toString('base64'), other.toString('base64')],
  );
}

/** How many pixels of a screenshot are the blue of `blueSquare`. */
function bluePixels(page: Page, shot: Buffer): Promise<number> {
  return page.evaluate(async (png) => {
    const context = await window.__bbDecodeImage!(`data:image/png;base64,${png}`, { willReadFrequently: true });
    const { data } = context.getImageData(0, 0, context.canvas.width, context.canvas.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 25 && data[i + 1] < 25 && data[i + 2] > 230) count += 1;
    }
    return count;
  }, shot.toString('base64'));
}

/** Makes `change` with the stage at rest, and waits for the screen over `rect` to show it in more than `pixels` pixels. */
async function expectScreenToShow(page: Page, rect: CanvasRect, pixels: number, change: () => Promise<void>) {
  expect((await stageAtRest(page))?.atRest, 'the stage comes to rest before the change').toBe(true);
  const before = await screenOver(page, rect);
  await change();
  await expect
    .poll(async () => changedPixels(page, before, await screenOver(page, rect)), {
      message: 'pixels of the screen that show the change',
    })
    .toBeGreaterThan(pixels);
}

/** Gives the selected item's number box `name` the value `value`, then deselects: undoing changes that item and nothing else. */
async function setThenDeselect(page: Page, name: string, value: string) {
  const box = page.getByRole('spinbutton', { name });
  await box.fill(value);
  await box.blur();
  await expect(box).toHaveValue(value);
  await clickEmptyCanvas(page, { x: -60, y: -60 });
  await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual([]);
}

const undo = (page: Page) => () => page.keyboard.press('Control+z');

/** Waits for `count` animation frames of the page. */
function animationFrames(page: Page, count: number): Promise<void> {
  return page.evaluate(
    (frames) =>
      new Promise<void>((resolve) => {
        let left = frames;
        const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      }),
    count,
  );
}

/** A plain white image, 400 by 300 at 300, 300, with the adjustments given. */
function plainImage(adjustments: Record<string, unknown>, more: Record<string, unknown> = {}) {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">' +
    '<rect width="400" height="300" fill="#ffffff"/></svg>';
  return createImageFixture({
    id: 'plain-image',
    name: 'Plain image',
    x: 300,
    y: 300,
    width: 400,
    height: 300,
    src: `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`,
    originalWidth: 400,
    originalHeight: 300,
    crop: { x: 0, y: 0, width: 400, height: 300 },
    adjustments,
    ...more,
  });
}

const RED_TINT = { brightness: 100, contrast: 50, tintColor: '#ff0000', tintStrength: 100 };

/** A blue square in the middle of the canvas, and the part of the canvas well inside it. */
const blueSquare = createRectangleFixture({ id: 'blue-square', x: 312, y: 312, width: 400, height: 400, fill: '#0000ff' });
const INSIDE_BLUE_SQUARE = { x: 332, y: 332, width: 360, height: 360 };
/** Most of the pixels of the screen over `INSIDE_BLUE_SQUARE`, which is about 100 px a side at the zoom the editor opens at. */
const MOST_OF_THE_SQUARE = 5000;

test.describe('the stage draws a frame only when what it shows changed', () => {
  test('draws no frame while nothing on the stage changes', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({
          id: 'resting-rect',
          width: 300,
          height: 200,
          blurRadius: 4,
          shadow: { color: '#000000', blur: 8, offsetX: 12, offsetY: 12, opacity: 0.6 },
        }),
        // Below 100% an outlined text is shown as one picture of its layers.
        createTextFixture({ id: 'resting-text', y: 500, width: 600, height: 160, fontSize: 120, stroke: '#ff000080', strokeWidth: 12 }),
        plainImage(RED_TINT),
      ]),
      'resting.json',
    );
    // The fonts that load in the background draw text again as they arrive.
    await waitForBundledFonts(page);
    await clickItem(page, 'resting-rect');

    const rest = await stageAtRest(page);
    expect(rest?.atRest, 'the stage comes to rest').toBe(true);
    // A second of animation frames.
    await animationFrames(page, 60);
    expect(await stageFrames(page)).toEqual({ drawn: rest?.drawn, due: false });
  });

  // The editor is rendered again around the canvas by much that changes
  // nothing on it: a panel opened, a font that arrived, a save that ended.
  // The scene is rendered again with it, and what it draws anew then, though
  // nothing about it changed, costs a frame each time.
  test('draws no frame when the editor is rendered again around a canvas that stays as it is', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([
        createRectangleFixture({ id: 'still-rect', x: 200, y: 200, width: 300, height: 200 }),
        createLineFixture({ id: 'still-line', startX: 700, startY: 200, endX: 1100, endY: 400 }),
        createPolygonFixture({ id: 'still-polygon', x: 1300, y: 200 }),
        createGroupNodeFixture(
          [
            createRectangleFixture({ id: 'still-group-one', x: 200, y: 700, width: 200, height: 150 }),
            createRectangleFixture({ id: 'still-group-two', x: 500, y: 800, width: 200, height: 150 }),
          ],
          { id: 'still-group', name: 'Still group' },
        ),
        createImageFixture({ id: 'still-image', x: 1100, y: 900 }),
      ]),
      'still.json',
    );
    await openPropertiesTab(page);
    const layers = page.getByRole('tab', { name: /^Layers/ });
    const properties = page.getByRole('tab', { name: 'Properties' });

    /** With the stage as `stage` says, opens Layers, then Properties again: neither draws a frame. */
    const expectNoFrame = async (stage: string) => {
      for (const tab of [layers, properties]) {
        // The pointer first: where it leaves the canvas, a hover outline goes.
        await tab.hover();
        const rest = await stageAtRest(page);
        expect(rest?.atRest, `the stage comes to rest, ${stage}`).toBe(true);
        await tab.click();
        await expect(tab).toHaveAttribute('aria-selected', 'true');
        await animationFrames(page, 10);
        expect(await stageFrames(page), `frames drawn for opening a tab, ${stage}`).toEqual({ drawn: rest?.drawn, due: false });
      }
    };

    await expectNoFrame('with nothing selected');
    await clickItem(page, 'still-rect');
    await expectNoFrame('with a rectangle selected');
    await clickItem(page, 'still-line', { shiftKey: true });
    await expectNoFrame('with a rectangle and a line selected');
    await clickItem(page, 'still-polygon');
    await expectNoFrame('with a polygon selected');
    await clickItem(page, 'still-group-one');
    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['still-group']);
    await expectNoFrame('with a group selected');
    await doubleClickItem(page, 'still-image');
    await expect.poll(async () => (await readState(page)).cropSession ?? null).not.toBeNull();
    await expectNoFrame('with an image in crop mode');
    expect((await readState(page)).cropSession ?? null, 'crop mode is still on').not.toBeNull();
  });

  test('shows a blur given another radius', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([plainImage(RED_TINT, { blurRadius: 4 })]), 'blur.json');
    await clickItem(page, 'plain-image');
    await openPropertiesTab(page);
    await page.getByRole('button', { name: 'Blur' }).click();
    await expect(page.getByRole('spinbutton', { name: 'Radius' })).toHaveValue('4');
    await setThenDeselect(page, 'Radius', '60');

    // From a blur that reaches far past the image back to its sharp edge.
    await expectScreenToShow(page, { x: 200, y: 200, width: 600, height: 500 }, 300, undo(page));
  });

  test("shows an image's tint given another strength", async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([plainImage(RED_TINT)]), 'tint.json');
    await clickItem(page, 'plain-image');
    await openPropertiesTab(page);
    await expect(page.getByRole('spinbutton', { name: 'Tint strength value' })).toHaveValue('100');
    await setThenDeselect(page, 'Tint strength value', '20');

    // From a pale red back to red, all over the image.
    await expectScreenToShow(page, { x: 320, y: 320, width: 360, height: 260 }, 2000, undo(page));
  });

  test("shows a generator's pattern drawn again with another setting", async ({ page }) => {
    await openFreshEditor(page);
    await addGenerator(page, 'Scanlines');
    await openLayersTab(page);
    await clickLayerRow(page, 'Scanlines');
    await openPropertiesTab(page);
    await setThenDeselect(page, 'Spacing value', '40');

    await expectScreenToShow(page, { x: 200, y: 200, width: 600, height: 600 }, 2000, undo(page));
  });

  test('draws the canvas again when the window is given another size', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([blueSquare]), 'window-size.json');
    expect((await stageAtRest(page))?.atRest, 'the stage comes to rest').toBe(true);

    // The canvas element is emptied when it is given another size, and the
    // view of the document stays where it was: nothing on the stage moves.
    await page.setViewportSize({ width: 1100, height: 650 });
    await expect.poll(async () => bluePixels(page, await screenOver(page, INSIDE_BLUE_SQUARE))).toBeGreaterThan(MOST_OF_THE_SQUARE);
  });

  test('draws the canvas again when its WebGL context comes back', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([blueSquare]), 'context.json');
    expect((await stageAtRest(page))?.atRest, 'the stage comes to rest').toBe(true);

    await loseAndRestoreContext(page);
    await expect.poll(async () => bluePixels(page, await screenOver(page, INSIDE_BLUE_SQUARE))).toBeGreaterThan(MOST_OF_THE_SQUARE);
  });

  // B92: Pixi's text gives its canvas back to Pixi's pool once the texture is
  // on the GPU, so a context that comes back found nothing to upload it from,
  // and every text was gone until it was edited.
  test('VP-27 draws text again when its WebGL context comes back, after a zoom too', async ({ page }) => {
    const text = (id: string, y: number, extra: Record<string, unknown> = {}) =>
      createTextFixture({ id, text: 'MMMMMM', x: 112, y, width: 800, height: 200, fontFamily: 'Barlow', fontSize: 180, fill: '#0000ff', ...extra });
    const plainArea = { x: 132, y: 140, width: 500, height: 120 };
    const outlinedArea = { x: 132, y: 540, width: 500, height: 120 };
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        text('plain-text', 100),
        // Below 100% an outlined text is shown as one picture of its layers (B26).
        text('outlined-text', 500, { stroke: '#0000ffff', strokeWidth: 4 }),
      ]),
      'context-text.json',
    );
    await waitForBundledFonts(page);
    expect((await stageAtRest(page))?.atRest, 'the stage comes to rest').toBe(true);
    const drawn = async () => [
      await bluePixels(page, await screenOver(page, plainArea)),
      await bluePixels(page, await screenOver(page, outlinedArea)),
    ];
    const [plain, outlined] = await drawn();
    expect(plain, 'the plain text is drawn').toBeGreaterThan(1000);
    expect(outlined, 'the outlined text is drawn').toBeGreaterThan(1000);

    await loseAndRestoreContext(page);
    await expect.poll(async () => (await drawn()).map((count, index) => count > [plain, outlined][index] * 0.9)).toEqual([true, true]);

    // Zoomed in and out again, the text is drawn anew for each zoom, and its
    // old pictures freed (B91): it comes back all the same.
    await page.getByRole('button', { name: 'Set zoom to 100%' }).click();
    await expect.poll(async () => (await readState(page)).viewport.rasterZoom).toBe(1);
    await page.getByRole('button', { name: 'Fit canvas to viewport' }).click();
    await expect.poll(async () => {
      const { viewport } = await readState(page);
      return viewport.rasterZoom === viewport.zoom && viewport.zoom < 1;
    }).toBe(true);
    expect((await stageAtRest(page))?.atRest, 'the stage comes to rest').toBe(true);
    await loseAndRestoreContext(page);
    await expect.poll(async () => (await drawn()).map((count, index) => count > [plain, outlined][index] * 0.9)).toEqual([true, true]);
  });
});

/** The browser takes the stage's WebGL context away, as when its GPU process dies, and gives it back: the canvas is empty until it is drawn again. */
async function loseAndRestoreContext(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas.editor-stage');
    const gl = canvas?.getContext('webgl2') ?? canvas?.getContext('webgl');
    const context = gl?.getExtension('WEBGL_lose_context');
    if (!canvas || !context) throw new Error("The stage's WebGL context cannot be taken away here.");
    const next = (type: string) =>
      new Promise<void>((resolve) => canvas.addEventListener(type, () => setTimeout(resolve, 0), { once: true }));
    const lost = next('webglcontextlost');
    context.loseContext();
    await lost;
    const restored = next('webglcontextrestored');
    context.restoreContext();
    await restored;
  });
}
