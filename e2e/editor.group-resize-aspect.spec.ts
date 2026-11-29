import { expect, test, type Page } from '@playwright/test';

import {
  collectLeafNodes,
  createImageFixture,
  createProjectDocument,
  createRectangleFixture,
  dragEmptyCanvas,
  openFreshEditor,
  readStageDebug,
  saveAndReadProject,
  uploadProject,
  type CanvasPoint,
} from './support/editor';
import { pointForHandle, requireGroupFrame } from './support/rotatedGroups';

// An image with "Preserve aspect ratio" ticked, selected together with a
// rectangle. The group frame's handles are pressed and dragged with the real
// mouse. The image must come out with the proportions it went in with: it
// fits inside its share of the stretched frame instead of filling it.

const IMAGE_RATIO = 160 / 90;

/**
 * The whole screen pixels nearest to some canvas points. A mouse release
 * reports whole pixels and the canvas is shown well below 100% here, so a
 * gesture has to run between whole pixels for the release to land where the
 * last move did.
 */
async function wholePixelPagePoints(page: Page, canvasPoints: CanvasPoint[]): Promise<CanvasPoint[]> {
  const [bounds, debug] = await Promise.all([
    page.getByTestId('canvas-stage-root').boundingBox(),
    readStageDebug(page),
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

async function openImageBesideRectangle(page: Page) {
  await openFreshEditor(page);
  await uploadProject(
    page,
    createProjectDocument([
      createImageFixture({ id: 'picture', x: 150, y: 150, width: 160, height: 90, zIndex: 0 }),
      createRectangleFixture({ id: 'box', x: 300, y: 300, width: 100, height: 100, zIndex: 1 }),
    ]),
    'group-resize-aspect.json',
  );
  await dragEmptyCanvas(page, { x: 110, y: 110 }, { x: 450, y: 450 });
  const frame = requireGroupFrame(await readStageDebug(page), 'selected frame');
  expect(frame).toMatchObject({ x: 150, y: 150, width: 250, height: 250, rotation: 0 });
  return frame;
}

async function dragGroupHandle(page: Page, handle: string, delta: CanvasPoint) {
  const frame = requireGroupFrame(await readStageDebug(page), 'frame before the drag');
  const [press, release] = await wholePixelPagePoints(page, [
    pointForHandle(frame, handle, { x: 0, y: 0 }),
    pointForHandle(frame, handle, delta),
  ]);
  await page.mouse.move(press.x, press.y);
  await page.mouse.down();
  await expect.poll(async () => (await readStageDebug(page)).sessionKind).toBe('group-resize');
  await page.mouse.move(release.x, release.y, { steps: 10 });
}

async function releaseAndReadSaved(page: Page) {
  await page.mouse.up();
  await expect.poll(async () => (await readStageDebug(page)).sessionKind ?? null).toBeNull();
  const saved = collectLeafNodes((await saveAndReadProject(page)).nodes as Array<Record<string, unknown>>);
  const picture = saved.find((item) => item.id === 'picture');
  const box = saved.find((item) => item.id === 'box');
  if (!picture || !box) {
    throw new Error('Expected the picture and the box in the saved project.');
  }
  return { picture, box };
}

test.describe('group resize and an image that preserves its aspect ratio', () => {
  test('GT-18 the middle-right handle of the group frame does not squash the image', async ({ page }) => {
    await openImageBesideRectangle(page);

    // 150 canvas px to the right: the frame goes from 250 to about 400 wide.
    await dragGroupHandle(page, 'middle-right', { x: 150, y: 0 });
    await expect
      .poll(async () => requireGroupFrame(await readStageDebug(page), 'dragged frame').width)
      .toBeGreaterThan(380);

    // While the handle is held the image is already shown in proportion.
    const preview = (await readStageDebug(page)).selectedItems?.find((item) => item.id === 'picture');
    expect(preview).toBeTruthy();
    expect(Number(preview?.width) / Number(preview?.height)).toBeCloseTo(IMAGE_RATIO, 2);

    const { picture, box } = await releaseAndReadSaved(page);
    // The gesture did resize the selection: the rectangle beside it is wider
    // by the factor the frame was stretched by, and no taller.
    const stretch = Number(box.width) / 100;
    expect(stretch).toBeGreaterThan(1.4);
    expect(Number(box.height)).toBeCloseTo(100, 1);
    // The frame is no taller, so the image has not grown: it has only moved
    // to where the stretch puts its centre.
    expect(Number(picture.width)).toBeCloseTo(160, 1);
    expect(Number(picture.height)).toBeCloseTo(90, 1);
    expect(Number(picture.x) + 80).toBeCloseTo(150 + 80 * stretch, 1);
    expect(Number(picture.y)).toBeCloseTo(150, 1);
  });

  test('GT-18 a corner of the group frame dragged without Shift does not squash the image', async ({ page }) => {
    await openImageBesideRectangle(page);

    // Much wider and a little taller: the frame's shape changes.
    await dragGroupHandle(page, 'bottom-right', { x: 200, y: 40 });
    await expect
      .poll(async () => requireGroupFrame(await readStageDebug(page), 'dragged frame').width)
      .toBeGreaterThan(420);

    const preview = (await readStageDebug(page)).selectedItems?.find((item) => item.id === 'picture');
    expect(preview).toBeTruthy();
    expect(Number(preview?.width) / Number(preview?.height)).toBeCloseTo(IMAGE_RATIO, 2);

    const { picture, box } = await releaseAndReadSaved(page);
    const stretchX = Number(box.width) / 100;
    const stretchY = Number(box.height) / 100;
    expect(stretchX).toBeGreaterThan(1.6);
    expect(stretchY).toBeGreaterThan(1.05);
    expect(stretchY).toBeLessThan(stretchX - 0.3);
    // The image grows by the smaller of the two factors, about its centre,
    // and that centre is where the frame's stretch puts it.
    expect(Number(picture.width)).toBeCloseTo(160 * stretchY, 1);
    expect(Number(picture.height)).toBeCloseTo(90 * stretchY, 1);
    expect(Number(picture.x) + Number(picture.width) / 2).toBeCloseTo(150 + 80 * stretchX, 1);
    expect(Number(picture.y) + Number(picture.height) / 2).toBeCloseTo(150 + 45 * stretchY, 1);
  });
});
