import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  createGroupedProjectDocument,
  createProjectDocument,
  createRectangleFixture,
  createSimpleGroupFixture,
  createTextFixture,
} from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { clickItem, doubleClickItem, movePointerToCanvasPoint } from './support/canvas';
import { openLayersTab, selectTool } from './support/panels';
import { uploadProject } from './support/files';
import { canvasPointsToPage, readState } from './support/harness';

interface CanvasBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The node the hover outline is drawn around, or null without an outline. */
function hoverOutline(page: Page) {
  return page.getByTestId('canvas-stage-root').getAttribute('data-hover-outline');
}

/** What the hover outline points out: the item under the canvas pointer, or a hovered Layers row's node. */
function hoverSource(page: Page) {
  return page.getByTestId('canvas-stage-root').getAttribute('data-hover-source');
}

/** The node the canvas pointer's hover outline is drawn around, or null. */
async function canvasHoverOutline(page: Page) {
  return (await hoverSource(page)) === 'canvas' ? hoverOutline(page) : null;
}

/**
 * How many pixels on screen, in and just around a box given in canvas
 * coordinates, have the amber of the hover outline (0xfbbf24), whole or blended
 * with the dark canvas behind it (a 1 px line that falls between two pixel rows
 * is drawn half in each). Nothing else in these fixtures is amber: text is
 * white, fills are orange (green under half its red) and blue, the selection
 * is sky blue (where its edge blends with an orange fill, too blue).
 */
async function countHoverOutlinePixels(page: Page, box: CanvasBox) {
  const [topLeft, bottomRight] = await canvasPointsToPage(page, [
    { x: box.x, y: box.y },
    { x: box.x + box.width, y: box.y + box.height },
  ]);
  const margin = 4;
  const screenshot = await page.screenshot({
    clip: {
      x: topLeft.x - margin,
      y: topLeft.y - margin,
      width: bottomRight.x - topLeft.x + margin * 2,
      height: bottomRight.y - topLeft.y + margin * 2,
    },
    scale: 'css',
  });
  return page.evaluate(async (base64) => {
    const context = await window.__bbDecodeImage!(`data:image/png;base64,${base64}`);
    const canvas = context.canvas;
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (r > 110 && g > r * 0.68 && g < r * 0.85 && b < r * 0.3) count += 1;
    }
    return count;
  }, screenshot.toString('base64'));
}

/**
 * The outline of a box is drawn: far more amber pixels than anything but a
 * line around it would give (a box of 300 x 100 canvas px is about 173 x 58 px
 * on screen at the fitted zoom, so some 460 px of outline).
 */
async function expectOutlineDrawn(page: Page, box: CanvasBox) {
  await expect.poll(() => countHoverOutlinePixels(page, box)).toBeGreaterThan(60);
}

async function expectNoOutlineDrawn(page: Page, box: CanvasBox) {
  await expect.poll(() => countHoverOutlinePixels(page, box)).toBe(0);
}

