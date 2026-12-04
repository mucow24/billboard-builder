import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  collectLeafNodes,
  createEllipseFixture,
  createImageFixture,
  createLineFixture,
  createNgonFixture,
  createPolygonFixture,
  createProjectDocument,
  createRectangleFixture,
  createTextFixture,
} from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { openPropertiesTab } from './support/panels';
import { exportPngPixels, saveAndReadProject, uploadProject } from './support/files';
import { canvasPointsToPage, canvasPointToPage, readState } from './support/harness';

// Width % and Height % in the inspector set an item's scaleX and scaleY. An
// item is drawn width * scaleX by height * scaleY, whatever its kind, and
// that is the size of its selection frame and of its hit area too.
//
// Polygons and lines have no W, H or % boxes: their size is their vertices,
// and a scale found in a file is dropped (PI-15).

type Point = { x: number; y: number };
type SavedItem = Record<string, unknown>;

async function openGeometry(page: Page) {
  await openPropertiesTab(page);
  const widthBox = page.getByRole('spinbutton', { name: 'Width', exact: true });
  if (!(await widthBox.isVisible())) {
    await page.getByRole('button', { name: 'Geometry' }).click();
  }
  await expect(widthBox).toBeVisible();
}

const numberBox = (page: Page, name: string) =>
  page.getByRole('spinbutton', { name, exact: true });

async function typeInto(page: Page, name: string, value: string) {
  await numberBox(page, name).fill(value);
  await numberBox(page, name).press('Tab');
}

async function clickCanvas(page: Page, point: Point) {
  const target = await canvasPointToPage(page, point);
  await page.mouse.click(target.x, target.y);
}

async function dragCanvas(page: Page, from: Point, to: Point) {
  const [start, end] = await canvasPointsToPage(page, [from, to]);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2, { steps: 5 });
  await page.mouse.move(end.x, end.y, { steps: 5 });
  await page.mouse.up();
}

async function savedItem(page: Page, id: string): Promise<SavedItem> {
  const saved = await saveAndReadProject(page);
  const item = collectLeafNodes(saved.nodes as Array<Record<string, unknown>>).find((node) => node.id === id);
  expect(item, `saved item ${id}`).toBeTruthy();
  return item as SavedItem;
}

/**
 * That a drag moved an item about as far as the pointer went. Not exactly:
 * the pointer lands on whole screen pixels of a canvas zoomed to fit, and the
 * drop may snap to a guide a few pixels away.
 */
function expectMoved(before: SavedItem, after: SavedItem, by: Point) {
  expect(Math.abs(Number(after.x) - Number(before.x) - by.x)).toBeLessThan(20);
  expect(Math.abs(Number(after.y) - Number(before.y) - by.y)).toBeLessThan(20);
}

/** An item without its position: all a move may not change. */
function unmoved(item: SavedItem): SavedItem {
  const rest = { ...item };
  delete rest.x;
  delete rest.y;
  return rest;
}

const drawnSize = (item: SavedItem) => ({
  width: Number(item.width) * Number(item.scaleX),
  height: Number(item.height) * Number(item.scaleY),
});

// A click reaches the editor's state a frame or so after the mouse comes up,
// so what is selected is polled for, never read once.
async function expectSelection(page: Page, ids: string[]) {
  await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(ids);
}

async function selectedFrame(page: Page) {
  await expect.poll(async () => (await readState(page)).selectedItems.length).toBe(1);
  return (await readState(page)).selectedItems[0];
}

/** Whether the exported PNG has ink at each canvas point. */
async function inkAt(page: Page, points: Point[]) {
  return (await exportPngPixels(page, points)).map((pixel) => pixel.a > 0);
}

// The press point of each fixture: somewhere a click lands on the item, both
// before and after Width % 200 (which grows it to the right).
const KINDS: Array<{ name: string; item: Record<string, unknown>; press: Point; width: number }> = [
  {
    name: 'image',
    // Unticked, so that Width % stretches it: a ticked image would take
    // Height % 200 as well (PI-25).
    item: createImageFixture({
      id: 'item',
      x: 200,
      y: 200,
      width: 160,
      height: 90,
      preserveAspectRatio: false,
    }),
    press: { x: 260, y: 240 },
    width: 160,
  },
  {
    name: 'rectangle',
    item: createRectangleFixture({ id: 'item', x: 200, y: 200, width: 160, height: 100 }),
    press: { x: 260, y: 250 },
    width: 160,
  },
  {
    name: 'ellipse',
    item: createEllipseFixture({ id: 'item', x: 200, y: 200, width: 160, height: 100 }),
    press: { x: 280, y: 250 },
    width: 160,
  },
  {
    name: 'n-gon',
    item: createNgonFixture({ id: 'item', x: 200, y: 200, width: 160, height: 100 }),
    press: { x: 280, y: 250 },
    width: 160,
  },
  {
    name: 'text',
    item: createTextFixture({ id: 'item', x: 200, y: 200, width: 320, height: 96 }),
    press: { x: 260, y: 230 },
    width: 320,
  },
];

