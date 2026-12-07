import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createProjectDocument, createRectangleFixture, createTextFixture } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { moveMouseToCanvasPoint } from './support/canvas';
import { saveAndReadProject, uploadProject } from './support/files';
import { canvasPointToPage, pointOf, readState } from './support/harness';

// Real mouse input on the Pixi canvas. Points are in canvas units, turned into
// page points at whatever zoom the editor fits the canvas to.

/** The node the hover outline is drawn around, or null without one. */
function hoverOutline(page: Page) {
  return page.getByTestId('canvas-stage-root').getAttribute('data-hover-outline');
}

async function clickAt(page: Page, point: { x: number; y: number }) {
  await moveMouseToCanvasPoint(page, point);
  await page.mouse.down();
  await page.mouse.up();
}

async function selectedIds(page: Page) {
  return (await readState(page)).selectedItems.map((item) => item.id);
}

// A box 60 tall holds one of three 72 px lines: the second and third are
// drawn below it, from y 272 to 416. Each line, "WIDE LINE" at 60 px, is
// far wider than the 40 px the test presses into it, in any font.
const BOX = { x: 200, y: 200, width: 600, height: 60 };
const ON_THIRD_LINE = { x: BOX.x + 20, y: 380 };
const BELOW_THE_TEXT = { x: BOX.x + 20, y: 470 };
const RIGHT_OF_THE_LINES = { x: 1100, y: 380 };

test.describe('text drawn outside its box', () => {
  test('CS-31 takes presses and hovers on the lines it draws below its box; its frame stays on the box', async ({
    page,
  }) => {
    const text = createTextFixture({
      id: 'tall-text',
      ...BOX,
      text: 'WIDE LINE\nWIDE LINE\nWIDE LINE',
      fontSize: 60,
      lineHeight: 1.2,
      align: 'left',
      verticalAlign: 'top',
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    // Something to select first, away from the text.
    const other = createRectangleFixture({ id: 'other', x: 1200, y: 700, width: 100, height: 100 });
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([text, other]), 'overflow.json');
    await moveMouseToCanvasPoint(page, { x: 1250, y: 750 });
    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(() => selectedIds(page)).toEqual(['other']);

    // Hover on a line below the box points the text out.
    await moveMouseToCanvasPoint(page, ON_THIRD_LINE);
    await expect.poll(() => hoverOutline(page)).toBe('tall-text');
    // Below the last line, and right of the lines, there is nothing.
    await moveMouseToCanvasPoint(page, BELOW_THE_TEXT);
    await expect.poll(() => hoverOutline(page)).toBeNull();
    await moveMouseToCanvasPoint(page, RIGHT_OF_THE_LINES);
    await expect.poll(() => hoverOutline(page)).toBeNull();

    // A press there selects nothing; one on the third line selects the text.
    await clickAt(page, BELOW_THE_TEXT);
    await expect.poll(() => selectedIds(page)).toEqual([]);
    await clickAt(page, ON_THIRD_LINE);
    await expect.poll(() => selectedIds(page)).toEqual(['tall-text']);

    // The frame's handles stay on the box, not around the drawn lines.
    const [handle, boxBottom] = await Promise.all([
      pointOf(page, 'handle:bottom-center', 'move'),
      canvasPointToPage(page, { x: BOX.x + BOX.width / 2, y: BOX.y + BOX.height }),
    ]);
    expect(Math.abs(handle.x - boxBottom.x)).toBeLessThan(2);
    expect(Math.abs(handle.y - boxBottom.y)).toBeLessThan(2);

    // Nothing in the document changed.
    const project = (await saveAndReadProject(page)) as { nodes: Array<Record<string, unknown>> };
    expect(project.nodes.find((node) => node.id === 'tall-text')).toMatchObject(BOX);
  });
});
