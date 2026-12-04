import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { collectLeafNodes, createProjectDocument, createRectangleFixture } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { type CanvasPoint, dragEmptyCanvas } from './support/canvas';
import { saveAndReadProject, uploadProject } from './support/files';
import { readState } from './support/harness';
import { pointForHandle, requireGroupFrame, rotateGroupTo, rotateVector } from './support/rotatedGroups';

// The handles are found from the frame the editor reports, then pressed and
// dragged with the real mouse: these tests are about what a press on a handle
// and the moves after it do, so nothing may stand in for the pointer events.

interface GesturePoint {
  page: CanvasPoint;
  canvas: CanvasPoint;
}

/**
 * The whole screen pixels nearest to some canvas points, and the canvas points
 * those pixels stand for. A mouse release reports whole pixels, and the canvas
 * is shown well below 100% here, so a fraction of a screen pixel is several
 * canvas pixels: a gesture has to run between whole pixels for the release to
 * land where the last move did.
 */
async function wholePixelPoints(page: Page, canvasPoints: CanvasPoint[]): Promise<GesturePoint[]> {
  const [bounds, debug] = await Promise.all([
    page.getByTestId('canvas-stage-root').boundingBox(),
    readState(page),
  ]);
  if (!bounds) {
    throw new Error('Canvas stage root is not visible.');
  }
  const { panX, panY, zoom } = debug.viewport;
  return canvasPoints.map((point) => {
    const pagePoint = {
      x: Math.round(bounds.x + panX + point.x * zoom),
      y: Math.round(bounds.y + panY + point.y * zoom),
    };
    return {
      page: pagePoint,
      canvas: {
        x: (pagePoint.x - bounds.x - panX) / zoom,
        y: (pagePoint.y - bounds.y - panY) / zoom,
      },
    };
  });
}

