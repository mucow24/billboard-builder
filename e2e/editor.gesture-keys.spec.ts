import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createImageFixture, createLineFixture, createProjectDocument, createRectangleFixture } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { flushCanvasFrames, pressAtPagePoint } from './support/canvas';
import { openLayersTab, selectTool } from './support/panels';
import { saveAndReadProject, uploadProject } from './support/files';
import { canvasPointToPage, pointOf, readState } from './support/harness';

// Modifiers take effect at once (approved by Mike 12-04,
// docs/reviews/progress/gestures.md): Shift, Alt or Ctrl pressed or released
// during a drag changes it there and then, with the pointer still. Every
// gesture here is real mouse and keyboard input from the opened editor.

type Point = { x: number; y: number };

async function open(page: Page, items: Array<Record<string, unknown>>) {
  await openFreshEditor(page);
  await uploadProject(page, createProjectDocument(items));
}

async function clickOn(page: Page, itemId: string) {
  const at = await pointOf(page, { item: itemId });
  await page.mouse.move(Math.round(at.x), Math.round(at.y));
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(450);
}

/** Moves the held mouse to a canvas point, in steps. */
async function moveTo(page: Page, canvasPoint: Point) {
  const at = await canvasPointToPage(page, canvasPoint);
  await page.mouse.move(Math.round(at.x), Math.round(at.y), { steps: 8 });
  await flushCanvasFrames(page);
}

async function key(page: Page, action: 'down' | 'up', name: 'Shift' | 'Control') {
  await page.keyboard[action](name);
  await flushCanvasFrames(page);
}

const preview = async (page: Page) => (await readState(page)).previewItem;

/**
 * Whether a value is within 5 canvas units of another: the canvas opens at a
 * zoom of about 0.28, and the real mouse moves in whole page pixels.
 */
const near = (value: number | undefined, target: number) => value !== undefined && Math.abs(value - target) < 5;

const a = createRectangleFixture({ id: 'a', x: 160, y: 180, width: 200, height: 140 });

