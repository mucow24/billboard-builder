import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  collectLeafNodes,
  createGroupedProjectDocument,
  createGroupNodeFixture,
  createImageFixture,
  createRectangleFixture,
} from './support/fixtures';
import { openFreshEditor } from './support/startup';
import {
  beginCanvasDrag,
  clickEmptyCanvas,
  clickItem,
  doubleClickCanvas,
  doubleClickItem,
  dragCanvasWithModifier,
  dragEmptyCanvas,
  movePointerToCanvasPoint,
  releasePointer,
  type CanvasPoint,
} from './support/canvas';
import { openLayersTab, openPropertiesTab } from './support/panels';
import {
  cutSelectionToClipboardPayload,
  exportPngPixels,
  pasteImageClipboardFile,
  saveAndReadProject,
  uploadProject,
} from './support/files';
import {
  canvasPointsToPage,
  canvasPointToPage,
  handleDistances,
  hasLineHandles,
  hasShapeHandles,
  isMounted,
  pannedBy,
  pointOf,
  readState,
} from './support/harness';

async function expectActiveLayerId(page: Page, nodeId: string) {
  const rowSelect = page.getByTestId(`layers-row-${nodeId}`);
  await expect(rowSelect).toBeVisible();
  await expect(rowSelect).toHaveClass(/active/);
}

async function expectCropMode(page: Page) {
  await expect
    .poll(async () => (await readState(page)).cropSession ?? null)
    .not.toBeNull();
  const state = await readState(page);
  expect(state.sessionKind).toBe('image-crop');
  expect(hasShapeHandles(state)).toBe(false);
  expect(hasLineHandles(state)).toBe(false);
  return state.cropSession!;
}

/** The angle in degrees the pointer turned about `middle`, going from `start` to `end`. */
function turnAbout(middle: CanvasPoint, start: CanvasPoint, end: CanvasPoint) {
  const angle = (point: CanvasPoint) => Math.atan2(point.y - middle.y, point.x - middle.x);
  return ((angle(end) - angle(start)) * 180) / Math.PI;
}

