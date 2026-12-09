import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createLegacyLineFixture, createLineFixture, createProjectDocument } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import {
  beginCanvasDrag,
  clickItem,
  dragEmptyCanvas,
  dragHandle,
  movePointerToCanvasPoint,
  releasePointer,
} from './support/canvas';
import { clickLayerRow, openLayersTab, openPropertiesTab, selectTool } from './support/panels';
import { exportPngPixels, saveAndReadProject, uploadProject } from './support/files';
import { hasLineHandles, hasShapeHandles, readState } from './support/harness';

// A line is an open polygon: two vertices when drawn, more once it is split
// with the "+" on a segment. These flows cover what that adds; the line's
// older behaviour (dragging it, its endpoint handles, groups) is covered in
// the transforms, entrypoints and groups specs.

// The fixture line: (200,300) to (600,300), far from every snap candidate's
// reach in the directions the tests drag.
function uploadLineFixture(page: Page, overrides: Record<string, unknown> = {}) {
  return uploadProject(
    page,
    createProjectDocument([
      createLineFixture({
        id: 'line-item',
        startX: 200,
        startY: 300,
        endX: 600,
        endY: 300,
        stroke: '#ff0000ff',
        strokeWidth: 10,
        ...overrides,
      }),
    ]),
    'line-fixture.json',
  );
}

// A bent line is selected from Layers: clickItem clicks the middle of an
// item's box, which for an open line is usually empty space.
async function selectLineFromLayers(page: Page) {
  await openLayersTab(page);
  await clickLayerRow(page, 'Line');
}

