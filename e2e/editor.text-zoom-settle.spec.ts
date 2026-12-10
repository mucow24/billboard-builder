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
 * pixel at 1.5x from 100% to 200%. It is placed on whole px of the canvas
 * at every zoom, so the redraw leaves it where it was.
 *
 * What remains, and this test allows for: the browser puts each line's
 * baseline on a whole pixel of the text's own canvas, glyph advances differ
 * a little by size, and the scaled picture is softer than the redrawn one.
 */

const LEFT = createTextFixture({
  id: 'settle-left',
  text: 'Billboard 0123 ego',
  x: 362,
  y: 400,
  width: 300,
  height: 50,
  fontFamily: 'Barlow',
  fontSize: 32,
  fill: '#111111',
});
// Centred: its line is placed across on the grid too (B99).
const CENTRED = createTextFixture({ ...LEFT, id: 'settle-centred', y: 470, align: 'center' });
/**
 * A hard see-through shadow (blur 0, opacity below 1), so it is the one shadow
 * image (`richTextShadow`), and its red text over its blue shadow can be told
 * apart: the text takes the blue from white, the shadow the red.
 */
const SHADOW_OFFSET = 40;
const SHADOWED = createTextFixture({
  ...LEFT,
  id: 'settle-shadowed',
  y: 540,
  height: 40,
  fontSize: 28,
  align: 'center',
  fill: '#ff0000',
  shadow: { color: '#0000ff', blur: 0, offsetX: 0, offsetY: SHADOW_OFFSET, opacity: 0.99 },
});
/**
 * `ZOOM_SETTLE_MS` in `useSettledZoom.ts` (e2e imports no values from src). Should
 * it change, the timer is no longer held, and the check that the old picture
 * is still shown fails.
 */
const ZOOM_SETTLE_MS = 150;

const DOCUMENT = { ...createProjectDocument([LEFT, CENTRED, SHADOWED]), canvas: { width: 1024, height: 1024 }, background: '#ffffffff' };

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

type Box = { x: number; y: number; width: number; height: number };
/** An ink's centre, line start and end, in device pixels, and how much of it there is (pixels' worth of full ink). */
type InkPlace = { x: number; y: number; start: number; end: number; mass: number };
/** Which ink is counted, from a pixel over white: dark ink, the red text's, or the blue shadow's. */
type Ink = 'dark' | 'red' | 'blue';
const INK: Record<Ink, (r: number, g: number, b: number) => number> = {
  dark: (r, g, b) => (255 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) / 255,
  red: (_r, _g, b) => (255 - b) / 255,
  blue: (r) => (255 - r) / 255,
};

/** The centre of `ink` on screen in `box` (px of the canvas) and 20 px around it, in device pixels from the box's corner. */
async function inkCentre(page: Page, box: Box, ink: Ink = 'dark'): Promise<InkPlace> {
  const from = await canvasPointToPage(page, { x: box.x - 20, y: box.y - 20 });
  const to = await canvasPointToPage(page, { x: box.x + box.width + 20, y: box.y + box.height + 20 });
  const clip = { x: Math.floor(from.x), y: Math.floor(from.y), width: Math.ceil(to.x - from.x), height: Math.ceil(to.y - from.y) };
  const png = PNG.sync.read(await page.screenshot({ clip, animations: 'disabled', caret: 'hide' }));
  const scale = png.width / clip.width;
  let mass = 0;
  let sumX = 0;
  let sumY = 0;
  const columns = new Array<number>(png.width).fill(0);
  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      const at = (y * png.width + x) * 4;
      const amount = INK[ink](png.data[at], png.data[at + 1], png.data[at + 2]);
      mass += amount;
      sumX += amount * x;
      sumY += amount * y;
      columns[x] += amount;
    }
  }
  expect(mass, `the ${ink} ink is on screen`).toBeGreaterThan(100);
  // The column by which `share` of the ink has come.
  const columnOf = (share: number) => {
    for (let x = 0, seen = 0; x < png.width; x += 1) {
      const next = seen + columns[x];
      if (next >= mass * share) return x + (mass * share - seen) / columns[x];
      seen = next;
    }
    return png.width;
  };
  // From the clip's corner, in device pixels, plus where the clip starts.
  const left = clip.x * scale;
  // Where the line starts (2% of its ink, inside the first glyph) and ends (98%, inside the last).
  return { x: sumX / mass + left, y: sumY / mass + clip.y * scale, start: columnOf(0.02) + left, end: columnOf(0.98) + left, mass };
}

