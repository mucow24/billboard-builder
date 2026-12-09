import type { Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { expect, test } from './support/test';

import { createProjectDocument, createTextFixture } from './support/fixtures';
import { canvasPointToPage, readState } from './support/harness';
import { openEditorWithSavedCanvas, waitForBundledFonts } from './support/startup';

/**
 * B99 (VP-28): a zoom shows the text's old picture scaled until the zoom has
 * held still, then draws it again for the zoom (`useSettledZoom`). The text
 * was placed on the texel grid of the zoom's resolution, so the picture drawn
 * again jumped by up to half an old texel times the zoom step: a whole screen
 * pixel at 1.5x from 100% to 200%. It is placed on the grid of 100% (the
 * device pixel ratio) at every zoom, so the redraw leaves it where it was.
 *
 * What remains, and this test allows for: the browser puts each line's
 * baseline on a whole pixel of the text's own canvas, glyph advances differ
 * a little by size, and the scaled picture is softer than the redrawn one.
 */

const TEXT = createTextFixture({
  id: 'settle-text',
  text: 'Billboard 0123 ego',
  x: 362,
  y: 482,
  width: 300,
  height: 60,
  fontFamily: 'Barlow',
  fontSize: 32,
  fill: '#111111',
});
/**
 * `ZOOM_SETTLE_MS` in `useSettledZoom.ts` (e2e imports no values from src). Should
 * it change, the timer is no longer held, and the check that the old picture
 * is still shown fails.
 */
const ZOOM_SETTLE_MS = 150;

const DOCUMENT = { ...createProjectDocument([TEXT]), canvas: { width: 1024, height: 1024 }, background: '#ffffffff' };

/**
 * Holds the zoom's settle timer (the only timer of `ZOOM_SETTLE_MS`) while
 * `window.__holdSettle` is true, until `releaseSettle` runs it: the page then
 * shows the old picture scaled for as long as the test needs.
 */
function installSettleHold(settleMs: number) {
  const page = window as unknown as { __holdSettle: boolean; __heldSettles: Array<() => void> };
  page.__holdSettle = false;
  page.__heldSettles = [];
  const setTimeoutOf = window.setTimeout.bind(window);
  const clearTimeoutOf = window.clearTimeout.bind(window);
  const held = new Set<number>();
  let nextHeld = -1;
  window.setTimeout = ((handler: TimerHandler, ms?: number, ...rest: unknown[]) => {
    if (ms === settleMs && page.__holdSettle && typeof handler === 'function') {
      const id = nextHeld--;
      held.add(id);
      page.__heldSettles.push(() => {
        if (held.delete(id)) (handler as () => void)();
      });
      return id;
    }
    return setTimeoutOf(handler, ms, ...rest);
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id?: number) => {
    if (id !== undefined && held.delete(id)) return;
    clearTimeoutOf(id);
  }) as typeof window.clearTimeout;
}

async function nextFrames(page: Page, count = 6) {
  await page.evaluate(
    (frames) =>
      new Promise<void>((resolve) => {
        let left = frames;
        const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      }),
    count,
  );
}

async function typeZoom(page: Page, percent: number) {
  await page.getByTestId('viewport-zoom').click();
  await page.getByTestId('viewport-zoom-input').fill(String(percent));
  await page.keyboard.press('Enter');
  await expect.poll(async () => Math.abs((await readState(page)).viewport.zoom * 100 - percent) <= 1).toBe(true);
}

async function waitForSettled(page: Page) {
  await expect
    .poll(async () => {
      const { viewport } = await readState(page);
      return viewport.rasterZoom === viewport.zoom;
    })
    .toBe(true);
  await nextFrames(page);
}

/** The ink's centre on screen around the text, in device pixels, over white. */
async function inkCentre(page: Page): Promise<{ x: number; y: number }> {
  const from = await canvasPointToPage(page, { x: TEXT.x - 20, y: TEXT.y - 20 });
  const to = await canvasPointToPage(page, { x: TEXT.x + TEXT.width + 20, y: TEXT.y + TEXT.height + 20 });
  const clip = { x: Math.floor(from.x), y: Math.floor(from.y), width: Math.ceil(to.x - from.x), height: Math.ceil(to.y - from.y) };
  const png = PNG.sync.read(await page.screenshot({ clip, animations: 'disabled', caret: 'hide' }));
  let mass = 0;
  let sumX = 0;
  let sumY = 0;
  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      const at = (y * png.width + x) * 4;
      const luminance = 0.2126 * png.data[at] + 0.7152 * png.data[at + 1] + 0.0722 * png.data[at + 2];
      const ink = (255 - luminance) / 255;
      mass += ink;
      sumX += ink * x;
      sumY += ink * y;
    }
  }
  expect(mass, 'the text is on screen').toBeGreaterThan(100);
  return { x: sumX / mass, y: sumY / mass };
}