/** The middle of an unturned box. */
function middleOf(box: { x: number; y: number; width: number; height: number }): CanvasPoint {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test.describe('editor image crop', () => {
  test('IC-13 keeps the rotater of the full image the same screen distance from it while the zoom changes', async ({ page }) => {
    const image = createImageFixture({
      id: 'crop-zoom-stable-image',
      name: 'Crop Zoom Stable Image',
      x: 520,
      y: 320,
      width: 160,
      height: 90,
    });

    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([image]), 'crop-zoom-stable.json');

    await doubleClickItem(page, 'crop-zoom-stable-image');
    await expect.poll(async () => (await readState(page)).cropSession !== null).toBe(true);

    // On screen, the full image grows with the zoom and its rotater stays as
    // far from its top edge.
    const before = await handleDistances(page, 'crop-full-handle');

    await page.evaluate(() => {
      const button = document.querySelector<HTMLButtonElement>('button[aria-label="Set zoom to 100%"]');
      button?.click();
    });
    await expect(page.getByTestId('viewport-zoom')).toContainText('Zoom: 100%');

    const after = await handleDistances(page, 'crop-full-handle');
    // From the fitted zoom (about 58%) to 100%.
    expect(after.width).toBeGreaterThan(before.width * 1.5);
    expect(after.rotaterOffset).toBeCloseTo(before.rotaterOffset, 1);
  });

  test('IC-03 double-clicking an unselected image enters crop mode in one browser gesture', async ({
    page,
  }) => {
    const image = createImageFixture({
      id: 'one-gesture-image',
      name: 'One Gesture Image',
      x: 520,
      y: 320,
    });

    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([image]), 'crop-one-gesture.json');

    await openLayersTab(page);
    await expect(page.locator('.layer-row.active')).toHaveCount(0);

    await doubleClickItem(page, 'one-gesture-image');

    const cropSession = await expectCropMode(page);
    expect(cropSession.previewItem.width).toBeGreaterThan(0);
    // IC-03: the crop frame's handles and the full image's frame are drawn together.
    await expect.poll(() => isMounted(page, 'crop-handle:top-left')).toBe(true);
    expect(await isMounted(page, 'crop-full-handle:top-left')).toBe(true);
    expect(await isMounted(page, 'crop-pan-area')).toBe(true);
    await openLayersTab(page);
    await expectActiveLayerId(page, 'one-gesture-image');
  });

  test('IC-01 IC-02 grouped image double-click drills in before a selected-image double-click enters crop mode', async ({
    page,
  }) => {
    const groupedImage = createImageFixture({
      id: 'grouped-image',
      name: 'Grouped Image',
      x: 520,
      y: 320,
    });
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture([groupedImage], {
        id: 'image-group',
        name: 'Image Group',
      }),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'grouped-image-crop.json');

    await clickItem(page, 'grouped-image');
    await openLayersTab(page);
    await expectActiveLayerId(page, 'image-group');

    await doubleClickItem(page, 'grouped-image');

    await openLayersTab(page);
    await expectActiveLayerId(page, 'grouped-image');
    expect((await readState(page)).sessionKind ?? null).not.toBe('image-crop');
    expect((await readState(page)).cropSession ?? null).toBeNull();

    await doubleClickItem(page, 'grouped-image');

    const cropSession = await expectCropMode(page);
    expect(cropSession.previewItem.width).toBeGreaterThan(0);
    await openLayersTab(page);
    await expectActiveLayerId(page, 'grouped-image');
  });

  test('IC-04 IC-05 IC-06 IC-07 resizes crop bounds, pans, commits on blank click, and commits by switching to another item', async ({
    page,
  }) => {
    const image = createImageFixture({
      id: 'crop-image',
      name: 'Crop Image',
      x: 520,
      y: 320,
      width: 160,
      height: 90,
      crop: {
        x: 20,
        y: 10,
        width: 100,
        height: 60,
      },
    });
    const rectangle = createRectangleFixture({
      id: 'crop-switch-rect',
      name: 'Target Rectangle',
      x: 180,
      y: 180,
      width: 180,
      height: 120,
    });

    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([image, rectangle]),
      'crop-resize-pan-commit.json',
    );

    await test.step('resize crop bounds, pan image, commit on blank click', async () => {
      await doubleClickItem(page, 'crop-image');

      let cropSession = await expectCropMode(page);
      expect(cropSession.crop.width).toBe(100);
      // The frame shows 100 source px in 160 canvas px, so 24 canvas px are 15
      // source px. With Ctrl, so nothing snaps.
      expect(cropSession.previewItem.width).toBe(160);
      const startHandle = cropSession.cropHandlePoints?.['middle-right'];
      if (!startHandle) {
        throw new Error('Expected a crop right handle.');
      }
      await dragEmptyCanvas(page, startHandle, { x: startHandle.x + 24, y: startHandle.y }, { ctrlKey: true });

      cropSession = await expectCropMode(page);
      expect(cropSession.crop.width).toBe(115);

      const cropCenter = {
        x: cropSession.previewItem.x + cropSession.previewItem.width / 2,
        y: cropSession.previewItem.y + cropSession.previewItem.height / 2,
      };
      // Across, 18 canvas px are 11.25 source px (115 in 184); down, 10 are
      // 6.67 (60 in 90). With Ctrl, so nothing snaps.
      await dragEmptyCanvas(page, cropCenter, { x: cropCenter.x + 18, y: cropCenter.y + 10 }, { ctrlKey: true });

      cropSession = await expectCropMode(page);
      expect(cropSession.crop.x).toBeCloseTo(20 - 11.25, 5);
      expect(cropSession.crop.y).toBeCloseTo(10 - (10 * 60) / 90, 5);

      await clickEmptyCanvas(page, { x: 120, y: 120 });
      await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();
      expect((await readState(page)).sessionKind ?? null).not.toBe('image-crop');

      const savedProject = await saveAndReadProject(page);
      const savedImage = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
        (item) => item.id === 'crop-image',
      );
      expect(savedImage).toMatchObject({
        id: 'crop-image',
        crop: expect.objectContaining({
          width: expect.any(Number),
        }),
      });
      expect(Number((savedImage as { crop: { width: number } }).crop.width)).toBe(115);
    });

    await test.step('commits crop and switches selection to another item', async () => {
      await doubleClickItem(page, 'crop-image');

      // The frame now shows 115 source px in 184 canvas px: 24 more canvas px are 15 more source px.
      const cropSession = await expectCropMode(page);
      expect(cropSession.crop.width).toBe(115);
      expect(cropSession.previewItem.width).toBe(184);
      const handle = cropSession.cropHandlePoints?.['middle-right'];
      if (!handle) {
        throw new Error('Expected a crop right handle.');
      }
      await dragEmptyCanvas(page, handle, { x: handle.x + 24, y: handle.y }, { ctrlKey: true });

      await clickItem(page, 'crop-switch-rect');
      await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();

      await openLayersTab(page);
      await expectActiveLayerId(page, 'crop-switch-rect');

      const savedProject = await saveAndReadProject(page);
      const savedImage = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
        (item) => item.id === 'crop-image',
      );
      expect(Number((savedImage as { crop: { width: number } }).crop.width)).toBe(130);
    });
  });

  test('IC-11 IC-12 double-click exits crop, and crop boundaries snap to guides with ctrl-drag disabling snapping', async ({
    page,
  }) => {
    const image = createImageFixture({
      id: 'crop-exit-snap-image',
      name: 'Crop Exit Snap Image',
      x: 520,
      y: 320,
      crop: {
        x: 20,
        y: 10,
        width: 100,
        height: 60,
      },
    });
    const rectangle = createRectangleFixture({
      id: 'crop-snap-rect',
      name: 'Crop Snap Rect',
      x: 700,
      y: 220,
      width: 100,
      height: 180,
    });
    const project = createGroupedProjectDocument([image, rectangle]);

    await openFreshEditor(page);
    await uploadProject(page, project, 'crop-exit-snap.json');

    await test.step('double-clicking inside the crop exits crop mode and commits', async () => {
      await doubleClickItem(page, 'crop-exit-snap-image');

      // 100 source px in 160 canvas px: 24 canvas px are 15 source px. With
      // Ctrl, so the edge does not snap to the rectangle at x 700.
      let cropSession = await expectCropMode(page);
      expect(cropSession.previewItem.width).toBe(160);
      const handle = cropSession.cropHandlePoints?.['middle-right'];
      if (!handle) {
        throw new Error('Expected a crop right handle.');
      }
      await dragEmptyCanvas(page, handle, { x: handle.x + 24, y: handle.y }, { ctrlKey: true });

      cropSession = await expectCropMode(page);
      const insideCropPoint = {
        x: cropSession.previewItem.x + cropSession.previewItem.width / 2,
        y: cropSession.previewItem.y + cropSession.previewItem.height / 2,
      };
      await doubleClickCanvas(page, insideCropPoint);
      await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();
      await openLayersTab(page);
      await expectActiveLayerId(page, 'crop-exit-snap-image');

      const savedProject = await saveAndReadProject(page);
      const savedImage = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
        (item) => item.id === 'crop-exit-snap-image',
      );
      expect(Number((savedImage as { crop: { width: number } }).crop.width)).toBe(115);
    });

    await test.step('crop boundaries snap to guides', async () => {
      // Re-upload fresh project to reset crop state
      await uploadProject(page, project, 'crop-snap.json');

      await doubleClickItem(page, 'crop-exit-snap-image');

      const cropSession = await expectCropMode(page);
      const handle = cropSession.cropHandlePoints?.['middle-right'];
      if (!handle) {
        throw new Error('Expected a crop right handle.');
      }

      await beginCanvasDrag(page, { x: handle.x - 5, y: handle.y });
      await movePointerToCanvasPoint(page, { x: 691, y: handle.y });
      await expect.poll(async () => (await readState(page)).guideCount).not.toBe(0);
      await releasePointer(page);

      await clickEmptyCanvas(page, { x: 120, y: 120 });
      const savedProject = await saveAndReadProject(page);
      const savedImage = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
        (item) => item.id === 'crop-exit-snap-image',
      ) as { crop: { width: number } } | undefined;
      expect(savedImage).toBeDefined();
      const snappedWidth = Number(savedImage?.crop.width);

      // Re-upload and test ctrl-drag disables snapping
      await uploadProject(page, project, 'crop-snap-ctrl.json');

      await doubleClickItem(page, 'crop-exit-snap-image');

      const ctrlCrop = await expectCropMode(page);
      const ctrlHandle = ctrlCrop.cropHandlePoints?.['middle-right'];
      if (!ctrlHandle) {
        throw new Error('Expected a crop right handle for ctrl test.');
      }

      await dragCanvasWithModifier(
        page,
        'Control',
        { x: ctrlHandle.x - 5, y: ctrlHandle.y },
        { x: 691, y: ctrlHandle.y },
      );
      await expect.poll(async () => (await readState(page)).guideCount).toBe(0);

      await clickEmptyCanvas(page, { x: 120, y: 120 });
      const ctrlProject = await saveAndReadProject(page);
      const ctrlImage = collectLeafNodes(ctrlProject.nodes as Array<Record<string, unknown>>).find(
        (item) => item.id === 'crop-exit-snap-image',
      ) as { crop: { width: number } } | undefined;
      expect(ctrlImage).toBeDefined();
      const unsnappedWidth = Number(ctrlImage?.crop.width);
      expect(snappedWidth).toBeGreaterThan(unsnappedWidth);
      expect(snappedWidth - unsnappedWidth).toBeGreaterThan(2);
    });
  });

  test('IC-16 a rotated crop edge snaps to the image edge when dragged back in across it', async ({
    page,
  }) => {
    const rotation = 25;
    // A 480 x 270 image shown at scale 1 through a 300 x 180 frame: the image's
    // right edge is 120 beyond the frame's right edge, along the frame's x axis.
    // (Large, so that at the fitted zoom the handles do not overlap.)
    const image = createImageFixture({
      id: 'crop-rotated-snap-image',
      name: 'Crop Rotated Snap Image',
      x: 520,
      y: 320,
      width: 300,
      height: 180,
      originalWidth: 480,
      originalHeight: 270,
      rotation,
      crop: { x: 60, y: 30, width: 300, height: 180 },
    });
    const axis = {
      x: Math.cos((rotation * Math.PI) / 180),
      y: Math.sin((rotation * Math.PI) / 180),
    };
    const along = (point: { x: number; y: number }, distance: number) => ({
      x: point.x + axis.x * distance,
      y: point.y + axis.y * distance,
    });
    async function rightHandle() {
      const handle = (await expectCropMode(page)).cropHandlePoints?.['middle-right'];
      if (!handle) {
        throw new Error('Expected a crop right handle.');
      }
      return handle;
    }

    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([image]), 'crop-rotated-snap.json');
    await doubleClickItem(page, 'crop-rotated-snap-image');

    // Out past the image edge (120 away) by 30.
    const start = await rightHandle();
    await dragEmptyCanvas(page, start, along(start, 150));
    expect((await expectCropMode(page)).previewItem.width).toBeGreaterThan(420);

    // Back in, across the image edge, stopping 3 short of it on the inside.
    const outside = await rightHandle();
    await beginCanvasDrag(page, outside);
    await movePointerToCanvasPoint(page, along(outside, -33));
    await expect.poll(async () => (await readState(page)).guideCount).toBe(1);
    await expect
      .poll(async () => (await expectCropMode(page)).previewItem.width)
      .toBeCloseTo(420, 3);
    await releasePointer(page);
    await expect.poll(async () => (await readState(page)).guideCount).toBe(0);

    await clickEmptyCanvas(page, { x: 120, y: 120 });
    const savedProject = await saveAndReadProject(page);
    const savedImage = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'crop-rotated-snap-image',
    ) as { crop: { x: number; width: number } } | undefined;
    expect(savedImage?.crop.x).toBeCloseTo(60, 3);
    expect(savedImage?.crop.width).toBeCloseTo(420, 3);
  });

  test('IC-15 dragging the whole picture in crop mode snaps to guides, and ctrl-drag disables snapping', async ({
    page,
  }) => {
    // The picture is shown at 4x so that, at the fitted zoom, the middle of
    // the crop frame is clear of the crop handles. Crop frame at (300,320)
    // 400x240; the whole picture at (220,280) 640x360, so its right edge
    // (x=860) starts 40 short of the rectangle's left edge.
    const image = createImageFixture({
      id: 'crop-pan-snap-image',
      name: 'Crop Pan Snap Image',
      x: 300,
      y: 320,
      width: 400,
      height: 240,
      crop: {
        x: 20,
        y: 10,
        width: 100,
        height: 60,
      },
    });
    const rectangle = createRectangleFixture({
      id: 'crop-pan-snap-rect',
      name: 'Crop Pan Snap Rect',
      x: 900,
      y: 100,
      width: 100,
      height: 100,
    });
    const project = createGroupedProjectDocument([image, rectangle]);
    const cropCenter = { x: 500, y: 440 };
    const dragEnd = { x: cropCenter.x + 30, y: cropCenter.y };

    await openFreshEditor(page);
    await uploadProject(page, project, 'crop-pan-snap.json');

    await doubleClickItem(page, 'crop-pan-snap-image');
    let cropSession = await expectCropMode(page);
    expect(cropSession.fullImageItem.x).toBeCloseTo(220, 1);
    expect(cropSession.fullImageItem.width).toBeCloseTo(640, 1);

    await beginCanvasDrag(page, cropCenter);
    await movePointerToCanvasPoint(page, dragEnd);
    await expect.poll(async () => (await readState(page)).guideCount).not.toBe(0);
    await releasePointer(page);
    await expect.poll(async () => (await readState(page)).guideCount).toBe(0);

    // 30 px of pointer travel, then the snap carries the picture's right
    // edge the rest of the way onto the rectangle's left edge. The crop
    // frame stays where it was.
    cropSession = await expectCropMode(page);
    expect(cropSession.fullImageItem.x + cropSession.fullImageItem.width).toBeCloseTo(900, 5);
    expect(cropSession.previewItem.x).toBe(300);
    expect(cropSession.previewItem.width).toBe(400);

    // Leave crop mode and re-upload the project to reset it, then repeat
    // with Ctrl held.
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();
    await uploadProject(page, project, 'crop-pan-snap-ctrl.json');

    await doubleClickItem(page, 'crop-pan-snap-image');
    cropSession = await expectCropMode(page);
    expect(cropSession.fullImageItem.x).toBeCloseTo(220, 1);
    await dragCanvasWithModifier(page, 'Control', cropCenter, dragEnd);
    await expect.poll(async () => (await readState(page)).guideCount).toBe(0);

    cropSession = await expectCropMode(page);
    const unsnappedRight = cropSession.fullImageItem.x + cropSession.fullImageItem.width;
    expect(unsnappedRight).toBeGreaterThan(884);
    expect(unsnappedRight).toBeLessThan(896);
  });

  test('IC-22 an image at Width % 200 keeps its drawn box through a crop-mode pan, a crop-handle drag and the commit', async ({
    page,
  }) => {
    // The 200x360 box shows a 50x90-pixel slice of the picture at 4x. At
    // Width % 200 it is drawn 400x360 from (300,200), so its right edge is
    // at x=700, and the box is big enough that, at the fitted zoom, the
    // middle of the crop frame is clear of the crop handles.
    // "Preserve aspect ratio" is unticked so that Width % changes the width
    // alone: a ticked image takes the same Height % (PI-25).
    const image = createImageFixture({
      id: 'crop-scaled-image',
      name: 'Crop Scaled Image',
      x: 300,
      y: 200,
      width: 200,
      height: 360,
      crop: { x: 55, y: 0, width: 50, height: 90 },
      preserveAspectRatio: false,
    });
    const drawnBox = { x: 300, y: 200, width: 400, height: 360 };
    const widthPercent = page.getByRole('spinbutton', { name: 'Width %' });

    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([image]), 'crop-scaled.json');

    await clickItem(page, 'crop-scaled-image');
    await openPropertiesTab(page);
    await page.getByRole('button', { name: 'Geometry' }).click();
    await widthPercent.fill('200');
    await widthPercent.press('Tab');
    await expect
      .poll(async () => (await readState(page)).documentItem ?? null)
      .toMatchObject(drawnBox);

    // Deselect first, so the double-click starts on an unselected image.
    // A click on the selected image commits a zero-length drag, and that
    // commit drops Width % on its own (a separate bug in the drag commit,
    // outside crop mode).
    await clickEmptyCanvas(page, { x: 120, y: 120 });
    await doubleClickItem(page, 'crop-scaled-image');
    let cropSession = await expectCropMode(page);
    expect(cropSession.previewItem).toMatchObject(drawnBox);
    expect(cropSession.crop.x).toBeCloseTo(55, 5);

    await test.step('pan the picture under the crop frame', async () => {
      // 100 px keeps every edge and the centre of the picture clear of a
      // snap (the stage is 1024 wide).
      const cropCenter = { x: 500, y: 380 };
      await dragEmptyCanvas(page, cropCenter, { x: cropCenter.x + 100, y: cropCenter.y });

      cropSession = await expectCropMode(page);
      expect(cropSession.crop.x).toBeLessThan(54);
      expect(cropSession.previewItem).toMatchObject(drawnBox);
    });

    await test.step('drag the left crop handle in; the right edge stays put', async () => {
      const handle = cropSession.cropHandlePoints?.['middle-left'];
      if (!handle) {
        throw new Error('Expected a crop left handle.');
      }
      await dragEmptyCanvas(page, handle, { x: handle.x + 40, y: handle.y });

      cropSession = await expectCropMode(page);
      expect(cropSession.previewItem.x).toBeGreaterThan(330);
      expect(cropSession.previewItem.x + cropSession.previewItem.width).toBeCloseTo(700, 5);
      expect(cropSession.previewItem.height).toBeCloseTo(360, 5);
    });

    const committedLeft = cropSession.previewItem.x;
    await test.step('double-click to commit', async () => {
      // The crop frame takes any press within 400 ms of the pan's press as
      // the second click of a double-click. Wait that out, so this is a
      // double-click of its own and not one click and a stray second one.
      await page.waitForTimeout(410);
      await doubleClickCanvas(page, {
        x: committedLeft + cropSession.previewItem.width / 2,
        y: 380,
      });
      await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();
    });

    // The box is drawn where crop mode left it, and still at 200%.
    const documentItem = (await readState(page)).documentItem!;
    expect(documentItem.x).toBeCloseTo(committedLeft, 5);
    expect(documentItem.x + documentItem.width).toBeCloseTo(700, 5);
    expect(documentItem.height).toBeCloseTo(360, 5);
    // Selecting the image again folded the Geometry section away.
    await page.getByRole('button', { name: 'Geometry' }).click();
    await expect(widthPercent).toHaveValue('200');

    const savedProject = await saveAndReadProject(page);
    const savedImage = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'crop-scaled-image',
    ) as { x: number; width: number; height: number; scaleX: number; scaleY: number };
    expect(savedImage.scaleX).toBe(2);
    expect(savedImage.scaleY).toBe(1);
    expect(savedImage.x + savedImage.width * savedImage.scaleX).toBeCloseTo(700, 5);
    expect(savedImage.height).toBeCloseTo(360, 5);
  });

  test('IC-08 IC-09 IC-10 supports full-image resize and rotate inside crop mode, and Escape cancels the session', async ({
    page,
  }) => {
    const image = createImageFixture({
      id: 'crop-transform-image',
      name: 'Transform Image',
      x: 520,
      y: 320,
      crop: {
        x: 20,
        y: 10,
        width: 100,
        height: 60,
      },
    });

    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([image]),
      'crop-transform-cancel.json',
    );

    await doubleClickItem(page, 'crop-transform-image');

    // The whole picture is 160 source px drawn at 160 / 100 canvas px each: 256 wide.
    let cropSession = await expectCropMode(page);
    expect(cropSession.fullImageItem.rotation).toBe(0);
    expect(cropSession.fullImageItem.width).toBe(256);
    const fullResizeHandle = cropSession.fullImageHandlePoints?.['middle-right'];
    if (!fullResizeHandle) {
      throw new Error('Expected a full-image resize handle.');
    }
    await dragEmptyCanvas(
      page,
      fullResizeHandle,
      { x: fullResizeHandle.x + 40, y: fullResizeHandle.y },
      { ctrlKey: true },
    );

    cropSession = await expectCropMode(page);
    expect(cropSession.fullImageItem.width).toBe(296);

    const fullRotater = cropSession.fullImageHandlePoints?.rotater;
    if (!fullRotater) {
      throw new Error('Expected a full-image rotater.');
    }
    const turnTo = {
      x: cropSession.fullImageItem.x + cropSession.fullImageItem.width + 40,
      y: cropSession.fullImageItem.y + cropSession.fullImageItem.height / 2,
    };
    const turn = turnAbout(middleOf(cropSession.fullImageItem), fullRotater, turnTo);
    await dragEmptyCanvas(page, fullRotater, turnTo);

    cropSession = await expectCropMode(page);
    expect(cropSession.fullImageItem.rotation).toBeCloseTo(turn, 5);

    await page.keyboard.press('Escape');
    await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();

    const savedProject = await saveAndReadProject(page);
    const savedImage = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'crop-transform-image',
    );
    expect(savedImage).toMatchObject({
      id: 'crop-transform-image',
      rotation: 0,
      crop: {
        x: 20,
        y: 10,
        width: 100,
        height: 60,
      },
    });
  });

  test('IC-23 Reset crop squeezes the whole image into its crop box, straight from crop mode', async ({
    page,
  }) => {
    // Big enough that, at the zoom the canvas opens with, the image is still
    // far wider on screen than a selection handle's hit area after both crops
    // below. On a smaller image the handles close over its centre as soon as
    // it is selected, and the second click of a double-click lands on a handle.
    const imageWidth = 480;
    const imageHeight = 270;
    const image = createImageFixture({
      id: 'reset-crop-image',
      name: 'Reset Crop Image',
      x: 280,
      y: 320,
      width: imageWidth,
      height: imageHeight,
      originalWidth: imageWidth,
      originalHeight: imageHeight,
      crop: { x: 0, y: 0, width: imageWidth, height: imageHeight },
    });
    const readSavedImage = async () => {
      const savedProject = await saveAndReadProject(page);
      return collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
        (item) => item.id === 'reset-crop-image',
      );
    };
    /** Drags the crop box's right edge 80px to the left. */
    const cropFromTheRight = async () => {
      await doubleClickItem(page, 'reset-crop-image');
      const cropSession = await expectCropMode(page);
      const handle = cropSession.cropHandlePoints?.['middle-right'];
      if (!handle) {
        throw new Error('Expected a crop right handle.');
      }
      await dragEmptyCanvas(page, handle, { x: handle.x - 80, y: handle.y });
      const { x, y, width, height } = (await expectCropMode(page)).previewItem;
      return { x, y, width, height };
    };

    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([image]), 'reset-crop.json');

    await clickItem(page, 'reset-crop-image');
    await openPropertiesTab(page);
    const resetCrop = page.getByRole('button', { name: 'Reset crop' });
    await expect(resetCrop).toBeDisabled();

    const croppedBox = await cropFromTheRight();
    expect(croppedBox.width).toBeLessThan(imageWidth - 40);
    expect(croppedBox.height).toBe(imageHeight);

    // Still in crop mode: the button already knows about the crop.
    await expect(resetCrop).toBeEnabled();
    await resetCrop.click();
    await expect(resetCrop).toBeDisabled();

    // The box stays as cropped, and the whole picture now fills it.
    const cropSession = await expectCropMode(page);
    expect(cropSession.previewItem).toMatchObject(croppedBox);
    expect(cropSession.fullImageItem).toMatchObject(croppedBox);

    await clickEmptyCanvas(page, { x: 120, y: 120 });
    await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();
    const squeezed = await readSavedImage();
    expect(squeezed).toMatchObject({
      ...croppedBox,
      crop: { x: 0, y: 0, width: imageWidth, height: imageHeight },
      sourceTransform: { x: 0, y: 0, width: croppedBox.width, height: imageHeight, rotation: 0 },
    });

    // Escape still puts back the image crop mode started with, Reset crop included.
    const recroppedBox = await cropFromTheRight();
    expect(recroppedBox.width).toBeLessThan(croppedBox.width);
    await expect(resetCrop).toBeEnabled();
    await resetCrop.click();
    await expect(resetCrop).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();
    expect(await readSavedImage()).toMatchObject({
      ...croppedBox,
      sourceTransform: { x: 0, y: 0, width: croppedBox.width, height: imageHeight, rotation: 0 },
    });
  });

  test('ST-30 a crop drag released over a disabled control (Reset crop) keeps the pan', async ({ page }) => {
    // Chromium sends a disabled button the pointerup of a release over it but
    // no mouseup, and the next move has no button held. Uncropped, so Reset
    // crop stays disabled until the pan is written. The image spans
    // (280,320)-(760,590).
    const image = createImageFixture({
      id: 'release-over-disabled-image',
      name: 'Release Over Disabled Image',
      x: 280,
      y: 320,
      width: 480,
      height: 270,
      originalWidth: 480,
      originalHeight: 270,
      crop: { x: 0, y: 0, width: 480, height: 270 },
    });

    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([image]), 'release-over-disabled.json');
    await clickItem(page, 'release-over-disabled-image');
    await openPropertiesTab(page);
    const resetCrop = page.getByRole('button', { name: 'Reset crop' });
    await resetCrop.scrollIntoViewIfNeeded();
    await expect(resetCrop).toBeDisabled();

    await doubleClickItem(page, 'release-over-disabled-image');
    const before = (await expectCropMode(page)).fullImageItem.x;
    const press = await canvasPointToPage(page, { x: 520, y: 455 });
    const button = await resetCrop.boundingBox();
    if (!button) {
      throw new Error('Expected Reset crop on screen.');
    }
    // Fractional, as real input is at most device pixel ratios.
    const over = { x: button.x + button.width / 2 + 0.37, y: button.y + button.height / 2 + 0.61 };

    await page.mouse.move(Math.round(press.x), Math.round(press.y));
    await page.mouse.down();
    await page.mouse.move(Math.round(press.x) + 30, Math.round(press.y), { steps: 4 });
    await page.mouse.move(over.x, over.y, { steps: 12 });
    // Let the last move render before reading the drag's position.
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0)))),
    );
    const during = (await expectCropMode(page)).fullImageItem;
    // By the pointer's travel across, in canvas px.
    const { zoom } = (await readState(page)).viewport;
    expect(during.x).toBeCloseTo(before + (over.x - Math.round(press.x)) / zoom, 3);
    await expect(resetCrop).toBeDisabled();
    await page.mouse.up();
    // The first move after the release has no button held.
    await page.mouse.move(Math.round(press.x), Math.round(press.y), { steps: 4 });

    // The pan was written where the drag left it, and crop mode carries on.
    await expect(resetCrop).toBeEnabled();
    const after = await expectCropMode(page);
    expect(after.fullImageItem.x).toBe(during.x);
    expect(after.fullImageItem.y).toBe(during.y);
  });

  // The declared commit "Hand or Space over crop targets" (4.5): in crop
  // mode, a drag on the picture with Space held pans the view, as Space does
  // everywhere else, and the crop stays as it was. Before, crop mode's
  // targets checked only the button and the drag moved the picture.
  test('VP-13 in crop mode, a drag on the picture with Space held pans the view and leaves the crop alone', async ({
    page,
  }) => {
    const image = createImageFixture({
      id: 'space-pan-image',
      name: 'Space Pan Image',
      x: 280,
      y: 320,
      width: 480,
      height: 270,
      originalWidth: 480,
      originalHeight: 270,
      crop: { x: 0, y: 0, width: 480, height: 270 },
    });
    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([image]), 'space-pan-crop.json');
    await doubleClickItem(page, 'space-pan-image');
    const before = await expectCropMode(page);
    const viewportBefore = (await readState(page)).viewport;

    const press = await canvasPointToPage(page, { x: 520, y: 455 });
    await page.mouse.move(Math.round(press.x), Math.round(press.y));
    await page.keyboard.down('Space');
    await page.mouse.down();
    await page.mouse.move(Math.round(press.x) + 120, Math.round(press.y) + 60, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.up('Space');

    const after = await expectCropMode(page);
    const viewportAfter = (await readState(page)).viewport;
    // By the pointer's travel, on whole device pixels.
    const panned = await pannedBy(page, viewportBefore, { x: 120, y: 60 });
    expect(viewportAfter.panX).toBeCloseTo(panned.panX, 5);
    expect(viewportAfter.panY).toBeCloseTo(panned.panY, 5);
    expect({ x: after.fullImageItem.x, y: after.fullImageItem.y }).toEqual({ x: before.fullImageItem.x, y: before.fullImageItem.y });
  });

  test('IC-14 Escape in an inspector field stays with the field and keeps crop mode active', async ({
    page,
  }) => {
    const image = createImageFixture({
      id: 'crop-escape-field-image',
      name: 'Escape Field Image',
      x: 520,
      y: 320,
    });

    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([image]),
      'crop-escape-field.json',
    );

    await doubleClickItem(page, 'crop-escape-field-image');
    await expectCropMode(page);

    await openPropertiesTab(page);
    const opacityInput = page.getByRole('spinbutton', { name: 'Opacity value' });
    await opacityInput.click();
    await expect(opacityInput).toBeFocused();
    await expectCropMode(page);

    await opacityInput.press('Escape');
    // Give a stray cancel a frame to land before checking it didn't.
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    await expectCropMode(page);

    // With focus off the field, Escape cancels the crop as before.
    await opacityInput.blur();
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();
  });

  test('IC-26 Escape with a menu open in crop mode closes the menu, and a second Escape leaves crop mode', async ({
    page,
  }) => {
    const image = createImageFixture({
      id: 'crop-escape-menu-image',
      name: 'Escape Menu Image',
      x: 520,
      y: 320,
    });

    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([image]), 'crop-escape-menu.json');

    await doubleClickItem(page, 'crop-escape-menu-image');
    await expectCropMode(page);

    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const exportMenu = page.getByRole('group', { name: 'Export actions' });
    await expect(exportMenu).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(exportMenu).toBeHidden();
    // Give a stray cancel a frame to land before checking it didn't.
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    await expectCropMode(page);

    await page.keyboard.press('Escape');
    await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();
  });

  test('IC-10 keeps the crop frame fixed while crop-mode rotation commits a source-only transform', async ({
    page,
  }) => {
    const image = createImageFixture({
      id: 'crop-source-rotate-image',
      name: 'Source Rotate Image',
      x: 520,
      y: 320,
      crop: {
        x: 20,
        y: 10,
        width: 100,
        height: 60,
      },
      sourceTransform: {
        x: -32,
        y: -15,
        width: 256,
        height: 135,
        rotation: 0,
      },
    });

    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([image]),
      'crop-source-rotate.json',
    );

    await doubleClickItem(page, 'crop-source-rotate-image');

    let cropSession = await expectCropMode(page);
    const initialTopLeft = cropSession.cropHandleViewportPoints?.['top-left'];
    const initialBottomRight = cropSession.cropHandleViewportPoints?.['bottom-right'];
    const fullRotater = cropSession.fullImageHandlePoints?.rotater;
    if (!initialTopLeft || !initialBottomRight || !fullRotater) {
      throw new Error('Expected crop and full-image handles.');
    }

    const turnTo = {
      x: cropSession.fullImageItem.x + cropSession.fullImageItem.width + 40,
      y: cropSession.fullImageItem.y + cropSession.fullImageItem.height / 2,
    };
    const turn = turnAbout(middleOf(cropSession.fullImageItem), fullRotater, turnTo);
    await dragEmptyCanvas(page, fullRotater, turnTo);

    cropSession = await expectCropMode(page);
    expect(cropSession.fullImageItem.rotation).toBeCloseTo(turn, 5);
    expect(cropSession.previewItem.rotation).toBe(0);
    expect(cropSession.cropHandleViewportPoints?.['top-left']?.x).toBeCloseTo(initialTopLeft.x, 1);
    expect(cropSession.cropHandleViewportPoints?.['top-left']?.y).toBeCloseTo(initialTopLeft.y, 1);
    expect(cropSession.cropHandleViewportPoints?.['bottom-right']?.x).toBeCloseTo(initialBottomRight.x, 1);
    expect(cropSession.cropHandleViewportPoints?.['bottom-right']?.y).toBeCloseTo(initialBottomRight.y, 1);

    await doubleClickCanvas(page, {
      x: cropSession.previewItem.x + cropSession.previewItem.width / 2,
      y: cropSession.previewItem.y + cropSession.previewItem.height / 2,
    });
    await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();

    const savedProject = await saveAndReadProject(page);
    const savedImage = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'crop-source-rotate-image',
    ) as {
      rotation: number;
      sourceTransform?: { rotation: number };
    } | undefined;
    expect(savedImage).toBeDefined();
    expect(savedImage?.rotation).toBe(0);
    expect(savedImage?.sourceTransform?.rotation).toBeCloseTo(turn, 5);

    await openFreshEditor(page);
    await uploadProject(page, savedProject as Record<string, unknown>, 'crop-source-rotate-reload.json');

    await doubleClickItem(page, 'crop-source-rotate-image');

    cropSession = await expectCropMode(page);
    expect(cropSession.fullImageItem.rotation).toBeCloseTo(turn, 5);
    expect(cropSession.cropHandleViewportPoints?.['top-left']?.x).toBeCloseTo(initialTopLeft.x, 1);
    expect(cropSession.cropHandleViewportPoints?.['top-left']?.y).toBeCloseTo(initialTopLeft.y, 1);
  });

  test('KB-17 in crop mode, undo works between crop drags and waits while a handle is dragged', async ({ page }) => {
    const image = createImageFixture({
      id: 'undo-crop-image',
      x: 520,
      y: 320,
      width: 160,
      height: 90,
      crop: { x: 20, y: 10, width: 100, height: 60 },
    });
    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([image]), 'crop-undo.json');
    await doubleClickItem(page, 'undo-crop-image');

    const cropWidth = async () => (await expectCropMode(page)).crop.width;
    const rightHandle = async () => {
      const handle = (await expectCropMode(page)).cropHandlePoints?.['middle-right'];
      if (!handle) {
        throw new Error('Expected a crop right handle.');
      }
      return handle;
    };

    await test.step('a finished crop drag is undone and redone, and crop mode carries on', async () => {
      expect(await cropWidth()).toBe(100);
      const handle = await rightHandle();
      await dragEmptyCanvas(page, handle, { x: handle.x + 24, y: handle.y });
      await expect.poll(cropWidth).toBeGreaterThan(100);
      const widened = await cropWidth();

      await page.keyboard.press('ControlOrMeta+z');
      await expect.poll(cropWidth).toBe(100);
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await expect.poll(cropWidth).toBe(widened);
    });

    await test.step('Ctrl+Z while a crop handle is held is ignored', async () => {
      const before = await cropWidth();
      const handle = await rightHandle();
      const [start, end] = await canvasPointsToPage(page, [handle, { x: handle.x + 24, y: handle.y }]);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      const steps = 8;
      for (let step = 1; step <= steps; step += 1) {
        await page.mouse.move(start.x + ((end.x - start.x) * step) / steps, start.y);
        if (step === 4) {
          await page.keyboard.press('ControlOrMeta+z');
        }
      }
      await page.mouse.up();
      await expect.poll(cropWidth).toBeGreaterThan(before);

      // One undo takes back only this drag: the step before it is still there.
      await page.keyboard.press('ControlOrMeta+z');
      await expect.poll(cropWidth).toBe(before);
    });
  });
});

