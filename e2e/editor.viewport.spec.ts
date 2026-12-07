import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createProjectDocument, createRectangleFixture, createTextFixture } from './support/fixtures';
import { openFreshEditor, waitForBundledFonts } from './support/startup';
import { type CanvasPoint, clickItem } from './support/canvas';
import { chooseCanvasPreset, clickToolbarPopoverItem, openLayersTab } from './support/panels';
import { uploadProject } from './support/files';
import { canvasPointsToPage, canvasPointToPage, hasGroupOverlay, pannedBy, readState } from './support/harness';

// The editor, opened fresh; real mouse input reaches the Pixi canvas and its handles.
async function openEditor(page: Page) {
  await openFreshEditor(page);
}

// A rectangle at (100, 100), 200 x 100 unless given another size, selected.
async function openWithSelectedRectangle(page: Page, rotation = 0, width = 200, height = 100) {
  await openEditor(page);
  await uploadProject(
    page,
    createProjectDocument([
      createRectangleFixture({ id: 'r1', x: 100, y: 100, width, height, rotation }),
    ]),
  );
  await clickItem(page, 'r1');
  await page.mouse.move(5, 5);
}

// Drags with real mouse input from one canvas point to another.
async function mouseDrag(
  page: Page,
  from: CanvasPoint,
  to: CanvasPoint,
  button: 'left' | 'middle' = 'left',
) {
  const [start, end] = await canvasPointsToPage(page, [from, to]);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down({ button });
  const steps = 8;
  for (let step = 1; step <= steps; step += 1) {
    await page.mouse.move(
      start.x + ((end.x - start.x) * step) / steps,
      start.y + ((end.y - start.y) * step) / steps,
    );
  }
  const during = await readState(page);
  await page.mouse.up({ button });
  return during;
}

// A pan by a drag from one canvas point to another moves the view by the
// pointer's travel in page px: the points' difference times the zoom.
async function expectPannedBy(
  page: Page,
  before: { viewport: { zoom: number; panX: number; panY: number } },
  after: { viewport: { panX: number; panY: number } },
  from: CanvasPoint,
  to: CanvasPoint,
) {
  const { zoom } = before.viewport;
  const expected = await pannedBy(page, before.viewport, { x: (to.x - from.x) * zoom, y: (to.y - from.y) * zoom });
  expect(after.viewport.panX).toBeCloseTo(expected.panX, 5);
  expect(after.viewport.panY).toBeCloseTo(expected.panY, 5);
}

async function rectangleWidth(page: Page) {
  const { selectedItems } = await readState(page);
  return selectedItems?.find((item) => item.id === 'r1')?.width;
}

// The canvas point under a page point, at the current zoom and pan.
async function canvasPointUnder(page: Page, pagePoint: CanvasPoint) {
  const bounds = await page.getByTestId('canvas-stage-root').boundingBox();
  if (!bounds) throw new Error('canvas stage not found');
  const { viewport } = await readState(page);
  return {
    zoom: viewport.zoom,
    x: (pagePoint.x - bounds.x - viewport.panX) / viewport.zoom,
    y: (pagePoint.y - bounds.y - viewport.panY) / viewport.zoom,
  };
}

