import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  createGroupedProjectDocument,
  createGroupNodeFixture,
  createImageFixture,
  createLineFixture,
  createProjectDocument,
  createRectangleFixture,
} from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { flushCanvasFrames, pressAtPagePoint, releaseMouse } from './support/canvas';
import { openLayersTab, selectTool } from './support/panels';
import { saveAndReadProject, uploadProject } from './support/files';
import { canvasPointToPage, pointOf, readState } from './support/harness';

// Escape cancels any drag (approved by Mike 12-04, docs/reviews/progress/gestures.md):
// everything goes back as it was before the press, with no undo step, and
// the button still held does nothing more. Every gesture here is real mouse
// and keyboard input; each test starts from the opened editor.

type Point = { x: number; y: number };

const undoButton = (page: Page) => page.getByRole('button', { name: /^Undo/ });
const redoButton = (page: Page) => page.getByRole('button', { name: /^Redo/ });

async function open(page: Page, items: Array<Record<string, unknown>>) {
  await openFreshEditor(page);
  await uploadProject(page, createProjectDocument(items));
}

/** A real click on the middle of an item. */
async function clickOn(page: Page, itemId: string) {
  const at = await pointOf(page, { item: itemId });
  await page.mouse.move(Math.round(at.x), Math.round(at.y));
  await page.mouse.down();
  await page.mouse.up();
  // Past the double-click limit, so the next press on it is a press of its own.
  await page.waitForTimeout(450);
}

/** Moves the held mouse by a page offset, in steps. */
async function moveBy(page: Page, from: Point, dx: number, dy: number): Promise<Point> {
  const to = { x: Math.round(from.x + dx), y: Math.round(from.y + dy) };
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await flushCanvasFrames(page);
  return to;
}

/** Escape, then a further move and the release: none of them may change anything once the drag is cancelled. */
async function escapeThenMoveAndRelease(page: Page, at: Point, button: 'left' | 'middle' = 'left') {
  await page.keyboard.press('Escape');
  await flushCanvasFrames(page);
  const later = await moveBy(page, at, 25, 15);
  await page.mouse.up({ button });
  await flushCanvasFrames(page);
  return later;
}

async function savedNodes(page: Page) {
  return (await saveAndReadProject(page)).nodes as Array<Record<string, unknown>>;
}

const a = createRectangleFixture({ id: 'a', x: 160, y: 180, width: 200, height: 140 });
const b = createRectangleFixture({ id: 'b', x: 600, y: 600, width: 200, height: 140 });

