import path from 'node:path';

import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  createGroupedProjectDocument,
  createGroupNodeFixture,
  createProjectDocument,
  createRectangleFixture,
  createTextFixture,
} from './support/fixtures';
import { openEditorWithSavedCanvas, openFreshEditor } from './support/startup';
import { clickEmptyCanvas, clickItem, dragEmptyCanvas } from './support/canvas';
import {
  chooseCanvasPreset,
  clickToolbarPopoverItem,
  openLayersTab,
  openPropertiesTab,
  openToolbarPopover,
  statusBubblePlacement,
} from './support/panels';
import { saveAndReadProject, startProjectFileChooser, uploadProject } from './support/files';
import { canvasPointsToPage } from './support/harness';

// The largest difference in any colour channel between two same-sized PNGs.
async function maxChannelDifference(page: Page, a: Buffer, b: Buffer): Promise<number> {
  return page.evaluate(
    async ([first, second]) => {
      const decode = async (base64: string) => {
        const ctx = await window.__bbDecodeImage!(`data:image/png;base64,${base64}`);
        const canvas = ctx.canvas;
        return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      };
      const [pixelsA, pixelsB] = await Promise.all([decode(first!), decode(second!)]);
      let max = 0;
      for (let i = 0; i < pixelsA.length; i++) {
        if (i % 4 === 3) continue;
        max = Math.max(max, Math.abs(pixelsA[i]! - pixelsB[i]!));
      }
      return max;
    },
    [a.toString('base64'), b.toString('base64')],
  );
}