test.describe('viewport tools over selection handles', () => {
  test('VP-13 with the Hand tool, dragging a resize handle or the rotater pans and leaves the item alone', async ({
    page,
  }) => {
    await openWithSelectedRectangle(page);
    await page.keyboard.press('h');
    await expect(page.getByRole('button', { name: 'Hand (H)' })).toHaveAttribute('aria-pressed', 'true');

    const before = await readState(page);
    const during = await mouseDrag(page, { x: 300, y: 150 }, { x: 420, y: 230 });
    expect(during.sessionKind ?? null).toBeNull();
    const afterResizeHandle = await readState(page);
    await expectPannedBy(page, before, afterResizeHandle, { x: 300, y: 150 }, { x: 420, y: 230 });
    expect(await rectangleWidth(page)).toBe(200);

    // The rotater sits 50 screen px above the top edge's middle.
    const zoom = afterResizeHandle.viewport.zoom;
    const rotater = { x: 200, y: 100 - 50 / zoom };
    const duringRotate = await mouseDrag(page, rotater, { x: rotater.x + 120, y: rotater.y + 60 });
    expect(duringRotate.sessionKind ?? null).toBeNull();
    const afterRotater = await readState(page);
    await expectPannedBy(page, afterResizeHandle, afterRotater, rotater, { x: rotater.x + 120, y: rotater.y + 60 });
    expect(afterRotater.selectedItems?.find((item) => item.id === 'r1')?.rotation).toBe(0);
  });

  test('VP-13 with the Zoom tool, dragging from a resize handle zooms to the box and leaves the item alone', async ({
    page,
  }) => {
    await openWithSelectedRectangle(page);
    await page.keyboard.press('z');
    await expect(page.getByRole('button', { name: 'Zoom (Z)' })).toHaveAttribute('aria-pressed', 'true');

    const before = await readState(page);
    const during = await mouseDrag(page, { x: 300, y: 150 }, { x: 420, y: 230 });
    expect(during.sessionKind ?? null).toBeNull();
    await expect
      .poll(async () => (await readState(page)).viewport.zoom)
      .toBeGreaterThan(before.viewport.zoom);
    expect(await rectangleWidth(page)).toBe(200);
  });

  test('VP-13 with Space held, dragging a resize handle pans and leaves the item alone', async ({ page }) => {
    await openWithSelectedRectangle(page);

    const before = await readState(page);
    await page.keyboard.down('Space');
    const during = await mouseDrag(page, { x: 300, y: 150 }, { x: 420, y: 230 });
    await page.keyboard.up('Space');
    expect(during.sessionKind ?? null).toBeNull();
    const after = await readState(page);
    await expectPannedBy(page, before, after, { x: 300, y: 150 }, { x: 420, y: 230 });
    expect(await rectangleWidth(page)).toBe(200);
  });

  test('VP-20 a button clicked with the mouse keeps focus, and Space then pans instead of pressing it again', async ({
    page,
  }) => {
    await openWithSelectedRectangle(page);
    await openLayersTab(page);
    const row = page.getByTestId('layers-row-r1');
    await row.getByRole('button', { name: 'Hide layer' }).click();
    const showButton = row.getByRole('button', { name: 'Show layer' });
    await expect(showButton).toBeFocused();

    // A tap of Space leaves the clicked button alone.
    await page.keyboard.press('Space');
    await expect(showButton).toBeVisible();

    const before = await readState(page);
    await page.keyboard.down('Space');
    await mouseDrag(page, { x: 600, y: 600 }, { x: 720, y: 680 });
    await page.keyboard.up('Space');
    const after = await readState(page);
    await expectPannedBy(page, before, after, { x: 600, y: 600 }, { x: 720, y: 680 });
    await expect(showButton).toBeVisible();
  });

  test('VP-20 Space held past the key-repeat delay pans and does not press a clicked button', async ({ page }) => {
    await openWithSelectedRectangle(page);
    await openLayersTab(page);
    const row = page.getByTestId('layers-row-r1');
    await row.getByRole('button', { name: 'Hide layer' }).click();
    const showButton = row.getByRole('button', { name: 'Show layer' });
    await expect(showButton).toBeFocused();

    // A real held key repeats its keydown, which page.keyboard.down never
    // sends: Chromium's input is driven directly, as the keyboard sends it.
    const cdp = await page.context().newCDPSession(page);
    const space = { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 };
    const spaceDown = (autoRepeat: boolean) =>
      cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: ' ', unmodifiedText: ' ', autoRepeat, ...space });

    const before = await readState(page);
    await spaceDown(false);
    for (let i = 0; i < 5; i += 1) await spaceDown(true);
    await mouseDrag(page, { x: 600, y: 600 }, { x: 720, y: 680 });
    for (let i = 0; i < 5; i += 1) await spaceDown(true);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...space });
    const after = await readState(page);
    await expectPannedBy(page, before, after, { x: 600, y: 600 }, { x: 720, y: 680 });
    await expect(showButton).toBeVisible();
  });

  test('VP-21 holding Space to pan after shift-clicking Layers rows keeps the multi-selection', async ({
    page,
  }) => {
    await openEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'r1', x: 100, y: 100, width: 100, height: 100 }),
        createRectangleFixture({ id: 'r2', x: 300, y: 100, width: 100, height: 100 }),
        createRectangleFixture({ id: 'r3', x: 700, y: 100, width: 100, height: 100 }),
      ]),
    );
    await openLayersTab(page);
    await page.getByTestId('layers-row-select-r1').click();
    await page.getByTestId('layers-row-select-r2').click({ modifiers: ['Shift'] });
    await page.getByTestId('layers-row-select-r3').click({ modifiers: ['Shift'] });
    await expect(page.getByTestId('layers-row-select-r3')).toBeFocused();
    const selectedIds = async () =>
      ((await readState(page)).selectedItems ?? []).map((item) => item.id).sort();
    expect(await selectedIds()).toEqual(['r1', 'r2', 'r3']);

    const before = await readState(page);
    await page.keyboard.down('Space');
    await mouseDrag(page, { x: 600, y: 600 }, { x: 720, y: 680 });
    await page.keyboard.up('Space');
    const after = await readState(page);
    await expectPannedBy(page, before, after, { x: 600, y: 600 }, { x: 720, y: 680 });
    expect(await selectedIds()).toEqual(['r1', 'r2', 'r3']);

    // Once the keyboard brings focus back to the row's select button, Space is the button's again.
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByTestId('layers-row-select-r3')).toBeFocused();
    await page.keyboard.press('Space');
    await expect.poll(selectedIds).toEqual(['r3']);
  });

  test('VP-13 a middle-button drag on a resize handle pans and leaves the item alone', async ({ page }) => {
    await openWithSelectedRectangle(page);

    const before = await readState(page);
    const during = await mouseDrag(page, { x: 300, y: 150 }, { x: 420, y: 230 }, 'middle');
    expect(during.sessionKind ?? null).toBeNull();
    const after = await readState(page);
    await expectPannedBy(page, before, after, { x: 300, y: 150 }, { x: 420, y: 230 });
    expect(await rectangleWidth(page)).toBe(200);
  });

  test('VP-13 with the Hand tool, dragging a multi-selection handle pans and leaves the items alone', async ({
    page,
  }) => {
    await openEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'r1', x: 100, y: 100, width: 200, height: 100 }),
        createRectangleFixture({ id: 'r2', x: 400, y: 100, width: 200, height: 100 }),
      ]),
    );
    await clickItem(page, 'r1');
    await clickItem(page, 'r2', { shiftKey: true });
    await expect.poll(async () => hasGroupOverlay(await readState(page))).toBe(true);
    await page.mouse.move(5, 5);
    await page.keyboard.press('h');
    await expect(page.getByRole('button', { name: 'Hand (H)' })).toHaveAttribute('aria-pressed', 'true');

    const before = await readState(page);
    // The group frame's middle-right handle.
    const during = await mouseDrag(page, { x: 600, y: 150 }, { x: 700, y: 220 });
    expect(during.sessionKind ?? null).toBeNull();
    const after = await readState(page);
    await expectPannedBy(page, before, after, { x: 600, y: 150 }, { x: 700, y: 220 });
    expect(after.selectedItems?.map((item) => item.width)).toEqual([200, 200]);
  });
});

