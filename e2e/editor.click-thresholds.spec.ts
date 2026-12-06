import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  collectLeafNodes,
  createGroupedProjectDocument,
  createGroupNodeFixture,
  createImageFixture,
  createLineFixture,
  createProjectDocument,
  createRectangleFixture,
} from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { saveAndReadProject, uploadProject } from './support/files';
import { openLayersTab } from './support/panels';
import { canvasPointsToPage, canvasPointToPage, readState } from './support/harness';

// Every gesture here is real mouse input on the Pixi canvas.

type Point = { x: number; y: number };

async function openWith(page: Page, items: Array<Record<string, unknown>>) {
  await openFreshEditor(page);
  await uploadProject(page, createProjectDocument(items));
}

/** Wheel-zooms in over `canvasPoint` until the zoom is at least `minZoom`. */
async function zoomInAt(page: Page, canvasPoint: Point, minZoom: number) {
  for (let step = 0; step < 40; step += 1) {
    const zoom = (await readState(page)).viewport.zoom;
    if (zoom >= minZoom) return zoom;
    const at = await canvasPointToPage(page, canvasPoint);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, -100);
    await expect.poll(async () => (await readState(page)).viewport.zoom).toBeGreaterThan(zoom);
  }
  throw new Error(`could not zoom in to ${minZoom}`);
}

/** Press and release at one canvas point, the pointer still in between. */
async function stillClick(page: Page, canvasPoint: Point) {
  const at = await canvasPointToPage(page, canvasPoint);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function savedPositions(page: Page) {
  const project = (await saveAndReadProject(page)) as { nodes: Array<Record<string, unknown>> };
  return Object.fromEntries(
    collectLeafNodes(project.nodes).map((node) => [node.id, { x: node.x, y: node.y }]),
  );
}

async function selectedIds(page: Page) {
  return (await readState(page)).selectedItems.map((item) => item.id);
}

/** Press at `from`, move to `to` in ten steps, release. */
async function realDrag(page: Page, from: Point, to: Point) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i += 1) {
    await page.mouse.move(from.x + ((to.x - from.x) * i) / 10, from.y + ((to.y - from.y) * i) / 10);
  }
  await page.mouse.up();
}

async function realClick(page: Page, at: Point) {
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.up();
}

async function liveGeometry(page: Page, id: string) {
  return (await readState(page)).selectedItems.find((item) => item.id === id);
}

/**
 * Stops the page's Date.now for the rest of the test. The editor pairs two
 * presses on one item into a double-click only when Date.now puts them less
 * than 400 ms apart, so with it stopped every press is inside that window,
 * however long a busy machine takes to move the mouse between them: whether
 * two presses pair is then decided only by where and in what order they come.
 */
async function stopPageClock(page: Page) {
  await page.evaluate(() => {
    const stoppedAt = Date.now();
    Date.now = () => stoppedAt;
  });
}

const undoButton = (page: Page) => page.getByRole('button', { name: /^Undo/ });

test.describe('a click without movement moves nothing (#106)', () => {
  // The 1024x1024 canvas has centre lines at 512. The box sits 3 canvas units
  // off them, inside the snap distance (8 screen pixels) at both zooms used
  // here, so a click that ran the drag solver would snap it onto the lines.
  const nearGuides = createRectangleFixture({ id: 'near', x: 515, y: 515, width: 200, height: 160 });
  const other = createRectangleFixture({ id: 'other', x: 260, y: 200, width: 120, height: 100 });

  for (const minZoom of [null, 1] as const) {
    const zoomLabel = minZoom === null ? 'at the zoom the editor opens at' : 'zoomed in past 100%';

    test(`CT-01 clicking an unselected item selects it and leaves it in place ${zoomLabel}`, async ({ page }) => {
      await openWith(page, [nearGuides, other]);
      if (minZoom !== null) await zoomInAt(page, { x: 600, y: 600 }, minZoom);

      await stillClick(page, { x: 600, y: 600 });

      await expect.poll(() => selectedIds(page)).toEqual(['near']);
      await expect(undoButton(page)).toBeDisabled();
      expect(await savedPositions(page)).toMatchObject({ near: { x: 515, y: 515 } });
    });

    test(`CT-01 clicking the selected item leaves it in place ${zoomLabel}`, async ({ page }) => {
      await openWith(page, [nearGuides, other]);
      if (minZoom !== null) await zoomInAt(page, { x: 600, y: 600 }, minZoom);

      await stillClick(page, { x: 600, y: 600 });
      await expect.poll(() => selectedIds(page)).toEqual(['near']);
      await page.waitForTimeout(450);
      await stillClick(page, { x: 650, y: 620 });
      await page.waitForTimeout(100);

      await expect(undoButton(page)).toBeDisabled();
      expect(await savedPositions(page)).toMatchObject({ near: { x: 515, y: 515 } });
    });

    test(`CT-01 clicking a multi-selection leaves every item in place ${zoomLabel}`, async ({ page }) => {
      await openWith(page, [nearGuides, other]);
      if (minZoom !== null) await zoomInAt(page, { x: 600, y: 600 }, minZoom);

      await page.keyboard.press('Control+a');
      await expect.poll(async () => (await selectedIds(page)).sort()).toEqual(['near', 'other']);
      await stillClick(page, { x: 600, y: 600 });
      await page.waitForTimeout(100);

      await expect(undoButton(page)).toBeDisabled();
      expect(await savedPositions(page)).toMatchObject({
        near: { x: 515, y: 515 },
        other: { x: 260, y: 200 },
      });
    });
  }
});

