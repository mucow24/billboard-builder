import { expect, test, type Page } from '@playwright/test';

import {
  canvasPointToPage,
  clickItem,
  collectLeafNodes,
  createImageFixture,
  createProjectDocument,
  createRectangleFixture,
  createTextFixture,
  openFreshEditor,
  readStageDebug,
  saveAndReadProject,
  setCanvasTestHooksEnabled,
  uploadProject,
} from './support/editor';

type ResizeHandleName =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'middle-left'
  | 'middle-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Drag a resize handle of the selected item with the real mouse. The test hook
 * over the handle is only used to find where the handle is on the page; it is
 * hidden again before the press, so the press lands on the canvas itself.
 * `to` is the canvas point the pointer ends on, measured from the handle's
 * centre when given as a delta.
 *
 * The canvas is shown zoomed out (about 0.28), so one screen pixel is several
 * canvas pixels, and a release reports whole pixels where a move does not.
 * Both ends are therefore rounded to whole pixels, which makes the committed
 * box the last previewed one, and the assertions leave a few canvas pixels of
 * room wherever they depend on where the pointer ended. Snapping reaches
 * 8 screen pixels, which is about 29 canvas pixels here.
 */
async function dragSelectedItemHandle(
  page: Page,
  handle: ResizeHandleName,
  to: { x: number; y: number } | { dx: number; dy: number },
  modifier?: 'Shift' | 'Control' | 'Alt',
) {
  await setCanvasTestHooksEnabled(page, true);
  const box = await page.getByTestId(`canvas-shape-handle-${handle}`).boundingBox();
  await setCanvasTestHooksEnabled(page, false);
  if (!box) {
    throw new Error(`Expected the ${handle} handle to be on the page.`);
  }
  const start = {
    x: Math.round(box.x + box.width / 2),
    y: Math.round(box.y + box.height / 2),
  };
  let end: { x: number; y: number };
  if ('dx' in to) {
    const { zoom } = (await readStageDebug(page)).viewport;
    end = { x: start.x + Math.round(to.dx * zoom), y: start.y + Math.round(to.dy * zoom) };
  } else {
    const target = await canvasPointToPage(page, to);
    end = { x: Math.round(target.x), y: Math.round(target.y) };
  }

  if (modifier) {
    await page.keyboard.down(modifier);
  }
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.up();
  if (modifier) {
    await page.keyboard.up(modifier);
  }
  await setCanvasTestHooksEnabled(page, true);
}

async function readSavedBox(page: Page, id: string): Promise<Box> {
  const project = await saveAndReadProject(page);
  const item = collectLeafNodes(project.nodes as Array<Record<string, unknown>>).find(
    (node) => node.id === id,
  );
  if (!item) {
    throw new Error(`Expected "${id}" in the saved project.`);
  }
  return {
    x: Number(item.x),
    y: Number(item.y),
    width: Number(item.width),
    height: Number(item.height),
  };
}