test.describe('Escape cancels any drag', () => {
  test('ST-34 a drag of an unselected item: back where it was, the selection as before, no undo step', async ({ page }) => {
    await open(page, [a, b]);
    await clickOn(page, 'b');
    const grab = await pointOf(page, { item: 'a' });
    await pressAtPagePoint(page, grab);
    const at = await moveBy(page, grab, 80, 40);
    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['a']);

    await escapeThenMoveAndRelease(page, at);

    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['b']);
    expect((await readState(page)).sessionKind).toBeNull();
    await expect(undoButton(page)).toBeDisabled();
    const saved = await savedNodes(page);
    expect(saved.find((node) => node.id === 'a')).toMatchObject({ x: 160, y: 180 });
  });

  test('ST-34 undo after a cancelled drag undoes the edit before it, and redo is intact', async ({ page }) => {
    await open(page, [a, b]);
    // Two edits: b dragged twice; the second is undone, so redo holds it.
    for (const dx of [60, 60]) {
      await clickOn(page, 'b');
      const grab = await pointOf(page, { item: 'b' });
      await pressAtPagePoint(page, grab);
      await moveBy(page, grab, dx, 0);
      await releaseMouse(page);
    }
    await undoButton(page).click();
    await expect(redoButton(page)).toBeEnabled();
    const afterFirst = (await readState(page)).documentItem;

    const grab = await pointOf(page, { item: 'a' });
    await pressAtPagePoint(page, grab);
    const at = await moveBy(page, grab, 80, 40);
    await escapeThenMoveAndRelease(page, at);

    await expect(redoButton(page)).toBeEnabled();
    await undoButton(page).click();
    await expect(undoButton(page)).toBeDisabled();
    const undone = await savedNodes(page);
    expect(undone.find((node) => node.id === 'b')).toMatchObject({ x: 600, y: 600 });
    expect(undone.find((node) => node.id === 'a')).toMatchObject({ x: 160, y: 180 });
    await redoButton(page).click();
    await redoButton(page).click();
    await expect(redoButton(page)).toBeDisabled();
    const redone = await savedNodes(page);
    const bRedone = redone.find((node) => node.id === 'b') as { x: number };
    expect(bRedone.x).toBeGreaterThan(600 + 60 / 0.5);
    expect(afterFirst).not.toBeNull();
  });

  test('ST-34 a corner resize and a rotate of the selected item: back as they were', async ({ page }) => {
    for (const handle of ['handle:bottom-right', 'handle:rotater']) {
      await open(page, [a, b]);
      await clickOn(page, 'a');
      const grab = await pointOf(page, handle);
      await pressAtPagePoint(page, grab);
      const at = await moveBy(page, grab, 70, 50);
      await expect.poll(async () => (await readState(page)).sessionKind).not.toBeNull();

      await escapeThenMoveAndRelease(page, at);

      expect((await readState(page)).sessionKind).toBeNull();
      expect((await readState(page)).selectedNodeIds).toEqual(['a']);
      await expect(undoButton(page)).toBeDisabled();
      const saved = (await savedNodes(page)).find((node) => node.id === 'a');
      expect(saved).toMatchObject({ x: 160, y: 180, width: 200, height: 140, rotation: 0 });
    }
  });

  test('ST-35 a line\'s point dragged onto a snap: back where it was, its guide gone', async ({ page }) => {
    // PR 280's slanted line (ST-32): the end dragged on along the first segment shows one guide.
    const slanted = [
      { x: 200, y: 300 },
      { x: 400, y: 400 },
      { x: 700, y: 360 },
    ];
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createLineFixture({ id: 'line-item', vertices: slanted, x: 200, y: 300, width: 500, height: 100 })]),
    );
    await openLayersTab(page);
    await page.getByTestId('layers-row-select-line-item').click();
    await flushCanvasFrames(page);

    const grab = await pointOf(page, 'vertex:2');
    await pressAtPagePoint(page, grab);
    const near = await canvasPointToPage(page, { x: 716, y: 568 });
    await page.mouse.move(Math.round(near.x), Math.round(near.y), { steps: 8 });
    await expect.poll(async () => (await readState(page)).guideCount).toBe(1);

    await page.keyboard.press('Escape');
    await expect.poll(async () => (await readState(page)).guideCount).toBe(0);
    await escapeThenMoveAndRelease(page, near);

    await expect(undoButton(page)).toBeDisabled();
    const saved = (await savedNodes(page))[0] as { vertices: Point[] };
    expect(saved.vertices).toEqual(slanted);
  });

  test('CS-30 a marquee: the selection goes back to what it was before the press', async ({ page }) => {
    await open(page, [a, b]);
    await clickOn(page, 'b');
    const from = await canvasPointToPage(page, { x: 100, y: 100 });
    await pressAtPagePoint(page, from);
    const at = await moveBy(page, from, (await canvasPointToPage(page, { x: 900, y: 900 })).x - from.x, (await canvasPointToPage(page, { x: 900, y: 900 })).y - from.y);
    await expect.poll(async () => [...(await readState(page)).selectedNodeIds].sort()).toEqual(['a', 'b']);

    await escapeThenMoveAndRelease(page, at);

    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['b']);
  });

  test('CS-30 a press on blank canvas, Escape before any move: the selection it cleared comes back', async ({ page }) => {
    await open(page, [a, b]);
    await clickOn(page, 'b');
    const at = await canvasPointToPage(page, { x: 100, y: 900 });
    await pressAtPagePoint(page, at);
    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual([]);

    await page.keyboard.press('Escape');
    await page.mouse.up();
    await flushCanvasFrames(page);

    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['b']);
  });

  test('CS-30 a Shift press on a selected item, Escape before the release: it stays selected', async ({ page }) => {
    await open(page, [a, b]);
    await clickOn(page, 'a');
    const at = await pointOf(page, { item: 'a' });
    await page.mouse.move(Math.round(at.x), Math.round(at.y));
    await page.keyboard.down('Shift');
    await page.mouse.down();
    await page.keyboard.up('Shift');

    await page.keyboard.press('Escape');
    await flushCanvasFrames(page);
    // Taken by the press: the canvas shortcuts do not clear the selection.
    expect((await readState(page)).selectedNodeIds).toEqual(['a']);
    await page.mouse.up();
    await flushCanvasFrames(page);

    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['a']);
  });

  test('ST-36 a rectangle being drawn: nothing added, the Rect tool stays', async ({ page }) => {
    await open(page, [a]);
    await selectTool(page, 'Rect');
    const from = await canvasPointToPage(page, { x: 500, y: 500 });
    await pressAtPagePoint(page, from);
    const at = await moveBy(page, from, 60, 40);

    await escapeThenMoveAndRelease(page, at);

    expect((await readState(page)).renderedItemCount).toBe(1);
    await expect(page.getByRole('button', { name: /^Rect \(/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(undoButton(page)).toBeDisabled();
  });

  test('GT-23 a drag, a resize and a rotate of a multi-selection: items and frame back as they were', async ({ page }) => {
    for (const handle of [null, 'group-handle:bottom-right', 'group-handle:rotater']) {
      await open(page, [a, b]);
      await clickOn(page, 'a');
      const bAt = await pointOf(page, { item: 'b' });
      await page.mouse.move(Math.round(bAt.x), Math.round(bAt.y));
      await page.keyboard.down('Shift');
      await page.mouse.down();
      await page.mouse.up();
      await page.keyboard.up('Shift');
      await page.waitForTimeout(450);
      await expect.poll(async () => [...(await readState(page)).selectedNodeIds].sort()).toEqual(['a', 'b']);
      const frameBefore = (await readState(page)).groupFrame;

      const grab = handle ? await pointOf(page, handle) : await pointOf(page, { item: 'a' });
      await pressAtPagePoint(page, grab);
      const at = await moveBy(page, grab, 70, 50);
      await escapeThenMoveAndRelease(page, at);

      expect((await readState(page)).groupFrame).toEqual(frameBefore);
      expect([...(await readState(page)).selectedNodeIds].sort()).toEqual(['a', 'b']);
      await expect(undoButton(page)).toBeDisabled();
      const saved = await savedNodes(page);
      expect(saved.find((node) => node.id === 'a')).toMatchObject({ x: 160, y: 180, width: 200, height: 140, rotation: 0 });
      expect(saved.find((node) => node.id === 'b')).toMatchObject({ x: 600, y: 600, width: 200, height: 140, rotation: 0 });
    }
  });

  test('NI-13 a drag of a drilled-into child: Escape cancels it and does not climb the selection', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([createGroupNodeFixture([{ ...a }, { ...b }], { id: 'group', name: 'Group' })]),
    );
    const onA = await pointOf(page, { item: 'a' });
    await page.mouse.move(Math.round(onA.x), Math.round(onA.y));
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(450);
    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['group']);
    await page.mouse.down();
    await page.mouse.up();
    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['a']);
    await page.waitForTimeout(450);

    await pressAtPagePoint(page, onA);
    const at = await moveBy(page, onA, 80, 40);
    await escapeThenMoveAndRelease(page, at);

    expect((await readState(page)).selectedNodeIds).toEqual(['a']);
    await expect(undoButton(page)).toBeDisabled();
  });

  test('KB-20 the release after a cancelled drag, over a toolbar button, presses nothing', async ({ page }) => {
    await open(page, [a, b]);
    await clickOn(page, 'a');
    const moveToTop = page.getByRole('button', { name: /^Move to top/ });
    await expect(moveToTop).toBeEnabled();
    const box = (await moveToTop.boundingBox())!;
    const grab = await pointOf(page, { item: 'a' });
    await pressAtPagePoint(page, grab);
    await page.mouse.move(Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2), { steps: 12 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await flushCanvasFrames(page);

    await expect(undoButton(page)).toBeDisabled();
    expect((await savedNodes(page)).map((node) => node.id)).toEqual(['a', 'b']);
  });

  test('KB-20 a menu opened from the keyboard during a drag stays open; the drag is cancelled', async ({ page }) => {
    await open(page, [a, b]);
    await clickOn(page, 'a');
    const grab = await pointOf(page, { item: 'a' });
    await pressAtPagePoint(page, grab);
    const at = await moveBy(page, grab, 80, 40);
    const exportButton = page.getByRole('button', { name: 'Export', exact: true });
    await exportButton.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('group', { name: 'Export actions' });
    await expect(menu).toBeVisible();

    await escapeThenMoveAndRelease(page, at);

    await expect(menu).toBeVisible();
    await expect(undoButton(page)).toBeDisabled();
    expect((await savedNodes(page)).find((node) => node.id === 'a')).toMatchObject({ x: 160, y: 180 });
  });

  test('KB-20 an inspector field keeps its focus and its text through the Escape that cancels a drag', async ({ page }) => {
    await open(page, [a, b]);
    await clickOn(page, 'a');
    const grab = await pointOf(page, { item: 'a' });
    await pressAtPagePoint(page, grab);
    const at = await moveBy(page, grab, 80, 40);
    const field = page.getByRole('spinbutton', { name: 'Width value', exact: true });
    await field.focus();
    // Select all is Cmd+A on macOS, where Ctrl+A moves the caret to the start (B70).
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('123');

    await escapeThenMoveAndRelease(page, at);

    await expect(field).toBeFocused();
    await expect(field).toHaveValue('123');
  });
});

