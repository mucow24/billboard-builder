import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  beginCanvasDrag,
  canvasPointToPage,
  clickItem,
  collectLeafNodes,
  createGroupNodeFixture,
  createGroupedProjectDocument,
  createImageFixture,
  createRectangleFixture,
  doubleClickItem,
  dragItemTo,
  movePointerToCanvasPoint,
  openFreshEditor,
  openLayersTab,
  openPropertiesTab,
  readStageDebug,
  saveAndReadProject,
  setCanvasTestHooksEnabled,
  uploadProject,
} from './support/editor';

type SavedNode = { id: string; x?: number; y?: number; children?: SavedNode[] };

async function readLeafPositions(page: Page) {
  const positions: Record<string, { x: number; y: number }> = {};
  const visit = (nodes: SavedNode[]) => {
    for (const node of nodes) {
      if (node.children) {
        visit(node.children);
      } else {
        positions[node.id] = { x: Number(node.x), y: Number(node.y) };
      }
    }
  };
  visit((await saveAndReadProject(page)).nodes as unknown as SavedNode[]);
  return positions;
}

function rectangle(id: string, x: number, zIndex: number) {
  return createRectangleFixture({ id, name: id, x, y: 200, width: 120, height: 100, zIndex });
}

test.describe('canvas selection and drag gestures', () => {
  test('CS-28 a locked group, or a selection holding a locked item, does not move when its contents are dragged', async ({
    page,
  }) => {
    const document = createGroupedProjectDocument([
      createGroupNodeFixture([rectangle('locked-a', 160, 0), rectangle('locked-b', 340, 1)], {
        id: 'locked-group',
        name: 'Locked Group',
      }),
      rectangle('loose-c', 560, 2),
      rectangle('loose-d', 740, 3),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, document, 'locked-drag.json');
    await setCanvasTestHooksEnabled(page, false);
    await openLayersTab(page);
    const groupRow = page.getByTestId('layers-row-locked-group');
    await groupRow.getByRole('button', { name: 'Lock layer' }).click();
    await expect(groupRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible();
    const before = await readLeafPositions(page);

    // Unselected: a press-drag on a child picks up nothing. The press still
    // selects the group, as a click would.
    await dragItemTo(page, 'locked-a', 320, 420);
    await expect(groupRow).toHaveClass(/active/);
    // Selected: a second drag from the other child does not move it either.
    await dragItemTo(page, 'locked-b', 500, 460);
    await expect(groupRow).toHaveClass(/active/);
    expect(await readLeafPositions(page)).toEqual(before);

    // A multi-selection with a locked member: dragging the unlocked member
    // moves nothing.
    await clickItem(page, 'loose-c');
    await clickItem(page, 'loose-d', { shiftKey: true });
    await expect(page.locator('.layer-row.active')).toHaveCount(2);
    const lockedRow = page.getByTestId('layers-row-loose-d');
    await lockedRow.getByRole('button', { name: 'Lock layer' }).click();
    await expect(lockedRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible();
    await dragItemTo(page, 'loose-c', 700, 500);
    await expect(page.locator('.layer-row.active')).toHaveCount(2);
    expect(await readLeafPositions(page)).toEqual(before);

    // The drags left no undo steps: the first undo takes back the last lock.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(lockedRow.getByRole('button', { name: 'Lock layer' })).toBeVisible();
    await expect(groupRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible();
  });

  test('GT-18 a selected group holding a group locked from Layers does not drag, resize or rotate from the canvas', async ({
    page,
  }) => {
    const document = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createGroupNodeFixture([rectangle('inner-b1', 160, 0), rectangle('inner-b2', 340, 1)], {
            id: 'inner-group',
            name: 'Inner',
          }),
          rectangle('outer-c', 560, 2),
        ],
        { id: 'outer-group', name: 'Outer' },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, document, 'nested-locked-group.json');
    await setCanvasTestHooksEnabled(page, false);
    await openLayersTab(page);
    const outerRow = page.getByTestId('layers-row-outer-group');
    const innerRow = page.getByTestId('layers-row-inner-group');

    // Select Outer from the canvas while everything is unlocked, and note
    // where its resize handle and rotater are drawn.
    await clickItem(page, 'outer-c');
    await expect(outerRow).toHaveClass(/active/);
    const unlockedDebug = await readStageDebug(page);
    const resizeHandle = unlockedDebug.groupHandleViewportPoints?.['bottom-right'];
    const rotater = unlockedDebug.groupRotaterViewportPoint;
    if (!resizeHandle || !rotater) {
      throw new Error('Expected the unlocked group to have a resize handle and a rotater.');
    }

    await innerRow.getByRole('button', { name: 'Lock layer' }).click();
    await expect(innerRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible();
    await expect(outerRow).toHaveClass(/active/);
    // The selection is drawn as an outline only, with no handles to grab.
    await expect
      .configure({ soft: true })
      .poll(async () => {
        const debug = await readStageDebug(page);
        return { handles: debug.groupHandleViewportPoints ?? null, rotater: debug.groupRotaterViewportPoint ?? null };
      })
      .toEqual({ handles: null, rotater: null });
    const before = await readLeafPositions(page);

    const stageRoot = await page.getByTestId('canvas-stage-root').boundingBox();
    if (!stageRoot) {
      throw new Error('Expected the canvas stage root to have a bounding box.');
    }
    const realDrag = async (from: { x: number; y: number }, dx: number, dy: number) => {
      await page.mouse.move(stageRoot.x + from.x, stageRoot.y + from.y);
      await page.mouse.down();
      await page.mouse.move(stageRoot.x + from.x + dx, stageRoot.y + from.y + dy, { steps: 12 });
      await page.mouse.up();
    };

    // Each gesture is checked on its own, so a failure names the gesture.
    // Body drag, from the unlocked member and from a leaf of the locked group.
    await dragItemTo(page, 'outer-c', 700, 500);
    await expect(outerRow).toHaveClass(/active/);
    expect.soft(await readLeafPositions(page), 'drag from the unlocked member').toEqual(before);
    await dragItemTo(page, 'inner-b1', 300, 480);
    await expect(outerRow).toHaveClass(/active/);
    expect.soft(await readLeafPositions(page), 'drag from the locked group').toEqual(before);

    // Where the group resize handle and rotater were.
    await clickItem(page, 'outer-c');
    await expect(outerRow).toHaveClass(/active/);
    const resizeStart = await readLeafPositions(page);
    // Where the handle is now, if it is drawn at all (once the fix is in it
    // is not, and the group is still where its handle was noted).
    await realDrag((await readStageDebug(page)).groupHandleViewportPoints?.['bottom-right'] ?? resizeHandle, 80, 60);
    expect.soft(await readLeafPositions(page), 'group resize').toEqual(resizeStart);

    await clickItem(page, 'outer-c');
    await expect(outerRow).toHaveClass(/active/);
    const rotateStart = await readLeafPositions(page);
    await realDrag((await readStageDebug(page)).groupRotaterViewportPoint ?? rotater, 120, 40);
    expect.soft(await readLeafPositions(page), 'group rotate').toEqual(rotateStart);

    // The gestures left no undo steps: the first undo takes back the lock.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(innerRow.getByRole('button', { name: 'Lock layer' })).toBeVisible();
  });

  test('CS-29 a child drilled into inside a locked group shows no handles and does not drag, resize or nudge', async ({
    page,
  }) => {
    const document = createGroupedProjectDocument([
      createGroupNodeFixture([rectangle('drilled-a', 160, 0), rectangle('drilled-b', 400, 1)], {
        id: 'drilled-group',
        name: 'Drilled Group',
      }),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, document, 'drilled-locked-group.json');
    await setCanvasTestHooksEnabled(page, false);
    await openLayersTab(page);
    const groupRow = page.getByTestId('layers-row-drilled-group');
    const childRow = page.getByTestId('layers-row-drilled-a');
    const siblingRow = page.getByTestId('layers-row-drilled-b');
    await groupRow.getByRole('button', { name: 'Lock layer' }).click();
    await expect(groupRow.getByRole('button', { name: 'Unlock layer' })).toBeVisible();
    const before = await readLeafPositions(page);
    const readLeafSizes = async () =>
      collectLeafNodes((await saveAndReadProject(page)).nodes as Array<Record<string, unknown>>).map(
        (leaf) => ({ id: leaf.id, width: leaf.width, height: leaf.height, rotation: leaf.rotation }),
      );
    const sizesBefore = await readLeafSizes();

    // Select the locked group from the canvas, then drill into one child.
    await clickItem(page, 'drilled-b');
    await expect(groupRow).toHaveClass(/active/);
    await doubleClickItem(page, 'drilled-a');
    await expect(childRow).toHaveClass(/active/);

    // The child is drawn as an outline only: no resize handles or rotater.
    await setCanvasTestHooksEnabled(page, true);
    await expect
      .configure({ soft: true })
      .poll(async () => (await readStageDebug(page)).hasShapeHandles)
      .toBe(false);
    await setCanvasTestHooksEnabled(page, false);

    // Body drag of the selected child.
    await dragItemTo(page, 'drilled-a', 320, 460);
    await expect(childRow).toHaveClass(/active/);
    expect.soft(await readLeafPositions(page), 'drag of the selected child').toEqual(before);

    // A real-mouse drag from where the child's bottom-right resize handle sits
    // (measured from where the child is now, so this gesture is checked on its
    // own even if the drag above moved it).
    const resizeStart = await readLeafPositions(page);
    const corner = await canvasPointToPage(page, {
      x: resizeStart['drilled-a'].x + 120,
      y: resizeStart['drilled-a'].y + 100,
    });
    const start = { x: Math.round(corner.x), y: Math.round(corner.y) };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 30, start.y + 25, { steps: 12 });
    await page.mouse.up();
    expect.soft(await readLeafSizes(), 'resize from the corner').toEqual(sizesBefore);
    expect.soft(await readLeafPositions(page), 'resize from the corner').toEqual(resizeStart);

    // Arrow-key nudge of the selected child, drilled into again (the press on
    // its corner may have landed just outside it and cleared the selection).
    // Reading the project leaves focus on the Save menu, which keeps the arrow
    // keys for itself, so focus goes back to the page first, as a click on
    // the canvas would do.
    const nudgeStart = await readLeafPositions(page);
    await page.evaluate(() => (window.document.activeElement as HTMLElement | null)?.blur());
    await clickItem(page, 'drilled-b');
    await doubleClickItem(page, 'drilled-a');
    await expect(childRow).toHaveClass(/active/);
    await page.keyboard.press('ArrowRight');
    expect.soft(await readLeafPositions(page), 'arrow-key nudge').toEqual(nudgeStart);

    // A pickup drag of the unselected sibling selects it but moves nothing.
    const pickupStart = await readLeafPositions(page);
    await dragItemTo(page, 'drilled-b', 560, 480);
    await expect(siblingRow).toHaveClass(/active/);
    expect.soft(await readLeafPositions(page), 'pickup drag of the sibling').toEqual(pickupStart);

    // The inspector agrees: the drilled-into child reads as locked.
    await openPropertiesTab(page);
    await expect(page.getByRole('button', { name: 'Unlock selection', exact: true })).toBeVisible();

    // None of it left an undo step: the first undo takes back the lock.
    await page.keyboard.press('ControlOrMeta+z');
    await openLayersTab(page);
    await expect(groupRow.getByRole('button', { name: 'Lock layer' })).toBeVisible();
  });

  test('GD-16 siblings shift-selected inside a drilled-into group drag and toggle as themselves, not as the group', async ({
    page,
  }) => {
    const document = createGroupedProjectDocument([
      createGroupNodeFixture(
        [rectangle('sibling-x', 160, 0), rectangle('sibling-y', 340, 1), rectangle('sibling-w', 520, 2)],
        { id: 'sibling-group', name: 'Sibling Group' },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, document, 'drilled-siblings.json');
    await setCanvasTestHooksEnabled(page, false);
    await openLayersTab(page);
    const activeRows = page.locator('.layer-row.active');
    const expectActiveRows = async (ids: string[]) => {
      await expect(activeRows).toHaveCount(ids.length);
      for (const id of ids) {
        await expect(page.getByTestId(`layers-row-${id}`)).toHaveClass(/active/);
      }
    };
    const before = await readLeafPositions(page);

    // Select the group, drill into X, then Shift-click its sibling Y.
    await clickItem(page, 'sibling-y');
    await expectActiveRows(['sibling-group']);
    await doubleClickItem(page, 'sibling-x');
    await expectActiveRows(['sibling-x']);
    await clickItem(page, 'sibling-y', { shiftKey: true });
    await expectActiveRows(['sibling-x', 'sibling-y']);

    // Dragging X moves the two siblings, not the whole group.
    await dragItemTo(page, 'sibling-x', 220 + 100, 250 + 150);
    await expectActiveRows(['sibling-x', 'sibling-y']);
    const after = await readLeafPositions(page);
    const moved = {
      x: after['sibling-x'].x - before['sibling-x'].x,
      y: after['sibling-x'].y - before['sibling-x'].y,
    };
    expect(moved.x).toBeGreaterThan(80);
    expect(moved.y).toBeGreaterThan(130);
    expect(after['sibling-y']).toEqual({ x: before['sibling-y'].x + moved.x, y: before['sibling-y'].y + moved.y });
    expect(after['sibling-w']).toEqual(before['sibling-w']);

    // Shift-click adds the third sibling, and takes one out again.
    await clickItem(page, 'sibling-w', { shiftKey: true });
    await expectActiveRows(['sibling-x', 'sibling-y', 'sibling-w']);
    await clickItem(page, 'sibling-x', { shiftKey: true });
    await expectActiveRows(['sibling-y', 'sibling-w']);
  });

  test('ST-23 a drag or resize whose release is lost is cancelled', async ({ page }) => {
    const project = createGroupedProjectDocument([rectangle('lost-release', 300, 0)]);
    // The rectangle spans (300,200)-(420,300).
    const center = { x: 360, y: 250 };

    await openFreshEditor(page);
    await uploadProject(page, project, 'lost-release.json');
    await setCanvasTestHooksEnabled(page, false);
    const before = await saveAndReadProject(page);
    const expectNoGesture = async () => {
      await expect.poll(async () => (await readStageDebug(page)).sessionKind).toBeNull();
    };
    const expectUnchanged = async () => {
      expect((await saveAndReadProject(page)).nodes).toEqual(before.nodes);
    };

    // A pickup drag, then the pointer comes back over the canvas with no
    // button held: the browser never sent the release. The real mouse below
    // is up, so its moves carry buttons=0.
    await beginCanvasDrag(page, center);
    await movePointerToCanvasPoint(page, { x: 420, y: 320 });
    await expect.poll(async () => (await readStageDebug(page)).sessionKind).toBe('drag');
    const elsewhere = await canvasPointToPage(page, { x: 700, y: 600 });
    await page.mouse.move(elsewhere.x, elsewhere.y, { steps: 4 });
    await expectNoGesture();
    // The next press and release start fresh: a click on blank canvas just
    // clears the selection, and nothing is committed at the cursor.
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.locator('.layer-row.active')).toHaveCount(0);
    await expectUnchanged();

    // A resize from the selected rectangle's corner, then the window loses
    // focus (Alt+Tab, the Windows key) before the release.
    // The pickup press above landed on the rectangle too: wait out the
    // editor's 400ms double-click window before clicking it again.
    await page.waitForTimeout(410);
    await clickItem(page, 'lost-release');
    await expect.poll(async () => (await readStageDebug(page)).hasShapeHandles).toBe(true);
    await beginCanvasDrag(page, { x: 420, y: 300 });
    await movePointerToCanvasPoint(page, { x: 500, y: 380 });
    await expect.poll(async () => (await readStageDebug(page)).sessionKind).toBe('resize');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expectNoGesture();
    await movePointerToCanvasPoint(page, { x: 540, y: 420 });
    await expectNoGesture();
    await expectUnchanged();

    // A drag of the selected rectangle that the browser cancels.
    await page.waitForTimeout(410);
    await beginCanvasDrag(page, center);
    await movePointerToCanvasPoint(page, { x: 300, y: 320 });
    await expect.poll(async () => (await readStageDebug(page)).sessionKind).toBe('drag');
    await page.evaluate(() =>
      document.querySelector('canvas')?.dispatchEvent(
        new PointerEvent('pointercancel', { bubbles: true, pointerId: 1, pointerType: 'mouse' }),
      ),
    );
    await expectNoGesture();
    await expectUnchanged();

    // No history transaction was left open: a real drag still lands as one
    // undo step, and undo takes it back.
    await page.waitForTimeout(410);
    await dragItemTo(page, 'lost-release', 460, 330);
    const moved = ((await saveAndReadProject(page)).nodes as unknown[])[0] as { x: number };
    expect(moved.x).toBeGreaterThan(330);
    await page.keyboard.press('ControlOrMeta+z');
    await expectUnchanged();
  });

  test('ST-30 a drag released over a disabled control (Reset crop) is committed', async ({ page }) => {
    // Chromium sends a disabled button the pointerup of a release over it but
    // no mouseup, the stage hears no release off the canvas, and the next move
    // has no button held. An uncropped image, so Reset crop is disabled. It
    // spans (280,320)-(760,590).
    const id = 'release-over-disabled';
    const image = createImageFixture({
      id,
      name: id,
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
    await setCanvasTestHooksEnabled(page, false);
    await clickItem(page, id);
    await openPropertiesTab(page);
    const resetCrop = page.getByRole('button', { name: 'Reset crop' });
    await resetCrop.scrollIntoViewIfNeeded();
    await expect(resetCrop).toBeDisabled();
    const before = (await readLeafPositions(page))[id];
    const button = await resetCrop.boundingBox();
    if (!button) {
      throw new Error('Expected Reset crop on screen.');
    }
    // Fractional, as real input is at most device pixel ratios.
    const over = { x: button.x + button.width / 2 + 0.37, y: button.y + button.height / 2 + 0.61 };
    const press = await canvasPointToPage(page, { x: 520, y: 455 });

    // The click above landed on the image: wait out the editor's 400ms
    // double-click window, or the press below would enter crop mode.
    await page.waitForTimeout(410);
    await page.mouse.move(Math.round(press.x), Math.round(press.y));
    await page.mouse.down();
    await page.mouse.move(Math.round(press.x) + 30, Math.round(press.y), { steps: 4 });
    await page.mouse.move(over.x, over.y, { steps: 12 });
    await expect.poll(async () => (await readStageDebug(page)).sessionKind).toBe('drag');
    await expect(resetCrop).toBeDisabled();
    await page.mouse.up();
    // The first move after the release has no button held.
    await page.mouse.move(Math.round(press.x), Math.round(press.y), { steps: 4 });
    await expect.poll(async () => (await readStageDebug(page)).sessionKind).toBeNull();

    // The drag was written, as one undo step.
    const after = (await readLeafPositions(page))[id];
    expect(after.x).toBeGreaterThan(before.x + 100);
    await page.keyboard.press('ControlOrMeta+z');
    expect((await readLeafPositions(page))[id]).toEqual(before);
  });
});
