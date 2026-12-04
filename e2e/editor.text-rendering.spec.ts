import fs from 'node:fs/promises';

import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import { createProjectDocument, createTextFixture } from './support/fixtures';
import { openFreshEditor, waitForBundledFonts } from './support/startup';
import { clickItem, wheelAt } from './support/canvas';
import { clickToolbarPopoverItem } from './support/panels';
import { captureDownload, uploadProject } from './support/files';
import { readState } from './support/harness';

/**
 * The canvas rasterises a text layer into a texture sized from the advance box of
 * its lines: advance widths across, the font's ascent and descent down. Glyph ink
 * is free to leave that box. An italic glyph leans past its advance width, a
 * script "j" swings left of its origin, a cedilla hangs below the descent. Each
 * layer here puts ink outside the box on one known side. The canvas has to show
 * all of it, and show it where the layer's alignment puts it: making room for the
 * ink must not move the text.
 *
 * Export > PNG is the canvas as Pixi drew it, so the checks read that.
 */

type Side = 'left' | 'right' | 'top' | 'bottom';

interface TextCase {
  id: string;
  /** The side on which this layer's ink leaves the advance box, or null for a control that stays inside. */
  leaves: Side | null;
  text: string;
  fontFamily: string;
  fontStyle: 'normal' | 'italic';
  fontSize: number;
  align: 'left' | 'center' | 'right';
  letterSpacing: number;
  /** Filled with GRADIENT from the left edge of the layer's box to its right edge, instead of plain white. */
  gradient: boolean;
}

const GRADIENT = { from: '#ff0000', to: '#0000ff' };

const textCase = (
  id: string,
  leaves: Side | null,
  text: string,
  fontFamily: string,
  overrides: Partial<TextCase> = {},
): TextCase => ({
  id,
  leaves,
  text,
  fontFamily,
  fontStyle: 'normal',
  fontSize: 100,
  align: 'left',
  letterSpacing: 0,
  gradient: false,
  ...overrides,
});

const ITALIC = { fontStyle: 'italic' } as const;

const CASES: TextCase[] = [
  // The oblique of this family leans far: the top right corner of the H reaches
  // past the advance width.
  textCase('italic H, left aligned', 'right', 'H', 'Super16Bit', ITALIC),
  textCase('italic H, centred', null, 'H', 'Super16Bit', { ...ITALIC, align: 'center' }),
  textCase('italic H, right aligned', 'right', 'H', 'Super16Bit', { ...ITALIC, align: 'right' }),
  textCase('italic word', 'right', 'HIlamburg', 'Super16Bit', { ...ITALIC, fontSize: 80 }),
  textCase('italic lines, right aligned', 'right', 'HH\nH', 'Super16Bit', {
    ...ITALIC,
    fontSize: 80,
    align: 'right',
  }),
  textCase('italic, letter spaced', 'right', 'HIH', 'Super16Bit', { ...ITALIC, letterSpacing: 12 }),
  // The tail of this j swings far to the left of the glyph origin.
  textCase('script j', 'left', 'j', 'Pinyon Script'),
  // Taller than the accented capitals the font's ascent is taken from.
  textCase('tall exclamation mark', 'top', '!', 'Kosmos'),
  // An all-caps face: the cedilla hangs below the descent of every other glyph.
  // The gradient is placed in the texture's own space, so it shows whether the
  // fill stays put when the texture gains room.
  textCase('cedilla, gradient fill', 'bottom', 'Ç', 'AKONY', { gradient: true }),
];

// Every layer gets a cell of its own, with enough room around the box that ink
// leaving it stays inside the cell.
const COLUMNS = 3;
const CELL = { width: 420, height: 300 };
const BOX = { dx: 130, dy: 70, width: 200, height: 150 };
const LINE_HEIGHT = 1.1;

const PLACED = CASES.map((entry, index) => {
  const cell = {
    x: (index % COLUMNS) * CELL.width,
    y: Math.floor(index / COLUMNS) * CELL.height,
  };
  return { ...entry, cell, box: { x: cell.x + BOX.dx, y: cell.y + BOX.dy } };
});

const CANVAS = {
  width: COLUMNS * CELL.width,
  height: Math.ceil(CASES.length / COLUMNS) * CELL.height,
};