test.describe('single-item resize handles', () => {
  test('ST-23 a proportional corner resize dragged past the opposite corner follows the pointer', async ({
    page,
  }) => {
    // The image keeps its proportions by default; the rectangle only with Shift.
    const image = createImageFixture({ id: 'flip-image', x: 400, y: 300, width: 200, height: 100 });
    const rectangle = createRectangleFixture({
      id: 'flip-rect',
      x: 500,
      y: 650,
      width: 200,
      height: 100,
      zIndex: 4,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([image, rectangle]), 'flip-resize.json');

    await test.step('image, no modifier', async () => {
      await clickItem(page, 'flip-image');
      await expect.poll(async () => (await readStageDebug(page)).hasShapeHandles).toBe(true);

      // Bottom-right handle, from (600,400) to 60 px up and left of the fixed
      // top-left corner (400,300).
      await dragSelectedItemHandle(page, 'bottom-right', { x: 340, y: 240 });

      await expect.poll(async () => (await readStageDebug(page)).hasShapeHandles).toBe(true);
      const box = await readSavedBox(page, 'flip-image');
      // The box lies up and left of the fixed corner, which is now its
      // bottom-right corner, and it is still 2:1.
      expect(box.x + box.width).toBeCloseTo(400, 1);
      expect(box.y + box.height).toBeCloseTo(300, 1);
      expect(box.x).toBeLessThan(300);
      expect(box.y).toBeLessThan(250);
      expect(box.width / box.height).toBeCloseTo(2, 2);
    });

    await test.step('rectangle, Shift held', async () => {
      await clickItem(page, 'flip-rect');
      await expect.poll(async () => (await readStageDebug(page)).hasShapeHandles).toBe(true);

      // Top-left handle, from (500,650) to past the fixed bottom-right corner
      // (700,750).
      await dragSelectedItemHandle(page, 'top-left', { x: 760, y: 800 }, 'Shift');

      const box = await readSavedBox(page, 'flip-rect');
      expect(box.x).toBeCloseTo(700, 1);
      expect(box.y).toBeCloseTo(750, 1);
      expect(box.width).toBeGreaterThan(60);
      expect(box.width / box.height).toBeCloseTo(2, 2);
    });
  });

  test('ST-24 a text box resized from its top stops at its text height and keeps its bottom edge', async ({
    page,
  }) => {
    // One line of 42 px text is about 46 px tall; the box is 96 px tall.
    const oneLine = createTextFixture({
      id: 'top-text',
      x: 100,
      y: 150,
      width: 320,
      height: 96,
      text: 'Top handle',
      zIndex: 0,
    });
    const wrapping = createTextFixture({
      id: 'narrow-text',
      x: 500,
      y: 500,
      width: 320,
      height: 200,
      text: 'One two three four five six seven eight',
      zIndex: 1,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([oneLine, wrapping]), 'text-top-resize.json');

    await test.step('top-center dragged down to 16 px above the bottom edge', async () => {
      await clickItem(page, 'top-text');
      await expect.poll(async () => (await readStageDebug(page)).hasShapeHandles).toBe(true);

      await dragSelectedItemHandle(page, 'top-center', { dx: 0, dy: 80 });

      const box = await readSavedBox(page, 'top-text');
      // The box stopped at the height of its text, above the fixed bottom
      // edge (246): the text did not slide down with the pointer.
      expect(box.y + box.height).toBeCloseTo(246, 1);
      expect(box.height).toBeGreaterThan(30);
      expect(box.height).toBeLessThan(96);
    });

    await test.step('top-left dragged sideways until the text wraps taller than its box', async () => {
      await clickItem(page, 'narrow-text');
      await expect.poll(async () => (await readStageDebug(page)).hasShapeHandles).toBe(true);

      await dragSelectedItemHandle(page, 'top-left', { dx: 200, dy: 0 });

      const box = await readSavedBox(page, 'narrow-text');
      // The box grew upward: the bottom edge (700) and the right edge (820)
      // are the fixed ones for the top-left handle.
      expect(box.width).toBeGreaterThan(100);
      expect(box.width).toBeLessThan(140);
      expect(box.x + box.width).toBeCloseTo(820, 1);
      expect(box.height).toBeGreaterThan(200);
      expect(box.y + box.height).toBeCloseTo(700, 1);
    });
  });

  test('ST-25 Ctrl turns off snapping while a single item is resized', async ({ page }) => {
    const movable = createRectangleFixture({
      id: 'snap-resize',
      x: 560,
      y: 120,
      width: 240,
      height: 120,
      zIndex: 0,
    });
    const sibling = createRectangleFixture({
      id: 'snap-sibling',
      x: 880,
      y: 320,
      width: 240,
      height: 120,
      fill: '#0ea5e9',
      zIndex: 1,
    });
    const document = createProjectDocument([movable, sibling]);

    // The right edge (800) is dragged to about 866, some 14 canvas px (4 on
    // screen) short of the sibling's left edge (880): well inside snap range,
    // and nearer to it than to any other guide.
    await openFreshEditor(page);
    await uploadProject(page, document, 'resize-snap-enabled.json');
    await clickItem(page, 'snap-resize');
    await expect.poll(async () => (await readStageDebug(page)).hasShapeHandles).toBe(true);
    await dragSelectedItemHandle(page, 'middle-right', { dx: 66, dy: 0 });
    const snapped = await readSavedBox(page, 'snap-resize');

    await openFreshEditor(page);
    await uploadProject(page, document, 'resize-snap-disabled.json');
    await clickItem(page, 'snap-resize');
    await expect.poll(async () => (await readStageDebug(page)).hasShapeHandles).toBe(true);
    await dragSelectedItemHandle(page, 'middle-right', { dx: 66, dy: 0 }, 'Control');
    const unsnapped = await readSavedBox(page, 'snap-resize');

    expect(snapped.x + snapped.width).toBeCloseTo(880, 1);
    // With Ctrl the edge stays where the pointer left it.
    expect(unsnapped.x + unsnapped.width).toBeGreaterThan(858);
    expect(unsnapped.x + unsnapped.width).toBeLessThan(874);
    expect(unsnapped.x).toBe(560);
  });

  test('ST-26 a side handle keeps the proportions of an image that preserves its aspect ratio', async ({
    page,
  }) => {
    const image = createImageFixture({ id: 'side-image', x: 400, y: 300, width: 200, height: 100 });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([image]), 'side-handle-image.json');
    await clickItem(page, 'side-image');
    await expect.poll(async () => (await readStageDebug(page)).hasShapeHandles).toBe(true);

    await test.step('middle-right', async () => {
      await dragSelectedItemHandle(page, 'middle-right', { dx: 80, dy: 0 });

      const box = await readSavedBox(page, 'side-image');
      // 200x100 -> 280x140, grown evenly above and below its middle (y 350).
      expect(box.x).toBeCloseTo(400, 1);
      expect(box.width).toBeGreaterThan(270);
      expect(box.width / box.height).toBeCloseTo(2, 2);
      expect(box.y + box.height / 2).toBeCloseTo(350, 1);
    });

    await test.step('bottom-center', async () => {
      const before = await readSavedBox(page, 'side-image');
      await dragSelectedItemHandle(page, 'bottom-center', { dx: 0, dy: -60 });

      const box = await readSavedBox(page, 'side-image');
      expect(box.y).toBeCloseTo(before.y, 1);
      expect(box.height).toBeLessThan(before.height - 50);
      expect(box.width / box.height).toBeCloseTo(2, 2);
      expect(box.x + box.width / 2).toBeCloseTo(before.x + before.width / 2, 1);
    });
  });
});