/** How far the text moves on screen, in device pixels, when it is drawn again for `to` after a zoom from `from`. */
async function moveAtSettle(page: Page, from: number, to: number) {
  await typeZoom(page, from);
  await waitForSettled(page);
  await page.evaluate(() => {
    (window as unknown as { __holdSettle: boolean }).__holdSettle = true;
  });
  await typeZoom(page, to);
  await nextFrames(page);
  const { viewport } = await readState(page);
  expect(viewport.rasterZoom, 'the old picture is still shown scaled').toBeCloseTo(from / 100, 6);
  const scaled = await inkCentre(page);
  await page.evaluate(() => {
    const held = window as unknown as { __holdSettle: boolean; __heldSettles: Array<() => void> };
    held.__holdSettle = false;
    const settles = held.__heldSettles.splice(0);
    for (const settle of settles) settle();
  });
  await waitForSettled(page);
  const redrawn = await inkCentre(page);
  return { x: redrawn.x - scaled.x, y: redrawn.y - scaled.y };
}

/**
 * At most this far down, in device pixels: what the browser's own drawing of
 * the glyphs at two sizes leaves, its rounding of each line's baseline to a
 * whole pixel of the text's canvas (up to about 0.6 px). Windows' software
 * renderer (WARP, GitHub's runners) measured 0.370 at a pixel ratio of 1 from
 * 100% to 200% on 12-09, where our offsets are whole texels at both
 * resolutions; Linux measured 0.10 there. Main moved 0.98 and 1.03 px at a
 * pixel ratio of 1.5, which this still fails.
 */
const MOST_DOWN = 0.6;
/**
 * At most this far across. The browser places glyphs a little differently at
 * each size: about 0.63 px at 137.5% to 262.5%, the same before B99's change
 * as after it, which never moved left-aligned text across. Only a jump past
 * that fails here.
 */
const MOST_ACROSS = 1;

for (const deviceScaleFactor of [1, 1.5]) {
  test.describe(`at a device pixel ratio of ${deviceScaleFactor}`, () => {
    test.use({ deviceScaleFactor, viewport: { width: 2400, height: 1400 } });

    test(`VP-28: text drawn again after a zoom settles stays where its scaled picture was (${deviceScaleFactor}x)`, async ({ page }) => {
      await page.addInitScript(installSettleHold, ZOOM_SETTLE_MS);
      await openEditorWithSavedCanvas(page, DOCUMENT);
      await waitForBundledFonts(page);
      await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(1);

      // A whole zoom step and a fractional one, each from where the text was last drawn.
      for (const [from, to] of [
        [100, 200],
        [137.5, 262.5],
      ]) {
        const move = await moveAtSettle(page, from, to);
        test.info().annotations.push({ type: 'move', description: `${from}% to ${to}%: ${move.x.toFixed(2)} across, ${move.y.toFixed(2)} down` });
        expect(Math.abs(move.y), `down, ${from}% to ${to}%`).toBeLessThanOrEqual(MOST_DOWN);
        expect(Math.abs(move.x), `across, ${from}% to ${to}%`).toBeLessThanOrEqual(MOST_ACROSS);
      }
    });
  });
}
