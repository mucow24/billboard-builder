import { expect, test, type Page } from '@playwright/test';

import {
  canvasPointToPage,
  collectLeafNodes,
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