test.describe('wheel zoom', () => {
  test('VP-14 a sideways wheel (deltaX only, or mostly) does not zoom', async ({ page }) => {
    await openEditor(page);
    const target = await canvasPointToPage(page, { x: 300, y: 300 });
    await page.mouse.move(target.x, target.y);
    const before = (await readState(page)).viewport;

    await page.mouse.wheel(100, 0);
    await page.mouse.wheel(-100, 0);
    await page.mouse.wheel(120, 10);
    // A vertical wheel out afterwards still zooms, and it arrives last: once
    // it has, the sideways events have been handled too.
    await page.mouse.wheel(0, 100);
    await expect
      .poll(async () => (await readState(page)).viewport.zoom)
      .toBeLessThan(before.zoom);
    const after = (await readState(page)).viewport;
    // One wheel step out (snapped to the zoom grid), not three in and one out.
    expect(after.zoom).toBeGreaterThan(before.zoom / 1.3);
  });

  test('VP-15 wheel events that arrive together each zoom one step and keep the point under the pointer', async ({
    page,
  }) => {
    await openEditor(page);
    const bounds = await page.getByTestId('canvas-stage-root').boundingBox();
    if (!bounds) throw new Error('canvas stage not found');
    const pointer = { x: bounds.x + bounds.width * 0.8, y: bounds.y + bounds.height * 0.7 };
    const before = await canvasPointUnder(page, pointer);

    // Two wheel events in one task, before React renders, as a fast
    // trackpad or a free-spinning wheel delivers them.
    await page.evaluate(({ x, y }) => {
      const canvas = document.querySelector('[data-testid="canvas-stage-root"] canvas');
      if (!canvas) throw new Error('canvas not found');
      for (let i = 0; i < 2; i += 1) {
        canvas.dispatchEvent(
          new WheelEvent('wheel', { clientX: x, clientY: y, deltaY: -100, bubbles: true, cancelable: true }),
        );
      }
    }, pointer);

    await expect
      .poll(async () => (await readState(page)).viewport.zoom)
      .toBeGreaterThan(before.zoom * 1.3);
    const after = await canvasPointUnder(page, pointer);
    expect(Math.abs(after.x - before.x)).toBeLessThan(2);
    expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  });

  test('VP-16 the wheel zooms back in from a very low zoom typed into the readout', async ({ page }) => {
    await openEditor(page);
    await page.getByTestId('viewport-zoom').click();
    await page.keyboard.type('1');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('viewport-zoom')).toContainText('Zoom: 2%');
    const low = (await readState(page)).viewport.zoom;

    const target = await canvasPointToPage(page, { x: 300, y: 300 });
    await page.mouse.move(target.x, target.y);
    await page.mouse.wheel(0, -100);
    await expect.poll(async () => (await readState(page)).viewport.zoom).toBeGreaterThan(low);

    // And the HUD's zoom-out button does not drop to the 0.1% floor.
    await page.getByRole('button', { name: 'Set zoom to 100%' }).click();
    await page.getByTestId('viewport-zoom').click();
    await page.keyboard.type('10');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await expect.poll(async () => (await readState(page)).viewport.zoom).toBeGreaterThan(0.05);
  });

  test('VP-22 Control+wheel and a pinch over the canvas zoom the canvas, never the page', async ({ page }) => {
    // A passive listener that calls preventDefault cannot cancel the wheel,
    // and Chrome says so in this error: the page would then zoom too.
    const passiveErrors: string[] = [];
    page.on('console', (message) => {
      if (/Unable to preventDefault inside passive event listener/.test(message.text())) {
        passiveErrors.push(message.text());
      }
    });
    await openEditor(page);
    const target = await canvasPointToPage(page, { x: 300, y: 300 });
    await page.mouse.move(target.x, target.y);
    const before = (await readState(page)).viewport.zoom;

    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    await expect.poll(async () => (await readState(page)).viewport.zoom).toBeGreaterThan(before);
    const afterWheel = (await readState(page)).viewport.zoom;

    // Chrome turns a pinch into Control+wheel events for the page, and zooms
    // the page only when they are not cancelled.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.synthesizePinchGesture', {
      x: target.x,
      y: target.y,
      scaleFactor: 2,
      gestureSourceType: 'mouse',
    });
    await expect.poll(async () => (await readState(page)).viewport.zoom).toBeGreaterThan(afterWheel);

    expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
    expect(passiveErrors).toEqual([]);
  });
});

