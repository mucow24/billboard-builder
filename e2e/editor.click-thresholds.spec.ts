import { expect, test, type Page } from '@playwright/test';

import {
  canvasPointToPage,
  canvasPointsToPage,
  collectLeafNodes,
  createImageFixture,
  createLineFixture,
  createProjectDocument,
  createRectangleFixture,
  openFreshEditor,
  readRenderSnapshot,
  readStageDebug,
  saveAndReadProject,
  setCanvasTestHooksEnabled,
  uploadProject,
} from './support/editor';

// Every gesture here is real mouse input on the Pixi canvas. The DOM test
// hooks sit above a selected item in ?bb-test mode and would take the presses
// a user's mouse gives the canvas, so they are turned off.

type Point = { x: number; y: number };

async function openWith(page: Page, items: Array<Record<string, unknown>>) {
  await openFreshEditor(page);
  await uploadProject(page, createProjectDocument(items));
  await setCanvasTestHooksEnabled(page, false);
}

/** Wheel-zooms in over `canvasPoint` until the zoom is at least `minZoom`. */
async function zoomInAt(page: Page, canvasPoint: Point, minZoom: number) {
  for (let step = 0; step < 40; step += 1) {
    const zoom = (await readStageDebug(page)).viewport.zoom;
    if (zoom >= minZoom) return zoom;
    const at = await canvasPointToPage(page, canvasPoint);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, -100);
    await expect.poll(async () => (await readStageDebug(page)).viewport.zoom).toBeGreaterThan(zoom);
  }
  throw new Error(`could not zoom in to ${minZoom}`);
}

/** Press and release at one canvas point, the pointer still in between. */
async function stillClick(page: Page, canvasPoint: Point) {
  const at = await canvasPointToPage(page, canvasPoint);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function savedPositions(page: Page) {
  const project = (await saveAndReadProject(page)) as { nodes: Array<Record<string, unknown>> };
  return Object.fromEntries(
    collectLeafNodes(project.nodes).map((node) => [node.id, { x: node.x, y: node.y }]),
  );
}

async function selectedIds(page: Page) {
  return (await readRenderSnapshot(page)).selectedItems.map((item) => item.id);
}

/** Press at `from`, move to `to` in ten steps, release. */
async function realDrag(page: Page, from: Point, to: Point) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i += 1) {
    await page.mouse.move(from.x + ((to.x - from.x) * i) / 10, from.y + ((to.y - from.y) * i) / 10);
  }
  await page.mouse.up();
}

