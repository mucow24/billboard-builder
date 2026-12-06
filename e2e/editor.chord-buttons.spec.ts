import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createImageFixture, createProjectDocument, createRectangleFixture } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { clickItem, doubleClickItem, flushCanvasFrames, pressSelectedItem } from './support/canvas';
import { openPropertiesTab, selectTool } from './support/panels';
import { saveAndReadProject, uploadProject } from './support/files';
import { canvasPointToPage, readState } from './support/harness';

// A second mouse button pressed or released while a gesture runs (a chord),
// with real mouse input. B9 (Mike, 2026-12-04): a gesture belongs to the
// button that started it and ends only when that button comes up; another
// button going down or up is a move.
// Chromium sends a button pressed or released while another is held as a
// pointermove and a compatibility mousedown or mouseup; only the last button
// up is a pointerup.

type Point = { x: number; y: number };

const RECT = createRectangleFixture({ id: 'chord-rect', x: 120, y: 140, width: 200, height: 150 });

async function openWithRect(page: Page) {
  await openFreshEditor(page);
  await uploadProject(page, createProjectDocument([RECT]), 'chord-buttons.json');
  await clickItem(page, 'chord-rect');
  // Past the item double-click window (400 ms), so the real press that
  // follows on the item does not pair with this click.
  await page.waitForTimeout(450);
}

/** Moves the real mouse by a page offset, in steps, from where it is. */
async function moveBy(page: Page, from: Point, dx: number, dy: number): Promise<Point> {
  const to = { x: Math.round(from.x + dx), y: Math.round(from.y + dy) };
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await flushCanvasFrames(page);
  return to;
}

async function documentBox(page: Page) {
  const item = (await readState(page)).documentItem;
  if (!item) {
    throw new Error('Expected a selected document item.');
  }
  return { x: item.x, y: item.y };
}

async function previewBox(page: Page) {
  const item = (await readState(page)).previewItem;
  if (!item) {
    throw new Error('Expected a drag preview.');
  }
  return { x: item.x, y: item.y };
}

async function pan(page: Page) {
  const { viewport } = await readState(page);
  return { x: viewport.panX, y: viewport.panY };
}

