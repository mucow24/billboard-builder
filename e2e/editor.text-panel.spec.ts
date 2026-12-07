import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createProjectDocument, createTextFixture } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { moveMouseToCanvasPoint } from './support/canvas';
import { uploadProject } from './support/files';
import { openLayersTab, selectTool } from './support/panels';
import { readState } from './support/harness';

// The Properties panel is where a text is edited: its Text content box takes
// the focus for a text just made and for one double-clicked on the canvas.
// Real mouse and keyboard; points in canvas units.

const textBox = (page: Page) => page.getByRole('textbox', { name: 'Text content' });

async function selectedText(page: Page) {
  const state = await readState(page);
  return state.selectedItems.length === 1 ? state.selectedItems[0] : null;
}

test.describe('text box in the Properties panel', () => {
  test('PI-39 a text made with the Text tool sends the focus to its box, its words selected, so typing replaces them', async ({
    page,
  }) => {
    await openFreshEditor(page);
    // The panel on another tab: it comes back to Properties.
    await openLayersTab(page);
    await selectTool(page, 'Text');
    await moveMouseToCanvasPoint(page, { x: 200, y: 200 });
    await page.mouse.down();
    await moveMouseToCanvasPoint(page, { x: 600, y: 320 });
    await page.mouse.up();

    await expect(textBox(page)).toBeFocused();
    // "r" and "t" are tool keys: typed here, they are text.
    await page.keyboard.type('Retro sign');
    await expect(textBox(page)).toHaveValue('Retro sign');
    await expect(page.getByRole('button', { name: /^Select \(/ })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await selectedText(page))?.id).toBeTruthy();
  });

  test('PI-40 a double-click on a text sends the focus to its box, the caret at the end; the box is six lines and wraps', async ({
    page,
  }) => {
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([createTextFixture({ id: 'words', text: 'Neon' })]), 'words.json');
    await openLayersTab(page);

    // Two real presses: each is a mousedown too, whose default would take the focus to the page.
    await moveMouseToCanvasPoint(page, { x: 580, y: 188 });
    await page.mouse.down();
    await page.mouse.up();
    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(async () => (await selectedText(page))?.id).toBe('words');
    await expect(textBox(page)).toBeFocused();
    await page.keyboard.type(' city');
    await expect(textBox(page)).toHaveValue('Neon city');

    // About six lines tall, and long lines wrap instead of scrolling sideways.
    const { rows, lineHeight, height, wraps } = await textBox(page).evaluate((box: HTMLTextAreaElement) => {
      box.value = 'a long line of words '.repeat(12);
      const style = getComputedStyle(box);
      return {
        rows: box.rows,
        lineHeight: parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2,
        height: box.clientHeight,
        wraps: box.scrollWidth <= box.clientWidth,
      };
    });
    expect(rows).toBe(6);
    expect(height).toBeGreaterThanOrEqual(lineHeight * 5.5);
    expect(wraps).toBe(true);
  });
});