/** The box of `item`, in px of the canvas, reaching `below` further down. */
const boxOf = (item: Record<string, unknown>, below = 0): Box => ({
  x: Number(item.x),
  y: Number(item.y),
  width: Number(item.width),
  height: Number(item.height) + below,
});

/**
 * How far each ink moves on screen, in device pixels, when the text is drawn
 * again for `to` after a zoom from `from`: `inks` reads them, on the scaled
 * picture and on the one drawn again.
 */
async function movesAtSettle<T extends Record<string, { x: number; y: number; start: number }>>(
  page: Page,
  from: number,
  to: number,
  inks: () => Promise<T>,
): Promise<Record<keyof T, { x: number; y: number; start: number }>> {
  await typeZoom(page, from);
  await waitForSettled(page);
  await page.evaluate(() => {
    (window as unknown as { __holdSettle: boolean }).__holdSettle = true;
  });
  await typeZoom(page, to);
  await nextFrames(page);
  const { viewport } = await readState(page);
  expect(viewport.rasterZoom, 'the old picture is still shown scaled').toBeCloseTo(from / 100, 6);
  const scaled = await inks();
  await page.evaluate(() => {
    const held = window as unknown as { __holdSettle: boolean; __heldSettles: Array<() => void> };
    held.__holdSettle = false;
    const settles = held.__heldSettles.splice(0);
    for (const settle of settles) settle();
  });
  await waitForSettled(page);
  const redrawn = await inks();
  return Object.fromEntries(
    Object.keys(scaled).map((key) => [
      key,
      { x: redrawn[key].x - scaled[key].x, y: redrawn[key].y - scaled[key].y, start: redrawn[key].start - scaled[key].start },
    ]),
  ) as Record<keyof T, { x: number; y: number; start: number }>;
}

async function openDocument(page: Page) {
  await page.addInitScript(installSettleHold, ZOOM_SETTLE_MS);
  await openEditorWithSavedCanvas(page, DOCUMENT);
  await waitForBundledFonts(page);
  await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(3);
}

async function fromItem(page: Page, item: Record<string, unknown>, ink: InkPlace, below = 0): Promise<InkPlace> {
  const corner = await canvasPointToPage(page, { x: Number(item.x), y: Number(item.y) + below });
  // Device pixels per page px: the ink is read from a screenshot at the page's pixel ratio.
  const ratio = await page.evaluate(() => window.devicePixelRatio);
  return { ...ink, x: ink.x - corner.x * ratio, y: ink.y - corner.y * ratio, start: ink.start - corner.x * ratio, end: ink.end - corner.x * ratio };
}
const placeOf = (place: InkPlace) =>
  `${place.x.toFixed(2)} across (start ${place.start.toFixed(2)}, end ${place.end.toFixed(2)}), ${place.y.toFixed(2)} down, mass ${place.mass.toFixed(0)}`;

/**
 * Whether the browser lands the same glyphs differently in two canvases: the
 * shadow's text and its fill text, in texels at `resolution`. Draws the
 * shadowed fixture's text into canvases with 16 and 32 texels of padding, as
 * Pixi's text and the shadow's pieces differ, and copies the first into a
 * third 0.4 texel to the right, as the shadow image does. Gives each ink
 * centre less its padding (the copy's less 16.4).
 */