test.describe('chorded mouse buttons', () => {
  test('a left drag runs on through a right press and release, and ends when the left comes up (B9)', async ({ page }) => {
    await openWithRect(page);
    const start = await documentBox(page);
    const grab = await canvasPointToPage(page, await pressSelectedItem(page, 'chord-rect'));
    let at = await moveBy(page, grab, 40, 20);
    await page.mouse.down({ button: 'right' });
    at = await moveBy(page, at, 20, 10);
    expect((await readState(page)).sessionKind).toBe('drag');
    const atRightRelease = await previewBox(page);
    expect(atRightRelease.x).toBeGreaterThan(start.x);

    await page.mouse.up({ button: 'right' });
    await flushCanvasFrames(page);
    // Still dragging: the right button is not the drag's. Before B9 the drag
    // was committed here.
    expect((await readState(page)).sessionKind).toBe('drag');
    expect(await documentBox(page)).toEqual(start);

    // The left button still held moves the drag on, and its release commits it.
    await moveBy(page, at, 40, 30);
    const atLeftRelease = await previewBox(page);
    expect(atLeftRelease.x).toBeGreaterThan(atRightRelease.x);
    await page.mouse.up();
    await flushCanvasFrames(page);
    expect((await readState(page)).sessionKind).toBeNull();
    expect(await documentBox(page)).toEqual(atLeftRelease);
  });

  test('a left drag ends when the left button comes up while the right is held', async ({ page }) => {
    await openWithRect(page);
    const grab = await canvasPointToPage(page, await pressSelectedItem(page, 'chord-rect'));
    let at = await moveBy(page, grab, 40, 20);
    await page.mouse.down({ button: 'right' });
    at = await moveBy(page, at, 20, 10);
    const atLeftRelease = await previewBox(page);

    await page.mouse.up();
    await flushCanvasFrames(page);
    expect((await readState(page)).sessionKind).toBeNull();
    expect(await documentBox(page)).toEqual(atLeftRelease);

    await moveBy(page, at, 30, 30);
    await page.mouse.up({ button: 'right' });
    await flushCanvasFrames(page);
    expect(await documentBox(page)).toEqual(atLeftRelease);
  });

  test('a middle-button pan runs on through a left press and release, until the middle button is up', async ({ page }) => {
    await openWithRect(page);
    let at = await canvasPointToPage(page, { x: 700, y: 700 });
    at = { x: Math.round(at.x), y: Math.round(at.y) };
    await page.mouse.move(at.x, at.y);
    const before = await pan(page);
    await page.mouse.down({ button: 'middle' });
    at = await moveBy(page, at, 30, 0);
    await page.mouse.down();
    at = await moveBy(page, at, 30, 0);
    await page.mouse.up();
    at = await moveBy(page, at, 30, 0);
    // Still panning after the left button's press and release.
    const panned = await pan(page);
    expect(panned.x).toBeCloseTo(before.x + 90, 0);

    await page.mouse.up({ button: 'middle' });
    await moveBy(page, at, 30, 0);
    expect(await pan(page)).toEqual(panned);
  });

  test('a middle-button pan with the left button also held ends when the middle button comes up (B9)', async ({ page }) => {
    await openWithRect(page);
    let at = await canvasPointToPage(page, { x: 700, y: 700 });
    at = { x: Math.round(at.x), y: Math.round(at.y) };
    await page.mouse.move(at.x, at.y);
    const before = await pan(page);
    await page.mouse.down({ button: 'middle' });
    at = await moveBy(page, at, 30, 0);
    await page.mouse.down();
    at = await moveBy(page, at, 30, 0);
    await page.mouse.up({ button: 'middle' });
    await flushCanvasFrames(page);
    // The pan ends with its own button: the left still held moves nothing.
    // Before B9 it ran on until the left came up too.
    const panned = await pan(page);
    expect(panned.x).toBeCloseTo(before.x + 60, 0);
    at = await moveBy(page, at, 30, 0);
    expect(await pan(page)).toEqual(panned);

    await page.mouse.up();
    await moveBy(page, at, 30, 0);
    expect(await pan(page)).toEqual(panned);
    expect((await readState(page)).sessionKind).toBeNull();
  });

  test('a zoom-box drag runs on through a right press and release, until the left button is up', async ({ page }) => {
    await openWithRect(page);
    await selectTool(page, 'Zoom');
    const zoomBefore = (await readState(page)).viewport.zoom;
    let at = await canvasPointToPage(page, { x: 400, y: 400 });
    at = { x: Math.round(at.x), y: Math.round(at.y) };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    at = await moveBy(page, at, 60, 40);
    const box = page.getByTestId('canvas-zoom-box');
    await expect(box).toBeVisible();
    await page.mouse.down({ button: 'right' });
    at = await moveBy(page, at, 20, 20);
    await page.mouse.up({ button: 'right' });
    at = await moveBy(page, at, 20, 20);
    // Today the box is still being dragged after the right button's release.
    await expect(box).toBeVisible();
    expect((await readState(page)).viewport.zoom).toBe(zoomBefore);

    await page.mouse.up();
    await expect(box).toHaveCount(0);
    await expect.poll(async () => (await readState(page)).viewport.zoom).toBeGreaterThan(zoomBefore);
  });

  // Call 11's measurement: the chord release over a disabled control. Chromium
  // sends a disabled button no mouseup; a release while the left button is
  // still held is a pointermove, not a pointerup.
  test('a crop drag runs on through a right press and release over the disabled Reset crop', async ({ page }) => {
    const image = createImageFixture({
      id: 'chord-image',
      x: 280,
      y: 320,
      width: 480,
      height: 270,
      originalWidth: 480,
      originalHeight: 270,
      crop: { x: 0, y: 0, width: 480, height: 270 },
    });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([image]), 'chord-crop.json');
    await clickItem(page, 'chord-image');
    await openPropertiesTab(page);
    const resetCrop = page.getByRole('button', { name: 'Reset crop' });
    await resetCrop.scrollIntoViewIfNeeded();
    await expect(resetCrop).toBeDisabled();
    await doubleClickItem(page, 'chord-image');
    await expect.poll(async () => (await readState(page)).cropSession ?? null).not.toBeNull();
    const before = (await readState(page)).cropSession!.fullImageItem.x;

    const press = await canvasPointToPage(page, { x: 520, y: 455 });
    const button = await resetCrop.boundingBox();
    if (!button) {
      throw new Error('Expected Reset crop on screen.');
    }
    const over = { x: Math.round(button.x + button.width / 2), y: Math.round(button.y + button.height / 2) };
    await page.mouse.move(Math.round(press.x), Math.round(press.y));
    await page.mouse.down();
    await page.mouse.move(Math.round(press.x) + 30, Math.round(press.y), { steps: 4 });
    await page.mouse.move(over.x, over.y, { steps: 12 });
    await page.mouse.down({ button: 'right' });
    await page.mouse.up({ button: 'right' });
    await flushCanvasFrames(page);
    const atChord = (await readState(page)).cropSession!.fullImageItem.x;
    expect(atChord).toBeGreaterThan(before + 100);
    // Measured today: nothing is written at the right button's release.
    await expect(resetCrop).toBeDisabled();

    // The drag goes on with the left button, and ends at its release.
    await page.mouse.move(over.x - 40, over.y, { steps: 4 });
    await flushCanvasFrames(page);
    const moved = (await readState(page)).cropSession!.fullImageItem;
    expect(moved.x).toBeLessThan(atChord);
    await page.mouse.up();
    await page.mouse.move(Math.round(press.x), Math.round(press.y), { steps: 4 });
    await expect(resetCrop).toBeEnabled();
    const after = (await readState(page)).cropSession!.fullImageItem;
    expect(after.x).toBe(moved.x);
  });

  /** A left drag of crop mode's picture, held over the disabled Reset crop with the right button pressed there. */
  async function cropDragHeldOverResetCrop(page: Page) {
    const image = createImageFixture({
      id: 'chord-image',
      x: 280,
      y: 320,
      width: 480,
      height: 270,
      originalWidth: 480,
      originalHeight: 270,
      crop: { x: 0, y: 0, width: 480, height: 270 },
    });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([image]), 'chord-crop.json');
    await clickItem(page, 'chord-image');
    await openPropertiesTab(page);
    const resetCrop = page.getByRole('button', { name: 'Reset crop' });
    await resetCrop.scrollIntoViewIfNeeded();
    await expect(resetCrop).toBeDisabled();
    await doubleClickItem(page, 'chord-image');
    await expect.poll(async () => (await readState(page)).cropSession ?? null).not.toBeNull();
    const before = (await readState(page)).cropSession!.fullImageItem.x;

    const press = await canvasPointToPage(page, { x: 520, y: 455 });
    const button = await resetCrop.boundingBox();
    if (!button) {
      throw new Error('Expected Reset crop on screen.');
    }
    const over = { x: Math.round(button.x + button.width / 2), y: Math.round(button.y + button.height / 2) };
    await page.mouse.move(Math.round(press.x), Math.round(press.y));
    await page.mouse.down();
    await page.mouse.move(Math.round(press.x) + 30, Math.round(press.y), { steps: 4 });
    await page.mouse.move(over.x, over.y, { steps: 12 });
    await page.mouse.down({ button: 'right' });
    await flushCanvasFrames(page);
    const atLeftRelease = (await readState(page)).cropSession!.fullImageItem.x;
    expect(atLeftRelease).toBeGreaterThan(before + 100);
    return { resetCrop, before, atLeftRelease, over };
  }

  const pictureX = async (page: Page) => (await readState(page)).cropSession!.fullImageItem.x;

  // B9's consequence over a disabled control (accepted by the planning
  // session): the drag's own button coming up there, while another is held,
  // arrives as a pointermove that lets its bit go, so the drag ends there and
  // is written. That write enables Reset crop, and Chromium sends the left's
  // click to it (the control of the last mousedown, the right's): the
  // release that ends a gesture activates nothing (B37, fixed).
  test('a crop drag ends where its own button comes up over Reset crop while the right is held, and the release activates nothing (B9)', async ({ page }) => {
    const { resetCrop, atLeftRelease, over } = await cropDragHeldOverResetCrop(page);
    await page.mouse.up();
    await flushCanvasFrames(page);
    expect(await pictureX(page)).toBe(atLeftRelease);
    await expect(resetCrop).toBeEnabled();

    // Ended: neither a move nor the right's release changes anything.
    await page.mouse.move(over.x - 40, over.y, { steps: 4 });
    await page.mouse.up({ button: 'right' });
    await flushCanvasFrames(page);
    expect(await pictureX(page)).toBe(atLeftRelease);
  });

  test('a click on Reset crop straight after a drag ended over it resets the crop', async ({ page }) => {
    const { resetCrop, before } = await cropDragHeldOverResetCrop(page);
    await page.mouse.up();
    await page.mouse.up({ button: 'right' });
    await resetCrop.click({ timeout: 3000 });
    await flushCanvasFrames(page);
    expect(await pictureX(page)).toBe(before);
    await expect(resetCrop).toBeDisabled();
  });

  // Review item 1 of PR 279 kept main's order: Escape ended crop mode under a
  // pan, which ran on. Changed by "Escape cancels any drag" (Mike 12-04): the
  // pan goes back where it started and crop mode stays; a second Escape
  // leaves it.
  test('VP-23 Escape cancels a middle-button pan in crop mode, and crop mode stays', async ({ page }) => {
    const image = createImageFixture({ id: 'pan-image', x: 280, y: 320, width: 480, height: 270, originalWidth: 480, originalHeight: 270 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([image]), 'chord-crop-pan.json');
    await clickItem(page, 'pan-image');
    await doubleClickItem(page, 'pan-image');
    await expect.poll(async () => (await readState(page)).cropSession ?? null).not.toBeNull();
    const start = await canvasPointToPage(page, { x: 900, y: 200 });
    const before = await pan(page);
    await page.mouse.move(Math.round(start.x), Math.round(start.y));
    await page.mouse.down({ button: 'middle' });
    let at = await moveBy(page, { x: Math.round(start.x), y: Math.round(start.y) }, 30, 0);
    expect((await pan(page)).x - before.x).toBeCloseTo(30, 0);
    await page.keyboard.press('Escape');
    await expect.poll(() => pan(page)).toEqual(before);
    expect((await readState(page)).cropSession).not.toBeNull();
    at = await moveBy(page, at, 40, 20);
    expect(await pan(page)).toEqual(before);
    await page.mouse.up({ button: 'middle' });
    await moveBy(page, at, 30, 0);
    expect(await pan(page)).toEqual(before);
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await readState(page)).cropSession ?? null).toBeNull();
  });

  test('a drag released over an enabled toolbar button does not press it', async ({ page }) => {
    const bottom = createRectangleFixture({ id: 'bottom-rect', x: 120, y: 140, width: 200, height: 150 });
    const top = createRectangleFixture({ id: 'top-rect', x: 600, y: 300, width: 200, height: 150 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([bottom, top]), 'chord-toolbar.json');
    await clickItem(page, 'bottom-rect');
    await page.waitForTimeout(450);
    const moveToTop = page.getByRole('button', { name: /^Move to top/ });
    await expect(moveToTop).toBeEnabled();
    const button = (await moveToTop.boundingBox())!;
    const grab = await canvasPointToPage(page, await pressSelectedItem(page, 'bottom-rect'));
    const yBefore = (await documentBox(page)).y;
    await moveBy(page, grab, 30, 0);
    await page.mouse.move(Math.round(button.x + button.width / 2), Math.round(button.y + button.height / 2), { steps: 12 });
    await page.mouse.up();
    await flushCanvasFrames(page);

    expect((await documentBox(page)).y).toBeLessThan(yBefore);
    const nodes = (await saveAndReadProject(page)).nodes as unknown as { id: string }[];
    expect(nodes.map((node) => node.id)).toEqual(['bottom-rect', 'top-rect']);
  });
});
