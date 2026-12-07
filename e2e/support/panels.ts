/** The panels and the toolbar: tabs, Layers rows, popover menus, the library's questions, generators and presets. */
import type { Page } from '@playwright/test';

import { expect } from './test';
import { readState } from './harness';
import { flushCanvasFrames } from './canvas';

export async function selectTool(page: Page, name: string) {
  const button = page.getByRole('button', { name: new RegExp(`^${name} \\(`) });
  await button.click();
  // Ensure the tool change has actually committed to the canvas event handlers.
  // Without this wait, a subsequent clickCanvas/dragCanvas can race against
  // @pixi/react's prop-sync to the Pixi event-root container — the click then
  // hits the previous tool's handler closure (e.g. zoom click ignored, text
  // creation skipped). The aria-pressed gate ensures React state committed;
  // the rAF gate ensures the Pixi listener has been swapped.
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await flushCanvasFrames(page);
}

export async function openLayersTab(page: Page) {
  const tabBody = page.getByTestId('layers-tab-body');
  if (await tabBody.isVisible()) {
    return;
  }
  await page.getByRole('tab', { name: /Layers/ }).click();
}

export async function openPropertiesTab(page: Page) {
  const tabBody = page.getByTestId('properties-tab-body');
  if (await tabBody.isVisible()) {
    return;
  }
  await page.getByRole('tab', { name: 'Properties' }).click();
}

export async function openFavoritesTab(page: Page) {
  const tabBody = page.getByTestId('favorites-tab-body');
  if (await tabBody.isVisible()) {
    return;
  }
  await page.getByRole('tab', { name: /Favorites/ }).click();
}

export async function clickLayerRow(page: Page, name: string) {
  await page.getByRole('button', { name, exact: true }).click();
}

export async function doubleClickLayerRow(page: Page, name: string) {
  await page.getByRole('button', { name, exact: true }).dblclick();
}

/**
 * Drags a layer grip handle to a target Y position with a specified X offset.
 * The X offset controls horizontal depth sensing for cross-parent drops.
 *
 * @param gripLabel - the aria-label of the grip (e.g. "Reorder Rectangle")
 * @param targetY - the page-space Y coordinate to drop at
 * @param targetX - optional page-space X coordinate (defaults to grip center X)
 */
export async function dragLayerGrip(
  page: Page,
  gripLabel: string,
  targetY: number,
  targetX?: number,
  steps = 5,
) {
  const grip = page.getByRole('button', { name: gripLabel });
  const box = await grip.boundingBox();
  expect(box).toBeTruthy();
  const startX = box!.x + box!.width / 2;
  const startY = box!.y + box!.height / 2;
  const endX = targetX ?? startX;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, targetY, { steps });
  await page.mouse.up();
}

export async function openToolbarPopover(page: Page, triggerName: string) {
  await page.getByRole('button', { name: triggerName, exact: true }).click();
}

/**
 * A button of the question asked before a canvas with unsaved changes is
 * replaced. Before Canvas > Make a copy the first two are named
 * 'Save original too' and 'Copy only'.
 */
export type UnsavedChangesAnswer = 'Save' | 'Discard' | 'Cancel' | 'Save original too' | 'Copy only';

/** The question asked before a canvas with unsaved changes is replaced. */
export function unsavedChangesPrompt(page: Page) {
  return page.getByRole('alertdialog', { name: 'Unsaved changes' });
}

/**
 * Waits until no library operation is under way: nothing is being saved,
 * fetched or switched, and the editor takes input again.
 *
 * Starting or loading a canvas over one with unsaved changes first asks what
 * to do with them. If that question comes up it is answered with
 * `unsavedChanges`. The default is Discard: most tests replace a fixture they
 * are done with, and have no use for it in the library.
 */
export async function waitForLibraryIdle(page: Page, unsavedChanges: UnsavedChangesAnswer = 'Discard') {
  const idle = page.locator('.app-shell[data-library-busy="false"]');
  const prompt = unsavedChangesPrompt(page);
  await expect(idle.or(prompt)).toBeVisible();
  if (await prompt.isVisible()) {
    await prompt.getByRole('button', { name: unsavedChanges, exact: true }).click();
    await expect(prompt).toHaveCount(0);
  }
  await expect(idle).toBeVisible();
}

/**
 * Picks an item from a toolbar menu and waits for what it starts to be over.
 * `unsavedChanges` answers the unsaved-changes question, if it is asked.
 */
export async function clickToolbarPopoverItem(
  page: Page,
  triggerName: string,
  itemName: string,
  unsavedChanges: UnsavedChangesAnswer = 'Discard',
) {
  await openToolbarPopover(page, triggerName);
  await page.getByRole('button', { name: itemName, exact: true }).click();
  await waitForLibraryIdle(page, unsavedChanges);
}