function normalizeDegrees(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

function offsetBy(point: CanvasPoint, delta: CanvasPoint): CanvasPoint {
  return { x: point.x + delta.x, y: point.y + delta.y };
}

function travelBetween(from: GesturePoint, to: GesturePoint): CanvasPoint {
  return { x: to.canvas.x - from.canvas.x, y: to.canvas.y - from.canvas.y };
}

async function releaseAndSettle(page: Page) {
  await page.mouse.up();
  await expect.poll(async () => (await readState(page)).sessionKind ?? null).toBeNull();
}

test.describe('group resize through the selection frame', () => {
  test('GT-02 GT-14 a group handle pressed off its centre moves the frame by the pointer travel, with no jump', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'first', x: 150, y: 150, width: 200, height: 150, zIndex: 0 }),
        createRectangleFixture({ id: 'second', x: 450, y: 250, width: 200, height: 150, zIndex: 1 }),
      ]),
      'group-resize-grab-offset.json',
    );
    await dragEmptyCanvas(page, { x: 110, y: 110 }, { x: 700, y: 450 });
    const selected = await readState(page);
    const frame = requireGroupFrame(selected, 'selected frame');
    expect(frame).toMatchObject({ x: 150, y: 150, width: 500, height: 250, rotation: 0 });
    const zoom = selected.viewport.zoom;

    // Press 6 px right of and 5 px below the centre of the bottom-right
    // handle, well inside the handle. Then one pixel right, then on to 30 px
    // right and 9 px up of the press.
    const corner = pointForHandle(frame, 'bottom-right', { x: 0, y: 0 });
    const pressAt = offsetBy(corner, { x: 6 / zoom, y: 5 / zoom });
    const [press, nudge, release] = await wholePixelPoints(page, [
      pressAt,
      offsetBy(pressAt, { x: 1 / zoom, y: 0 }),
      offsetBy(pressAt, { x: 30 / zoom, y: -9 / zoom }),
    ]);

    await page.mouse.move(press.page.x, press.page.y);
    await page.mouse.down();
    await expect.poll(async () => (await readState(page)).sessionKind).toBe('group-resize');
    // The press alone leaves the frame where it was.
    expect(requireGroupFrame(await readState(page), 'frame after the press')).toMatchObject(frame);

    await page.mouse.move(nudge.page.x, nudge.page.y);
    const nudgeTravel = travelBetween(press, nudge);
    await expect
      .poll(async () => requireGroupFrame(await readState(page), 'nudged frame').width)
      .toBeCloseTo(frame.width + nudgeTravel.x, 3);
    const nudged = requireGroupFrame(await readState(page), 'nudged frame');
    expect(nudged.x).toBeCloseTo(frame.x, 3);
    expect(nudged.y).toBeCloseTo(frame.y, 3);
    expect(nudged.height).toBeCloseTo(frame.height, 3);

    await page.mouse.move(release.page.x, release.page.y, { steps: 10 });
    const travel = travelBetween(press, release);
    await expect
      .poll(async () => requireGroupFrame(await readState(page), 'dragged frame').width)
      .toBeCloseTo(frame.width + travel.x, 3);
    const dragged = requireGroupFrame(await readState(page), 'dragged frame');
    expect(dragged.x).toBeCloseTo(frame.x, 3);
    expect(dragged.y).toBeCloseTo(frame.y, 3);
    expect(dragged.height).toBeCloseTo(frame.height + travel.y, 3);

    await releaseAndSettle(page);

    // The document gets the frame that was shown: the far corner of the
    // selection has moved by the pointer's travel.
    const saved = collectLeafNodes((await saveAndReadProject(page)).nodes as Array<Record<string, unknown>>);
    const second = saved.find((item) => item.id === 'second');
    expect(Number(second?.x) + Number(second?.width)).toBeCloseTo(650 + travel.x, 3);
    expect(Number(second?.y) + Number(second?.height)).toBeCloseTo(400 + travel.y, 3);
    const first = saved.find((item) => item.id === 'first');
    expect(Number(first?.x)).toBeCloseTo(150, 3);
    expect(Number(first?.y)).toBeCloseTo(150, 3);
  });

  test('GT-02 GT-14 a side handle of a rotated group pressed off its centre keeps its offset too', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'upper', x: 300, y: 300, width: 300, height: 100, zIndex: 0 }),
        createRectangleFixture({ id: 'lower', x: 300, y: 500, width: 300, height: 100, zIndex: 1 }),
      ]),
      'rotated-group-resize-grab-offset.json',
    );
    await dragEmptyCanvas(page, { x: 260, y: 260 }, { x: 640, y: 640 });
    const rotated = await rotateGroupTo(page, 30);
    const frame = requireGroupFrame(rotated, 'rotated frame');
    expect(frame.rotation).toBeGreaterThan(25);
    expect(frame.rotation).toBeLessThan(35);
    const zoom = rotated.viewport.zoom;

    // Press 5 px right of and 4 px above the handle's centre, then drag about
    // 30 px outward along the frame's own axis.
    const handle = pointForHandle(frame, 'middle-right', { x: 0, y: 0 });
    const pressAt = offsetBy(handle, { x: 5 / zoom, y: -4 / zoom });
    const [press, release] = await wholePixelPoints(page, [
      pressAt,
      offsetBy(pressAt, rotateVector({ x: 30 / zoom, y: 0 }, frame.rotation)),
    ]);

    await page.mouse.move(press.page.x, press.page.y);
    await page.mouse.down();
    await page.mouse.move(release.page.x, release.page.y, { steps: 10 });

    // Only the travel along the frame's axis counts for a side handle.
    const alongFrame = rotateVector(travelBetween(press, release), -frame.rotation).x;
    await expect
      .poll(async () => requireGroupFrame(await readState(page), 'dragged frame').width)
      .toBeCloseTo(frame.width + alongFrame, 3);
    const dragged = requireGroupFrame(await readState(page), 'dragged frame');
    expect(dragged.height).toBeCloseTo(frame.height, 3);
    expect(dragged.rotation).toBeCloseTo(frame.rotation, 3);

    await releaseAndSettle(page);

    const saved = collectLeafNodes((await saveAndReadProject(page)).nodes as Array<Record<string, unknown>>);
    expect(saved).toHaveLength(2);
    for (const item of saved) {
      expect(Number(item.width)).toBeCloseTo(frame.width + alongFrame, 3);
      expect(Number(item.height)).toBeCloseTo(100, 3);
      expect(Number(item.rotation)).toBeCloseTo(frame.rotation, 3);
    }
  });

  test('GT-02 GT-15 a side handle of a rotated multi-selection dragged past the opposite edge keeps the items turned with the frame', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'upper', x: 300, y: 300, width: 300, height: 100, zIndex: 0 }),
        createRectangleFixture({ id: 'lower', x: 300, y: 500, width: 300, height: 100, zIndex: 1 }),
      ]),
      'rotated-group-resize-flip.json',
    );
    await dragEmptyCanvas(page, { x: 260, y: 260 }, { x: 640, y: 640 });
    const rotated = await rotateGroupTo(page, 30);
    const frame = requireGroupFrame(rotated, 'rotated frame');
    expect(frame.rotation).toBeGreaterThan(25);
    expect(frame.rotation).toBeLessThan(35);

    // From the middle-right handle to about 60 px past the frame's left edge,
    // along the frame's own axis.
    const [press, release] = await wholePixelPoints(page, [
      pointForHandle(frame, 'middle-right', { x: 0, y: 0 }),
      pointForHandle(frame, 'middle-right', { x: -(frame.width + 60), y: 0 }),
    ]);
    // The right edge ends up this far left of the left edge: the new width.
    const pastLeftEdge = -rotateVector(travelBetween(press, release), -frame.rotation).x - frame.width;
    expect(pastLeftEdge).toBeGreaterThan(40);

    await page.mouse.move(press.page.x, press.page.y);
    await page.mouse.down();
    await page.mouse.move(release.page.x, release.page.y, { steps: 12 });
    await expect
      .poll(async () => requireGroupFrame(await readState(page), 'flipped frame').width)
      .toBeCloseTo(pastLeftEdge, 3);

    // The frame keeps its angle and height, and so does everything in it: no
    // quarter turn, no swapped width and height.
    const preview = await readState(page);
    const previewFrame = requireGroupFrame(preview, 'flipped frame');
    expect(previewFrame.rotation).toBeCloseTo(frame.rotation, 3);
    expect(previewFrame.height).toBeCloseTo(frame.height, 3);
    expect(preview.selectedItems).toHaveLength(2);
    for (const item of preview.selectedItems ?? []) {
      expect(normalizeDegrees(item.rotation)).toBeCloseTo(frame.rotation, 3);
      expect(item.width).toBeCloseTo(pastLeftEdge, 3);
      expect(item.height).toBeCloseTo(100, 3);
    }

    await releaseAndSettle(page);

    // The release writes the same boxes to the document.
    const saved = collectLeafNodes((await saveAndReadProject(page)).nodes as Array<Record<string, unknown>>);
    expect(saved).toHaveLength(2);
    for (const item of saved) {
      expect(normalizeDegrees(Number(item.rotation))).toBeCloseTo(frame.rotation, 3);
      expect(Number(item.width)).toBeCloseTo(pastLeftEdge, 3);
      expect(Number(item.height)).toBeCloseTo(100, 3);
    }
  });
});