test.describe('device pixel ratio', () => {
  test('VP-17 the canvas is redrawn at the new device pixel ratio after it changes', async ({ page }) => {
    await openEditor(page);
    const readBackingRatio = () =>
      page.evaluate(() => {
        const canvas = document.querySelector('canvas.editor-stage') as HTMLCanvasElement | null;
        if (!canvas) throw new Error('canvas not found');
        return {
          devicePixelRatio: window.devicePixelRatio,
          ratio: canvas.width / canvas.getBoundingClientRect().width,
        };
      });
    const before = await readBackingRatio();
    expect(before.ratio).toBeCloseTo(before.devicePixelRatio, 2);

    // A browser zoom or a move to another monitor, as Chromium emulates it.
    const cdp = await page.context().newCDPSession(page);
    const size = page.viewportSize();
    if (!size) throw new Error('no viewport size');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: size.width,
      height: size.height,
      deviceScaleFactor: before.devicePixelRatio * 2,
      mobile: false,
    });

    await expect
      .poll(async () => {
        const after = await readBackingRatio();
        return after.devicePixelRatio === before.devicePixelRatio * 2 ? after.ratio : null;
      })
      .toBeCloseTo(before.devicePixelRatio * 2, 2);
  });

  test('VP-17 text is rasterised anew at the new device pixel ratio after it changes', async ({ page }) => {
    await openEditor(page);
    await waitForBundledFonts(page);
    // Black text on a small white canvas, which Fit shows past 100%: the text
    // is magnified on screen, so a texture with too few texels for the window
    // shows as soft edges.
    await uploadProject(page, {
      ...createProjectDocument([
        createTextFixture({
          id: 't1',
          text: 'Sharp text',
          x: 10,
          y: 10,
          width: 300,
          height: 100,
          fontSize: 48,
          fill: '#000000',
          secondaryFill: '#000000',
        }),
      ]),
      canvas: { width: 320, height: 120 },
      background: '#ffffffff',
    });
    await page.getByRole('button', { name: 'Fit canvas to viewport' }).click();
    await page.mouse.move(5, 5);
    await expect.poll(async () => (await readState(page)).viewport.rasterZoom).toBeGreaterThan(1.5);
    const ratio = await page.evaluate(() => window.devicePixelRatio);

    // A browser zoom or a move to another monitor, as Chromium emulates it.
    const cdp = await page.context().newCDPSession(page);
    const size = page.viewportSize();
    if (!size) throw new Error('no viewport size');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: size.width,
      height: size.height,
      deviceScaleFactor: ratio * 2,
      mobile: false,
    });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const canvas = document.querySelector('canvas.editor-stage') as HTMLCanvasElement | null;
          return canvas ? canvas.width / canvas.getBoundingClientRect().width : null;
        }),
      )
      .toBeCloseTo(ratio * 2, 2);

    // The canvas, in device pixels, as the window shows it.
    // Taken only once nothing but the text is drawn: an item shown again under
    // the pointer is outlined as hovered until the pointer next moves over the
    // canvas. The outline is drawn by the Pixi scene, which @pixi/react commits in
    // a React root of its own, after the stage has stopped reporting it, so the
    // capture itself is also checked for the outline's amber.
    const captureCanvas = async () => {
      await expect
        .poll(() => page.getByTestId('canvas-stage-root').getAttribute('data-hover-outline'))
        .toBeNull();
      let captured: { clip: { x: number; y: number; width: number; height: number; scale: number }; png: string } | undefined;
      await expect(async () => {
        await page.evaluate(
          () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
        );
        const [topLeft, bottomRight] = await canvasPointsToPage(page, [
          { x: 0, y: 0 },
          { x: 320, y: 120 },
        ]);
        const clip = {
          x: Math.round(topLeft.x),
          y: Math.round(topLeft.y),
          width: Math.round(bottomRight.x - topLeft.x),
          height: Math.round(bottomRight.y - topLeft.y),
          scale: 1,
        };
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip });
        // The amber of the hover outline (0xfbbf24); the text is black on white.
        const amber = await page.evaluate(async (png) => {
          const context = await window.__bbDecodeImage!(`data:image/png;base64,${png}`, { willReadFrequently: true });
          const canvas = context.canvas;
          const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
          let count = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] > 200 && pixels[i + 1] > 140 && pixels[i + 1] < 230 && pixels[i + 2] < 120) count += 1;
          }
          return count;
        }, data);
        expect(amber, 'hover outline pixels in the capture').toBe(0);
        captured = { clip, png: data };
      }).toPass({ timeout: 10_000 });
      const { clip, png } = captured!;
      return { clip, png, viewport: (await readState(page)).viewport };
    };
    const shown = await captureCanvas();

    // The same text drawn anew for certain, with the view left as it was:
    // hidden and shown again from the Layers panel.
    await openLayersTab(page);
    const row = page.getByTestId('layers-row-t1');
    await row.getByRole('button', { name: 'Hide layer' }).click();
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(0);
    await row.getByRole('button', { name: 'Show layer' }).click();
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(1);
    // The canvas fills the window behind the panels, so the text came back under
    // the pointer and is outlined as hovered. Only the canvas clears that: move
    // the pointer onto bare canvas, left of and above the text box.
    const bare = await canvasPointToPage(page, { x: 4, y: 4 });
    await page.mouse.move(bare.x, bare.y);
    const redrawn = await captureCanvas();
    expect(redrawn.viewport).toEqual(shown.viewport);
    expect(redrawn.clip).toEqual(shown.clip);

    const comparison = await page.evaluate(
      async ({ a, b }) => {
        const pixelsOf = async (png: string) => {
          const context = await window.__bbDecodeImage!(`data:image/png;base64,${png}`, { willReadFrequently: true });
          const canvas = context.canvas;
          return context.getImageData(0, 0, canvas.width, canvas.height);
        };
        const [first, second] = await Promise.all([pixelsOf(a), pixelsOf(b)]);
        let ink = 0;
        let paper = 0;
        let differing = 0;
        let largestDifference = 0;
        for (let i = 0; i < first.data.length; i += 4) {
          if (second.data[i] < 128) ink += 1;
          if (second.data[i] > 240) paper += 1;
          let difference = 0;
          for (let channel = 0; channel < 3; channel += 1) {
            difference = Math.max(difference, Math.abs(first.data[i + channel] - second.data[i + channel]));
          }
          largestDifference = Math.max(largestDifference, difference);
          if (difference > 32) differing += 1;
        }
        return {
          width: first.width,
          height: first.height,
          sameSize: first.width === second.width && first.height === second.height,
          ink,
          paper,
          differing,
          largestDifference,
        };
      },
      { a: shown.png, b: redrawn.png },
    );

    // The screenshots have a pixel per device pixel, and show black text on
    // the white canvas.
    const pixelCount = comparison.width * comparison.height;
    expect(comparison.sameSize).toBe(true);
    expect(comparison.width / shown.clip.width).toBeCloseTo(ratio * 2, 1);
    expect(comparison.ink, JSON.stringify(comparison)).toBeGreaterThan(pixelCount * 0.05);
    expect(comparison.paper, JSON.stringify(comparison)).toBeGreaterThan(pixelCount * 0.4);
    // A texture kept at the old ratio is magnified on screen, which blurs every
    // edge of every glyph.
    expect(
      comparison.differing,
      `pixels that differ between the text as shown and drawn anew: ${JSON.stringify(comparison)}`,
    ).toBeLessThanOrEqual(comparison.ink * 0.02);
  });
});