test.describe('line flows', () => {
  test('ST-17 drags out a line with the Line tool and saves a two-vertex open polygon', async ({ page }) => {
    await openFreshEditor(page);

    await selectTool(page, 'Line');
    await dragEmptyCanvas(page, { x: 200, y: 300 }, { x: 620, y: 420 });

    // Selected like a line always was: two endpoint handles, no transform box.
    const state = await readState(page);
    expect(hasLineHandles(state)).toBe(true);
    expect(hasShapeHandles(state)).toBe(false);

    await openLayersTab(page);
    await expect(
      page.getByTestId('layers-tab-body').getByRole('button', { name: 'Line', exact: true }),
    ).toBeVisible();

    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([
      expect.objectContaining({
        kind: 'polygon',
        name: 'Line',
        closed: false,
        curveRadius: 0,
        vertices: [
          { x: 200, y: 300 },
          { x: 620, y: 420 },
        ],
      }),
    ]);
  });

  test('FL-17 opens a line saved in the old format as a two-vertex line', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createLegacyLineFixture({
          id: 'old-line',
          name: 'Old Line',
          x: 200,
          y: 300,
          width: 400,
          height: 80,
          startX: 200,
          startY: 380,
          endX: 600,
          endY: 300,
          stroke: '#00ff00ff',
          strokeWidth: 8,
        }),
      ]),
      'old-line.json',
    );

    await clickItem(page, 'old-line');
    const state = await readState(page);
    expect(hasLineHandles(state)).toBe(true);
    expect(hasShapeHandles(state)).toBe(false);

    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toHaveLength(1);
    const savedLine = (saved.nodes as unknown[])[0] as Record<string, unknown>;
    expect(savedLine).toEqual(
      expect.objectContaining({
        id: 'old-line',
        kind: 'polygon',
        name: 'Old Line',
        closed: false,
        curveRadius: 0,
        stroke: '#00ff00ff',
        strokeWidth: 8,
        // Start first, end last: the direction the line was drawn in is kept.
        vertices: [
          { x: 200, y: 380 },
          { x: 600, y: 300 },
        ],
      }),
    );
    expect(savedLine).not.toHaveProperty('startX');
    expect(savedLine).not.toHaveProperty('endY');
  });

  test('ST-18 ST-21 splits a line with the + on its middle and bends it there', async ({ page }) => {
    await openFreshEditor(page);
    await uploadLineFixture(page);

    await clickItem(page, 'line-item');
    // The "+" sits on the middle of the only segment, (400,300). Dragging it
    // adds a vertex there and moves it in the same gesture.
    await dragHandle(page, 'line-item', 'polygon-edge-0', 40, 160);

    // A bent line gets the transform box as well as its handles.
    const state = await readState(page);
    expect(hasShapeHandles(state)).toBe(true);
    expect(hasLineHandles(state)).toBe(true);

    const saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([
      expect.objectContaining({
        kind: 'polygon',
        closed: false,
        vertices: [
          { x: 200, y: 300 },
          { x: 440, y: 460 },
          { x: 600, y: 300 },
        ],
      }),
    ]);

    // The line follows the bend and is still open: red on both segments,
    // nothing along the straight path it used to take, and no fill between.
    const [onFirstSegment, onSecondSegment, onOldPath, inside] = await exportPngPixels(page, [
      { x: 320, y: 380 },
      { x: 520, y: 380 },
      { x: 400, y: 300 },
      { x: 420, y: 360 },
    ]);
    expect(onFirstSegment).toMatchObject({ r: 255, g: 0, b: 0, a: 255 });
    expect(onSecondSegment).toMatchObject({ r: 255, g: 0, b: 0, a: 255 });
    expect(onOldPath.a).toBe(0);
    expect(inside.a).toBe(0);
  });

  test('ST-19 a click on the + adds no point; only dragging it does', async ({ page }) => {
    await openFreshEditor(page);
    await uploadLineFixture(page);

    await clickItem(page, 'line-item');
    // Tap (no move) on the "+" in the middle of the line.
    await dragHandle(page, 'line-item', 'polygon-edge-0', 0, 0);

    // Still a straight line: its two end handles and no transform box.
    const state = await readState(page);
    expect(hasLineHandles(state)).toBe(true);
    expect(hasShapeHandles(state)).toBe(false);

    let saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([
      expect.objectContaining({
        vertices: [
          { x: 200, y: 300 },
          { x: 600, y: 300 },
        ],
      }),
    ]);

    // With no point added there is none to select, so Delete removes the line.
    await page.keyboard.press('Delete');
    saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([]);
  });

  test('ST-20 Delete removes the selected point of a bent line, then the line itself', async ({ page }) => {
    await openFreshEditor(page);
    await uploadLineFixture(page, {
      vertices: [
        { x: 200, y: 300 },
        { x: 440, y: 500 },
        { x: 600, y: 300 },
      ],
    });

    await selectLineFromLayers(page);
    // Tap (no move) on the middle point selects it; Delete removes it.
    await dragHandle(page, 'line-item', 'polygon-vertex-1', 0, 0);
    await page.keyboard.press('Delete');

    let saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([
      expect.objectContaining({
        vertices: [
          { x: 200, y: 300 },
          { x: 600, y: 300 },
        ],
      }),
    ]);

    // Straight again: tapping an end selects no point, so Delete removes the
    // whole line, as it always has for a line.
    await dragHandle(page, 'line-item', 'line-start', 0, 0);
    await page.keyboard.press('Delete');

    saved = await saveAndReadProject(page);
    expect(saved.nodes).toEqual([]);
  });

  test('Line section sets a Curve radius that rounds the bends', async ({ page }) => {
    await openFreshEditor(page);
    // A right-angle bend at (600,300): along the top, then straight down.
    await uploadLineFixture(page, {
      vertices: [
        { x: 200, y: 300 },
        { x: 600, y: 300 },
        { x: 600, y: 700 },
      ],
    });

    await selectLineFromLayers(page);
    await openPropertiesTab(page);
    const properties = page.getByTestId('properties-tab-body');

    await test.step('PI-08a shows Stroke, then Line (open), Opacity right above Blur, and neither Fill nor Polygon nor Closed', async () => {
      await expect(properties.getByRole('button', { name: 'Line', exact: true })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      const sectionKeys = await properties
        .locator('[data-section]')
        .evaluateAll((sections) => sections.map((section) => section.getAttribute('data-section')));
      expect(sectionKeys.slice(0, 2)).toEqual(['stroke', 'line']);
      expect(sectionKeys.slice(-3)).toEqual(['opacity', 'blur', 'shadow']);
      expect(sectionKeys).not.toContain('fill');
      expect(sectionKeys).not.toContain('polygon');
      await expect(page.getByRole('button', { name: 'Toggle gradient' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Mirror' })).toHaveCount(0);

      await properties.getByRole('button', { name: 'Geometry' }).click();
      await expect(page.getByRole('checkbox', { name: 'Closed' })).toHaveCount(0);
    });

    await test.step('paints the sharp corner before rounding', async () => {
      const [corner] = await exportPngPixels(page, [{ x: 600, y: 300 }]);
      expect(corner).toMatchObject({ r: 255, g: 0, b: 0, a: 255 });
    });

    await test.step('PI-08a rounds the bend and saves the radius', async () => {
      const radius = page.getByRole('spinbutton', { name: 'Curve radius' });
      await expect(page.getByRole('slider', { name: 'Curve radius' })).toHaveAttribute('max', '500');
      await radius.fill('150');
      await radius.press('Enter');

      const saved = await saveAndReadProject(page);
      expect(saved.nodes).toEqual([
        expect.objectContaining({
          closed: false,
          curveRadius: 150,
          // Rounding is drawn, not baked in: the points stay where they were.
          vertices: [
            { x: 200, y: 300 },
            { x: 600, y: 300 },
            { x: 600, y: 700 },
          ],
        }),
      ]);

      // The curve cuts the corner, so the corner point itself is now empty;
      // the ends are untouched.
      const [corner, nearStart, nearEnd] = await exportPngPixels(page, [
        { x: 600, y: 300 },
        { x: 220, y: 300 },
        { x: 600, y: 680 },
      ]);
      expect(corner.a).toBe(0);
      expect(nearStart).toMatchObject({ r: 255, g: 0, b: 0, a: 255 });
      expect(nearEnd).toMatchObject({ r: 255, g: 0, b: 0, a: 255 });
    });

    await test.step('keeps a typed radius past the end of the slider and turns a negative one into 0', async () => {
      const radius = page.getByRole('spinbutton', { name: 'Curve radius' });
      await radius.fill('100000');
      await radius.press('Enter');
      await expect(radius).toHaveValue('100000');

      await radius.fill('-5');
      await radius.press('Enter');
      await expect(radius).toHaveValue('0');

      const saved = await saveAndReadProject(page);
      expect(saved.nodes).toEqual([expect.objectContaining({ curveRadius: 0 })]);
    });
  });

  test('a straight line ends square at its two points', async ({ page }) => {
    await openFreshEditor(page);
    await uploadLineFixture(page, { strokeWidth: 40 });

    // 40 wide from x=200 to x=600: paint stops at the ends rather than
    // rounding out past them.
    const [inside, pastStart, pastEnd] = await exportPngPixels(page, [
      { x: 210, y: 300 },
      { x: 190, y: 300 },
      { x: 610, y: 300 },
    ]);
    expect(inside).toMatchObject({ r: 255, g: 0, b: 0, a: 255 });
    expect(pastStart.a).toBe(0);
    expect(pastEnd.a).toBe(0);
  });

  // A bent line with no upright segment: (200,300) to (400,400) runs along
  // (2,1), then on to (700,360). The drags below end 50 canvas units or more
  // from every stage line (0, 512, 1024) and from the x and y of the other
  // points, apart from the one each means to snap to. At the fitted zoom the
  // snap distance is about 29 canvas units.
  const slanted = [
    { x: 200, y: 300 },
    { x: 400, y: 400 },
    { x: 700, y: 360 },
  ];
  async function openSlantedLine(page: Page) {
    await openFreshEditor(page);
    await uploadLineFixture(page, { vertices: slanted, x: 200, y: 300, width: 500, height: 100 });
    await selectLineFromLayers(page);
  }
  async function savedVertices(page: Page) {
    const saved = await saveAndReadProject(page);
    return (saved.nodes as Array<{ vertices: Array<{ x: number; y: number }> }>)[0].vertices;
  }

  test('ST-31 a dragged point snaps to the x and y of the line\'s other points, and Ctrl turns that off', async ({ page }) => {
    await openSlantedLine(page);
    // The end comes within 10 of the y of the first point, which is not its neighbor.
    await dragHandle(page, 'line-item', 'line-end', 150, -50);
    expect((await savedVertices(page))[2]).toEqual({ x: 850, y: 300 });

    await openSlantedLine(page);
    await dragHandle(page, 'line-item', 'line-end', 150, -50, { ctrlKey: true });
    expect((await savedVertices(page))[2]).toEqual({ x: 850, y: 310 });
  });

  test('ST-32 a dragged point snaps to a straight run and to a right angle with slanted segments', async ({ page }) => {
    await test.step('straight on from the segment before its neighbor, with a guide while dragging', async () => {
      await openSlantedLine(page);
      // (720,560) continues the first segment; the pointer stops 9 beside it.
      await beginCanvasDrag(page, { x: 700, y: 360 });
      await movePointerToCanvasPoint(page, { x: 708, y: 460 });
      await movePointerToCanvasPoint(page, { x: 716, y: 568 });
      await expect.poll(async () => (await readState(page)).guideCount).toBe(1);
      await releasePointer(page);
      await expect.poll(async () => (await readState(page)).guideCount).toBe(0);
      const end = (await savedVertices(page))[2];
      expect(end.x).toBeCloseTo(720, 3);
      expect(end.y).toBeCloseTo(560, 3);
    });

    await test.step('a right angle at its neighbor', async () => {
      await openSlantedLine(page);
      // (320,560) is square to the first segment at (400,400); the pointer stops 9 beside it.
      await dragHandle(page, 'line-item', 'line-end', 328 - 700, 564 - 360);
      const end = (await savedVertices(page))[2];
      expect(end.x).toBeCloseTo(320, 3);
      expect(end.y).toBeCloseTo(560, 3);
    });

    await test.step('a right angle at the dragged point, between its two neighbors', async () => {
      await openSlantedLine(page);
      // About 10 outside the circle on which the middle point sees the two ends at a right angle.
      await dragHandle(page, 'line-item', 'polygon-vertex-1', 377 - 400, 581 - 400);
      const [first, middle, last] = await savedVertices(page);
      expect(first).toEqual(slanted[0]);
      expect(last).toEqual(slanted[2]);
      const toFirst = { x: first.x - middle.x, y: first.y - middle.y };
      const toLast = { x: last.x - middle.x, y: last.y - middle.y };
      expect(toFirst.x * toLast.x + toFirst.y * toLast.y).toBeCloseTo(0, 3);
      // It moved onto the circle from where it was dropped, not somewhere else on it.
      expect(Math.hypot(middle.x - 377, middle.y - 581)).toBeLessThan(15);
    });

    await test.step('Ctrl turns it off', async () => {
      await openSlantedLine(page);
      await dragHandle(page, 'line-item', 'line-end', 328 - 700, 564 - 360, { ctrlKey: true });
      expect((await savedVertices(page))[2]).toEqual({ x: 328, y: 564 });
    });
  });

  test('ST-33 a Shift-drag keeps a point on the line to the neighbor the drag sets off along', async ({ page }) => {
    // Ctrl as well, so that nothing snaps and the result is the lock's alone.
    const keys = { shiftKey: true, ctrlKey: true };
    // How far `point` lies off the line through `from` and `to`.
    const offLine = (point: { x: number; y: number }, from: { x: number; y: number }, to: { x: number; y: number }) =>
      ((point.x - from.x) * (to.y - from.y) - (point.y - from.y) * (to.x - from.x)) /
      Math.hypot(to.x - from.x, to.y - from.y);

    await test.step('the end of a line slides along its one segment', async () => {
      await openSlantedLine(page);
      await dragHandle(page, 'line-item', 'line-end', 100, 40, keys);
      const end = (await savedVertices(page))[2];
      expect(offLine(end, slanted[1], slanted[2])).toBeCloseTo(0, 3);
      expect(end.x).toBeGreaterThan(780);
    });

    await test.step('a middle point takes the segment nearer the drag\'s direction', async () => {
      await openSlantedLine(page);
      // Up and to the left is along the first segment, towards (200,300).
      await dragHandle(page, 'line-item', 'polygon-vertex-1', -90, -30, keys);
      let middle = (await savedVertices(page))[1];
      expect(offLine(middle, slanted[0], slanted[1])).toBeCloseTo(0, 3);
      expect(middle.x).toBeLessThan(340);

      await openSlantedLine(page);
      // To the right and a little up is along the second segment, towards (700,360).
      await dragHandle(page, 'line-item', 'polygon-vertex-1', 90, -30, keys);
      middle = (await savedVertices(page))[1];
      expect(offLine(middle, slanted[1], slanted[2])).toBeCloseTo(0, 3);
      expect(middle.x).toBeGreaterThan(460);
    });
  });
});
