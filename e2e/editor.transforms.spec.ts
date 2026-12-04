import { expect, test } from './support/test';

import {
  collectLeafNodes,
  createImageFixture,
  createLineFixture,
  createProjectDocument,
  createRectangleFixture,
  createTextFixture,
  savedLineEnds,
} from './support/fixtures';
import { openFreshEditor } from './support/startup';
import {
  clickEmptyCanvas,
  clickItem,
  dragCanvasWithModifier,
  dragEmptyCanvas,
  dragHandle,
  dragHandleToCanvasPoint,
  dragItemTo,
  middleDragCanvas,
  moveMouseToCanvasPoint,
  pressHandle,
  releaseMouse,
} from './support/canvas';
import { openLayersTab, openPropertiesTab } from './support/panels';
import { saveAndReadProject, uploadProject } from './support/files';
import { hasLineHandles, hasShapeHandles, isMounted, pointOf, readState } from './support/harness';
import { mapPointBetweenFrames } from './support/rotatedGroups';

test.describe('editor transforms', () => {
  test('ST-01 ST-02 drags and resizes a rectangle through real canvas interactions', async ({ page }) => {
    const rectangle = createRectangleFixture({
      id: 'drag-resize-rect',
      x: 140,
      y: 140,
      width: 200,
      height: 120,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rectangle]), 'drag-resize-rect.json');

    await test.step('ST-01: drag', async () => {
      await clickItem(page, 'drag-resize-rect');
      await openPropertiesTab(page);
      await expect(page.getByRole('heading', { name: 'Rectangle' })).toBeVisible();

      await dragItemTo(page, 'drag-resize-rect', 420, 300);

      await openPropertiesTab(page);
      await expect(page.getByRole('heading', { name: 'Rectangle' })).toBeVisible();

      const savedProject = await saveAndReadProject(page);
      const savedItem = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
        (item) => item.id === 'drag-resize-rect'
      );
      expect(savedItem).toBeDefined();
      expect(Number(savedItem?.x)).toBeGreaterThan(200);
      expect(Number(savedItem?.y)).toBeGreaterThan(200);
      expect(Number(savedItem?.width)).toBe(200);
      expect(Number(savedItem?.height)).toBe(120);
    });

    await test.step('ST-02: resize', async () => {
      // A real mouse drag from where the scene draws the handle.
      const handleCenter = await pointOf(page, 'handle:middle-right');
      await page.mouse.move(handleCenter.x, handleCenter.y);
      await page.mouse.down();
      await page.mouse.move(handleCenter.x + 120, handleCenter.y, { steps: 18 });
      await page.mouse.up();

      await openPropertiesTab(page);
      await expect(page.getByRole('heading', { name: 'Rectangle' })).toBeVisible();

      const savedProject = await saveAndReadProject(page);
      const savedItem = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
        (item) => item.id === 'drag-resize-rect'
      );
      expect(savedItem).toBeDefined();
      expect(Number(savedItem?.width)).toBeGreaterThan(280);
      expect(Number(savedItem?.rotation)).toBe(0);
    });
  });

  test('ST-04 ST-05 ST-06 drags, resizes, and rotates a text item through real canvas interactions', async ({
    page,
  }) => {
    const text = createTextFixture({
      id: 'transform-text',
      x: 160,
      y: 140,
      width: 260,
      height: 92,
      text: 'Transform text',
      zIndex: 0,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([text]), 'transform-text.json');

    // ST-04: Select and drag
    await clickItem(page, 'transform-text');
    await openPropertiesTab(page);
    await expect(page.getByLabel('Text content')).toBeVisible();

    await dragItemTo(page, 'transform-text', 410, 266);
    await openPropertiesTab(page);
    await expect(page.getByLabel('Text content')).toBeVisible();

    let savedProject = await saveAndReadProject(page);
    let savedText = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'transform-text'
    );
    expect(Number(savedText?.x)).toBeGreaterThan(250);
    expect(Number(savedText?.y)).toBeGreaterThan(200);

    // ST-05: Resize via the middle-right handle, a real drag from where the scene draws it
    const handlePageCenter = await pointOf(page, 'handle:middle-right');
    await page.mouse.move(handlePageCenter.x, handlePageCenter.y);
    await page.mouse.down();
    await page.mouse.move(handlePageCenter.x + 100, handlePageCenter.y, { steps: 18 });
    await page.mouse.up();

    savedProject = await saveAndReadProject(page);
    savedText = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'transform-text'
    );
    expect(Number(savedText?.width)).toBeGreaterThan(320);

    // ST-06: Rotate via rotater handle
    const rotaterPageCenter = await pointOf(page, 'handle:rotater');
    await page.mouse.move(rotaterPageCenter.x, rotaterPageCenter.y);
    await page.mouse.down();
    await page.mouse.move(rotaterPageCenter.x + 120, rotaterPageCenter.y + 80, { steps: 18 });
    await page.mouse.up();

    savedProject = await saveAndReadProject(page);
    savedText = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'transform-text'
    );
    expect(Math.abs(Number(savedText?.rotation))).toBeGreaterThan(10);
  });

  test('ST-03 rotates a selected rectangle by its rotater, showing the turn while it is dragged', async ({ page }) => {
    const rectangle = createRectangleFixture({ id: 'rotate-rect', x: 140, y: 140, width: 200, height: 120 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rectangle]), 'rotate-rect.json');
    await clickItem(page, 'rotate-rect');
    await expect.poll(async () => hasShapeHandles(await readState(page))).toBe(true);

    // Take the rotater, above the top edge, round to the right of the box.
    await pressHandle(page, 'handle:rotater');
    await moveMouseToCanvasPoint(page, { x: 520, y: 200 });
    await expect.poll(async () => (await readState(page)).sessionKind).toBe('rotate');
    // The preview turns before the release.
    await expect.poll(async () => Math.abs((await readState(page)).previewItem?.rotation ?? 0)).toBeGreaterThan(45);
    await releaseMouse(page);

    const saved = collectLeafNodes((await saveAndReadProject(page)).nodes as Array<Record<string, unknown>>);
    const rotated = saved.find((item) => item.id === 'rotate-rect');
    expect(Math.abs(Number(rotated?.rotation))).toBeGreaterThan(45);
    // Turning changes the turn alone, not the size.
    expect(rotated).toMatchObject({ width: 200, height: 120 });
  });

  test('ST-14 a Shift-drag of a selected item keeps it on one axis', async ({ page }) => {
    const rectangle = createRectangleFixture({ id: 'axis-rect', x: 140, y: 140, width: 200, height: 120 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rectangle]), 'axis-rect.json');
    await clickItem(page, 'axis-rect');
    await expect.poll(async () => hasShapeHandles(await readState(page))).toBe(true);

    // Mostly to the right, a little down: Shift keeps the drag horizontal.
    await dragItemTo(page, 'axis-rect', 240 + 300, 200 + 60, { shiftKey: true });

    const saved = collectLeafNodes((await saveAndReadProject(page)).nodes as Array<Record<string, unknown>>);
    const moved = saved.find((item) => item.id === 'axis-rect');
    expect(Number(moved?.x)).toBeGreaterThan(140 + 200);
    expect(Number(moved?.y)).toBe(140);
    // The Shift press on the selected item did not take it out of the selection.
    expect((await readState(page)).selectedNodeIds).toEqual(['axis-rect']);
  });

  test('ST-10 ST-11 ST-12 drags a line body and its endpoints through real canvas interactions', async ({
    page,
  }) => {
    const line = createLineFixture({
      id: 'transform-line',
      x: 140,
      y: 520,
      startX: 140,
      startY: 520,
      endX: 380,
      endY: 560,
      width: 240,
      height: 40,
      zIndex: 0,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([line]), 'transform-line.json');

    // ST-10: Select and drag the line body
    await clickItem(page, 'transform-line');
    const stageDebug = await readState(page);
    expect(hasLineHandles(stageDebug)).toBe(true);

    // The line is too short on screen here to show the "+" that splits it, so
    // dragging it by its middle still moves it.
    await dragItemTo(page, 'transform-line', 360, 620);

    let savedProject = await saveAndReadProject(page);
    let savedLine = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'transform-line'
    );
    expect(savedLineEnds(savedLine).startX).toBeGreaterThan(200);
    expect(savedLineEnds(savedLine).startY).toBeGreaterThan(580);
    expect(savedLineEnds(savedLine).endX).toBeGreaterThan(440);
    expect(savedLineEnds(savedLine).endY).toBeGreaterThan(620);

    // ST-11: Drag start endpoint
    const startX = savedLineEnds(savedLine).startX;
    await dragHandle(page, 'transform-line', 'line-start', -80, 40);

    savedProject = await saveAndReadProject(page);
    savedLine = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'transform-line'
    );
    expect(savedLineEnds(savedLine).startX).toBeLessThan(startX - 40);

    // ST-12: Drag end endpoint
    const endX = savedLineEnds(savedLine).endX;
    await dragHandle(page, 'transform-line', 'line-end', 80, -30);

    savedProject = await saveAndReadProject(page);
    savedLine = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'transform-line'
    );
    expect(savedLineEnds(savedLine).endX).toBeGreaterThan(endX + 40);
  });

  test('ST-07 ST-08 ST-09 supports image transform flows through real canvas interaction', async ({
    page,
  }) => {
    const image = createImageFixture({
      id: 'transform-image',
      x: 520,
      y: 280,
      width: 160,
      height: 90,
      zIndex: 0,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([image]), 'transform-image.json');

    // ST-07: Select and drag
    await clickItem(page, image.id);
    await expect.poll(async () => hasShapeHandles(await readState(page))).toBe(true);
    await openPropertiesTab(page);
    await expect(page.getByLabel('Preserve aspect ratio')).toBeVisible();

    await dragItemTo(page, image.id, 720, 405);

    // ST-08: Resize via real handle bounding box
    const resizeAt = await pointOf(page, 'handle:middle-right');
    await page.mouse.move(resizeAt.x, resizeAt.y);
    await page.mouse.down();
    await page.mouse.move(resizeAt.x + 120, resizeAt.y, { steps: 18 });
    await page.mouse.up();

    // ST-09: Rotate via real rotater bounding box
    const rotaterAt = await pointOf(page, 'handle:rotater');
    await page.mouse.move(rotaterAt.x, rotaterAt.y);
    await page.mouse.down();
    await page.mouse.move(rotaterAt.x + 140, rotaterAt.y + 80, { steps: 18 });
    await page.mouse.up();

    // Verify selection survived all transforms
    await openPropertiesTab(page);
    await expect(page.getByLabel('Preserve aspect ratio')).toBeVisible();

    const savedProject = await saveAndReadProject(page);

    const savedImage = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'transform-image',
    ) as {
      id: string;
      x: number;
      width: number;
      height: number;
      rotation: number;
      sourceTransform?: {
        x: number;
        y: number;
        width: number;
        height: number;
        rotation: number;
      };
    } | undefined;
    expect(savedImage).toEqual(expect.objectContaining({ id: 'transform-image' }));
    expect(Number(savedImage?.x)).toBeGreaterThan(620);
    expect(Number(savedImage?.width)).toBeGreaterThan(240);
    expect(Math.abs(Number(savedImage?.rotation))).toBeGreaterThan(10);
    expect(savedImage?.sourceTransform?.width).toBeCloseTo(Number(savedImage?.width), 5);
    expect(savedImage?.sourceTransform?.height).toBeCloseTo(Number(savedImage?.height), 5);
    expect(savedImage?.sourceTransform?.rotation).toBe(0);
  });

  test('ST-13a snaps a rotated item using its AABB, not its unrotated bounds', async ({ page }) => {
    // A 200x100 rect at (100,300) rotated 45° has AABB right edge ≈ 241.4.
    // Unrotated right edge would be at 300. Sibling left is at 480.
    // We drag so AABB right overshoots 480 by ~5px → AABB snap fires.
    // No unrotated edge is near any snap target, proving AABB is used.
    const movable = createRectangleFixture({
      id: 'rotated-snap',
      x: 100,
      y: 300,
      width: 200,
      height: 100,
      rotation: 45,
      zIndex: 0,
    });
    const sibling = createRectangleFixture({
      id: 'snap-target',
      x: 480,
      y: 300,
      width: 240,
      height: 120,
      fill: '#0ea5e9',
      stroke: '#0369a1ff',
      zIndex: 1,
    });

    const clickPoint = { x: 135, y: 406 };
    const dragTarget = { x: clickPoint.x + 244, y: clickPoint.y };
    const document = createProjectDocument([movable, sibling]);

    await openFreshEditor(page);
    await uploadProject(page, document, 'rotated-snap-enabled.json');
    await dragEmptyCanvas(page, clickPoint, dragTarget);
    const snappedProject = await saveAndReadProject(page);

    await openFreshEditor(page);
    await uploadProject(page, document, 'rotated-snap-disabled.json');
    await dragCanvasWithModifier(page, 'Control', clickPoint, dragTarget);
    const unsnappedProject = await saveAndReadProject(page);

    const snappedItem = collectLeafNodes(snappedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'rotated-snap',
    );
    const unsnappedItem = collectLeafNodes(unsnappedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'rotated-snap',
    );

    expect(snappedItem).toBeDefined();
    expect(unsnappedItem).toBeDefined();
    // Snap pulls item leftward to align AABB right edge with sibling left (480)
    expect(Number(snappedItem?.x)).toBeLessThan(Number(unsnappedItem?.x));
    // AABB right = item.x + 141.42 for this geometry; snapped AABB right = 480
    expect(Number(snappedItem?.x)).toBeCloseTo(339, 0);
  });

  test('ST-13 disables snapping during a control-modified item drag', async ({ page }) => {
    const movable = createRectangleFixture({
      id: 'snap-movable',
      x: 200,
      y: 120,
      width: 240,
      height: 120,
      zIndex: 0,
    });
    const sibling = createRectangleFixture({
      id: 'snap-sibling',
      x: 480,
      y: 120,
      width: 240,
      height: 120,
      fill: '#0ea5e9',
      stroke: '#0369a1ff',
      zIndex: 1,
    });

    const document = createProjectDocument([movable, sibling]);

    // Original test dragged from canvas (300,180) to (584,180) — a 284px
    // delta.  dragItemTo starts at the item's center (320,180); shift the
    // target by the same offset to preserve the exact cursor delta the test
    // was written against (so the snap-vs-no-snap comparison stays valid).
    await openFreshEditor(page);
    await uploadProject(page, document, 'snap-enabled.json');
    await clickItem(page, movable.id);
    await dragItemTo(page, movable.id, 604, 180);
    const snappedProject = await saveAndReadProject(page);

    await openFreshEditor(page);
    await uploadProject(page, document, 'snap-disabled.json');
    await clickItem(page, movable.id);
    await dragItemTo(page, movable.id, 604, 180, { ctrlKey: true });
    const unsnappedProject = await saveAndReadProject(page);

    const snappedItem = collectLeafNodes(snappedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'snap-movable',
    );
    const unsnappedItem = collectLeafNodes(unsnappedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'snap-movable',
    );

    expect(snappedItem).toBeDefined();
    expect(unsnappedItem).toBeDefined();
    const snappedX = Number(snappedItem?.x);
    const unsnappedX = Number(unsnappedItem?.x);
    expect(snappedX).toBeCloseTo(480, 0);
    expect(unsnappedX).toBeGreaterThan(snappedX);
    // The control-modified drag should preserve the small overshoot past the
    // sibling edge instead of collapsing to the snapped 480px alignment.
    expect(unsnappedX - snappedX).toBeGreaterThan(2);
    expect(unsnappedX - snappedX).toBeLessThan(8);
    expect(Number(snappedItem?.y)).toBe(120);
    expect(Number(unsnappedItem?.y)).toBe(120);
  });

  test('ST-15 supports off-canvas rectangle resize directly through the unclipped scene', async ({
    page,
  }) => {
    const rectangle = createRectangleFixture({
      id: 'off-canvas-transform-rect',
      x: -180,
      y: 160,
      width: 140,
      height: 100,
      zIndex: 0,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rectangle]), 'off-canvas-transform-rect.json');

    await clickItem(page, 'off-canvas-transform-rect');
    let stageDebug = await readState(page);
    expect(hasShapeHandles(stageDebug)).toBe(true);

    await dragHandle(page, 'off-canvas-transform-rect', 'middle-left', -80, 0);

    stageDebug = await readState(page);
    expect(hasShapeHandles(stageDebug)).toBe(true);

    const savedProject = await saveAndReadProject(page);
    const savedItem = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'off-canvas-transform-rect',
    );
    expect(savedItem).toEqual(expect.objectContaining({ id: 'off-canvas-transform-rect' }));
    expect(Number(savedItem?.x)).toBeLessThan(-180);
    expect(Number(savedItem?.width)).toBeGreaterThan(140);
  });

  test('VP-06 pans instead of transforming when middle-dragging a selected item body or handle', async ({
    page,
  }) => {
    const rectangle = createRectangleFixture({
      id: 'middle-pan-selected-rect',
      x: 140,
      y: 140,
      width: 200,
      height: 120,
      zIndex: 0,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rectangle]), 'middle-pan-selected-rect.json');

    await clickItem(page, 'middle-pan-selected-rect');
    const initialDebug = await readState(page);
    expect(hasShapeHandles(initialDebug)).toBe(true);

    await middleDragCanvas(page, { x: 240, y: 200 }, { x: 320, y: 280 });
    const afterBodyPan = await readState(page);
    expect(afterBodyPan.viewport.panX).not.toBe(initialDebug.viewport.panX);
    expect(afterBodyPan.viewport.panY).not.toBe(initialDebug.viewport.panY);
    expect(afterBodyPan.sessionKind).toBeNull();
    expect(hasShapeHandles(afterBodyPan)).toBe(true);

    await middleDragCanvas(page, { x: 340, y: 200 }, { x: 420, y: 260 });
    const afterHandlePan = await readState(page);
    expect(afterHandlePan.viewport.panX).not.toBe(afterBodyPan.viewport.panX);
    expect(afterHandlePan.viewport.panY).not.toBe(afterBodyPan.viewport.panY);
    expect(afterHandlePan.sessionKind).toBeNull();
    expect(hasShapeHandles(afterHandlePan)).toBe(true);

    const savedProject = await saveAndReadProject(page);
    const savedItem = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'middle-pan-selected-rect',
    );
    expect(savedItem).toEqual(expect.objectContaining({ id: 'middle-pan-selected-rect' }));
    expect(Number(savedItem?.x)).toBe(140);
    expect(Number(savedItem?.y)).toBe(140);
    expect(Number(savedItem?.width)).toBe(200);
    expect(Number(savedItem?.height)).toBe(120);
  });

  test('toggles selection off when shift-clicking an already-selected item', async ({ page }) => {
    const rectangle = createRectangleFixture({
      id: 'shift-toggle-rect',
      x: 200,
      y: 120,
      width: 240,
      height: 120,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rectangle]), 'shift-toggle-rect.json');

    await clickItem(page, rectangle.id);
    expect(hasShapeHandles(await readState(page))).toBe(true);

    await clickItem(page, rectangle.id, { shiftKey: true });

    const debug = await readState(page);
    expect(hasShapeHandles(debug)).toBe(false);
    expect(debug.selectedItems ?? []).toHaveLength(0);
    await openLayersTab(page);
    await expect(page.locator('.layer-row.active')).toHaveCount(0);

    const savedProject = await saveAndReadProject(page);
    const savedRectangle = collectLeafNodes(savedProject.nodes as Array<Record<string, unknown>>).find(
      (item) => item.id === 'shift-toggle-rect',
    );

    expect(savedRectangle).toBeDefined();
    expect(Number(savedRectangle?.x)).toBe(200);
    expect(Number(savedRectangle?.y)).toBe(120);
  });

  test('geometry: keeps rotated group resizing aligned to the rotated frame across repeated transforms', async ({ page }) => {
    const first = createRectangleFixture({
      id: 'first',
      x: 100,
      y: 100,
      width: 80,
      height: 40,
      zIndex: 0,
    });
    const second = createRectangleFixture({
      id: 'second',
      x: 220,
      y: 100,
      width: 80,
      height: 40,
      fill: '#0ea5e9',
      stroke: '#0369a1ff',
      zIndex: 1,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([first, second]));

    await dragEmptyCanvas(page, { x: 80, y: 80 }, { x: 340, y: 220 });
    await expect.poll(() => isMounted(page, 'group-handle:rotater')).toBe(true);

    const rotatedDebug = await readState(page);
    const initialFrame = rotatedDebug.groupFrame;
    if (!initialFrame) {
      throw new Error('Expected an initial group frame before rotation.');
    }
    const rotaterDistance = initialFrame.height / 2 + 50;

    await dragHandleToCanvasPoint(page, 'group-handle:rotater', {
      x: initialFrame.x + initialFrame.width / 2 + rotaterDistance,
      y: initialFrame.y + initialFrame.height / 2,
    });

    const afterRotateDebug = await readState(page);
    expect(Math.abs(afterRotateDebug.groupFrame?.rotation ?? 0)).toBeGreaterThan(80);
    expect(Math.abs(afterRotateDebug.groupFrame?.rotation ?? 0)).toBeLessThan(100);

    const rotatedFrame = afterRotateDebug.groupFrame;
    if (!rotatedFrame) {
      throw new Error('Expected a committed group frame after rotation.');
    }
    await dragHandleToCanvasPoint(page, 'group-handle:middle-right', {
      x: rotatedFrame.x + rotatedFrame.width / 2,
      y: rotatedFrame.y + rotatedFrame.width / 2 + 100,
    });
    const resizedDebug = await readState(page);
    const resizedFrame = resizedDebug.groupFrame;
    const resizedSelection = resizedDebug.selectedItems;
    const rotatedSelection = afterRotateDebug.selectedItems;
    if (!resizedFrame || !resizedSelection || !rotatedSelection) {
      throw new Error('Expected selected group debug geometry after the rotated resize.');
    }

    const resizedProject = await saveAndReadProject(page);
    const resizedItems = collectLeafNodes(resizedProject.nodes as Array<Record<string, number | string>>);
    for (const rotatedItem of rotatedSelection) {
      const resizedItem = resizedSelection.find((candidate) => candidate.id === rotatedItem.id);
      expect(resizedItem).toBeDefined();
      if (!resizedItem) {
        continue;
      }
      const expectedAnchor = mapPointBetweenFrames(
        { x: rotatedItem.x, y: rotatedItem.y },
        rotatedFrame,
        resizedFrame
      );
      expect(resizedItem.x).toBeCloseTo(expectedAnchor.x, 3);
      expect(resizedItem.y).toBeCloseTo(expectedAnchor.y, 3);

      const savedItem = resizedItems.find((candidate) => candidate.id === rotatedItem.id);
      expect(savedItem).toBeDefined();
      expect(Number(savedItem?.x)).toBeCloseTo(resizedItem.x, 3);
      expect(Number(savedItem?.y)).toBeCloseTo(resizedItem.y, 3);
    }

    await dragHandleToCanvasPoint(page, 'group-handle:rotater', {
      x: rotatedFrame.x + rotatedFrame.width / 2,
      y: rotatedFrame.y + rotatedFrame.height / 2 + rotaterDistance,
    });
    await dragHandleToCanvasPoint(page, 'group-handle:bottom-right', { x: 360, y: 380 });

    const finalProject = await saveAndReadProject(page);

    expect(JSON.stringify(finalProject.nodes)).not.toBe(JSON.stringify(resizedProject.nodes));
  });

  test('ST-22 Alt-drag on a group corner scales text and shape settings with the boxes', async ({ page }) => {
    const word = createTextFixture({
      id: 'logo-word',
      x: 100,
      y: 100,
      width: 200,
      height: 60,
      text: 'Logo',
      fontSize: 40,
      letterSpacing: 3,
      zIndex: 0,
    });
    const rule = createRectangleFixture({
      id: 'logo-rule',
      x: 100,
      y: 180,
      width: 200,
      height: 20,
      strokeWidth: 4,
      zIndex: 1,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([word, rule]), 'logo.json');
    await dragEmptyCanvas(page, { x: 80, y: 80 }, { x: 340, y: 220 });
    await expect.poll(() => isMounted(page, 'group-handle:rotater')).toBe(true);

    // Drag the corner handle with the real mouse while Alt is held. The pointer leaves the diagonal: Alt alone
    // keeps the resize proportional.
    const start = await pointOf(page, 'group-handle:bottom-right');
    await page.keyboard.down('Alt');
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 97, start.y + 11, { steps: 18 });
    await page.mouse.up();
    await page.keyboard.up('Alt');

    const saved = collectLeafNodes((await saveAndReadProject(page)).nodes as Array<Record<string, unknown>>);
    const savedWord = saved.find((item) => item.id === 'logo-word');
    const savedRule = saved.find((item) => item.id === 'logo-rule');
    const factor = Number(savedWord?.width) / 200;
    expect(factor).toBeGreaterThan(1.2);
    expect(Number(savedWord?.height) / 60).toBeCloseTo(factor, 4);
    expect(Number(savedWord?.fontSize)).toBeCloseTo(40 * factor, 4);
    expect(Number(savedWord?.letterSpacing)).toBeCloseTo(3 * factor, 4);
    expect(Number(savedRule?.width) / 200).toBeCloseTo(factor, 4);
    expect(Number(savedRule?.height) / 20).toBeCloseTo(factor, 4);
    expect(Number(savedRule?.strokeWidth)).toBeCloseTo(4 * factor, 4);

    // The Size box shows the fractional size to two decimals.
    await clickEmptyCanvas(page, { x: 700, y: 600 });
    await clickItem(page, 'logo-word');
    await openPropertiesTab(page);
    const shown = Number((40 * factor).toFixed(2)).toString();
    await expect(page.getByRole('spinbutton', { name: 'Size value', exact: true })).toHaveValue(shown);
  });
});
