import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  collectLeafNodes,
  createImageFixture,
  createProjectDocument,
  createRectangleFixture,
} from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { type CanvasPoint, dragEmptyCanvas } from './support/canvas';
import { saveAndReadProject, uploadProject } from './support/files';
import { readState } from './support/harness';
import { pointForHandle, requireGroupFrame } from './support/rotatedGroups';

// An image with "Preserve aspect ratio" ticked, selected together with a
// rectangle. The group frame's handles are pressed and dragged with the real
// mouse. Such a selection keeps its proportions on every handle, so the image
// comes out with the proportions it went in with and still fills its share of
// the frame.

const IMAGE_RATIO = 160 / 90;
// The image at (150,150) 160x90 and the box at (350,200) 100x100.
const FRAME = { x: 150, y: 150, width: 300, height: 150 };
const FRAME_RATIO = FRAME.width / FRAME.height;

/**
 * The whole screen pixels nearest to some canvas points. A mouse release
 * reports whole pixels and the canvas is shown well below 100% here, so a
 * gesture has to run between whole pixels for the release to land where the
 * last move did.
 */
async function wholePixelPagePoints(page: Page, canvasPoints: CanvasPoint[]): Promise<CanvasPoint[]> {
  const [bounds, debug] = await Promise.all([
    page.getByTestId('canvas-stage-root').boundingBox(),
    readState(page),
  ]);
  if (!bounds) {
    throw new Error('Canvas stage root is not visible.');
  }
  const { panX, panY, zoom } = debug.viewport;
  return canvasPoints.map((point) => ({
    x: Math.round(bounds.x + panX + point.x * zoom),
    y: Math.round(bounds.y + panY + point.y * zoom),
  }));
}

async function openImageBesideRectangle(page: Page, imageOverrides: Record<string, unknown> = {}) {
  await openFreshEditor(page);
  await uploadProject(
    page,
    createProjectDocument([
      createImageFixture({ id: 'picture', x: 150, y: 150, width: 160, height: 90, zIndex: 0, ...imageOverrides }),
      createRectangleFixture({ id: 'box', x: 350, y: 200, width: 100, height: 100, zIndex: 1 }),
    ]),
    'group-resize-aspect.json',
  );
  await dragEmptyCanvas(page, { x: 110, y: 110 }, { x: 500, y: 350 });
  const frame = requireGroupFrame(await readState(page), 'selected frame');
  expect(frame).toMatchObject({ ...FRAME, rotation: 0 });
  return frame;
}

async function dragGroupHandle(page: Page, handle: string, delta: CanvasPoint) {
  const frame = requireGroupFrame(await readState(page), 'frame before the drag');
  const [press, release] = await wholePixelPagePoints(page, [
    pointForHandle(frame, handle, { x: 0, y: 0 }),
    pointForHandle(frame, handle, delta),
  ]);
  await page.mouse.move(press.x, press.y);
  await page.mouse.down();
  await expect.poll(async () => (await readState(page)).sessionKind).toBe('group-resize');
  await page.mouse.move(release.x, release.y, { steps: 10 });
}

async function releaseAndReadSaved(page: Page) {
  await page.mouse.up();
  await expect.poll(async () => (await readState(page)).sessionKind ?? null).toBeNull();
  const saved = collectLeafNodes((await saveAndReadProject(page)).nodes as Array<Record<string, unknown>>);
  const picture = saved.find((item) => item.id === 'picture');
  const box = saved.find((item) => item.id === 'box');
  if (!picture || !box) {
    throw new Error('Expected the picture and the box in the saved project.');
  }
  return { picture, box };
}

