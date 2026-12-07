import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  createGroupedProjectDocument,
  createGroupNodeFixture,
  createProjectDocument,
  createRectangleFixture,
} from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { moveMouseToCanvasPoint } from './support/canvas';
import { uploadProject } from './support/files';
import { readState } from './support/harness';

// Real mouse input on the Pixi canvas, at whatever zoom the editor fits the
// 1024 x 1024 canvas to. A generator takes the pointer only where it shows:
// its alpha, averaged over a patch of 4 x 4 canvas units, times its opacity,
// at least a quarter.

/** Scanlines over the whole canvas: lines 20 units tall every 40 (y 0 to 20, 40 to 60, ...). */
function scanlines(overrides: { opacity?: number; spacing?: number } = {}) {
  return {
    id: 'scanlines',
    kind: 'generator',
    name: 'Scanlines',
    x: 0,
    y: 0,
    width: 1024,
    height: 1024,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    locked: false,
    lockAspectRatio: false,
    hidden: false,
    opacity: overrides.opacity ?? 1,
    blurRadius: 0,
    seed: 1,
    generatorParams: {
      generatorType: 'scanlines',
      scanlineColor: '#ff00ff',
      opacity: 1,
      scanlineHeight: 20,
      scanlineSpacing: overrides.spacing ?? 20,
    },
  };
}

// A rectangle under the generator, from 100 to 400 each way.
const under = createRectangleFixture({ id: 'under', x: 100, y: 100, width: 300, height: 300 });
/** On a line (160 to 180), over the rectangle. */
const LINE_OVER_RECT = { x: 250, y: 170 };
/** Between two lines (180 to 200), over the rectangle. */
const GAP_OVER_RECT = { x: 250, y: 190 };
/** Between two lines, over nothing but the generator. */
const GAP_OVER_NOTHING = { x: 700, y: 190 };
/** Off the canvas, left of it. */
const OFF_CANVAS = { x: -150, y: 500 };

async function open(page: Page, generator: Record<string, unknown>) {
  await openFreshEditor(page);
  await uploadProject(page, createProjectDocument([under, generator]), 'generator-hit.json');
}

async function clickAt(page: Page, point: { x: number; y: number }) {
  await moveMouseToCanvasPoint(page, point);
  await page.mouse.down();
  await page.mouse.up();
}

async function selectedIds(page: Page) {
  return (await readState(page)).selectedItems.map((item) => item.id);
}

/** The node the hover outline is drawn around, or null without one. */
function hoverOutline(page: Page) {
  return page.getByTestId('canvas-stage-root').getAttribute('data-hover-outline');
}

/** Clicks `point` from an empty selection and returns what it selected. */
async function selectionAfterClickAt(page: Page, point: { x: number; y: number }) {
  await clickAt(page, OFF_CANVAS);
  await expect.poll(() => selectedIds(page)).toEqual([]);
  await clickAt(page, point);
  return selectedIds(page);
}

test.describe('a generator takes the pointer only where it shows', () => {
  test('CS-32 HO-14 a press or hover on a drawn line takes the generator, between lines the item under it, over nothing the generator', async ({
    page,
  }) => {
    await open(page, scanlines());

    await expect.poll(() => selectionAfterClickAt(page, LINE_OVER_RECT)).toEqual(['scanlines']);
    await expect.poll(() => selectionAfterClickAt(page, GAP_OVER_RECT)).toEqual(['under']);
    await expect.poll(() => selectionAfterClickAt(page, GAP_OVER_NOTHING)).toEqual(['scanlines']);

    // Hover points out what a press there would select.
    await clickAt(page, OFF_CANVAS);
    await moveMouseToCanvasPoint(page, LINE_OVER_RECT);
    await expect.poll(() => hoverOutline(page)).toBe('scanlines');
    await moveMouseToCanvasPoint(page, GAP_OVER_RECT);
    await expect.poll(() => hoverOutline(page)).toBe('under');
    await moveMouseToCanvasPoint(page, GAP_OVER_NOTHING);
    await expect.poll(() => hoverOutline(page)).toBe('scanlines');
    await moveMouseToCanvasPoint(page, OFF_CANVAS);
    await expect.poll(() => hoverOutline(page)).toBeNull();
  });

  test('CS-33 a generator faded under the cutoff passes a press on its lines to the item under it', async ({ page }) => {
    await open(page, scanlines({ opacity: 0.2 }));

    await expect.poll(() => selectionAfterClickAt(page, LINE_OVER_RECT)).toEqual(['under']);
    // Over nothing else, it still takes the press.
    await expect.poll(() => selectionAfterClickAt(page, GAP_OVER_NOTHING)).toEqual(['scanlines']);
  });

  test('CS-33 a generator at full opacity in a group faded under the cutoff passes a press on its lines too', async ({ page }) => {
    // What counts is the opacity the user sees: the generator's times its groups'.
    // Two items, so the group fades as one picture rather than each item apart.
    const corner = createRectangleFixture({ id: 'corner', x: 900, y: 900, width: 60, height: 60 });
    const faded = createGroupNodeFixture([scanlines(), corner], { id: 'faded', opacity: 0.2 });
    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([under, faded]), 'generator-hit-group.json');

    await expect.poll(() => selectionAfterClickAt(page, LINE_OVER_RECT)).toEqual(['under']);
    // Over nothing else, the press takes the generator, which selects its group.
    await expect.poll(() => selectionAfterClickAt(page, GAP_OVER_NOTHING)).toEqual(['scanlines', 'corner']);
    expect((await readState(page)).selectedNodeIds).toEqual(['faded']);
  });

  test('CS-34 a generator that covers the canvas solidly takes every press', async ({ page }) => {
    // Lines with no gap between them: the canvas is filled.
    await open(page, scanlines({ spacing: 0 }));

    await expect.poll(() => selectionAfterClickAt(page, GAP_OVER_RECT)).toEqual(['scanlines']);
    await expect.poll(() => selectionAfterClickAt(page, LINE_OVER_RECT)).toEqual(['scanlines']);
  });
});