/** Clicks an item of the Canvas > Load submenu: 'From library...' or 'From JSON...'. */
export async function clickCanvasLoadItem(page: Page, itemName: string) {
  await openToolbarPopover(page, 'Canvas');
  const canvasMenu = page.getByRole('group', { name: 'Canvas actions' });
  await canvasMenu.getByRole('button', { name: 'Load', exact: true }).click();
  await canvasMenu.getByRole('button', { name: itemName, exact: true }).click();
}

/** Clicks an item of the Canvas > Save submenu: 'To library' or 'To JSON'. */
export async function clickCanvasSaveItem(page: Page, itemName: string) {
  await openToolbarPopover(page, 'Canvas');
  const canvasMenu = page.getByRole('group', { name: 'Canvas actions' });
  await canvasMenu.getByRole('button', { name: 'Save', exact: true }).click();
  await canvasMenu.getByRole('button', { name: itemName, exact: true }).click();
}

/** Canvas > Save > To library, and waits for the save to be over. */
export async function saveToLibrary(page: Page) {
  await clickCanvasSaveItem(page, 'To library');
  await waitForLibraryIdle(page);
}

/** Opens the library dialog from Canvas > Load > From library. */
export async function openLibrary(page: Page) {
  await clickCanvasLoadItem(page, 'From library...');
  const dialog = page.getByRole('dialog', { name: 'Library' });
  await expect(dialog).toBeVisible();
  return dialog;
}

export async function addGenerator(page: Page, generatorName: string) {
  const trigger = page.getByRole('button', { name: 'Add generator', exact: true });
  // Scope the item to the popover group so a retry can never resolve a
  // same-named layer row instead of the popover entry.
  const item = page
    .getByRole('group', { name: 'Generator types' })
    .getByRole('button', { name: generatorName, exact: true });
  const renderedCount = async () => (await readState(page)).renderedItemCount ?? 0;
  const before = await renderedCount();

  // Under the full parallel suite (8 workers + software GL) the pick on the
  // popover item is occasionally lost — addGenerator "returns" but no node is
  // added (renderedItemCount stays flat, the layer row never appears, and the
  // next clickLayerRow times out). Rather than trust a single click, drive the
  // gesture until a new rendered item actually exists. The generous per-attempt
  // confirmation window means a slow-but-successful add is never re-issued, so
  // this can't double-add; only a genuinely dropped pick is retried.
  await expect(async () => {
    if ((await renderedCount()) > before) {
      return;
    }
    // Only click to open — the trigger toggles, so clicking while it's already
    // open (e.g. after a dropped pick left it open) would close it.
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') {
      await trigger.click();
    }
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await item.click();
    await expect.poll(renderedCount, { timeout: 5_000 }).toBeGreaterThan(before);
  }).toPass({ timeout: 30_000, intervals: [250] });
}

export async function chooseCanvasPreset(page: Page, presetName: string) {
  await openToolbarPopover(page, 'Canvas');
  // Scope to the Canvas menu so a same-named inspector control can never match.
  const canvasMenu = page.getByRole('group', { name: 'Canvas actions' });
  await canvasMenu.getByRole('button', { name: 'Size', exact: true }).hover();
  await canvasMenu.getByRole('button', { name: presetName, exact: true }).click();
}

export async function assertNoDocumentTextSelection(page: Page) {
  const selectionText = await page.evaluate(() => window.getSelection()?.toString() ?? '');
  expect(selectionText).toBe('');
}

export async function assertFocusNotInToolbarOrInputs(page: Page) {
  const focusInfo = await page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    if (!active) {
      return { tagName: null, inToolbar: false, dataTestId: null };
    }
    return {
      tagName: active.tagName,
      inToolbar: Boolean(active.closest('.top-toolbar')),
      dataTestId: active.getAttribute('data-testid'),
    };
  });

  expect(focusInfo.inToolbar).toBe(false);
  expect(['INPUT', 'TEXTAREA', 'SELECT']).not.toContain(focusInfo.tagName);
}

/**
 * The toolbar's status bubble ("Added to favorites", "Copied to clipboard"):
 * whether it is whole on the page, and the names of the toolbar buttons it
 * covers.
 */
export async function statusBubblePlacement(page: Page): Promise<{ onPage: boolean; covered: string[] }> {
  await expect(page.locator('.top-toolbar-status-bubble')).toBeVisible();
  return page.evaluate(() => {
    const bubble = document.querySelector('.top-toolbar-status-bubble')!.getBoundingClientRect();
    const covered = Array.from(document.querySelectorAll('.top-toolbar button'))
      .filter((button) => {
        const box = button.getBoundingClientRect();
        return (
          box.width > 0 &&
          box.left < bubble.right &&
          box.right > bubble.left &&
          box.top < bubble.bottom &&
          box.bottom > bubble.top
        );
      })
      .map((button) => button.getAttribute('aria-label') ?? button.textContent ?? '');
    return { onPage: bubble.left >= 0 && bubble.right <= window.innerWidth, covered };
  });
}