test.describe('group resize of a selection that holds an image preserving its aspect ratio', () => {
  test('GT-02 GT-19 the middle-right handle of the group frame scales the whole selection in proportion', async ({ page }) => {
    await openImageBesideRectangle(page);

    // 150 canvas px to the right: the frame goes from 300 to about 450 wide.
    await dragGroupHandle(page, 'middle-right', { x: 150, y: 0 });
    await expect
      .poll(async () => requireGroupFrame(await readState(page), 'dragged frame').width)
      .toBeGreaterThan(430);

    // While the handle is held the frame is already drawn in proportion: it
    // has grown taller too, evenly above and below its middle, and its left
    // edge has stayed put.
    const dragged = await readState(page);
    const draggedFrame = requireGroupFrame(dragged, 'dragged frame');
    expect(draggedFrame.width / draggedFrame.height).toBeCloseTo(FRAME_RATIO, 2);
    expect(draggedFrame.x).toBeCloseTo(FRAME.x, 1);
    expect(draggedFrame.y + draggedFrame.height / 2).toBeCloseTo(FRAME.y + FRAME.height / 2, 1);
    // And the image in it is not squashed.
    const preview = dragged.selectedItems?.find((item) => item.id === 'picture');
    expect(preview).toBeTruthy();
    expect(Number(preview?.width) / Number(preview?.height)).toBeCloseTo(IMAGE_RATIO, 2);

    const { picture, box } = await releaseAndReadSaved(page);

    // After the release the frame still wraps what was drawn.
    const settledFrame = requireGroupFrame(await readState(page), 'frame after the release');
    expect(settledFrame.width).toBeCloseTo(draggedFrame.width, 1);
    expect(settledFrame.height).toBeCloseTo(draggedFrame.height, 1);

    // The document: both items scaled by one factor about the middle of the
    // frame's left edge, so the image still fills its share of the frame.
    const scale = Number(box.width) / 100;
    expect(scale).toBeGreaterThan(1.4);
    expect(Number(box.height)).toBeCloseTo(100 * scale, 1);
    expect(Number(picture.width)).toBeCloseTo(160 * scale, 1);
    expect(Number(picture.height)).toBeCloseTo(90 * scale, 1);
    const top = FRAME.y + FRAME.height / 2 - (FRAME.height * scale) / 2;
    expect(Number(picture.x)).toBeCloseTo(FRAME.x, 1);
    expect(Number(picture.y)).toBeCloseTo(top, 1);
    expect(Number(box.x)).toBeCloseTo(FRAME.x + 200 * scale, 1);
    expect(Number(box.y)).toBeCloseTo(top + 50 * scale, 1);
  });

  test('GT-02 GT-19 a corner of the group frame dragged without Shift keeps the selection in proportion', async ({ page }) => {
    await openImageBesideRectangle(page);

    // Much wider and only a little taller: without the ratio lock the frame
    // would become 500x190.
    await dragGroupHandle(page, 'bottom-right', { x: 200, y: 40 });
    await expect
      .poll(async () => requireGroupFrame(await readState(page), 'dragged frame').width)
      .toBeGreaterThan(480);

    const dragged = await readState(page);
    const draggedFrame = requireGroupFrame(dragged, 'dragged frame');
    expect(draggedFrame.width / draggedFrame.height).toBeCloseTo(FRAME_RATIO, 2);
    expect(draggedFrame.x).toBeCloseTo(FRAME.x, 1);
    expect(draggedFrame.y).toBeCloseTo(FRAME.y, 1);
    const preview = dragged.selectedItems?.find((item) => item.id === 'picture');
    expect(preview).toBeTruthy();
    expect(Number(preview?.width) / Number(preview?.height)).toBeCloseTo(IMAGE_RATIO, 2);

    const { picture, box } = await releaseAndReadSaved(page);
    const scale = Number(box.width) / 100;
    expect(scale).toBeGreaterThan(1.6);
    expect(Number(box.height)).toBeCloseTo(100 * scale, 1);
    expect(Number(picture.width)).toBeCloseTo(160 * scale, 1);
    expect(Number(picture.height)).toBeCloseTo(90 * scale, 1);
    expect(Number(picture.x)).toBeCloseTo(FRAME.x, 1);
    expect(Number(picture.y)).toBeCloseTo(FRAME.y, 1);
  });

  test('GT-02 GT-19 a selection whose image has the box unticked still stretches', async ({ page }) => {
    await openImageBesideRectangle(page, { preserveAspectRatio: false });

    await dragGroupHandle(page, 'middle-right', { x: 150, y: 0 });
    await expect
      .poll(async () => requireGroupFrame(await readState(page), 'dragged frame').width)
      .toBeGreaterThan(430);
    expect(requireGroupFrame(await readState(page), 'dragged frame').height).toBeCloseTo(FRAME.height, 1);

    const { picture, box } = await releaseAndReadSaved(page);
    const stretch = Number(box.width) / 100;
    expect(stretch).toBeGreaterThan(1.4);
    expect(Number(box.height)).toBeCloseTo(100, 1);
    expect(Number(picture.width)).toBeCloseTo(160 * stretch, 1);
    expect(Number(picture.height)).toBeCloseTo(90, 1);
  });
});