async function glyphsInTwoCanvases(page: Page, fontSize: number, resolution: number): Promise<string> {
  return page.evaluate(
    ({ text, family, size, resolution: r }) => {
      const centre = (canvas: HTMLCanvasElement) => {
        const { data, width, height } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
        let mass = 0;
        let sumX = 0;
        let sumY = 0;
        for (let y = 0; y < height; y += 1)
          for (let x = 0; x < width; x += 1) {
            const a = data[(y * width + x) * 4 + 3];
            mass += a;
            sumX += a * x;
            sumY += a * y;
          }
        return { x: sumX / mass, y: sumY / mass };
      };
      const draw = (padding: number) => {
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(size * r * 12) + padding * 2;
        canvas.height = Math.ceil(size * r * 2) + padding * 2;
        const context = canvas.getContext('2d')!;
        context.font = `normal normal normal ${size * r}px "${family}"`;
        context.textBaseline = 'alphabetic';
        context.fillStyle = '#000000';
        context.fillText(text, padding, padding + size * r * 1.2);
        return canvas;
      };
      const a = draw(16);
      const b = draw(32);
      const copy = document.createElement('canvas');
      copy.width = a.width + 2;
      copy.height = a.height;
      copy.getContext('2d')!.drawImage(a, 0.4, 0);
      const [ca, cb, cc] = [centre(a), centre(b), centre(copy)];
      return (
        `two canvases at ${r}: ${(ca.x - 16).toFixed(2)}, ${(cb.x - 32).toFixed(2)} across, ${(ca.y - 16).toFixed(2)}, ${(cb.y - 32).toFixed(2)} down; ` +
        `copied 0.4 right: ${(cc.x - 16.4).toFixed(2)} across`
      );
    },
    { text: String(SHADOWED.text), family: String(SHADOWED.fontFamily), size: fontSize, resolution },
  );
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
 * At most this far across, in device pixels, for where a line starts (its
 * left ink edge). Main moved a centred line's start 1.08 px at a pixel ratio
 * of 1 from 100% to 200%, which this fails.
 */
const MOST_START_ACROSS = 0.6;

/** Where a hard shadow may be from its text's place plus its offset, in device pixels at rest, and how far it may move at a redraw. */
const SHADOW_MOST = 0.2;

for (const deviceScaleFactor of [1, 1.5]) {
  test.describe(`at a device pixel ratio of ${deviceScaleFactor}`, () => {
    test.use({ deviceScaleFactor, viewport: { width: 2400, height: 1400 } });

    test(`VP-28: text drawn again after a zoom settles stays where its scaled picture was (${deviceScaleFactor}x)`, async ({ page }) => {
      await openDocument(page);
      // A whole zoom step and a fractional one, each from where the text was last drawn.
      for (const [from, to] of [
        [100, 200],
        [137.5, 262.5],
      ]) {
        const moves = await movesAtSettle(page, from, to, async () => ({
          left: await inkCentre(page, boxOf(LEFT)),
          centred: await inkCentre(page, boxOf(CENTRED)),
        }));
        for (const [name, move] of Object.entries(moves)) {
          // Across, the line's start is checked, not its ink centre: the
          // centre moves with the browser's glyph advances, which differ by
          // size (0.63 px on Linux at 137.5% to 262.5%; 1.68 px on Windows'
          // software renderer at 100% to 200%, 12-09). A centred line's start
          // is where B99 places it.
          test.info().annotations.push({
            type: 'move',
            description: `${name}, ${from}% to ${to}%: start ${move.start.toFixed(2)} and centre ${move.x.toFixed(2)} across, ${move.y.toFixed(2)} down`,
          });
          expect(Math.abs(move.y), `${name} text down, ${from}% to ${to}%`).toBeLessThanOrEqual(MOST_DOWN);
          expect(Math.abs(move.start), `${name} text's start across, ${from}% to ${to}%`).toBeLessThanOrEqual(MOST_START_ACROSS);
        }
      }
    });

    // B100: the one shadow image put each piece of its text on the image's
    // nearest texel, which at a resolution that is not a whole number (a
    // fractional zoom, or 100% at 1.5x) is up to half a texel from where the
    // text is placed (B99): a hard shadow sat that far off its offset, and
    // moved when it was drawn again. It is drawn at its exact place.
    test(`VP-29: a hard shadow keeps its offset from its text at fractional resolutions, and its place at a redraw (${deviceScaleFactor}x)`, async ({ page }) => {
      await openDocument(page);
      const inks = async () => ({
        text: await inkCentre(page, boxOf(SHADOWED), 'red'),
        shadow: await inkCentre(page, boxOf(SHADOWED, SHADOW_OFFSET), 'blue'),
      });
      // Every zoom is measured and recorded before any is checked, so that a
      // run on Windows tells where each ink lands (12-10: across failed there
      // only).
      const rows: Array<{ percent: number; zoom: number; text: InkPlace; shadow: InkPlace; plain: InkPlace; canvases: string }> = [];
      for (const percent of [100, 120.3125, 137.5, 262.5]) {
        await typeZoom(page, percent);
        await waitForSettled(page);
        const { zoom } = (await readState(page)).viewport;
        const { text, shadow } = await inks();
        const plain = await inkCentre(page, boxOf(CENTRED));
        const row = {
          percent,
          zoom,
          text: await fromItem(page, SHADOWED, text),
          shadow: await fromItem(page, SHADOWED, shadow, SHADOW_OFFSET),
          plain: await fromItem(page, CENTRED, plain),
          canvases: await glyphsInTwoCanvases(page, Number(SHADOWED.fontSize), zoom * deviceScaleFactor),
        };
        rows.push(row);
        const description =
          `${percent}%: shadow ${(shadow.x - text.x).toFixed(2)} across, ${(shadow.y - text.y - SHADOW_OFFSET * zoom * deviceScaleFactor).toFixed(2)} down from its offset; ` +
          `from its item's corner, text ${placeOf(row.text)}, shadow ${placeOf(row.shadow)} (less its offset), plain centred text ${placeOf(row.plain)}; ${row.canvases}`;
        test.info().annotations.push({ type: 'shadow', description });
        console.log(`VP-29 ${deviceScaleFactor}x ${description}`);
      }
      // Across, where the line starts is checked, not the ink centre: the
      // start is where the shadow is placed; the centre also carries the
      // ink's shape, which on Windows' software renderer differs between the
      // text and its shadow (12-10: starts within 0.05 px, centres up to 0.79
      // px apart, at 1.5x and 100%). The centre gap is recorded above.
      for (const { percent, zoom, text, shadow } of rows) {
        expect(Math.abs(shadow.start - text.start), `shadow's start across from its text's at ${percent}%`).toBeLessThanOrEqual(SHADOW_MOST);
        expect(Math.abs(shadow.y - text.y), `shadow down from its offset at ${percent}% (zoom ${zoom})`).toBeLessThanOrEqual(SHADOW_MOST);
      }
      const moves = await movesAtSettle(page, 137.5, 262.5, inks);
      const redraw =
        `137.5% to 262.5%: text ${moves.text.x.toFixed(2)} across (start ${moves.text.start.toFixed(2)}), ${moves.text.y.toFixed(2)} down; ` +
        `shadow ${moves.shadow.x.toFixed(2)} across (start ${moves.shadow.start.toFixed(2)}), ${moves.shadow.y.toFixed(2)} down`;
      test.info().annotations.push({ type: 'move', description: redraw });
      console.log(`VP-29 ${deviceScaleFactor}x ${redraw}`);
      expect(Math.abs(moves.shadow.start - moves.text.start), "shadow's start against its text's across, at the redraw").toBeLessThanOrEqual(SHADOW_MOST);
      expect(Math.abs(moves.shadow.y - moves.text.y), 'shadow against its text down, at the redraw').toBeLessThanOrEqual(SHADOW_MOST);
    });
  });
}