test.describe('CT-02 only a second click in place makes a double-click (#7, #112)', () => {
  // Every test here stops the page's clock first (see stopPageClock), so its
  // presses all fall inside the double-click window, as they would for a user
  // who acts at once.
  const rect = createRectangleFixture({ id: 'r1', x: 100, y: 100, width: 400, height: 200 });

  test('CT-02 a click, then at once a drag from elsewhere on the item, moves it', async ({ page }) => {
    await openWith(page, [rect]);
    const [a, b, bEnd] = await canvasPointsToPage(page, [{ x: 150, y: 200 }, { x: 450, y: 200 }, { x: 650, y: 200 }]);

    await stopPageClock(page);
    await realClick(page, a);
    await realDrag(page, b, bEnd);

    // 300 is near the canvas centre line, so the item may land snapped on it.
    await expect.poll(async () => (await liveGeometry(page, 'r1'))?.x).toBeGreaterThan(250);
    expect((await savedPositions(page)).r1.x).toBeGreaterThan(250);
  });

  test('CT-02 a drag, then at once a second drag from where the first ended, moves it twice', async ({ page }) => {
    await openWith(page, [rect]);
    const [p1, p2, p3] = await canvasPointsToPage(page, [{ x: 300, y: 200 }, { x: 400, y: 200 }, { x: 500, y: 200 }]);

    await stopPageClock(page);
    await realDrag(page, p1, p2);
    await realDrag(page, p2, p3);

    // One drag alone would leave it at 200.
    await expect.poll(async () => (await liveGeometry(page, 'r1'))?.x).toBeGreaterThan(250);
  });

  test('CT-02 a drag that returns to where it started, then a press there, is not a double-click', async ({ page }) => {
    await openWith(page, [createImageFixture({ id: 'img', x: 100, y: 100, width: 400, height: 225 })]);
    const [p1, p2] = await canvasPointsToPage(page, [{ x: 300, y: 200 }, { x: 500, y: 200 }]);

    await stopPageClock(page);
    await page.mouse.move(p1.x, p1.y);
    await page.mouse.down();
    await page.mouse.move(p2.x, p2.y, { steps: 5 });
    await page.mouse.move(p1.x, p1.y, { steps: 5 });
    await page.mouse.up();
    await realClick(page, p1);
    await page.waitForTimeout(200);

    expect((await readState(page)).cropSession ?? null).toBeNull();
  });

  test('CT-02 a click on an image, then at once a drag from elsewhere on it, moves it and opens no crop mode', async ({ page }) => {
    await openWith(page, [createImageFixture({ id: 'img', x: 100, y: 100, width: 400, height: 225 })]);
    const [a, b, bEnd] = await canvasPointsToPage(page, [{ x: 150, y: 200 }, { x: 450, y: 200 }, { x: 650, y: 200 }]);

    await stopPageClock(page);
    await realClick(page, a);
    await realDrag(page, b, bEnd);
    await page.waitForTimeout(200);

    expect((await readState(page)).cropSession ?? null).toBeNull();
    await expect.poll(async () => (await liveGeometry(page, 'img'))?.x).toBeGreaterThan(250);
  });

  // EA/E2E-7, moved from editor.groups.spec.ts, where it pressed on the real
  // clock and could pass because the presses fell more than 400 ms apart. On
  // images, whose double-click opens crop mode, so a pairing would show.
  test('CT-02 two presses on an image with a press on another between them are no double-click; a press right after is', async ({
    page,
  }) => {
    const first = createImageFixture({ id: 'pair-first', x: 100, y: 240, width: 300, height: 169 });
    const second = createImageFixture({ id: 'pair-second', x: 560, y: 240, width: 300, height: 169 });
    await openWith(page, [first, second]);
    const [onFirst, onSecond] = await canvasPointsToPage(page, [{ x: 250, y: 320 }, { x: 710, y: 320 }]);

    await stopPageClock(page);
    await realClick(page, onFirst);
    await realClick(page, onSecond);
    await realClick(page, onFirst);
    await page.waitForTimeout(200);
    expect((await readState(page)).cropSession ?? null).toBeNull();
    expect((await readState(page)).selectedNodeIds).toEqual(['pair-first']);

    // The clock is stopped, so the next press pairs with the one before it:
    // what kept the first and third apart was the press between them.
    await realClick(page, onFirst);
    // Crop mode on the first image, the one at x 100.
    await expect.poll(async () => (await readState(page)).cropSession?.fullImageItem.x ?? null).toBe(100);
  });

  test('CT-02 a double-click on an image still opens crop mode, also with a pixel or two of wobble', async ({ page }) => {
    await openWith(page, [createImageFixture({ id: 'img', x: 100, y: 100, width: 400, height: 225 })]);
    const at = await canvasPointToPage(page, { x: 300, y: 200 });

    await stopPageClock(page);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.up();
    await page.mouse.move(at.x + 2, at.y + 1);
    await page.mouse.down();
    await page.mouse.up();

    await expect.poll(async () => (await readState(page)).cropSession ?? null).not.toBeNull();
  });

  test('CT-03 item, blank canvas, item again in quick succession leaves the item selected', async ({ page }) => {
    await openWith(page, [createRectangleFixture({ id: 'a', x: 100, y: 100, width: 300, height: 200 })]);
    const [onItem, blank] = await canvasPointsToPage(page, [{ x: 250, y: 200 }, { x: 700, y: 700 }]);

    await stopPageClock(page);
    await realClick(page, onItem);
    await realClick(page, blank);
    await realClick(page, onItem);

    await expect.poll(() => selectedIds(page)).toEqual(['a']);
  });
});