test.describe('Escape cancels a drag in crop mode, and crop mode stays', () => {
  const image = createImageFixture({ id: 'img', x: 280, y: 320, width: 480, height: 270, originalWidth: 480, originalHeight: 270 });

  async function openCropMode(page: Page, items: Array<Record<string, unknown>>) {
    await open(page, items);
    // The fixture's picture runs well past the crop frame, to about 1720,1130:
    // at the zoom the 1024 canvas is fitted to, the full image's bottom-right
    // handle would be off screen. Below 30% it is on the canvas.
    while ((await readState(page)).viewport.zoom >= 0.3) {
      const zoom = (await readState(page)).viewport.zoom;
      await page.getByRole('button', { name: 'Zoom out' }).click();
      await expect.poll(async () => (await readState(page)).viewport.zoom).toBeLessThan(zoom);
    }
    const at = await pointOf(page, { item: 'img' });
    await page.mouse.move(Math.round(at.x), Math.round(at.y));
    await page.mouse.down();
    await page.mouse.up();
    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(async () => (await readState(page)).cropSession ?? null).not.toBeNull();
    await page.waitForTimeout(450);
  }

  for (const target of ['crop-pan-area', 'crop-handle:top-left', 'crop-full-handle:bottom-right']) {
    test(`IC-27 a crop drag from ${target}: back where it started, crop mode stays; a second Escape leaves it`, async ({ page }) => {
      await openCropMode(page, [image]);
      const before = (await readState(page)).cropSession;
      const grab = await pointOf(page, target);
      await pressAtPagePoint(page, grab);
      const at = await moveBy(page, grab, 40, 30);
      expect((await readState(page)).cropSession).not.toEqual(before);

      await escapeThenMoveAndRelease(page, at);

      expect((await readState(page)).cropSession).toEqual(before);
      await page.keyboard.press('Escape');
      await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();
      await expect(undoButton(page)).toBeDisabled();
    });
  }

  // Review 1 of PR 285, finding 1: the press on another item ended crop mode;
  // Escape brings it back with the selection, as the press found them.
  test('IC-29 a drag of another item, pressed in crop mode: Escape brings crop mode back on the image', async ({ page }) => {
    const other = createRectangleFixture({ id: 'other', x: 820, y: 120, width: 120, height: 90 });
    await openCropMode(page, [image, other]);
    const before = (await readState(page)).cropSession;
    const grab = await pointOf(page, { item: 'other' });
    await pressAtPagePoint(page, grab);
    const at = await moveBy(page, grab, 40, 30);
    await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();

    await escapeThenMoveAndRelease(page, at);

    await expect.poll(async () => (await readState(page)).cropSession ?? null).toEqual(before);
    expect((await readState(page)).selectedNodeIds).toEqual(['img']);
    await expect(undoButton(page)).toBeDisabled();
    expect((await savedNodes(page)).find((node) => node.id === 'other')).toMatchObject({ x: 820, y: 120 });
  });
});