test.describe('items scaled with Width % and Height %', () => {
  for (const kind of KINDS) {
    test(`ST-28 a ${kind.name} at Width % 200 keeps its drawn size through a drag and a click`, async ({ page }) => {
      await openFreshEditor(page);
      await uploadProject(page, createProjectDocument([kind.item]), 'scl-01.json');

      await clickCanvas(page, kind.press);
      await openGeometry(page);
      await typeInto(page, 'Width %', '200');

      // The scaled state: drawn twice as wide, and every readout agrees.
      const drawnWidth = kind.width * 2;
      await expect(numberBox(page, 'Width %')).toHaveValue('200');
      await expect(numberBox(page, 'Width')).toHaveValue(String(drawnWidth));
      expect((await selectedFrame(page)).width).toBeCloseTo(drawnWidth, 3);
      const scaled = await savedItem(page, 'item');
      expect(drawnSize(scaled).width).toBeCloseTo(drawnWidth, 3);

      // A drag moves it and changes nothing else.
      await dragCanvas(page, kind.press, { x: kind.press.x + 60, y: kind.press.y + 40 });
      const dragged = await savedItem(page, 'item');
      expectMoved(scaled, dragged, { x: 60, y: 40 });
      expect(drawnSize(dragged).width).toBeCloseTo(drawnWidth, 3);
      expect(drawnSize(dragged).height).toBeCloseTo(drawnSize(scaled).height, 3);
      expect(dragged.scaleX).toBe(2);
      expect((await selectedFrame(page)).width).toBeCloseTo(drawnWidth, 3);
      await expect(numberBox(page, 'Width %')).toHaveValue('200');
      await expect(numberBox(page, 'Width')).toHaveValue(String(drawnWidth));
      if (kind.name === 'image') {
        // The picture still fills the frame: it was not left behind at
        // another size.
        expect((dragged.sourceTransform as { width: number }).width).toBeCloseTo(drawnWidth, 3);
      }

      // A click on the selected item commits a drag of no length. (That
      // drag can still snap the item to a guide nearby, so its position is
      // left out here.)
      await page.waitForTimeout(450); // not the second half of a double-click
      await clickCanvas(page, { x: kind.press.x + 60, y: kind.press.y + 40 });
      const clicked = await savedItem(page, 'item');
      expect(unmoved(clicked)).toEqual(unmoved(dragged));
      expect((await selectedFrame(page)).width).toBeCloseTo(drawnWidth, 3);
      await expect(numberBox(page, 'Width %')).toHaveValue('200');
    });
  }

  // What is drawn, the selection frame and the hit area must be one box. Each
  // shape starts 200 wide at x 200; at Width % 50 it ends at x 300.
  const SHAPES: Array<{ name: string; item: Record<string, unknown>; inside: Point; outside: Point }> = [
    {
      name: 'rectangle',
      item: createRectangleFixture({ id: 'item', x: 200, y: 200, width: 200, height: 100 }),
      inside: { x: 250, y: 250 },
      outside: { x: 350, y: 250 },
    },
    {
      name: 'ellipse',
      item: createEllipseFixture({ id: 'item', x: 200, y: 200, width: 200, height: 100 }),
      inside: { x: 250, y: 250 },
      outside: { x: 350, y: 250 },
    },
    {
      name: 'n-gon',
      item: createNgonFixture({ id: 'item', x: 200, y: 200, width: 200, height: 100 }),
      inside: { x: 250, y: 250 },
      outside: { x: 350, y: 250 },
    },
  ];

  for (const shape of SHAPES) {
    test(`PI-12 a ${shape.name} at Width % 50 is drawn, framed and hit at half its width`, async ({ page }) => {
      await openFreshEditor(page);
      await uploadProject(page, createProjectDocument([shape.item]), 'scl-02.json');
      expect(await inkAt(page, [shape.inside, shape.outside])).toEqual([true, true]);

      await clickCanvas(page, shape.inside);
      await openGeometry(page);
      await typeInto(page, 'Width %', '50');

      await expect(numberBox(page, 'Width %')).toHaveValue('50');
      await expect(numberBox(page, 'Width')).toHaveValue('100');
      const frame = await selectedFrame(page);
      expect(frame.x).toBeCloseTo(200, 3);
      expect(frame.width).toBeCloseTo(100, 3);

      // Drawn: ink in the left half only.
      expect(await inkAt(page, [shape.inside, shape.outside])).toEqual([true, false]);

      // Hit: the right half is empty canvas now, the left half is the shape.
      await clickCanvas(page, shape.outside);
      await expectSelection(page, []);
      await clickCanvas(page, shape.inside);
      await expectSelection(page, ['item']);
    });
  }

  test('PI-15 a document saved with scaled shapes opens with each drawn as its frame', async ({ page }) => {
    // The state Width % 50 used to leave: the box unchanged, scaleX 0.5.
    const rect = createRectangleFixture({ id: 'rect', x: 200, y: 200, width: 200, height: 100, scaleX: 0.5 });
    const ellipse = createEllipseFixture({ id: 'ellipse', x: 200, y: 400, width: 200, height: 100, scaleX: 0.5 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rect, ellipse]), 'scl-03.json');

    expect(
      await inkAt(page, [
        { x: 250, y: 250 },
        { x: 350, y: 250 },
        { x: 250, y: 450 },
        { x: 350, y: 450 },
      ]),
    ).toEqual([true, false, true, false]);

    await clickCanvas(page, { x: 250, y: 250 });
    expect((await selectedFrame(page)).width).toBeCloseTo(100, 3);
    await openGeometry(page);
    await expect(numberBox(page, 'Width %')).toHaveValue('50');
    await expect(numberBox(page, 'Width')).toHaveValue('100');
  });

  test('PI-15 a polygon or line saved with a scale is drawn, framed and hit by its vertices', async ({ page }) => {
    // No control gives these a scale, but a file can hold one. It used to
    // halve the frame and the hit area and leave the shape as it was.
    const polygon = createPolygonFixture({
      id: 'polygon',
      x: 200,
      y: 200,
      width: 200,
      height: 100,
      scaleX: 0.5,
      vertices: [
        { x: 200, y: 200 },
        { x: 400, y: 200 },
        { x: 400, y: 300 },
        { x: 200, y: 300 },
      ],
    });
    const line = createLineFixture({ id: 'line', startX: 200, startY: 450, endX: 400, endY: 450, scaleX: 0.5 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([polygon, line]), 'scl-06.json');

    const rightHalves = [
      { x: 350, y: 250 },
      { x: 350, y: 450 },
    ];
    expect(await inkAt(page, rightHalves)).toEqual([true, true]);

    for (const [index, id] of ['polygon', 'line'].entries()) {
      await clickCanvas(page, rightHalves[index]);
      await expectSelection(page, [id]);
      const frame = await selectedFrame(page);
      expect(frame.x).toBeCloseTo(200, 3);
      expect(frame.width).toBeCloseTo(200, 3);
    }

    // And a drag leaves its size alone.
    const opened = await savedItem(page, 'polygon');
    await dragCanvas(page, rightHalves[0], { x: 410, y: 290 });
    const dragged = await savedItem(page, 'polygon');
    expectMoved(opened, dragged, { x: 60, y: 40 });
    expect(dragged).toMatchObject({ width: 200, height: 100, scaleX: 1, scaleY: 1 });
    // Still 200 wide where it now is: ink at 150 across, none at 250.
    const left = Math.round(Number(dragged.x));
    const middle = Math.round(Number(dragged.y)) + 50;
    expect(
      await inkAt(page, [
        { x: left + 150, y: middle },
        { x: left + 250, y: middle },
      ]),
    ).toEqual([true, false]);
  });

  test('PI-13 focusing and leaving W or H of a scaled image changes nothing', async ({ page }) => {
    // "Preserve aspect ratio" is ticked (the fixture's default), which is the
    // image's ratio lock for typed sizes too.
    const image = createImageFixture({
      id: 'item',
      x: 200,
      y: 200,
      width: 400,
      height: 200,
      originalWidth: 400,
      originalHeight: 200,
    });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([image]), 'scl-04.json');
    await clickCanvas(page, { x: 300, y: 250 });
    await openGeometry(page);
    await typeInto(page, 'Width %', '50');

    // W and H show the size the image is drawn at.
    await expect(numberBox(page, 'Width')).toHaveValue('200');
    await expect(numberBox(page, 'Height')).toHaveValue('100');
    const before = await savedItem(page, 'item');
    expect(drawnSize(before)).toEqual({ width: 200, height: 100 });

    for (const name of ['Width', 'Height']) {
      await numberBox(page, name).click();
      await page.keyboard.press('Tab');
      expect(await savedItem(page, 'item'), `after leaving ${name}`).toEqual(before);
    }
    await expect(numberBox(page, 'Width %')).toHaveValue('50');
    await expect(numberBox(page, 'Height %')).toHaveValue('50');
    await expect(numberBox(page, 'Width')).toHaveValue('200');
  });

  test('PI-14 typing W on a scaled rectangle sets the width it is drawn at', async ({ page }) => {
    const rect = createRectangleFixture({ id: 'item', x: 200, y: 200, width: 200, height: 100 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([rect]), 'scl-05.json');
    await clickCanvas(page, { x: 250, y: 250 });
    await openGeometry(page);
    await typeInto(page, 'Width %', '50');
    await typeInto(page, 'Width', '300');

    expect(drawnSize(await savedItem(page, 'item')).width).toBeCloseTo(300, 3);
    expect((await selectedFrame(page)).width).toBeCloseTo(300, 3);
    await expect(numberBox(page, 'Width')).toHaveValue('300');
    expect(
      await inkAt(page, [
        { x: 480, y: 250 },
        { x: 520, y: 250 },
      ]),
    ).toEqual([true, false]);
  });
});