function buildDocument() {
  return {
    ...createProjectDocument(
      PLACED.map((entry, index) =>
        createTextFixture({
          id: `text-case-${index}`,
          name: entry.id,
          text: entry.text,
          fontFamily: entry.fontFamily,
          fontStyle: entry.fontStyle,
          fontSize: entry.fontSize,
          align: entry.align,
          letterSpacing: entry.letterSpacing,
          lineHeight: LINE_HEIGHT,
          x: entry.box.x,
          y: entry.box.y,
          width: BOX.width,
          height: BOX.height,
          ...(entry.gradient
            ? { gradientEnabled: true, gradientAngle: 90, fill: GRADIENT.from, secondaryFill: GRADIENT.to }
            : {}),
        }),
      ),
    ),
    canvas: CANVAS,
  };
}

/**
 * The bundled fonts keep arriving after the editor appears, and a layer drawn
 * before its font is registered keeps its fallback look.
 */
async function waitForStartupAndFonts(
  page: Page,
  faces: Array<{ fontFamily: string; fontStyle: 'normal' | 'italic' }> = CASES,
) {
  await waitForBundledFonts(page);

  // The faces these layers need, by name: a font file that failed to load
  // should fail the test here rather than as a wrong-looking glyph.
  const wanted = [...new Map(faces.map((entry) => [`${entry.fontFamily}/${entry.fontStyle}`, entry])).values()].map(
    (entry) => ({ family: entry.fontFamily, style: entry.fontStyle }),
  );
  const missing = await page.evaluate(
    (faces) =>
      faces
        .filter(
          (wantedFace) =>
            ![...document.fonts].some(
              (face) =>
                face.family.replace(/^["']|["']$/g, '') === wantedFace.family &&
                face.style === wantedFace.style &&
                face.status === 'loaded',
            ),
        )
        .map((face) => `${face.family} ${face.style}`),
    wanted,
  );
  expect(missing, 'bundled font faces these layers use that are not loaded').toEqual([]);
}

/**
 * Texels per px the canvas rasterises text at: one per device pixel, and as many
 * more as the editor is zoomed in. The zoom that counts is the one the text was
 * last drawn for, which follows the viewport's once that has held still.
 */
async function textTexelsPerPx(page: Page): Promise<number> {
  const { rasterZoom } = (await readState(page)).viewport;
  return Math.max(1, rasterZoom) * (await page.evaluate(() => window.devicePixelRatio || 1));
}

interface CaseReport {
  id: string;
  /** Solid ink in the expected render. */
  inkPixels: number;
  /** How far the expected ink reaches past the advance box on the side the case names, in px. */
  reach: number | null;
  /** Solid expected ink where the canvas shows none, with where it is. */
  missing: number;
  missingAt: string;
  /** Solid canvas ink where none is expected. */
  displaced: number;
  /** Largest difference in a colour channel (0 to 255) between the canvas and the expected render, over opaque ink. */
  colourOffBy: number;
  /** Ink bounds [left, top, right, bottom] measured from the layer's top left corner. */
  canvasBounds: number[] | null;
  expectedBounds: number[] | null;
}

/**
 * Compare the exported canvas, layer by layer, with the same text drawn by a 2D
 * canvas that has room on every side.
 */
async function compareCanvasWithRoomyRender(page: Page): Promise<CaseReport[]> {
  const download = await captureDownload(page, async () => {
    await clickToolbarPopoverItem(page, 'Export', 'PNG');
  });
  const png = await fs.readFile(await download.path());
  const texelsPerPx = await textTexelsPerPx(page);

  return page.evaluate(
    async ({ pngBase64, placed, cell, boxOffset, boxWidth, lineHeightFactor, gradient, texelsPerPx }) => {
      const exportedContext = await window.__bbDecodeImage!(`data:image/png;base64,${pngBase64}`, { willReadFrequently: true });

      const segmenter = new Intl.Segmenter();
      const graphemes = (text: string) => [...segmenter.segment(text)].map((part) => part.segment);

      return placed.map((entry) => {
        const roomy = document.createElement('canvas');
        roomy.width = cell.width;
        roomy.height = cell.height;
        const context = roomy.getContext('2d', { willReadFrequently: true })!;
        context.font = `${entry.fontStyle === 'italic' ? 'italic ' : ''}${entry.fontSize}px ${JSON.stringify(entry.fontFamily)}`;
        if (entry.gradient) {
          const fill = context.createLinearGradient(boxOffset.x, 0, boxOffset.x + boxWidth, 0);
          fill.addColorStop(0, gradient.from);
          fill.addColorStop(1, gradient.to);
          context.fillStyle = fill;
        } else {
          context.fillStyle = '#ffffff';
        }

        // Where the canvas puts a line. Inside the texture the first baseline is
        // where Pixi draws it: the font's ascent and descent are the ink of these
        // glyphs, and a line box taller than that is split evenly above and below.
        const fontInk = context.measureText('|ÉqÅM');
        const ascent = fontInk.actualBoundingBoxAscent;
        const descent = fontInk.actualBoundingBoxDescent;
        const lineHeight = entry.fontSize * lineHeightFactor;
        const baselineInTexture = ascent + Math.max(0, (lineHeight - (ascent + descent)) / 2);
        // The texture is then moved, by whole texels, so that the font's capitals
        // are centred in the line box, which runs from the layer's top edge.
        const capHeight = context.measureText('H').actualBoundingBoxAscent;
        const textureTop =
          Math.round(((lineHeight + capHeight) / 2 - baselineInTexture) * texelsPerPx) / texelsPerPx;
        const firstBaseline = textureTop + baselineInTexture;
        const lines = entry.text.split('\n');
        const lineWidth = (line: string) => {
          const metrics = context.measureText(line);
          const spacing = (graphemes(line).length - 1) * entry.letterSpacing;
          // A line is as wide as its advance or its ink, whichever is wider.
          return Math.max(metrics.width, metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight) + spacing;
        };

        const advanceBox = {
          width: Math.max(...lines.map(lineWidth)),
          height: Math.max(lineHeight, ascent + descent) + (lines.length - 1) * lineHeight,
        };
        const reach = { left: 0, right: 0, top: 0, bottom: 0 };

        lines.forEach((line, lineIndex) => {
          const width = lineWidth(line);
          const alignOffset =
            entry.align === 'right' ? boxWidth - width : entry.align === 'center' ? (boxWidth - width) / 2 : 0;
          const penX = boxOffset.x + alignOffset;
          const baseline = boxOffset.y + lineIndex * lineHeight + firstBaseline;

          // With letter spacing the canvas draws one glyph at a time, each
          // advanced by what it adds to the width of the rest of the line.
          const parts = entry.letterSpacing === 0 ? [line] : graphemes(line);
          let position = penX;
          let remainingWidth = context.measureText(line).width;
          parts.forEach((part, partIndex) => {
            context.fillText(part, position, baseline);
            const ink = context.measureText(part);
            const fromLineStart = position - penX;
            reach.left = Math.max(reach.left, ink.actualBoundingBoxLeft - fromLineStart);
            reach.right = Math.max(reach.right, fromLineStart + ink.actualBoundingBoxRight - width);
            reach.top = Math.max(reach.top, ink.actualBoundingBoxAscent - (lineIndex * lineHeight + baselineInTexture));
            reach.bottom = Math.max(
              reach.bottom,
              lineIndex * lineHeight + baselineInTexture + ink.actualBoundingBoxDescent - advanceBox.height,
            );
            const widthAfter = context.measureText(parts.slice(partIndex + 1).join('')).width;
            position += remainingWidth - widthAfter + entry.letterSpacing;
            remainingWidth = widthAfter;
          });
        });

        const canvasPixels = exportedContext.getImageData(entry.cell.x, entry.cell.y, cell.width, cell.height).data;
        const expectedPixels = context.getImageData(0, 0, cell.width, cell.height).data;

        const noBounds = () => ({ left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity, count: 0 });
        const include = (bounds: ReturnType<typeof noBounds>, x: number, y: number) => {
          bounds.count += 1;
          bounds.left = Math.min(bounds.left, x);
          bounds.top = Math.min(bounds.top, y);
          bounds.right = Math.max(bounds.right, x + 1);
          bounds.bottom = Math.max(bounds.bottom, y + 1);
        };
        // Measured from the layer's top left corner.
        const list = (bounds: ReturnType<typeof noBounds>) =>
          bounds.count === 0
            ? null
            : [bounds.left - boxOffset.x, bounds.top - boxOffset.y, bounds.right - boxOffset.x, bounds.bottom - boxOffset.y];

        const canvasInk = noBounds();
        const expectedInk = noBounds();
        const missing = noBounds();
        const displaced = noBounds();
        let colourOffBy = 0;
        // "Solid" and "none" leave a wide gap, so anti-aliased edge pixels never
        // count as a difference.
        const SOLID = 192;
        const NONE = 64;
        for (let y = 0; y < cell.height; y += 1) {
          for (let x = 0; x < cell.width; x += 1) {
            const alphaAt = (y * cell.width + x) * 4 + 3;
            const onCanvas = canvasPixels[alphaAt];
            const expected = expectedPixels[alphaAt];
            if (onCanvas > 127) include(canvasInk, x, y);
            if (expected > 127) include(expectedInk, x, y);
            if (expected >= SOLID && onCanvas <= NONE) include(missing, x, y);
            if (onCanvas >= SOLID && expected <= NONE) include(displaced, x, y);
            if (onCanvas === 255 && expected === 255) {
              for (let channel = 1; channel <= 3; channel += 1) {
                colourOffBy = Math.max(
                  colourOffBy,
                  Math.abs(canvasPixels[alphaAt - channel] - expectedPixels[alphaAt - channel]),
                );
              }
            }
          }
        }

        return {
          id: entry.id,
          inkPixels: expectedInk.count,
          reach: entry.leaves ? Number(reach[entry.leaves].toFixed(2)) : null,
          missing: missing.count,
          missingAt: JSON.stringify(list(missing)),
          displaced: displaced.count,
          colourOffBy,
          canvasBounds: list(canvasInk),
          expectedBounds: list(expectedInk),
        };
      });
    },
    {
      pngBase64: png.toString('base64'),
      placed: PLACED,
      cell: CELL,
      boxOffset: { x: BOX.dx, y: BOX.dy },
      boxWidth: BOX.width,
      lineHeightFactor: LINE_HEIGHT,
      gradient: GRADIENT,
      texelsPerPx,
    },
  );
}

/**
 * Soft assertions throughout, so that one run names every layer that is cut or
 * moved. `pixelForPixel` also compares the ink itself, which only holds while the
 * export shows the text texture one to one.
 */
function expectWholeAndInPlace(reports: CaseReport[], { pixelForPixel }: { pixelForPixel: boolean }) {
  for (const report of reports) {
    const entry = CASES.find((candidate) => candidate.id === report.id)!;
    const bounds =
      `canvas ink ${JSON.stringify(report.canvasBounds)}, expected ${JSON.stringify(report.expectedBounds)} ` +
      `(left, top, right, bottom from the layer's corner)`;

    // The case is only worth anything while its font really does what the case says.
    expect.soft(report.inkPixels, `${report.id}: the expected render has ink`).toBeGreaterThan(100);
    if (entry.leaves) {
      expect
        .soft(report.reach, `${report.id}: ink leaves the advance box on the ${entry.leaves}`)
        .toBeGreaterThan(2);
    }

    if (pixelForPixel) {
      expect
        .soft(report.missing, `${report.id}: ink missing from the canvas at ${report.missingAt}; ${bounds}`)
        .toBe(0);
      expect.soft(report.displaced, `${report.id}: canvas ink where none is expected; ${bounds}`).toBe(0);
    }

    const furthestEdge =
      report.canvasBounds && report.expectedBounds
        ? Math.max(...report.canvasBounds.map((edge, index) => Math.abs(edge - report.expectedBounds![index])))
        : Infinity;
    expect.soft(furthestEdge, `${report.id}: an ink edge is off by more than a pixel; ${bounds}`).toBeLessThanOrEqual(1);

    // A gradient that moved with the texture instead of staying under the text is off by far more.
    expect.soft(report.colourOffBy, `${report.id}: the fill colour is off`).toBeLessThanOrEqual(8);
  }
}

/**
 * A drop shadow is drawn into the same texture as the text. The texture grows by
 * the length of the shadow's offset, to the right and downwards, whatever the
 * shadow's direction and blur, so a shadow thrown up or left, or a blurred one,
 * falls outside it. Each layer here is an upright "H", whose own ink stays inside
 * the box, with a shadow that leaves it on the sides named.
 */
interface ShadowCase {
  id: string;
  leaves: Side[];
  blur: number;
  offsetX: number;
  offsetY: number;
}

const SHADOW_CASES: ShadowCase[] = [
  { id: 'shadow down and right', leaves: ['right'], blur: 16, offsetX: 10, offsetY: 10 },
  { id: 'shadow up and left', leaves: ['left', 'top'], blur: 12, offsetX: -16, offsetY: -24 },
  { id: 'blurred shadow, no offset', leaves: ['left', 'right'], blur: 12, offsetX: 0, offsetY: 0 },
];
const SHADOW_TEXT = { text: 'H', fontFamily: 'Barlow', fontSize: 100, color: '#ff0000' };
const SHADOW_PLACED = SHADOW_CASES.map((entry, index) => ({
  ...entry,
  cell: { x: index * CELL.width, y: 0 },
}));
const SHADOW_CANVAS = { width: SHADOW_CASES.length * CELL.width, height: CELL.height };

function buildShadowDocument() {
  return {
    ...createProjectDocument(
      SHADOW_PLACED.map((entry, index) =>
        createTextFixture({
          id: `shadow-case-${index}`,
          name: entry.id,
          text: SHADOW_TEXT.text,
          fontFamily: SHADOW_TEXT.fontFamily,
          fontSize: SHADOW_TEXT.fontSize,
          lineHeight: LINE_HEIGHT,
          x: entry.cell.x + BOX.dx,
          y: entry.cell.y + BOX.dy,
          width: BOX.width,
          height: BOX.height,
          shadow: {
            color: SHADOW_TEXT.color,
            blur: entry.blur,
            offsetX: entry.offsetX,
            offsetY: entry.offsetY,
            opacity: 1,
          },
        }),
      ),
    ),
    canvas: SHADOW_CANVAS,
  };
}

interface ShadowReport {
  id: string;
  /** How far the expected shadow reaches past the texture the canvas sizes for it, per side, in px. */
  reach: Record<Side, number>;
  /** Clearly visible in the expected render, absent from the canvas. */
  missing: number;
  missingAt: string;
  /** Clearly visible on the canvas, absent from the expected render. */
  displaced: number;
  /** Anything at all in the expected render, down to its faint outer edge, where the canvas has nothing. */
  cutOff: number;
  /** Bounds [left, top, right, bottom] of everything visible, measured from the layer's top left corner. */
  canvasBounds: number[] | null;
  expectedBounds: number[] | null;
}

/**
 * Compare the exported canvas with the same text and shadow drawn by a 2D canvas
 * that has room on every side.
 */
async function compareShadowsWithRoomyRender(page: Page): Promise<ShadowReport[]> {
  const download = await captureDownload(page, async () => {
    await clickToolbarPopoverItem(page, 'Export', 'PNG');
  });
  const png = await fs.readFile(await download.path());
  const texelsPerPx = await textTexelsPerPx(page);

  return page.evaluate(
    async ({ pngBase64, placed, cell, boxOffset, text, lineHeightFactor, texelsPerPx }) => {
      const exportedContext = await window.__bbDecodeImage!(`data:image/png;base64,${pngBase64}`, { willReadFrequently: true });

      return placed.map((entry) => {
        const roomy = document.createElement('canvas');
        roomy.width = cell.width;
        roomy.height = cell.height;
        const context = roomy.getContext('2d', { willReadFrequently: true })!;
        context.font = `${text.fontSize}px ${JSON.stringify(text.fontFamily)}`;

        // Where the canvas puts the line, as in the comparison above: Pixi's
        // baseline inside the texture, and the texture moved by whole texels so
        // that the capitals are centred in the line box.
        const fontInk = context.measureText('|ÉqÅM');
        const ascent = fontInk.actualBoundingBoxAscent;
        const descent = fontInk.actualBoundingBoxDescent;
        const lineHeight = text.fontSize * lineHeightFactor;
        const baselineInTexture = ascent + Math.max(0, (lineHeight - (ascent + descent)) / 2);
        const capHeight = context.measureText('H').actualBoundingBoxAscent;
        const textureTop =
          Math.round(((lineHeight + capHeight) / 2 - baselineInTexture) * texelsPerPx) / texelsPerPx;
        const baseline = boxOffset.y + textureTop + baselineInTexture;

        // The shadow alone first, then the text over it: the canvas draws the
        // text far above the texture for the first pass, so that only its
        // shadow lands inside.
        const lift = cell.height * 4;
        context.fillStyle = '#000000';
        context.shadowColor = text.color;
        context.shadowBlur = entry.blur;
        context.shadowOffsetX = entry.offsetX;
        context.shadowOffsetY = entry.offsetY + lift;
        context.fillText(text.text, boxOffset.x, baseline - lift);
        context.shadowColor = 'rgba(0,0,0,0)';
        context.fillStyle = '#ffffff';
        context.fillText(text.text, boxOffset.x, baseline);

        // The texture the canvas sizes for this text: its advance box, grown by
        // the length of the shadow's offset.
        const metrics = context.measureText(text.text);
        const distance = Math.hypot(entry.offsetX, entry.offsetY);
        const texture = {
          width: Math.ceil(
            Math.max(metrics.width, metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight) + distance,
          ),
          height: Math.ceil(Math.max(lineHeight, ascent + descent) + distance),
        };

        const canvasPixels = exportedContext.getImageData(entry.cell.x, entry.cell.y, cell.width, cell.height).data;
        const expectedPixels = context.getImageData(0, 0, cell.width, cell.height).data;

        const noBounds = () => ({ left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity, count: 0 });
        const include = (bounds: ReturnType<typeof noBounds>, x: number, y: number) => {
          bounds.count += 1;
          bounds.left = Math.min(bounds.left, x);
          bounds.top = Math.min(bounds.top, y);
          bounds.right = Math.max(bounds.right, x + 1);
          bounds.bottom = Math.max(bounds.bottom, y + 1);
        };
        const list = (bounds: ReturnType<typeof noBounds>) =>
          bounds.count === 0
            ? null
            : [bounds.left - boxOffset.x, bounds.top - boxOffset.y, bounds.right - boxOffset.x, bounds.bottom - boxOffset.y];

        const canvasShown = noBounds();
        const expectedShown = noBounds();
        const expectedAny = noBounds();
        const missing = noBounds();
        const displaced = noBounds();
        let cutOff = 0;
        // The two renders blur with different code, which differs by a level or
        // two of alpha: "visible" and "absent" leave a gap wider than that.
        const VISIBLE = 32;
        const ABSENT = 8;
        const SHOWN = 16;
        const FAINT = 4;
        for (let y = 0; y < cell.height; y += 1) {
          for (let x = 0; x < cell.width; x += 1) {
            const alphaAt = (y * cell.width + x) * 4 + 3;
            const onCanvas = canvasPixels[alphaAt];
            const expected = expectedPixels[alphaAt];
            if (onCanvas >= SHOWN) include(canvasShown, x, y);
            if (expected >= SHOWN) include(expectedShown, x, y);
            if (expected > 0) include(expectedAny, x, y);
            if (expected >= VISIBLE && onCanvas <= ABSENT) include(missing, x, y);
            if (onCanvas >= VISIBLE && expected <= ABSENT) include(displaced, x, y);
            if (expected >= FAINT && onCanvas === 0) cutOff += 1;
          }
        }

        const any = list(expectedAny) ?? [0, 0, 0, 0];
        return {
          id: entry.id,
          // The bounds are measured from the layer's corner; the texture starts
          // `textureTop` below it.
          reach: {
            left: -any[0],
            top: textureTop - any[1],
            right: any[2] - texture.width,
            bottom: any[3] - textureTop - texture.height,
          },
          missing: missing.count,
          missingAt: JSON.stringify(list(missing)),
          displaced: displaced.count,
          cutOff,
          canvasBounds: list(canvasShown),
          expectedBounds: list(expectedShown),
        };
      });
    },
    {
      pngBase64: png.toString('base64'),
      placed: SHADOW_PLACED,
      cell: CELL,
      boxOffset: { x: BOX.dx, y: BOX.dy },
      text: SHADOW_TEXT,
      lineHeightFactor: LINE_HEIGHT,
      texelsPerPx,
    },
  );
}

/**
 * A line of text has a line box of its font size times its line height, and its
 * capitals belong in the middle of it, whatever the font. Pixi places a line by
 * the ink of the font's accented capitals instead, which says little about where
 * the plain ones are: these fonts ended up between a quarter of the font size
 * too low (Modernia, whose capitals then hung out of the bottom of the box) and
 * a quarter too high (Kosmos).
 *
 * Each layer is one "H" in a box exactly one line tall.
 */
const CENTRED_FAMILIES = ['Modernia', 'Michroma', 'Barlow', 'Morena', 'Kosmos'];
const CENTRED_TEXT = { text: 'H', fontSize: 100, lineHeight: LINE_HEIGHT };
const CENTRED_LINE_BOX = 110;
const CENTRED_PLACED = CENTRED_FAMILIES.map((fontFamily, index) => ({
  fontFamily,
  cell: { x: index * CELL.width, y: 0 },
}));
const CENTRED_CANVAS = { width: CENTRED_FAMILIES.length * CELL.width, height: CELL.height };

function buildCentredDocument() {
  return {
    ...createProjectDocument(
      CENTRED_PLACED.map((entry, index) =>
        createTextFixture({
          id: `centred-${index}`,
          name: entry.fontFamily,
          text: CENTRED_TEXT.text,
          fontFamily: entry.fontFamily,
          fontSize: CENTRED_TEXT.fontSize,
          lineHeight: CENTRED_TEXT.lineHeight,
          x: entry.cell.x + BOX.dx,
          y: entry.cell.y + BOX.dy,
          width: BOX.width,
          height: CENTRED_LINE_BOX,
        }),
      ),
    ),
    canvas: CENTRED_CANVAS,
  };
}

interface CentredReport {
  fontFamily: string;
  inkPixels: number;
  /** Empty rows between the top of the box and the ink, and between the ink and the bottom of the box. */
  above: number;
  below: number;
}

/** Where the ink of each layer of the exported canvas sits between the top and the bottom of its box. */
async function measureRoomAroundInk(page: Page): Promise<CentredReport[]> {
  const download = await captureDownload(page, async () => {
    await clickToolbarPopoverItem(page, 'Export', 'PNG');
  });
  const png = await fs.readFile(await download.path());

  return page.evaluate(
    async ({ pngBase64, placed, cell, boxTop, boxHeight }) => {
      const context = await window.__bbDecodeImage!(`data:image/png;base64,${pngBase64}`, { willReadFrequently: true });

      return placed.map((entry) => {
        const pixels = context.getImageData(entry.cell.x, entry.cell.y, cell.width, cell.height).data;
        let inkPixels = 0;
        let top = Infinity;
        let bottom = -Infinity;
        for (let y = 0; y < cell.height; y += 1) {
          for (let x = 0; x < cell.width; x += 1) {
            if (pixels[(y * cell.width + x) * 4 + 3] > 127) {
              inkPixels += 1;
              top = Math.min(top, y);
              bottom = Math.max(bottom, y + 1);
            }
          }
        }
        return {
          fontFamily: entry.fontFamily,
          inkPixels,
          above: top - boxTop,
          below: boxTop + boxHeight - bottom,
        };
      });
    },
    {
      pngBase64: png.toString('base64'),
      placed: CENTRED_PLACED,
      cell: CELL,
      boxTop: BOX.dy,
      boxHeight: CENTRED_LINE_BOX,
    },
  );
}

test.describe('text rendering on the canvas', () => {
  test('geometry: centres the capitals of a line in its line box, whatever the font', async ({ page }) => {
    await openFreshEditor(page);
    await waitForStartupAndFonts(
      page,
      CENTRED_FAMILIES.map((fontFamily) => ({ fontFamily, fontStyle: 'normal' })),
    );
    await uploadProject(page, buildCentredDocument(), 'text-centred.json');

    for (const report of await measureRoomAroundInk(page)) {
      const room = `${report.above}px above the ink, ${report.below}px below, in a box ${CENTRED_LINE_BOX}px tall`;

      // The layer drew its "H": even the hairlines of Morena, the thinnest of
      // these faces, are some 700 pixels at 100px, and capitals are more than
      // half the font size tall.
      expect.soft(report.inkPixels, `${report.fontFamily}: the canvas has ink`).toBeGreaterThan(300);
      expect
        .soft(CENTRED_LINE_BOX - report.above - report.below, `${report.fontFamily}: height of the ink; ${room}`)
        .toBeGreaterThan(CENTRED_TEXT.fontSize / 2);
      // Capitals shorter than the line box stay inside it.
      expect.soft(report.above, `${report.fontFamily}: the ink starts below the top of the box; ${room}`).toBeGreaterThan(0);
      expect.soft(report.below, `${report.fontFamily}: the ink ends above the bottom of the box; ${room}`).toBeGreaterThan(0);
      // As much room above as below. The text is placed on whole pixels and its
      // edges are anti-aliased, which is worth a pixel at each end.
      expect
        .soft(Math.abs(report.above - report.below), `${report.fontFamily}: off centre; ${room}`)
        .toBeLessThanOrEqual(2);
    }
  });

  test('geometry: shows the whole drop shadow where it falls outside the text', async ({ page }) => {
    await openFreshEditor(page);
    await waitForStartupAndFonts(page);
    await uploadProject(page, buildShadowDocument(), 'text-shadow.json');

    // The canvas fits the window below 100%, where text is rasterised at its own size.
    expect((await readState(page)).viewport.zoom).toBeLessThanOrEqual(1);

    for (const report of await compareShadowsWithRoomyRender(page)) {
      const entry = SHADOW_CASES.find((candidate) => candidate.id === report.id)!;
      const bounds =
        `canvas shows ${JSON.stringify(report.canvasBounds)}, expected ${JSON.stringify(report.expectedBounds)} ` +
        `(left, top, right, bottom from the layer's corner)`;

      // The case is only worth anything while its shadow really leaves the texture.
      for (const side of entry.leaves) {
        expect.soft(report.reach[side], `${report.id}: the shadow leaves the texture on the ${side}`).toBeGreaterThan(2);
      }

      expect
        .soft(report.missing, `${report.id}: shadow missing from the canvas at ${report.missingAt}; ${bounds}`)
        .toBe(0);
      expect.soft(report.cutOff, `${report.id}: the faint edge of the shadow is cut off; ${bounds}`).toBe(0);
      expect.soft(report.displaced, `${report.id}: canvas shows shadow or ink where none is expected; ${bounds}`).toBe(0);

      const furthestEdge =
        report.canvasBounds && report.expectedBounds
          ? Math.max(...report.canvasBounds.map((edge, index) => Math.abs(edge - report.expectedBounds![index])))
          : Infinity;
      expect.soft(furthestEdge, `${report.id}: an edge is off by more than a pixel; ${bounds}`).toBeLessThanOrEqual(1);
    }
  });

  test('geometry: shows the whole glyph where its ink leaves the advance box', async ({ page }) => {
    await openFreshEditor(page);
    await waitForStartupAndFonts(page);
    await uploadProject(page, buildDocument(), 'text-ink.json');

    // The canvas fits the window below 100%, where text is rasterised at its own size.
    expect((await readState(page)).viewport.zoom).toBeLessThanOrEqual(1);

    expectWholeAndInPlace(await compareCanvasWithRoomyRender(page), { pixelForPixel: true });
  });

  test('geometry: keeps the whole glyph in place when zoomed in', async ({ page }) => {
    await openFreshEditor(page);
    await waitForStartupAndFonts(page);
    await uploadProject(page, buildDocument(), 'text-ink.json');

    // Past 100% the text is rasterised at the zoom level: a new texture at a
    // fractional scale.
    expect((await readState(page)).viewport.rasterZoom).toBeLessThanOrEqual(1);
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const { zoom } = (await readState(page)).viewport;
      if (zoom >= 1.5) break;
      await wheelAt(page, { x: CANVAS.width / 2, y: CANVAS.height / 2 }, -240);
      await expect.poll(async () => (await readState(page)).viewport.zoom).toBeGreaterThan(zoom);
    }
    const { zoom } = (await readState(page)).viewport;
    expect(zoom).toBeGreaterThanOrEqual(1.5);
    // The text is drawn for the new zoom once the zoom has held still for a
    // moment. Until then the export would show the texture of the old zoom.
    await expect
      .poll(async () => (await readState(page)).viewport.rasterZoom, {
        message: 'waiting for text to be rasterised for the zoom',
      })
      .toBe(zoom);

    // The export scales that texture back down, which moves anti-aliased edges
    // and hairlines by a fraction of a pixel: compare where the ink ends, not
    // every pixel of it.
    expectWholeAndInPlace(await compareCanvasWithRoomyRender(page), { pixelForPixel: false });
  });

  test('paint: a see-through gradient fades the text along its line, and follows an edit', async ({ page }) => {
    // Opaque red at the left edge of the box, blue at 20% opacity at the right.
    const box = { x: 100, y: 100, width: 800, height: 140 };
    await openFreshEditor(page);
    await waitForBundledFonts(page);
    await uploadProject(
      page,
      createProjectDocument([
        createTextFixture({
          id: 'fade',
          ...box,
          text: 'HHHHHHHHHH',
          fontSize: 100,
          fill: '#ff0000ff',
          secondaryFill: '#0000ff33',
          gradientEnabled: true,
          gradientAngle: 90,
        }),
      ]),
      'see-through-gradient.json',
    );
    /** The most opaque pixel of Export > PNG at each end of the line: the box's first and last 80 px across. */
    const alphaAtEnds = async () => {
      const download = await captureDownload(page, () => clickToolbarPopoverItem(page, 'Export', 'PNG'));
      const pngBase64 = (await fs.readFile(await download.path())).toString('base64');
      return page.evaluate(
        async ({ pngBase64, box }) => {
          const context = await window.__bbDecodeImage!(`data:image/png;base64,${pngBase64}`, { willReadFrequently: true });
          const most = (x: number) => {
            const data = context.getImageData(x, box.y, 80, box.height).data;
            let alpha = 0;
            for (let i = 3; i < data.length; i += 4) alpha = Math.max(alpha, data[i]);
            return alpha;
          };
          return { start: most(box.x), end: most(box.x + box.width - 160) };
        },
        { pngBase64, box },
      );
    };

    const before = await alphaAtEnds();
    expect(before.start, 'opaque at the start of the line').toBeGreaterThanOrEqual(240);
    // About 25% opaque where the last letters stand (85 to 95% along the line).
    expect(before.end, 'faded towards the end of the line').toBeGreaterThan(40);
    expect(before.end, 'faded towards the end of the line').toBeLessThan(110);

    await clickItem(page, 'fade');
    await page.getByLabel('Text content').fill('HH');
    const after = await alphaAtEnds();
    expect(after.start, 'still opaque at the start').toBeGreaterThanOrEqual(240);
    expect(after.end, 'the letters at the end are gone').toBe(0);
  });
});