test.describe('canvas hover outline', () => {
  test('HO-01 HO-02 HO-03 HO-04 outlines the unselected text box under the pointer', async ({ page }) => {
    // Two text boxes side by side, far wider than their text: nothing drawn
    // shows where one ends and the other begins.
    const leftBox = { x: 100, y: 200, width: 300, height: 100 };
    const rightBox = { x: 400, y: 200, width: 300, height: 100 };
    const lockedBox = { x: 100, y: 500, width: 300, height: 100 };
    const left = createTextFixture({ id: 'left-text', ...leftBox, text: 'L' });
    const right = createTextFixture({ id: 'right-text', ...rightBox, text: 'R' });
    const locked = createTextFixture({ id: 'locked-text', ...lockedBox, text: 'K', locked: true });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([left, right, locked]), 'hover.json');
    // The upload leaves the mouse where its menu item was, which can be over an
    // item: start from blank canvas.
    await movePointerToCanvasPoint(page, { x: 800, y: 800 });
    await expectNoOutlineDrawn(page, leftBox);

    // HO-01: the outline is drawn around the box under the pointer, and only it.
    await movePointerToCanvasPoint(page, { x: 390, y: 250 });
    await expectOutlineDrawn(page, leftBox);
    await expect.poll(() => hoverOutline(page)).toBe('left-text');

    await movePointerToCanvasPoint(page, { x: 410, y: 250 });
    await expectOutlineDrawn(page, rightBox);
    await expect.poll(() => hoverOutline(page)).toBe('right-text');

    // Off both: nothing to outline.
    await movePointerToCanvasPoint(page, { x: 410, y: 400 });
    await expectNoOutlineDrawn(page, leftBox);
    await expectNoOutlineDrawn(page, rightBox);
    await expect.poll(() => hoverOutline(page)).toBeNull();

    // HO-03: clicks pass through a locked item, and so does hovering.
    await movePointerToCanvasPoint(page, { x: 250, y: 550 });
    await expectNoOutlineDrawn(page, lockedBox);
    await expect.poll(() => hoverOutline(page)).toBeNull();

    // HO-02: a selected item has its selection outline; only the other one is
    // pointed out.
    await clickItem(page, 'right-text');
    await expectNoOutlineDrawn(page, rightBox);
    await expect.poll(() => hoverOutline(page)).toBeNull();
    // (Clear of the selection's handles, which take the pointer themselves.)
    await movePointerToCanvasPoint(page, { x: 250, y: 250 });
    await expectOutlineDrawn(page, leftBox);
    await expect.poll(() => hoverOutline(page)).toBe('left-text');

    // HO-04: with another tool a click selects nothing, so nothing is pointed out.
    await selectTool(page, 'Rect');
    await expectNoOutlineDrawn(page, leftBox);
    await expect.poll(() => hoverOutline(page)).toBeNull();
    // Back on the select tool, the next move inside the same item counts.
    await selectTool(page, 'Select');
    await movePointerToCanvasPoint(page, { x: 200, y: 250 });
    await expectOutlineDrawn(page, leftBox);
    await expect.poll(() => hoverOutline(page)).toBe('left-text');
  });

  test('HO-06 HO-07 HO-08 outlines the group, or the item of a group that is drilled into', async ({ page }) => {
    // group-rect-1 (140,160 140x80) and group-rect-2 (340,220 120x72).
    const groupBox = { x: 140, y: 160, width: 320, height: 132 };
    const secondRectBox = { x: 340, y: 220, width: 120, height: 72 };
    await openFreshEditor(page);
    await uploadProject(page, createSimpleGroupFixture(), 'hover-group.json');
    // Off the items, wherever the upload left the mouse.
    await movePointerToCanvasPoint(page, { x: 800, y: 800 });
    await expectNoOutlineDrawn(page, groupBox);

    // HO-06: a click here would select the group, so all of it is outlined.
    await movePointerToCanvasPoint(page, { x: 200, y: 200 });
    await expectOutlineDrawn(page, groupBox);
    await expect.poll(() => hoverOutline(page)).toBe('simple-group');

    // HO-08: the selected group has its selection outline, items included.
    await clickItem(page, 'group-rect-2');
    await movePointerToCanvasPoint(page, { x: 400, y: 256 });
    await expectNoOutlineDrawn(page, groupBox);
    await expect.poll(() => hoverOutline(page)).toBeNull();

    // HO-07: drilled into the first item, a click on the second selects it alone.
    await doubleClickItem(page, 'group-rect-1');
    await movePointerToCanvasPoint(page, { x: 430, y: 270 });
    await expectOutlineDrawn(page, secondRectBox);
    await expect.poll(() => hoverOutline(page)).toBe('group-rect-2');
  });

  test('HO-10 no hover outline while the pointer is over the Layers panel or the toolbar', async ({ page }) => {
    // A rectangle filling the canvas, zoomed in on until it lies under the
    // whole window: under the Layers panel and the toolbar as well as under
    // bare canvas. The real mouse is used throughout, as the bug lives in how
    // pointer moves over the page's own elements reach the canvas.
    const fill = createRectangleFixture({ id: 'fill-rect', x: 0, y: 0, width: 1024, height: 1024 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([fill]), 'hover-under-ui.json');
    // Fitted, then zoomed in on about its centre.
    await page.getByRole('button', { name: 'Fit canvas to viewport' }).click();
    await page.getByTestId('viewport-zoom').click();
    const zoomInput = page.getByTestId('viewport-zoom-input');
    await zoomInput.fill('300');
    await zoomInput.press('Enter');
    await expect.poll(async () => (await readState(page)).viewport.zoom).toBe(3);

    // The outline the canvas pointer draws, as it stands once every event so
    // far has been handled. A Layers row under the pointer outlines its own
    // node (HO-11), which is not what this test is about.
    const settledHoverOutline = async () => {
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => resolve(), 0))),
          ),
      );
      return canvasHoverOutline(page);
    };
    const [rectTopLeft, rectBottomRight] = await canvasPointsToPage(page, [
      { x: 0, y: 0 },
      { x: 1024, y: 1024 },
    ]);
    const expectOverRect = (point: { x: number; y: number }) => {
      expect(point.x).toBeGreaterThan(rectTopLeft.x);
      expect(point.x).toBeLessThan(rectBottomRight.x);
      expect(point.y).toBeGreaterThan(rectTopLeft.y);
      expect(point.y).toBeLessThan(rectBottomRight.y);
    };
    const centreOf = async (locator: ReturnType<Page['getByTestId']>) => {
      const box = await locator.boundingBox();
      if (!box) throw new Error('element not on screen');
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };

    // Hidden and shown again from its row: it comes back under the pointer,
    // which is over the panel.
    await openLayersTab(page);
    const row = page.getByTestId('layers-row-fill-rect');
    await row.getByRole('button', { name: 'Hide layer' }).click();
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(0);
    await row.getByRole('button', { name: 'Show layer' }).click();
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(1);
    const rowCentre = await centreOf(row);
    expectOverRect(rowCentre);
    expect(await settledHoverOutline()).toBeNull();

    // Moving about the panel, over the rectangle, points nothing out.
    await page.mouse.move(rowCentre.x - 20, rowCentre.y, { steps: 4 });
    expect(await settledHoverOutline()).toBeNull();

    // Nor does the toolbar, which lies over the rectangle too.
    const toolbarPoint = await centreOf(page.locator('header.top-toolbar'));
    expectOverRect(toolbarPoint);
    await page.mouse.move(toolbarPoint.x, toolbarPoint.y, { steps: 8 });
    expect(await settledHoverOutline()).toBeNull();

    // On bare canvas the rectangle is pointed out (it is not selected), and
    // the outline goes again as the pointer moves back onto the panel.
    const stageRoot = await page.getByTestId('canvas-stage-root').boundingBox();
    if (!stageRoot) throw new Error('canvas stage not on screen');
    const barePoint = { x: stageRoot.x + stageRoot.width * 0.4, y: stageRoot.y + stageRoot.height * 0.5 };
    expect(
      await page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.classList.contains('editor-stage') ?? false,
        barePoint,
      ),
    ).toBe(true);
    await page.mouse.move(barePoint.x, barePoint.y, { steps: 4 });
    await expect.poll(() => canvasHoverOutline(page)).toBe('fill-rect');
    await page.mouse.move(rowCentre.x, rowCentre.y, { steps: 4 });
    await expect.poll(() => canvasHoverOutline(page)).toBeNull();
    await page.mouse.move(toolbarPoint.x, toolbarPoint.y, { steps: 8 });
    expect(await settledHoverOutline()).toBeNull();
  });
});

