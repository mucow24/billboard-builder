import fs from 'node:fs/promises';

import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createImageFixture, createProjectDocument } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import { clickToolbarPopoverItem } from './support/panels';
import { captureDownload, uploadProject } from './support/files';

/**
 * B106: an image's colour adjustments clamp each channel to 0..1 before the
 * pixel is premultiplied again, on the canvas as in the SVG export.
 *
 * A colour matrix can push a channel above 1 (Brightness or Contrast above
 * their neutral values). The SVG export clamps it (feColorMatrix), and so did
 * the canvas on opaque pixels, but on a partly transparent one Pixi's shader
 * kept the overshoot: 1.5 at 50% alpha was stored as 0.75, where the SVG
 * stores 0.5, and it drew half again as bright over what lay below.
 *
 * Each case is a flat square of one colour and one alpha over an opaque black
 * background, exported as PNG (the canvas) and as SVG (drawn by the browser),
 * read at its centre.
 */

interface ClampCase {
  id: string;
  fill: string;
  alpha: number;
  brightness: number;
  contrast?: number;
}

const CASES: ClampCase[] = [
  // Pushed past 1 on a half-transparent pixel: the fault.
  { id: 'grey, half alpha, brightness 200', fill: '#808080', alpha: 0.5, brightness: 200 },
  { id: 'grey, quarter alpha, brightness 200', fill: '#808080', alpha: 0.25, brightness: 200 },
  // Only red passes 1; green and blue stay under it.
  { id: 'red, half alpha, brightness 170', fill: '#c04020', alpha: 0.5, brightness: 170 },
  { id: 'grey, half alpha, contrast 100', fill: '#c0c0c0', alpha: 0.5, brightness: 100, contrast: 100 },
  // Controls, which always agreed: exactly 1, and an opaque pixel.
  { id: 'grey, half alpha, brightness 150', fill: '#808080', alpha: 0.5, brightness: 150 },
  { id: 'grey, opaque, brightness 200', fill: '#808080', alpha: 1, brightness: 200 },
];

const SIZE = 100;
const STEP = 150;

const PLACED = CASES.map((entry, index) => {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">` +
    `<rect width="${SIZE}" height="${SIZE}" fill="${entry.fill}" fill-opacity="${entry.alpha}"/></svg>`;
  const x = 50 + (index % 6) * STEP;
  const y = 100 + Math.floor(index / 6) * STEP;
  return {
    entry,
    centre: { x: x + SIZE / 2, y: y + SIZE / 2 },
    item: createImageFixture({
      id: `clamp-case-${index}`,
      x,
      y,
      width: SIZE,
      height: SIZE,
      originalWidth: SIZE,
      originalHeight: SIZE,
      crop: { x: 0, y: 0, width: SIZE, height: SIZE },
      src: `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`,
      adjustments: { brightness: entry.brightness, contrast: entry.contrast ?? 50, tintColor: '#ffffff', tintStrength: 0 },
    }),
  };
});

async function readBoth(page: Page, svg: string, png: Buffer) {
  return page.evaluate(
    async ({ svgText, pngBase64, points }) => {
      const fromSvg = await window.__bbDecodeImage!(`data:image/svg+xml;utf8,${encodeURIComponent(svgText)}`);
      const fromCanvas = await window.__bbDecodeImage!(`data:image/png;base64,${pngBase64}`);
      const rgb = (context: CanvasRenderingContext2D, x: number, y: number) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3);
      return points.map(({ x, y }) => ({ svg: rgb(fromSvg, x, y), canvas: rgb(fromCanvas, x, y) }));
    },
    { svgText: svg, pngBase64: png.toString('base64'), points: PLACED.map((placed) => placed.centre) },
  );
}

test('an adjusted, partly transparent image draws as bright on the canvas as in the SVG export (B106)', async ({ page }) => {
  await openFreshEditor(page);
  await uploadProject(page, { ...createProjectDocument(PLACED.map((placed) => placed.item)), background: '#000000ff' });

  const pngDownload = await captureDownload(page, () => clickToolbarPopoverItem(page, 'Export', 'PNG'));
  const png = await fs.readFile(await pngDownload.path());
  const svgDownload = await captureDownload(page, () => clickToolbarPopoverItem(page, 'Export', 'SVG'));
  const svg = await fs.readFile(await svgDownload.path(), 'utf8');

  const readings = await readBoth(page, svg, png);
  readings.forEach((reading, index) => {
    const { id } = PLACED[index].entry;
    const off = Math.max(...reading.svg.map((value, channel) => Math.abs(value - reading.canvas[channel])));
    expect.soft(off, `${id}: SVG ${reading.svg}, canvas ${reading.canvas}`).toBeLessThanOrEqual(2);
  });
  // The fault's case reads as the clamped colour, not only as the SVG does.
  expect(readings[0].canvas[0]).toBeGreaterThanOrEqual(126);
  expect(readings[0].canvas[0]).toBeLessThanOrEqual(130);
});
