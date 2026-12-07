import fs from 'node:fs/promises';

import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  createGroupNodeFixture,
  createGroupedProjectDocument,
  createImageFixture,
  createRectangleFixture,
  createTextFixture,
} from './support/fixtures';
import { openFreshEditor, waitForBundledFonts } from './support/startup';
import { clickItem, doubleClickItem, dragEmptyCanvas, dragItemTo, movePointerToCanvasPoint } from './support/canvas';
import { clickToolbarPopoverItem, openPropertiesTab } from './support/panels';
import { captureDownload, readDownloadedSvg, uploadProject } from './support/files';
import { canvasPointsToPage, readState } from './support/harness';

/**
 * A group's Opacity fades the group as one picture: its children drawn as at
 * 1, then made see-through, so where they overlap the one behind does not
 * show through the one in front. The canvas, Export > PNG and Export > SVG
 * draw it alike.
 */

type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };

const WHITE = '#ffffff';

/** Two overlapping squares, red behind blue, and a group of two inside, green behind black. */
function fadedGroupDocument() {
  const inner = createGroupNodeFixture(
    [
      createRectangleFixture({ id: 'green', x: 600, y: 80, width: 250, height: 250, fill: '#00ff00', strokeWidth: 0 }),
      createRectangleFixture({ id: 'black', x: 700, y: 180, width: 250, height: 250, fill: '#000000', strokeWidth: 0 }),
    ],
    { id: 'inner-group', name: 'Inner', opacity: 0.5 },
  );
  const outer = createGroupNodeFixture(
    [
      createRectangleFixture({ id: 'red', x: 100, y: 100, width: 400, height: 400, fill: '#ff0000', strokeWidth: 0 }),
      createRectangleFixture({ id: 'blue', x: 300, y: 300, width: 400, height: 400, fill: '#0000ff', strokeWidth: 0 }),
      inner,
    ],
    { id: 'faded-group', name: 'Faded', opacity: 0.5 },
  );
  return createGroupedProjectDocument([outer], { background: WHITE });
}

/**
 * Each sample with the colour it shows on white. Faded as one picture, the
 * front square hides the back one; faded one by one, the overlap would mix
 * them: (191, 128, 191) for blue over red, (143, 191, 143) for black over green.
 */
const SAMPLES: Record<string, { at: Point; rgb: [number, number, number] }> = {
  'red alone': { at: { x: 200, y: 200 }, rgb: [255, 128, 128] },
  'blue alone': { at: { x: 600, y: 600 }, rgb: [128, 128, 255] },
  'blue over red': { at: { x: 400, y: 400 }, rgb: [128, 128, 255] },
  'green alone': { at: { x: 650, y: 120 }, rgb: [191, 255, 191] },
  'black over green': { at: { x: 780, y: 260 }, rgb: [191, 191, 191] },
};

/** The colours of canvas points on the screen, read from one screenshot of the stage. */
async function screenColours(page: Page, points: Point[]): Promise<number[][]> {
  const box = await page.locator('canvas.editor-stage').boundingBox();
  if (!box) throw new Error('No stage canvas.');
  const shot = await page.screenshot({ clip: box, scale: 'css' });
  const onPage = await canvasPointsToPage(page, points);
  return page.evaluate(
    async ({ png, at }) => {
      const context = await window.__bbDecodeImage!(png, { willReadFrequently: true });
      return at.map(({ x, y }) => Array.from(context.getImageData(Math.round(x), Math.round(y), 1, 1).data));
    },
    { png: `data:image/png;base64,${shot.toString('base64')}`, at: onPage.map(({ x, y }) => ({ x: x - box.x, y: y - box.y })) },
  );
}

/** The colours of canvas points in an exported picture (PNG or SVG), at 1:1. */
function exportedColours(page: Page, src: string, points: Point[]): Promise<number[][]> {
  return page.evaluate(
    async ({ src, points }) => {
      const context = await window.__bbDecodeImage!(src, { willReadFrequently: true });
      return points.map(({ x, y }) => Array.from(context.getImageData(x, y, 1, 1).data));
    },
    { src, points },
  );
}