// B32 (docs/reviews/bug-followups.md), recorded on the code before PR 13b's
// step 4.5: a double-click whose first press was an Alt-cycle, a Shift press
// on an unselected item, or a press on a selection that cannot move. B32
// supposed that the stage's copy of such a first press clears the record of
// the item press that a double-click on an item outside a one-item selection
// reads. Measured: it does not; the Shift press and the fixed selection
// still open crop mode, and an Alt-click pairs with nothing (the scene drops
// it from pairing). Each test states what happens today; a change is
// reported before it is built.
test.describe('B32 a double-click after a first press that starts nothing', () => {
  const rect = createRectangleFixture({ id: 'a', x: 100, y: 100, width: 200, height: 150 });
  const image = createImageFixture({ id: 'img', x: 400, y: 100, width: 400, height: 225 });
  const onImage = { x: 600, y: 200 };

  async function selectInLayers(page: Page, ids: string[]) {
    await openLayersTab(page);
    for (const [index, id] of ids.entries()) {
      await page.getByTestId(`layers-row-select-${id}`).click(index === 0 ? {} : { modifiers: ['Shift'] });
    }
    await expect.poll(async () => (await selectedIds(page)).sort()).toEqual([...ids].sort());
  }

  async function cropOpen(page: Page) {
    await page.waitForTimeout(200);
    return ((await readState(page)).cropSession ?? null) !== null;
  }

  test('B32 the control: a double-click on an image in a multi-selection that can move opens crop mode', async ({ page }) => {
    await openWith(page, [rect, image]);
    await selectInLayers(page, ['a', 'img']);
    const at = await canvasPointToPage(page, onImage);

    await stopPageClock(page);
    await realClick(page, at);
    await realClick(page, at);

    expect(await cropOpen(page)).toBe(true);
  });

  test('B32 a Shift press on an unselected image, then a press on it, opens crop mode', async ({ page }) => {
    await openWith(page, [rect, image]);
    await selectInLayers(page, ['a']);
    const at = await canvasPointToPage(page, onImage);

    await stopPageClock(page);
    await page.keyboard.down('Shift');
    await realClick(page, at);
    await page.keyboard.up('Shift');
    await realClick(page, at);

    expect(await cropOpen(page)).toBe(true);
  });

  test('B32 a double-click on an image in a selection holding a locked item opens crop mode', async ({ page }) => {
    await openWith(page, [{ ...rect, locked: true }, image]);
    await selectInLayers(page, ['a', 'img']);
    const at = await canvasPointToPage(page, onImage);

    await stopPageClock(page);
    await realClick(page, at);
    await realClick(page, at);

    expect(await cropOpen(page)).toBe(true);
  });

  test('B32 an Alt-click on an image, then a press on it: no crop mode, the second press selects it', async ({ page }) => {
    await openWith(page, [rect, image]);
    await selectInLayers(page, ['a']);
    const at = await canvasPointToPage(page, onImage);

    await stopPageClock(page);
    await page.keyboard.down('Alt');
    await realClick(page, at);
    await page.keyboard.up('Alt');
    await realClick(page, at);

    expect(await cropOpen(page)).toBe(false);
    expect(await selectedIds(page)).toEqual(['img']);
  });
});