test.describe('Image with its picture turned inside its frame', () => {
  type Ink = 'cyan' | 'orange' | 'other';

  /** Export > PNG and name the colour of the image fixture at each point of the frame at (520, 320). */
  async function exportAndSampleFrame(page: Page, framePoints: Array<{ x: number; y: number }>): Promise<Ink[]> {
    const pixels = await exportPngPixels(
      page,
      framePoints.map((point) => ({ x: 520 + point.x, y: 320 + point.y })),
    );
    return pixels.map(({ r, g, b }) => {
      // The fixture's circle is #22d3ee, its rounded rectangle #f97316.
      if (r < 90 && g > 170 && b > 190) return 'cyan';
      if (r > 200 && g > 70 && g < 160 && b < 80) return 'orange';
      return 'other';
    });
  }

  // Bug #22: an uneven resize stretched a quarter-turned picture along the
  // frame's axes in its own, so it no longer filled the frame: part of the
  // frame was left empty and the rest of the picture was cut off.
  test('IC-24 a side-handle resize stretches the turned picture with its frame', async ({ page }) => {
    // The 160x90 picture turned 90 degrees fills a 90x160 frame: picture
    // (u, v) is drawn at frame (90 - v, u).
    const image = createImageFixture({
      id: 'turned-image',
      width: 90,
      height: 160,
      preserveAspectRatio: false,
      sourceTransform: { x: 90, y: 0, width: 160, height: 90, rotation: 90 },
    });
    await openFreshEditor(page);
    await uploadProject(
      page,
      { ...createGroupedProjectDocument([image]), background: '#ffffffff' },
      'image-turned-resize.json',
    );
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(1);

    await clickItem(page, 'turned-image');
    await expect.poll(async () => hasShapeHandles(await readState(page))).toBe(true);
    const handle = await pointOf(page, 'handle:middle-right');
    const end = await canvasPointToPage(page, { x: 520 + 180, y: 320 + 80 });
    await page.mouse.move(handle.x, handle.y);
    await page.mouse.down();
    await page.mouse.move(end.x, handle.y, { steps: 18 });
    await page.mouse.up();

    const saved = collectLeafNodes((await saveAndReadProject(page)).nodes as Array<Record<string, unknown>>).find(
      (node) => node.id === 'turned-image',
    );
    const width = Number(saved?.width);
    expect(width).toBeGreaterThan(170);
    expect(width).toBeLessThan(190);
    expect(Number(saved?.height)).toBe(160);

    // Stretched across with the frame, the picture still fills it: picture
    // (u, v) is now at frame (width - v * width / 90, u). Picture row v = 40
    // runs through the circle (centre (45, 45), radius 24) and the orange
    // block (x 82 to 124, y 20 to 70).
    const x = width - (40 * width) / 90;
    expect(await exportAndSampleFrame(page, [{ x, y: 45 }, { x, y: 115 }])).toEqual(['cyan', 'orange']);
    // The frame's far left still shows the picture (its dark background), not the canvas.
    const [corner] = await exportPngPixels(page, [{ x: 520 + 3, y: 320 + 3 }]);
    expect(corner.r + corner.g + corner.b).toBeLessThan(200);
  });
});
test.describe('Image removed during crop mode', () => {
  /** On-screen pixels in the box (canvas coordinates) with the cyan of the image fixture's circle (#22d3ee). */
  async function countCyanPixelsOnScreen(page: Page, box: { x: number; y: number; width: number; height: number }) {
    const [topLeft, bottomRight] = await canvasPointsToPage(page, [
      { x: box.x, y: box.y },
      { x: box.x + box.width, y: box.y + box.height },
    ]);
    const screenshot = await page.screenshot({
      clip: { x: topLeft.x, y: topLeft.y, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y },
      scale: 'css',
    });
    return page.evaluate(async (base64) => {
      const context = await window.__bbDecodeImage!(`data:image/png;base64,${base64}`);
      const canvas = context.canvas;
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] < 90 && data[i + 1] > 170 && data[i + 2] > 190) count += 1;
      }
      return count;
    }, screenshot.toString('base64'));
  }

  /** Double-click the image on the canvas with the mouse and wait for crop mode. */
  async function enterCropModeFromCanvas(page: Page, box: { x: number; y: number; width: number; height: number }) {
    const centre = await canvasPointToPage(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await page.mouse.dblclick(centre.x, centre.y);
    await expectCropMode(page);
    // The crop frame and the dimmed whole image both show the picture.
    await expect.poll(() => countCyanPixelsOnScreen(page, box)).toBeGreaterThan(20);
  }

  /** Crop mode ended with the image: no crop session, no crop handles, nothing of the image left on screen. */
  async function expectCropModeGoneWithImage(page: Page, id: string, box: { x: number; y: number; width: number; height: number }) {
    await expect(page.getByTestId(`layers-row-${id}`)).toHaveCount(0);
    await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();
    expect((await readState(page)).sessionKind ?? null).not.toBe('image-crop');
    await expect.poll(() => countCyanPixelsOnScreen(page, box)).toBe(0);
    expect(await isMounted(page, 'crop-handle:top-left')).toBe(false);
    expect(await isMounted(page, 'crop-full-handle:rotater')).toBe(false);
  }

  // Bug #23: nothing ended a crop session whose image was gone, so a copy of
  // the image stayed on the canvas with live crop handles.
  for (const removal of ['Delete', 'Backspace', 'Cut'] as const) {
    test(`IC-25 ${removal} ends crop mode along with the image`, async ({ page }) => {
      const box = { x: 520, y: 320, width: 160, height: 90 };
      const image = createImageFixture({ id: 'crop-removed-image', ...box });
      await openFreshEditor(page);
      await uploadProject(page, { ...createGroupedProjectDocument([image]), background: '#ffffffff' }, 'crop-removed.json');
      await openLayersTab(page);
      await enterCropModeFromCanvas(page, box);

      if (removal === 'Cut') {
        await cutSelectionToClipboardPayload(page);
      } else {
        await page.keyboard.press(removal);
      }

      await expectCropModeGoneWithImage(page, 'crop-removed-image', box);
    });
  }

  test('IC-25 undoing the paste of an image ends crop mode along with it', async ({ page }) => {
    await openFreshEditor(page);
    expect((await pasteImageClipboardFile(page)).defaultPrevented).toBe(true);
    const saved = collectLeafNodes((await saveAndReadProject(page)).nodes as Array<Record<string, unknown>>);
    expect(saved).toHaveLength(1);
    const pasted = saved[0];
    const box = {
      x: Number(pasted.x),
      y: Number(pasted.y),
      width: Number(pasted.width),
      height: Number(pasted.height),
    };
    await openLayersTab(page);
    await enterCropModeFromCanvas(page, box);

    await page.keyboard.press('ControlOrMeta+z');

    await expectCropModeGoneWithImage(page, String(pasted.id), box);
  });
});