test.describe('resize cursors', () => {
  // The cursor Pixi gives the canvas while the pointer is over a canvas point.
  async function cursorOver(page: Page, point: CanvasPoint) {
    const target = await canvasPointToPage(page, point);
    await page.mouse.move(target.x - 3, target.y - 3);
    await page.mouse.move(target.x, target.y);
    return page.evaluate(() => (document.querySelector('canvas.editor-stage') as HTMLCanvasElement).style.cursor);
  }

  test('ST-29 resize handle cursors follow the item rotation', async ({ page }) => {
    await openWithSelectedRectangle(page);
    expect(await cursorOver(page, { x: 200, y: 100 })).toBe('ns-resize');
    expect(await cursorOver(page, { x: 300, y: 150 })).toBe('ew-resize');
    expect(await cursorOver(page, { x: 100, y: 100 })).toBe('nwse-resize');

    // Turned 90 degrees about its top-left corner (100, 100): the top edge now
    // runs down the right side, x = 100, from y = 100 to 300.
    await openWithSelectedRectangle(page, 90);
    // Top-center, at local (100, 0), drags along the screen's x axis.
    expect(await cursorOver(page, { x: 100, y: 200 })).toBe('ew-resize');
    // Middle-right, at local (200, 50), drags along the screen's y axis.
    expect(await cursorOver(page, { x: 50, y: 300 })).toBe('ns-resize');
    // Top-left points up and to the right.
    expect(await cursorOver(page, { x: 100, y: 100 })).toBe('nesw-resize');

    // At 45 degrees the side handles point along a diagonal. A larger box, so
    // that on screen each side handle is clear of the corner handles' hit
    // squares, which the diagonal brings close.
    await openWithSelectedRectangle(page, 45, 600, 300);
    const s = Math.SQRT1_2;
    // Middle-right, at local (600, 150).
    expect(await cursorOver(page, { x: 100 + 600 * s - 150 * s, y: 100 + 600 * s + 150 * s })).toBe(
      'nwse-resize',
    );
    // Top-center, at local (300, 0).
    expect(await cursorOver(page, { x: 100 + 300 * s, y: 100 + 300 * s })).toBe('nesw-resize');
    // Top-left, at local (0, 0), points straight up.
    expect(await cursorOver(page, { x: 100, y: 100 })).toBe('ns-resize');
  });
});