async function realClick(page: Page, at: Point) {
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function liveGeometry(page: Page, id: string) {
  return (await readRenderSnapshot(page)).selectedItems.find((item) => item.id === id)?.geometry;
}

// The editor pairs two presses on one item less than 400 ms apart into a
// double-click. Each test checks its presses really were that close, or it
// would prove nothing.
const DOUBLE_CLICK_MS = 400;

const undoButton = (page: Page) => page.getByRole('button', { name: /^Undo/ });

test.describe('a click without movement moves nothing (#106)', () => {
  // The 1024x1024 canvas has centre lines at 512. The box sits 3 canvas units
  // off them, inside the snap distance (8 screen pixels) at both zooms used
  // here, so a click that ran the drag solver would snap it onto the lines.
  const nearGuides = createRectangleFixture({ id: 'near', x: 515, y: 515, width: 200, height: 160 });
  const other = createRectangleFixture({ id: 'other', x: 260, y: 200, width: 120, height: 100 });

  for (const minZoom of [null, 1] as const) {
    const zoomLabel = minZoom === null ? 'at the zoom the editor opens at' : 'zoomed in past 100%';

    test(`clicking an unselected item selects it and leaves it in place ${zoomLabel}`, async ({ page }) => {
      await openWith(page, [nearGuides, other]);
      if (minZoom !== null) await zoomInAt(page, { x: 600, y: 600 }, minZoom);

      await stillClick(page, { x: 600, y: 600 });

      await expect.poll(() => selectedIds(page)).toEqual(['near']);
      await expect(undoButton(page)).toBeDisabled();
      expect(await savedPositions(page)).toMatchObject({ near: { x: 515, y: 515 } });
    });

    test(`clicking the selected item leaves it in place ${zoomLabel}`, async ({ page }) => {
      await openWith(page, [nearGuides, other]);
      if (minZoom !== null) await zoomInAt(page, { x: 600, y: 600 }, minZoom);

      await stillClick(page, { x: 600, y: 600 });
      await expect.poll(() => selectedIds(page)).toEqual(['near']);
      await page.waitForTimeout(450);
      await stillClick(page, { x: 650, y: 620 });
      await page.waitForTimeout(100);

      await expect(undoButton(page)).toBeDisabled();
      expect(await savedPositions(page)).toMatchObject({ near: { x: 515, y: 515 } });
    });

    test(`clicking a multi-selection leaves every item in place ${zoomLabel}`, async ({ page }) => {
      await openWith(page, [nearGuides, other]);
      if (minZoom !== null) await zoomInAt(page, { x: 600, y: 600 }, minZoom);

      await page.keyboard.press('Control+a');
      await expect.poll(async () => (await selectedIds(page)).sort()).toEqual(['near', 'other']);
      await stillClick(page, { x: 600, y: 600 });
      await page.waitForTimeout(100);

      await expect(undoButton(page)).toBeDisabled();
      expect(await savedPositions(page)).toMatchObject({
        near: { x: 515, y: 515 },
        other: { x: 260, y: 200 },
      });
    });
  }
});

test.describe('only a second click in place makes a double-click (#7, #112)', () => {
  const rect = createRectangleFixture({ id: 'r1', x: 100, y: 100, width: 400, height: 200 });

  test('a click, then at once a drag from elsewhere on the item, moves it', async ({ page }) => {
    await openWith(page, [rect]);
    const [a, b, bEnd] = await canvasPointsToPage(page, [{ x: 150, y: 200 }, { x: 450, y: 200 }, { x: 650, y: 200 }]);

    const t0 = Date.now();
    await realClick(page, a);
    await page.mouse.move(b.x, b.y);
    await page.mouse.down();
    expect(Date.now() - t0).toBeLessThan(DOUBLE_CLICK_MS);
    for (let i = 1; i <= 10; i += 1) await page.mouse.move(b.x + ((bEnd.x - b.x) * i) / 10, b.y);
    await page.mouse.up();

    // 300 is near the canvas centre line, so the item may land snapped on it.
    await expect.poll(async () => (await liveGeometry(page, 'r1'))?.x).toBeGreaterThan(250);
    expect((await savedPositions(page)).r1.x).toBeGreaterThan(250);
  });

  test('a drag, then at once a second drag from where the first ended, moves it twice', async ({ page }) => {
    await openWith(page, [rect]);
    const [p1, p2, p3] = await canvasPointsToPage(page, [{ x: 300, y: 200 }, { x: 400, y: 200 }, { x: 500, y: 200 }]);

    const t0 = Date.now();
    await realDrag(page, p1, p2);
    const between = Date.now() - t0;
    await realDrag(page, p2, p3);
    expect(between).toBeLessThan(DOUBLE_CLICK_MS);

    // One drag alone would leave it at 200.
    await expect.poll(async () => (await liveGeometry(page, 'r1'))?.x).toBeGreaterThan(250);
  });

  test('a drag that returns to where it started, then a press there, is not a double-click', async ({ page }) => {
    await openWith(page, [createImageFixture({ id: 'img', x: 100, y: 100, width: 400, height: 225 })]);
    const [p1, p2] = await canvasPointsToPage(page, [{ x: 300, y: 200 }, { x: 500, y: 200 }]);

    const t0 = Date.now();
    await page.mouse.move(p1.x, p1.y);
    await page.mouse.down();
    await page.mouse.move(p2.x, p2.y, { steps: 5 });
    await page.mouse.move(p1.x, p1.y, { steps: 5 });
    await page.mouse.up();
    await realClick(page, p1);
    expect(Date.now() - t0).toBeLessThan(DOUBLE_CLICK_MS);
    await page.waitForTimeout(200);

    expect((await readStageDebug(page)).cropSession ?? null).toBeNull();
  });

  test('a click on an image, then at once a drag from elsewhere on it, moves it and opens no crop mode', async ({ page }) => {
    await openWith(page, [createImageFixture({ id: 'img', x: 100, y: 100, width: 400, height: 225 })]);
    const [a, b, bEnd] = await canvasPointsToPage(page, [{ x: 150, y: 200 }, { x: 450, y: 200 }, { x: 650, y: 200 }]);

    const t0 = Date.now();
    await realClick(page, a);
    await page.mouse.move(b.x, b.y);
    await page.mouse.down();
    expect(Date.now() - t0).toBeLessThan(DOUBLE_CLICK_MS);
    for (let i = 1; i <= 10; i += 1) await page.mouse.move(b.x + ((bEnd.x - b.x) * i) / 10, b.y);
    await page.mouse.up();
    await page.waitForTimeout(200);

    expect((await readStageDebug(page)).cropSession ?? null).toBeNull();
    await expect.poll(async () => (await liveGeometry(page, 'img'))?.x).toBeGreaterThan(250);
  });

  test('a double-click on an image still opens crop mode, also with a pixel or two of wobble', async ({ page }) => {
    await openWith(page, [createImageFixture({ id: 'img', x: 100, y: 100, width: 400, height: 225 })]);
    const at = await canvasPointToPage(page, { x: 300, y: 200 });

    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.up();
    await page.mouse.move(at.x + 2, at.y + 1);
    await page.mouse.down();
    await page.mouse.up();

    await expect.poll(async () => (await readStageDebug(page)).cropSession ?? null).not.toBeNull();
  });

  test('item, blank canvas, item again in quick succession leaves the item selected', async ({ page }) => {
    await openWith(page, [createRectangleFixture({ id: 'a', x: 100, y: 100, width: 300, height: 200 })]);
    const [onItem, blank] = await canvasPointsToPage(page, [{ x: 250, y: 200 }, { x: 700, y: 700 }]);

    const t0 = Date.now();
    await realClick(page, onItem);
    await realClick(page, blank);
    await realClick(page, onItem);
    expect(Date.now() - t0).toBeLessThan(DOUBLE_CLICK_MS);

    await expect.poll(() => selectedIds(page)).toEqual(['a']);
  });
});

test.describe('a line takes clicks the same screen distance from its stroke at any zoom (#108)', () => {
  // A thin horizontal line over a rectangle that fills the canvas.
  const backdrop = createRectangleFixture({ id: 'rect', x: 0, y: 0, width: 1024, height: 1024, zIndex: 1 });
  const line = createLineFixture({ id: 'line', startX: 400, startY: 512, endX: 624, endY: 512, strokeWidth: 2, zIndex: 2 });
  // The line takes clicks within 12 screen pixels of its centre line.

  test('zoomed in past 800%, a click 60 screen pixels off the line selects what is under it', async ({ page }) => {
    await openWith(page, [backdrop, line]);
    const zoom = await zoomInAt(page, { x: 512, y: 512 }, 8);

    await stillClick(page, { x: 512, y: 512 + 60 / zoom });
    await expect.poll(() => selectedIds(page)).toEqual(['rect']);

    await page.waitForTimeout(450);
    await stillClick(page, { x: 512, y: 512 + 8 / zoom });
    await expect.poll(() => selectedIds(page)).toEqual(['line']);
  });

  test('at the zoom the editor opens at, a click 8 screen pixels off the line selects the line', async ({ page }) => {
    await openWith(page, [backdrop, line]);
    const { zoom } = (await readStageDebug(page)).viewport;
    expect(zoom).toBeLessThan(0.5);

    await stillClick(page, { x: 512, y: 512 + 8 / zoom });
    await expect.poll(() => selectedIds(page)).toEqual(['line']);

    await page.waitForTimeout(450);
    await stillClick(page, { x: 512, y: 512 + 30 / zoom });
    await expect.poll(() => selectedIds(page)).toEqual(['rect']);
  });
});