test.describe('Escape cancels a pan and a zoom box', () => {
  test('VP-23 a middle-button pan: the view goes back to where it was', async ({ page }) => {
    await open(page, [a]);
    const { panX, panY } = (await readState(page)).viewport;
    const from = await canvasPointToPage(page, { x: 900, y: 200 });
    await pressAtPagePoint(page, from, 'middle');
    const at = await moveBy(page, from, 40, 30);
    expect((await readState(page)).viewport.panX).not.toBe(panX);

    await escapeThenMoveAndRelease(page, at, 'middle');

    expect((await readState(page)).viewport).toMatchObject({ panX, panY });
  });

  test('VP-24 a zoom box: no zoom, the Zoom tool stays', async ({ page }) => {
    await open(page, [a]);
    await selectTool(page, 'Zoom');
    const { zoom } = (await readState(page)).viewport;
    const from = await canvasPointToPage(page, { x: 300, y: 300 });
    await pressAtPagePoint(page, from);
    const at = await moveBy(page, from, 120, 80);

    await escapeThenMoveAndRelease(page, at);

    expect((await readState(page)).viewport.zoom).toBe(zoom);
    await expect(page.getByRole('button', { name: /^Zoom \(/ })).toHaveAttribute('aria-pressed', 'true');
  });
});