test.describe('editor toolbar flows', () => {
  test('renders the top toolbar and opens and closes popovers from the real triggers', async ({ page }) => {
    await openFreshEditor(page);

    await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Canvas', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Undo/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Redo/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Delete/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Group/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Ungroup/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save as favorite' })).toBeVisible();

    await page.getByRole('button', { name: 'Canvas', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Load', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Revert', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();

    await page.mouse.click(24, 220);
    await expect(page.getByRole('button', { name: 'Load', exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: 'Canvas', exact: true }).click();
    await page.getByRole('button', { name: 'Size', exact: true }).hover();
    await expect(page.getByLabel('Canvas width')).toBeVisible();
    await expect(page.getByLabel('Canvas height')).toBeVisible();
  });

  test('updates visible canvas dimensions from presets and clears preset selection after manual edits', async ({ page }) => {
    await openFreshEditor(page);

    await chooseCanvasPreset(page, '1024 x 1024');
    // Canvas menu and size flyout remain open after preset click
    await expect(page.getByLabel('Canvas width')).toHaveValue('1024');
    await expect(page.getByLabel('Canvas height')).toHaveValue('1024');

    await expect(page.getByRole('button', { name: '1024 x 1024', exact: true })).toHaveAttribute('aria-pressed', 'true');

    await page.getByLabel('Canvas width').fill('640');
    await page.getByLabel('Canvas height').fill('480');

    await expect(page.getByRole('button', { name: '1024 x 1024', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByLabel('Canvas width')).toHaveValue('640');
    await expect(page.getByLabel('Canvas height')).toHaveValue('480');
  });

  test('UI-13 a canvas size typed equal to a preset shows that preset as chosen (B84)', async ({ page }) => {
    await openFreshEditor(page);
    await chooseCanvasPreset(page, '1024 x 1024');
    await page.getByLabel('Canvas width').fill('2048');
    await expect(page.getByRole('button', { name: '2048 x 1024', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByLabel('Canvas height').fill('2048');
    await expect(page.getByRole('button', { name: '2048 x 2048', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: '2048 x 1024', exact: true })).toHaveAttribute('aria-pressed', 'false');
  });

  test('UI-10 the "Added to favorites" bubble covers no toolbar button (B75)', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([createRectangleFixture({ id: 'favorite-me' })]));
    await clickItem(page, 'favorite-me');
    await page.getByRole('button', { name: 'Save as favorite' }).click();
    await expect(page.getByRole('status')).toHaveText('Added to favorites');
    expect(await statusBubblePlacement(page)).toEqual({ onPage: true, covered: [] });
  });

  // The canvas is whole pixels, at most 16384 on a side: past that the editor's
  // own drawing grows with the area until the page stops responding.
  test('PI-24 rounds a typed canvas size to whole pixels and caps it at 16384', async ({ page }) => {
    await openFreshEditor(page);
    await chooseCanvasPreset(page, '1024 x 1024');
    const width = page.getByLabel('Canvas width');
    const height = page.getByLabel('Canvas height');

    await width.fill('640.5');
    await height.fill('1e6');
    await expect(width).toHaveValue('641');
    await expect(height).toHaveValue('16384');
    await expect(width).toHaveAttribute('max', '16384');
    await expect(height).toHaveAttribute('max', '16384');
    await page.mouse.click(24, 220);

    const saved = await saveAndReadProject(page);
    expect(saved.canvas).toMatchObject({ width: 641, height: 16384 });
  });

  test('PI-24 opens a saved canvas with a huge or fractional size at the capped, whole size', async ({ page }) => {
    await openEditorWithSavedCanvas(page, {
      ...createProjectDocument([createRectangleFixture({ id: 'huge-canvas-rect' })]),
      canvas: { width: 1e6, height: 480.4 },
    });

    await openToolbarPopover(page, 'Canvas');
    await page.getByRole('group', { name: 'Canvas actions' }).getByRole('button', { name: 'Size', exact: true }).hover();
    await expect(page.getByLabel('Canvas width')).toHaveValue('16384');
    await expect(page.getByLabel('Canvas height')).toHaveValue('480');
    await page.mouse.click(24, 220);

    await openLayersTab(page);
    await expect(page.getByTestId('layers-row-huge-canvas-rect')).toBeVisible();
  });

  test('PI-23 typing a canvas size is one undo step', async ({ page }) => {
    await openFreshEditor(page);
    const undoButton = page.getByRole('button', { name: /^Undo/ });
    await expect(undoButton).toBeDisabled();

    await openToolbarPopover(page, 'Canvas');
    await page.getByRole('group', { name: 'Canvas actions' }).getByRole('button', { name: 'Size', exact: true }).hover();
    const widthBox = page.getByLabel('Canvas width');
    const heightBox = page.getByLabel('Canvas height');
    const oldWidth = await widthBox.inputValue();
    const oldHeight = await heightBox.inputValue();
    expect(oldWidth).not.toBe('640');

    // Three keystrokes, each of which resizes the canvas as it is typed.
    await widthBox.click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('640');
    await expect(widthBox).toHaveValue('640');

    // In the box, Ctrl+Z is the browser's own undo of the typing; it stays
    // inside the same step, and the box keeps focus.
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(widthBox).toBeFocused();

    // Leaving the box closes the step: one Ctrl+Z puts the old size back.
    await widthBox.blur();
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(widthBox).toHaveValue(oldWidth);
    await expect(heightBox).toHaveValue(oldHeight);
    await expect(undoButton).toBeDisabled();

    // Redo brings a whole typed size back at once.
    await widthBox.click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('640');
    await widthBox.blur();
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(widthBox).toHaveValue(oldWidth);
    await page.keyboard.press('ControlOrMeta+Shift+Z');
    await expect(widthBox).toHaveValue('640');
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(widthBox).toHaveValue(oldWidth);
    await expect(undoButton).toBeDisabled();

    // Enter closes a step too: two sizes typed into the height box, each
    // ended with Enter, are two steps.
    await heightBox.click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('480');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('300');
    await page.keyboard.press('Enter');
    await heightBox.blur();
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(heightBox).toHaveValue('480');
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(heightBox).toHaveValue(oldHeight);
    await expect(widthBox).toHaveValue(oldWidth);
    await expect(undoButton).toBeDisabled();
  });

  test('PI-23 a canvas size that does not change the canvas records no undo step', async ({ page }) => {
    await openFreshEditor(page);
    const undoButton = page.getByRole('button', { name: /^Undo/ });
    await expect(undoButton).toBeDisabled();

    // The preset that is already selected.
    const canvasMenu = page.getByRole('group', { name: 'Canvas actions' });
    await openToolbarPopover(page, 'Canvas');
    await canvasMenu.getByRole('button', { name: 'Size', exact: true }).hover();
    const widthBox = page.getByLabel('Canvas width');
    await expect(widthBox).toHaveValue('2048');
    await canvasMenu.getByRole('button', { name: '2048 x 2048', exact: true }).click();
    await expect(undoButton).toBeDisabled();

    // A custom size typed again: the first typed width is a step, the same
    // width typed over it is not.
    await canvasMenu.getByRole('button', { name: '1024 x 1024', exact: true }).click();
    await expect(widthBox).toHaveValue('1024');
    await widthBox.click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('640');
    await page.keyboard.press('Enter');
    await expect(widthBox).toHaveValue('640');
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('640');
    await page.keyboard.press('Enter');
    await widthBox.blur();

    await page.keyboard.press('ControlOrMeta+Z');
    await expect(widthBox).toHaveValue('1024');
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(widthBox).toHaveValue('2048');
    await expect(undoButton).toBeDisabled();
  });

  test('FL-10 shows the export-bounds cue over the items outside the canvas, never over the canvas or the selection', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({
          id: 'toolbar-export-off-canvas',
          x: -180,
          y: 180,
          width: 180,
          height: 400,
          fill: '#f97316',
          stroke: '#ea580cff',
        }),
        // Touches the right edge from outside. It stays unselected, so no
        // handles cover the edge there.
        createRectangleFixture({
          id: 'toolbar-export-right-of-canvas',
          x: 1024,
          y: 600,
          width: 180,
          height: 300,
          fill: '#22c55e',
          stroke: '#16a34aff',
        }),
      ]),
      'toolbar-export-cue.json',
    );

    const exportButton = page.getByRole('button', { name: 'Export', exact: true });
    const canvasButton = page.getByRole('button', { name: 'Canvas', exact: true });
    const stageRoot = page.getByTestId('canvas-stage-root');
    const [canvasCenter, offCanvasRectCenter, canvasLeftEdge, canvasRightEdge, offCanvasHandle] =
      await canvasPointsToPage(page, [
        { x: 512, y: 512 },
        { x: -90, y: 380 },
        // On the canvas's left edge, which the first rectangle touches,
        // between its resize handles there.
        { x: 0, y: 280 },
        // On the right edge, beside the second rectangle. The right edge is
        // where the hole depends on the zoom, so a wrong scale or unit in the
        // hole shows up here.
        { x: 1024, y: 750 },
        // The first rectangle's middle-left resize handle, outside the canvas.
        { x: -180, y: 380 },
      ]);
    // Either side of each edge, a few screen pixels clear of its antialiasing.
    const justInsideLeft = { x: canvasLeftEdge.x + 4, y: canvasLeftEdge.y };
    const justOutsideLeft = { x: canvasLeftEdge.x - 4, y: canvasLeftEdge.y };
    const justInsideRight = { x: canvasRightEdge.x - 4, y: canvasRightEdge.y };
    const justOutsideRight = { x: canvasRightEdge.x + 4, y: canvasRightEdge.y };
    // A patch of the rendered page around a point. The small patches stay
    // clear of the canvas edge and inside the handle's opaque fill (radius 8
    // on screen).
    const patchAt = (point: { x: number; y: number }, half: number) =>
      page.screenshot({ clip: { x: point.x - half, y: point.y - half, width: half * 2, height: half * 2 } });
    // The veil fades over a few frames; wait for the picture to settle.
    const settledPatchAt = async (point: { x: number; y: number }, half = 8) => {
      let previous = await patchAt(point, half);
      for (let attempt = 0; attempt < 20; attempt++) {
        await page.waitForTimeout(100);
        const next = await patchAt(point, half);
        if (next.equals(previous)) return next;
        previous = next;
      }
      throw new Error(`The stage around (${point.x}, ${point.y}) never stopped changing; the veil never settled.`);
    };
    const capture = async () => ({
      canvasCenter: await settledPatchAt(canvasCenter),
      offCanvasRect: await settledPatchAt(offCanvasRectCenter),
      justInsideLeft: await settledPatchAt(justInsideLeft, 1.5),
      justOutsideLeft: await settledPatchAt(justOutsideLeft, 1.5),
      justInsideRight: await settledPatchAt(justInsideRight, 1.5),
      justOutsideRight: await settledPatchAt(justOutsideRight, 1.5),
      handle: await settledPatchAt(offCanvasHandle, 2),
    });

    await clickItem(page, 'toolbar-export-off-canvas');
    await expect(stageRoot).toHaveAttribute('data-export-bounds-cue', 'inactive');
    const withoutCue = await capture();

    await exportButton.hover();
    await expect(stageRoot).toHaveAttribute('data-export-bounds-cue', 'active');
    const withCue = await capture();

    // The veil blurs and darkens the items outside the canvas, stops at the
    // canvas's edge, and is drawn under the selection handles.
    expect(await maxChannelDifference(page, withCue.offCanvasRect, withoutCue.offCanvasRect)).toBeGreaterThan(60);
    expect(await maxChannelDifference(page, withCue.justOutsideLeft, withoutCue.justOutsideLeft)).toBeGreaterThan(60);
    expect(await maxChannelDifference(page, withCue.justOutsideRight, withoutCue.justOutsideRight)).toBeGreaterThan(60);

    // Inside the canvas, "untouched" means within 4 levels, not identical.
    // Turning the veil on shifts some pixels inside the canvas by up to 3 of
    // 255 levels, though the filter copies them through unchanged. The
    // shifted pixels sit on antialiased edges that fall between screen
    // pixels (here the checkerboard cells, about 5.6px at this zoom).
    //
    // Suspected cause (not confirmed): with the veil off, Pixi draws the
    // content layer straight to the screen; with it on, the layer is drawn
    // into the filter's multisampled offscreen texture first, and the two
    // antialias edges slightly differently (sample count or pattern).
    //
    // Deliberately not fixed. Turning antialiasing off on the filter texture
    // would probably make the levels match, but every vector edge (shapes,
    // lines, the canvas border) would go jagged while the veil is on. A
    // 3-level shift can't be seen.
    //
    // If this starts failing with a larger difference, the hole or the copy
    // is broken (e.g. Pixi's blur passes write into their input texture; see
    // FocusVeilFilter.apply) or misplaced. Don't just raise the limit.
    expect(await maxChannelDifference(page, withCue.justInsideLeft, withoutCue.justInsideLeft)).toBeLessThanOrEqual(4);
    expect(await maxChannelDifference(page, withCue.justInsideRight, withoutCue.justInsideRight)).toBeLessThanOrEqual(4);
    expect(await maxChannelDifference(page, withCue.canvasCenter, withoutCue.canvasCenter)).toBeLessThanOrEqual(4);

    // A handle is 95% opaque, so the veiled rectangle behind it shifts it a
    // little; a veil over the handle would darken it by most of its brightness.
    expect(await maxChannelDifference(page, withCue.handle, withoutCue.handle)).toBeLessThanOrEqual(16);

    await canvasButton.hover();
    await expect(stageRoot).toHaveAttribute('data-export-bounds-cue', 'inactive');

    await exportButton.focus();
    await expect(stageRoot).toHaveAttribute('data-export-bounds-cue', 'active');

    await canvasButton.focus();
    await expect(stageRoot).toHaveAttribute('data-export-bounds-cue', 'inactive');

    // Opening the export menu should keep the cue active so users see exactly
    // what the imminent click is going to capture.
    await exportButton.click();
    await expect(page.getByRole('button', { name: 'PNG', exact: true })).toBeVisible();
    await expect(stageRoot).toHaveAttribute('data-export-bounds-cue', 'active');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'PNG', exact: true })).toHaveCount(0);
  });

  test('keeps action icons visible and updates enabled states through real selection and history flows', async ({ page }) => {
    const first = createRectangleFixture({
      id: 'toolbar-first',
      x: 140,
      y: 140,
      width: 180,
      height: 120,
    });
    const second = createRectangleFixture({
      id: 'toolbar-second',
      x: 380,
      y: 220,
      width: 180,
      height: 120,
      fill: '#0ea5e9',
      stroke: '#0369a1ff',
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([first, second]), 'toolbar-actions.json');

    await expect(page.getByRole('button', { name: /^Undo/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^Redo/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^Delete/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^Group/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^Ungroup/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Save as favorite' })).toBeDisabled();

    await clickItem(page, 'toolbar-first');
    await expect(page.getByRole('button', { name: /^Delete/ })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Save as favorite' })).toBeEnabled();
    await expect(page.getByRole('button', { name: /^Group/ })).toBeDisabled();

    await clickEmptyCanvas(page, { x: 50, y: 50 });
    await expect(page.getByRole('button', { name: /^Group/ })).toBeDisabled();

    await dragEmptyCanvas(page, { x: 100, y: 100 }, { x: 620, y: 420 });
    await expect(page.getByRole('button', { name: /^Group/ })).toBeEnabled();

    await page.getByRole('button', { name: /^Group/ }).click();
    await expect(page.getByRole('button', { name: /^Undo/ })).toBeEnabled();
    await expect(page.getByRole('button', { name: /^Ungroup/ })).toBeEnabled();
    await expect(page.getByRole('button', { name: /^Redo/ })).toBeDisabled();

    await page.getByRole('button', { name: /^Undo/ }).click();
    await expect(page.getByRole('button', { name: /^Redo/ })).toBeEnabled();
  });

  test('starts load, image upload, and font upload from real toolbar menu items and filechooser events', async ({ page }) => {
    await openFreshEditor(page);

    const loadChooser = await startProjectFileChooser(page);
    await loadChooser.setFiles({
      name: 'toolbar-load.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify(
          createProjectDocument([
            createTextFixture({
              id: 'toolbar-loaded-text',
              name: 'Toolbar Loaded Text',
              x: 180,
              y: 180,
              width: 200,
              height: 80,
              text: 'Toolbar loaded text',
            }),
          ]),
        ),
        'utf8',
      ),
    });

    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Text', exact: true })).toBeVisible();

    const [imageChooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Add image', exact: true }).click(),
    ]);
    await imageChooser.setFiles({
      name: 'toolbar-image.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#22c55e"/></svg>',
        'utf8',
      ),
    });

    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Image', exact: true })).toBeVisible();

    // Select the text item so the font picker is available
    await clickItem(page, 'toolbar-loaded-text');
    await openPropertiesTab(page);
    await page.getByTestId('font-family-picker-trigger').click();

    const [fontChooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Import font from file…' }).click(),
    ]);
    await fontChooser.setFiles(path.join(process.cwd(), 'src/assets/fonts/CalSans-Regular.ttf'));

    // Re-open the font picker to verify the uploaded font appears
    await page.getByTestId('font-family-picker-trigger').click();
    await expect(page.getByRole('option', { name: 'Cal Sans' }).first()).toBeVisible();
  });

  test('enables ungroup after loading a real grouped document from the toolbar path', async ({ page }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'toolbar-group-child',
            x: 180,
            y: 180,
            width: 200,
            height: 120,
          }),
        ],
        {
          id: 'toolbar-group',
          name: 'Toolbar Group',
        },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'toolbar-grouped.json');

    await clickItem(page, 'toolbar-group-child');
    await expect(page.getByRole('button', { name: /^Ungroup/ })).toBeEnabled();

    await clickToolbarPopoverItem(page, 'Canvas', 'New');
    await expect(page.getByRole('button', { name: /^Ungroup/ })).toBeDisabled();
  });

  test('scrollbar covers full toolbar width at narrow viewports so inspector tabs are reachable', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 800 });
    await openFreshEditor(page);

    const favoritesTab = page.getByRole('tab', { name: 'Favorites' });
    await expect(favoritesTab).toBeAttached();

    const { scrollWidth, tabRightEdge } = await favoritesTab.evaluate((el) => ({
      scrollWidth: document.documentElement.scrollWidth,
      tabRightEdge: el.getBoundingClientRect().right + window.scrollX,
    }));

    expect(scrollWidth).toBeGreaterThanOrEqual(tabRightEdge);
  });

  test('UI-14 fits the toolbar in a 1280 px window, while storing works and while it fails', async ({ page }) => {
    // The toolbar is at its widest when autosave fails: then its state keeps
    // red words on show, where it is otherwise an icon.
    expect(page.viewportSize()?.width).toBe(1280);
    await openFreshEditor(page);
    const status = page.getByTestId('autosave-status');
    const fits = async () => {
      const { scrollWidth, toolbarRight, firstLeft } = await page.evaluate(() => {
        const row = document.querySelector('.top-toolbar-row')!;
        return {
          scrollWidth: document.documentElement.scrollWidth,
          toolbarRight: row.lastElementChild!.getBoundingClientRect().right,
          firstLeft: row.firstElementChild!.getBoundingClientRect().left,
        };
      });
      expect(scrollWidth).toBeLessThanOrEqual(1280);
      expect(toolbarRight).toBeLessThanOrEqual(1280);
      expect(firstLeft).toBeGreaterThanOrEqual(0);
    };

    await expect(status).toHaveAttribute('data-state', 'stored');
    await expect(status).toHaveAccessibleName('Stored in this browser');
    await fits();

    // From here every write to browser storage fails, as a full disk's would.
    await page.evaluate(() => {
      IDBObjectStore.prototype.put = () => {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      };
    });
    await uploadProject(page, createProjectDocument([createRectangleFixture({ id: 'unstored' })]), 'unstored.json');
    await expect(status).toHaveAttribute('data-state', 'failed');
    await expect(status).toHaveText('Not stored in this browser');
    await expect(page.getByTestId('autosave-failed-banner')).toBeVisible();
    await fits();
  });

  test('keeps every inspector tab label where it is when a tab opens or closes', async ({ page }) => {
    await openFreshEditor(page);

    const tabs = page.getByRole('tablist', { name: 'Inspector panels' }).getByRole('tab');
    await expect(tabs).toHaveCount(3);
    // The rectangles of the three tab labels.
    const readLabels = () =>
      tabs.evaluateAll((elements) =>
        elements.map((el) => {
          const rect = el.firstElementChild!.getBoundingClientRect();
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        }),
      );

    // Properties starts open: close it, so no tab is connected.
    await page.getByRole('tab', { name: 'Properties' }).click();
    await expect(page.locator('.top-toolbar-inspector-panel')).toBeHidden();
    const closed = await readLabels();

    for (const name of ['Properties', 'Layers', 'Favorites']) {
      const tab = page.getByRole('tab', { name: new RegExp(`^${name}`) });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      expect(await readLabels(), `with ${name} open`).toEqual(closed);
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'false');
      expect(await readLabels(), `after closing ${name}`).toEqual(closed);
    }
  });

  test('toggles the canvas-focus overlay on and off via the toolbar button', async ({ page }) => {
    await openFreshEditor(page);

    const focusButton = page.getByRole('button', { name: /Canvas focus/ });
    const stageRoot = page.getByTestId('canvas-stage-root');

    await expect(focusButton).toBeVisible();
    await expect(focusButton).toHaveAttribute('aria-pressed', 'false');
    await expect(stageRoot).toHaveAttribute('data-export-bounds-cue', 'inactive');

    await focusButton.click();
    await expect(focusButton).toHaveAttribute('aria-pressed', 'true');
    await expect(stageRoot).toHaveAttribute('data-export-bounds-cue', 'active');

    await focusButton.click();
    await expect(focusButton).toHaveAttribute('aria-pressed', 'false');
    await expect(stageRoot).toHaveAttribute('data-export-bounds-cue', 'inactive');
  });

  test('keeps UI text unselectable while text fields stay selectable', async ({ page }) => {
    await openFreshEditor(page);
    const selectedText = () => page.evaluate(() => document.getSelection()?.toString() ?? '');

    // Drag across the Properties panel's empty-state text and double-click a word in it.
    const emptyState = page.locator('.empty-panel-inner');
    const box = await emptyState.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + 4, box!.y + 4);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width - 4, box!.y + box!.height - 4, { steps: 8 });
    await page.mouse.up();
    expect(await selectedText()).toBe('');

    await emptyState.getByText('Nothing selected').dblclick();
    expect(await selectedText()).toBe('');

    // Double-clicking button text selects nothing either.
    await page.getByRole('button', { name: 'Canvas', exact: true }).dblclick();
    expect(await selectedText()).toBe('');
    await page.keyboard.press('Escape');

    // A text field still lets the mouse select inside it.
    await page.getByTestId('canvas-name-display').dblclick();
    const nameInput = page.getByTestId('canvas-name-input');
    await nameInput.fill('alpha beta');
    const inputBox = await nameInput.boundingBox();
    expect(inputBox).not.toBeNull();
    await page.mouse.click(inputBox!.x + inputBox!.width - 4, inputBox!.y + inputBox!.height / 2);
    await page.mouse.move(inputBox!.x + 6, inputBox!.y + inputBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(inputBox!.x + inputBox!.width - 4, inputBox!.y + inputBox!.height / 2, { steps: 8 });
    await page.mouse.up();
    const range = await nameInput.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]);
    expect(range[1]! - range[0]!).toBeGreaterThan(0);
  });
});