test.describe('a line takes clicks the same screen distance from its stroke at any zoom (#108)', () => {
  // A thin horizontal line over a rectangle that fills the canvas.
  const backdrop = createRectangleFixture({ id: 'rect', x: 0, y: 0, width: 1024, height: 1024 });
  const line = createLineFixture({ id: 'line', startX: 400, startY: 512, endX: 624, endY: 512, strokeWidth: 2 });
  // The line takes clicks within 12 screen pixels of its centre line.

  test('CT-04 zoomed in past 800%, a click 60 screen pixels off the line selects what is under it', async ({ page }) => {
    await openWith(page, [backdrop, line]);
    const zoom = await zoomInAt(page, { x: 512, y: 512 }, 8);

    await stillClick(page, { x: 512, y: 512 + 60 / zoom });
    await expect.poll(() => selectedIds(page)).toEqual(['rect']);

    await page.waitForTimeout(450);
    await stillClick(page, { x: 512, y: 512 + 8 / zoom });
    await expect.poll(() => selectedIds(page)).toEqual(['line']);
  });

  test('CT-04 at the zoom the editor opens at, a click 8 screen pixels off the line selects the line', async ({ page }) => {
    await openWith(page, [backdrop, line]);
    const { zoom } = (await readState(page)).viewport;
    expect(zoom).toBeLessThan(0.5);

    await stillClick(page, { x: 512, y: 512 + 8 / zoom });
    await expect.poll(() => selectedIds(page)).toEqual(['line']);

    await page.waitForTimeout(450);
    await stillClick(page, { x: 512, y: 512 + 30 / zoom });
    await expect.poll(() => selectedIds(page)).toEqual(['rect']);
  });
});

/**
 * Replaces the page's Date.now with a clock the test sets: two presses are
 * then as far apart as the test says, however long the machine takes to move
 * the mouse between them.
 */
async function setPageClock(page: Page, ms: number) {
  await page.evaluate((now) => {
    (window as unknown as { testClockMs: number }).testClockMs = now;
    Date.now = () => (window as unknown as { testClockMs: number }).testClockMs;
  }, ms);
}

// Decision 17 (12-05): one double-click limit for the whole canvas, under
// 400 ms, as an item's double-click has. Drilling into a group from the
// canvas surface allowed 500 ms.
test.describe('CT-16 one double-click limit, 400 ms, for every double-click on the canvas', () => {
  const group = createGroupNodeFixture(
    [
      createRectangleFixture({ id: 'rect', x: 140, y: 160, width: 120, height: 60 }),
      createLineFixture({ id: 'line', x: 180, y: 220, startX: 180, startY: 220, endX: 440, endY: 280, width: 260, height: 60 }),
    ],
    { id: 'group' },
  );
  // Inside the line's padded box, off its stroke and away from the group's
  // handles: the press is the canvas surface's, and only a double-click there
  // drills into the line (GD-10).
  const offStroke = { x: 190, y: 278 };
  const onRect = { x: 200, y: 190 };

  async function selectGroupThenClickTwice(page: Page, apartMs: number) {
    const [rectAt, surfaceAt] = await canvasPointsToPage(page, [onRect, offStroke]);
    await setPageClock(page, 1_000_000);
    await realClick(page, rectAt);
    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['group']);
    await setPageClock(page, 2_000_000);
    await realClick(page, surfaceAt);
    await setPageClock(page, 2_000_000 + apartMs);
    await realClick(page, surfaceAt);
  }

  test('CT-16 two presses on a group\'s content from the canvas surface 450 ms apart do not drill in', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([group]));

    await selectGroupThenClickTwice(page, 450);

    // The first press cleared the selection (it is on blank canvas); the
    // second, too late to pair, clears it again.
    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual([]);
    expect((await readState(page)).lastDrilldownSource).toBeNull();
  });

  test('CT-16 the same two presses 399 ms apart drill into the line', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, createGroupedProjectDocument([group]));

    await selectGroupThenClickTwice(page, 399);

    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['line']);
    expect((await readState(page)).lastDrilldownSource).toBe('stage-surface');
  });
});