test.describe('modifiers take effect at once', () => {
  test('ST-37 Shift pressed with the pointer still puts a drag on its axis, and released, takes it off', async ({ page }) => {
    await open(page, [a]);
    await clickOn(page, 'a');
    await pressAtPagePoint(page, await canvasPointToPage(page, { x: 260, y: 250 }));
    // 300 right and 60 down: off the axis, far from every guide.
    await moveTo(page, { x: 560, y: 310 });
    const free = (await preview(page))!;
    expect(near(free.x, 460) && near(free.y, 240)).toBe(true);

    await key(page, 'down', 'Shift');
    await expect.poll(() => preview(page)).toMatchObject({ x: free.x, y: 180 });
    await key(page, 'up', 'Shift');
    await expect.poll(() => preview(page)).toMatchObject({ x: free.x, y: free.y });
    await page.keyboard.up('Shift');
    await page.mouse.up();
  });

  test('ST-37 Shift released before the button: the drag is dropped off its axis, where the pointer is', async ({ page }) => {
    await open(page, [a]);
    await clickOn(page, 'a');
    await pressAtPagePoint(page, await canvasPointToPage(page, { x: 260, y: 250 }));
    await page.keyboard.down('Shift');
    await moveTo(page, { x: 560, y: 310 });
    await expect.poll(() => preview(page)).toMatchObject({ y: 180 });

    await key(page, 'up', 'Shift');
    await page.mouse.up();
    await flushCanvasFrames(page);

    const saved = (await saveAndReadProject(page)).nodes as Array<{ x: number; y: number }>;
    expect(near(saved[0].x, 460) && near(saved[0].y, 240)).toBe(true);
  });

  test('ST-37 Ctrl pressed at a snap lets go of it at once', async ({ page }) => {
    await open(page, [a]);
    await clickOn(page, 'a');
    await pressAtPagePoint(page, await canvasPointToPage(page, { x: 260, y: 250 }));
    // The box's left edge comes to about 495, 17 from the canvas's centre line (512): it snaps there.
    await moveTo(page, { x: 595, y: 250 });
    await expect.poll(async () => (await readState(page)).guideCount).toBeGreaterThan(0);
    expect((await preview(page))?.x).toBe(512);

    await key(page, 'down', 'Control');
    await expect.poll(async () => (await readState(page)).guideCount).toBe(0);
    expect(near((await preview(page))?.x, 495)).toBe(true);
    await page.keyboard.up('Control');
    await page.mouse.up();
  });

  test('ST-38 Shift pressed during a corner resize keeps the aspect at once', async ({ page }) => {
    await open(page, [a]);
    await clickOn(page, 'a');
    await pressAtPagePoint(page, await pointOf(page, 'handle:bottom-right'));
    await moveTo(page, { x: 460, y: 370 });
    const free = (await preview(page))!;
    expect(near(free.width, 300) && near(free.height, 190)).toBe(true);

    await key(page, 'down', 'Shift');
    await expect.poll(async () => {
      const box = await preview(page);
      return box ? Math.round((box.width / box.height) * 1000) / 1000 : null;
    }).toBe(Math.round((200 / 140) * 1000) / 1000);
    await page.keyboard.up('Shift');
    await page.mouse.up();
  });

  test('ST-38 Shift pressed during a rotate steps it to 22.5 degrees at once', async ({ page }) => {
    await open(page, [a]);
    await clickOn(page, 'a');
    await pressAtPagePoint(page, await pointOf(page, 'handle:rotater'));
    await moveTo(page, { x: 420, y: 160 });
    const free = (await preview(page))!.rotation;
    expect(Math.abs(free / 22.5 - Math.round(free / 22.5))).toBeGreaterThan(0.01);

    await key(page, 'down', 'Shift');
    await expect.poll(async () => {
      const rotation = (await preview(page))!.rotation;
      return Math.abs(rotation / 22.5 - Math.round(rotation / 22.5)) < 1e-6;
    }).toBe(true);
    await page.keyboard.up('Shift');
    await page.mouse.up();
  });

  test('ST-39 Shift pressed during a line point\'s drag puts it on its neighbor\'s edge at once (PR 280)', async ({ page }) => {
    // PR 280's slanted line (ST-33); Ctrl throughout, so nothing snaps and the lock alone moves the point.
    const slanted = [
      { x: 200, y: 300 },
      { x: 400, y: 400 },
      { x: 700, y: 360 },
    ];
    const offLine = (point: Point) => ((point.x - 400) * (360 - 400) - (point.y - 400) * (700 - 400)) / Math.hypot(300, 40);
    for (const releaseShiftFirst of [false, true]) {
      await openFreshEditor(page);
      await uploadProject(page, createProjectDocument([createLineFixture({ id: 'line-item', vertices: slanted, x: 200, y: 300, width: 500, height: 100 })]));
      await openLayersTab(page);
      await page.getByTestId('layers-row-select-line-item').click();
      await flushCanvasFrames(page);

      await page.keyboard.down('Control');
      await pressAtPagePoint(page, await pointOf(page, 'vertex:2'));
      await moveTo(page, { x: 800, y: 420 });
      await key(page, 'down', 'Shift');
      if (releaseShiftFirst) await key(page, 'up', 'Shift');
      await page.mouse.up();
      await page.keyboard.up('Shift');
      await page.keyboard.up('Control');
      await flushCanvasFrames(page);

      const nodes = (await saveAndReadProject(page)).nodes as Array<{ vertices: Point[] }>;
      const end = nodes[0].vertices[2];
      if (releaseShiftFirst) {
        expect(near(end.x, 800) && near(end.y, 420)).toBe(true);
        expect(Math.abs(offLine(end))).toBeGreaterThan(20);
      } else {
        expect(offLine(end)).toBeCloseTo(0, 3);
        expect(end.x).toBeGreaterThan(760);
      }
    }
  });

  test('ST-40 Shift pressed while drawing a rectangle squares it at once', async ({ page }) => {
    await open(page, [a]);
    await selectTool(page, 'Rect');
    await pressAtPagePoint(page, await canvasPointToPage(page, { x: 600, y: 600 }));
    await moveTo(page, { x: 760, y: 680 });
    const free = (await preview(page))!;
    expect(near(free.width, 160) && near(free.height, 80)).toBe(true);

    await key(page, 'down', 'Shift');
    await expect.poll(async () => {
      const box = await preview(page);
      return box ? box.width === box.height : false;
    }).toBe(true);
    await page.keyboard.up('Shift');
    await page.mouse.up();
  });

  test('IC-28 Ctrl pressed during a crop frame drag at a snap lets go of it at once', async ({ page }) => {
    const image = createImageFixture({ id: 'img', x: 280, y: 320, width: 480, height: 270, originalWidth: 480, originalHeight: 270 });
    await open(page, [image]);
    const at = await pointOf(page, { item: 'img' });
    await page.mouse.move(Math.round(at.x), Math.round(at.y));
    await page.mouse.down();
    await page.mouse.up();
    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(async () => (await readState(page)).cropSession ?? null).not.toBeNull();
    await page.waitForTimeout(450);

    await pressAtPagePoint(page, await pointOf(page, 'crop-handle:middle-right'));
    // The frame's right edge comes to about 497, 15 from the canvas's centre line (512): it snaps there.
    await moveTo(page, { x: 497, y: 455 });
    const rightEdge = async () => (await readState(page)).cropSession!.cropHandlePoints['middle-right'].x;
    await expect.poll(async () => Math.round(await rightEdge())).toBe(512);

    await key(page, 'down', 'Control');
    await expect.poll(async () => near(await rightEdge(), 497) && Math.round(await rightEdge()) !== 512).toBe(true);
    await page.keyboard.up('Control');
    await page.mouse.up();
  });
});