test.describe('Layers row hover outline', () => {
  test('HO-11 HO-12 HO-13 a Layers row under the pointer outlines its node on the canvas', async ({ page }) => {
    // The group's items: group-rect-1 (140,160 140x80) and group-rect-2
    // (340,220 120x72). A text box and a locked one below them.
    const groupBox = { x: 140, y: 160, width: 320, height: 132 };
    const secondRectBox = { x: 340, y: 220, width: 120, height: 72 };
    const soloBox = { x: 100, y: 500, width: 300, height: 100 };
    const lockedBox = { x: 500, y: 500, width: 300, height: 100 };
    const group = createSimpleGroupFixture().nodes[0];
    const solo = createTextFixture({ id: 'solo-text', ...soloBox, text: 'S' });
    const locked = createTextFixture({ id: 'locked-text', ...lockedBox, text: 'K', locked: true });
    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([group, solo, locked]), 'layers-hover.json');
    await openLayersTab(page);
    const blankCanvasPoint = async () => (await canvasPointsToPage(page, [{ x: 900, y: 900 }]))[0];
    const moveToBlankCanvas = async () => {
      const point = await blankCanvasPoint();
      await page.mouse.move(point.x, point.y, { steps: 4 });
    };
    const hoverRow = (nodeId: string) => page.getByTestId(`layers-row-${nodeId}`).hover();
    await moveToBlankCanvas();
    await expect.poll(() => hoverOutline(page)).toBeNull();
    await expectNoOutlineDrawn(page, soloBox);

    // HO-11: an item's row outlines the item, as the canvas pointer would;
    // a locked item's too, though the canvas pointer passes through it.
    await hoverRow('solo-text');
    await expectOutlineDrawn(page, soloBox);
    await expect.poll(() => hoverOutline(page)).toBe('solo-text');
    expect(await hoverSource(page)).toBe('layers');
    await expectNoOutlineDrawn(page, lockedBox);
    await hoverRow('locked-text');
    await expectOutlineDrawn(page, lockedBox);
    await expect.poll(() => hoverOutline(page)).toBe('locked-text');
    await expectNoOutlineDrawn(page, soloBox);

    // HO-12: a group's row outlines the whole group; a child's row, the child
    // alone (a click on that row selects the child).
    await hoverRow('simple-group');
    await expectOutlineDrawn(page, groupBox);
    await expect.poll(() => hoverOutline(page)).toBe('simple-group');
    await hoverRow('group-rect-2');
    await expect.poll(() => hoverOutline(page)).toBe('group-rect-2');
    await expectOutlineDrawn(page, secondRectBox);

    // HO-13: off the rows, the outline goes; a selected node keeps its
    // selection outline and gets no hover outline.
    await moveToBlankCanvas();
    await expect.poll(() => hoverOutline(page)).toBeNull();
    await expectNoOutlineDrawn(page, groupBox);
    await page.getByTestId('layers-row-select-solo-text').click();
    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['solo-text']);
    await expect.poll(() => hoverOutline(page)).toBeNull();
    await expectNoOutlineDrawn(page, soloBox);
    await hoverRow('simple-group');
    await expect.poll(() => hoverOutline(page)).toBe('simple-group');
    await expectOutlineDrawn(page, groupBox);
  });
});