async function exportBoth(page: Page): Promise<{ png: string; svg: string }> {
  const png = await captureDownload(page, () => clickToolbarPopoverItem(page, 'Export', 'PNG'));
  const pngBytes = await fs.readFile(await png.path());
  await fs.writeFile(test.info().outputPath('export.png'), pngBytes);
  const svg = await readDownloadedSvg(await captureDownload(page, () => clickToolbarPopoverItem(page, 'Export', 'SVG')));
  await fs.writeFile(test.info().outputPath('export.svg'), svg);
  return { png: `data:image/png;base64,${pngBytes.toString('base64')}`, svg: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` };
}

/** Pixels of `box` (shrunk by a fifth on each side) not near white, in the stage canvas's last drawn frame. */
function inkCounterSource() {
  return `(boxes) => {
    const stage = document.querySelector('canvas.editor-stage');
    const scratch = document.createElement('canvas');
    scratch.width = stage.width;
    scratch.height = stage.height;
    const context = scratch.getContext('2d', { willReadFrequently: true });
    context.drawImage(stage, 0, 0);
    return boxes.map((b) => {
      const data = context.getImageData(b.x, b.y, b.width, b.height).data;
      let ink = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] < 200 || data[i + 1] < 200 || data[i + 2] < 200) ink += 1;
      }
      return ink;
    });
  }`;
}

test.describe('Opacity of a group', () => {
  test('PI-33 fades the group as one picture, nested groups each once, on the canvas, in Export > PNG and in Export > SVG', async ({
    page,
  }) => {
    await openFreshEditor(page);
    await uploadProject(page, fadedGroupDocument(), 'faded-group.json');
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(4);
    // No hover outline over the items.
    await movePointerToCanvasPoint(page, { x: 1000, y: 1000 });

    const names = Object.keys(SAMPLES);
    const points = names.map((name) => SAMPLES[name].at);
    const onScreen = await screenColours(page, points);
    const { png, svg } = await exportBoth(page);
    const inPng = await exportedColours(page, png, points);
    const inSvg = await exportedColours(page, svg, points);

    names.forEach((name, index) => {
      const expected = SAMPLES[name].rgb;
      for (const [where, colour] of [
        ['screen', onScreen[index]],
        ['PNG', inPng[index]],
        ['SVG', inSvg[index]],
      ] as const) {
        for (const channel of [0, 1, 2]) {
          expect.soft(Math.abs(colour[channel] - expected[channel]), `${name} in the ${where}: ${colour} against ${expected}`).toBeLessThanOrEqual(4);
        }
      }
    });
  });

  test('PI-34 keeps the selection and every child drawn when Group Opacity goes below 1 and back', async ({ page }) => {
    // Every frame the stage draws is kept on its canvas, so each can be read
    // between frames: was any child missing from one?
    await page.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, attributes?: object) {
        const keep = type.startsWith('webgl') ? { ...attributes, preserveDrawingBuffer: true } : attributes;
        return (getContext as (type: string, attributes?: object) => RenderingContext | null).call(this, type, keep);
      } as typeof getContext;
    });
    const texts = Array.from({ length: 20 }, (_, index) =>
      createTextFixture({
        id: `text-${index}`,
        x: 40 + (index % 5) * 190,
        y: 420 + Math.floor(index / 5) * 140,
        width: 180,
        height: 120,
        text: 'HM',
        fontFamily: 'Barlow',
        fontWeight: 'bold',
        fontSize: 90,
        fill: '#202020',
      }),
    );
    const image = createImageFixture({ id: 'image', x: 60, y: 60, width: 400, height: 225 });
    const square = createRectangleFixture({ id: 'square', x: 560, y: 60, width: 300, height: 300, fill: '#3050ff', strokeWidth: 0 });
    const group = createGroupNodeFixture([image, square, ...texts], { id: 'group', name: 'Mixed' });
    await openFreshEditor(page);
    await waitForBundledFonts(page);
    await uploadProject(page, createGroupedProjectDocument([group], { background: WHITE }), 'mixed-group.json');
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(22);

    await clickItem(page, 'square');
    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['group']);
    await openPropertiesTab(page);
    await movePointerToCanvasPoint(page, { x: 1000, y: 10 });

    // The children's boxes in stage canvas pixels, shrunk clear of the selection frame.
    const children: Array<{ id: string; box: Box }> = [image, square, texts[0], texts[19]].map((child) => ({
      id: String(child.id),
      box: { x: Number(child.x), y: Number(child.y), width: Number(child.width), height: Number(child.height) },
    }));
    const canvasBox = await page.locator('canvas.editor-stage').boundingBox();
    const scale = await page.evaluate(() => {
      const stage = document.querySelector('canvas.editor-stage') as HTMLCanvasElement;
      return stage.width / stage.getBoundingClientRect().width;
    });
    const boxes = await Promise.all(
      children.map(async ({ box }) => {
        const [a, b] = await canvasPointsToPage(page, [
          { x: box.x + box.width * 0.2, y: box.y + box.height * 0.2 },
          { x: box.x + box.width * 0.8, y: box.y + box.height * 0.8 },
        ]);
        return {
          x: Math.round((a.x - canvasBox!.x) * scale),
          y: Math.round((a.y - canvasBox!.y) * scale),
          width: Math.max(1, Math.round((b.x - a.x) * scale)),
          height: Math.max(1, Math.round((b.y - a.y) * scale)),
        };
      }),
    );
    const inkNow = () => page.evaluate(`(${inkCounterSource()})(${JSON.stringify(boxes)})`) as Promise<number[]>;
    const atRest = await inkNow();
    children.forEach(({ id }, index) => expect(atRest[index], `${id} drawn before`).toBeGreaterThan(20));

    const opacity = page.getByRole('spinbutton', { name: 'Group Opacity value' });
    // 0.9 and 1 cross 1, so the children move into the fade and out; 0.8 does not, for comparison.
    for (const value of ['0.9', '0.8', '1']) {
      // Read the canvas after every animation frame while the value changes.
      await page.evaluate(`(() => {
        const count = ${inkCounterSource()};
        const boxes = ${JSON.stringify(boxes)};
        window.__groupFadeFrames = [];
        window.__groupFadeTimes = [];
        window.__groupFadeStop = false;
        const step = (time) => {
          window.__groupFadeTimes.push(time);
          window.__groupFadeFrames.push(count(boxes));
          if (!window.__groupFadeStop) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      })()`);
      await opacity.fill(value);
      await expect(opacity).toHaveValue(value);
      await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['group']);
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)));
      const { frames, times } = (await page.evaluate(`(() => {
        window.__groupFadeStop = true;
        return { frames: window.__groupFadeFrames, times: window.__groupFadeTimes };
      })()`)) as { frames: number[][]; times: number[] };

      expect(frames.length).toBeGreaterThan(5);
      for (const [frameIndex, ink] of frames.entries()) {
        children.forEach(({ id }, index) => {
          expect.soft(ink[index], `${id} in frame ${frameIndex} at Group Opacity ${value}`).toBeGreaterThan(atRest[index] * 0.5);
        });
      }
      // The hitch: the longest wait between two animation frames while the
      // value changed (reading the canvas takes a few ms of each).
      const longest = Math.max(...times.slice(1).map((time, index) => time - times[index]));
      test.info().annotations.push({ type: 'group-fade-hitch', description: `to ${value}: longest frame gap ${Math.round(longest)} ms` });
    }
    expect((await readState(page)).renderedItemCount).toBe(22);
  });

  test('PI-35 a faded group takes clicks, hover, a marquee, a drag and a drill-in as at full opacity', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, fadedGroupDocument(), 'faded-group-gestures.json');
    await expect.poll(async () => (await readState(page)).renderedItemCount).toBe(4);

    // Hover: the outline is the group's, from a child under the pointer.
    await movePointerToCanvasPoint(page, SAMPLES['blue alone'].at);
    await expect
      .poll(() => page.getByTestId('canvas-stage-root').getAttribute('data-hover-outline'))
      .toBe('faded-group');

    // A click on a child reaches the child and selects the group.
    await clickItem(page, 'blue');
    await expect.poll(async () => (await readState(page)).lastPressTarget).toBe('blue');
    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['faded-group']);

    // A drag moves the whole group.
    const before = await readState(page);
    await dragItemTo(page, 'blue', 520, 520);
    await expect.poll(async () => (await readState(page)).groupFrame?.x).not.toBe(before.groupFrame?.x);
    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['faded-group']);

    // A double-click drills into the child under the pointer.
    await doubleClickItem(page, 'blue');
    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['blue']);
    await expect.poll(async () => (await readState(page)).lastPressTarget).toBe('blue');

    // A marquee from empty canvas around the group selects the group.
    await dragEmptyCanvas(page, { x: 1010, y: 1010 }, { x: 20, y: 20 });
    await expect.poll(async () => (await readState(page)).selectedNodeIds).toEqual(['faded-group']);
  });
});