test.describe('fit after a new canvas', () => {
  // The view, and the view as Fit sets it for the canvas in the editor now.
  // (The texts' raster zoom follows the zoom once it settles, so it is left out.)
  async function fittedView(page: Page) {
    const view = async () => {
      const { zoom, panX, panY } = (await readState(page)).viewport;
      return { zoom, panX, panY };
    };
    const before = await view();
    await page.getByRole('button', { name: 'Fit canvas to viewport' }).click();
    return { before, fitted: await view() };
  }

  test('VP-25 a canvas size change and Canvas > New show the canvas whole, as Fit does (B76)', async ({ page }) => {
    await openEditor(page);
    const zoomIn = page.getByRole('button', { name: 'Zoom in' });
    await zoomIn.click();
    await zoomIn.click();

    await chooseCanvasPreset(page, '1024 x 1024');
    await page.keyboard.press('Escape');
    const afterResize = await fittedView(page);
    expect(afterResize.before).toEqual(afterResize.fitted);

    await zoomIn.click();
    await zoomIn.click();
    await clickToolbarPopoverItem(page, 'Canvas', 'New');
    await expect.poll(async () => (await readState(page)).viewport.zoom).not.toBe(afterResize.fitted.zoom);
    const afterNew = await fittedView(page);
    expect(afterNew.before).toEqual(afterNew.fitted);
  });
});
