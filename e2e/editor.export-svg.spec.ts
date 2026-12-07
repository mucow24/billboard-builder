import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';
import { expect, test } from './support/test';
import opentype from 'opentype.js';

import { clickItem } from './support/canvas';
import { createProjectDocument, createTextFixture } from './support/fixtures';
import { openFreshEditor, waitForBundledFonts } from './support/startup';
import { addGenerator, clickToolbarPopoverItem, openPropertiesTab } from './support/panels';
import { captureDownload, readDownloadedSvg, uploadFont, uploadProject } from './support/files';

/**
 * Vertical bounds of each top-level `<g transform="translate(x y)">…<path>` (one
 * per text layer) in the exported SVG, in absolute canvas coords. Used to assert
 * baseline placement, which only a real browser's `measureText` can exercise.
 */
function parseTextGroupBounds(svg: string): Array<{ top: number; bottom: number }> {
  const groupRe = /<g transform="translate\(([-\d.]+) ([-\d.]+)\)"[^>]*>.*?<path d="([^"]+)"/gs;
  const out: Array<{ top: number; bottom: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = groupRe.exec(svg)) !== null) {
    const ty = Number.parseFloat(match[2]);
    const toks = match[3].match(/[MLCQZ]|-?\d+\.?\d*/g) ?? [];
    let minY = Infinity;
    let maxY = -Infinity;
    let cmd = '';
    let i = 0;
    const readPoint = () => {
      i++; // skip x
      const y = Number.parseFloat(toks[i++]);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    };
    while (i < toks.length) {
      const t = toks[i];
      if (/[MLCQZ]/.test(t)) { cmd = t; i++; continue; }
      if (cmd === 'M' || cmd === 'L') readPoint();
      else if (cmd === 'C') { readPoint(); readPoint(); readPoint(); }
      else if (cmd === 'Q') { readPoint(); readPoint(); }
      else i++;
    }
    out.push({ top: minY + ty, bottom: maxY + ty });
  }
  return out;
}

/**
 * A path's coordinates with its top-left corner moved to the origin: the glyph's
 * shape, independent of where the exporter placed it.
 */
function pathShape(d: string): { commands: string; coords: number[] } {
  const tokens = d.match(/[MLCQZ]|-?\d+\.?\d*/g) ?? [];
  const commands = tokens.filter((token) => /[MLCQZ]/.test(token)).join('');
  const coords = tokens
    .filter((token) => !/[MLCQZ]/.test(token))
    .map((token) => Number.parseFloat(token));
  // Every command opentype emits takes x,y pairs, so even indices are x.
  const minX = Math.min(...coords.filter((_, index) => index % 2 === 0));
  const minY = Math.min(...coords.filter((_, index) => index % 2 === 1));
  return {
    commands,
    coords: coords.map((value, index) => value - (index % 2 === 0 ? minX : minY)),
  };
}

/**
 * The contours of path data `d`, each without the segment that closes it: a `Z`,
 * and a line back to the contour's first point. HarfBuzz, which outlines the
 * export, closes a CFF contour with both; opentype.js, which reads the reference
 * glyph here, with neither. Either way the contour is the same closed shape.
 */
function openContours(d: string): string[] {
  return (d.match(/M[^M]*/g) ?? []).map((contour) => {
    const commands = (contour.match(/[MLCQ][^MLCQZ]*/g) ?? []).map((command) => command.trim());
    const start = commands[0].slice(1);
    const last = commands[commands.length - 1];
    const closing =
      commands.length > 1 && last.startsWith('L') && pointsMatch(last.slice(1), start);
    return (closing ? commands.slice(0, -1) : commands).join('');
  });
}

function pointsMatch(left: string, right: string): boolean {
  const a = left.match(/-?\d+\.?\d*/g) ?? [];
  const b = right.match(/-?\d+\.?\d*/g) ?? [];
  return a.length === b.length && a.every((value, index) => Math.abs(Number(value) - Number(b[index])) < 0.05);
}

function sameShape(left: string, right: string): boolean {
  const a = pathShape(left);
  const b = pathShape(right);
  return (
    a.commands === b.commands &&
    a.coords.length === b.coords.length &&
    // Both sides round to 2 decimals after different translations.
    a.coords.every((value, index) => Math.abs(value - b.coords[index]) < 0.05)
  );
}

/**
 * Whether path data `left` and `right` draw the same closed shape, contour by
 * contour, whichever way each closes its contours (see `openContours`).
 */
function sameOutline(left: string, right: string): boolean {
  return sameShape(openContours(left).join(''), openContours(right).join(''));
}

/** The outline of `ch` in a bundled font file: what a text layer set in that file must export as. */
function bundledGlyphOutline(fontFile: string, ch: string, fontSize: number): string {
  const bytes = readFileSync(path.join(process.cwd(), 'src/assets/fonts', fontFile));
  const font = opentype.parse(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
  return font.charToGlyph(ch).getPath(0, 0, fontSize).toPathData(2);
}

interface ShapeComparison {
  /** Ink pixels of the canvas picture and of the exported one inside the box. */
  canvasInk: number;
  exportedInk: number;
  /** Ink pixels of either picture with no ink of the other within `reach` pixels. */
  stray: number;
}

/**
 * How far the shapes of an exported SVG are from what the canvas shows
 * (`pngBase64`, from Export > PNG), inside each box (canvas coordinates). Both are
 * drawn at the PNG's size. Ink that the other picture has nowhere near it is
 * `stray`: nothing for the same glyphs in the same place, however differently
 * their edges are smoothed, and a visible lump for a glyph that is missing, extra
 * or another shape.
 */
async function compareShapesWithCanvas(
  page: Page,
  svg: string,
  pngBase64: string,
  canvasWidth: number,
  boxes: Array<{ x: number; y: number; width: number; height: number }>,
  reach = 2,
): Promise<ShapeComparison[]> {
  return page.evaluate(
    async ({ svg, pngBase64, canvasWidth, boxes, reach }) => {
      const load = async (src: string) => {
        const image = await window.__bbLoadImage!(src);
        return image;
      };
      const canvasImage = await load(`data:image/png;base64,${pngBase64}`);
      const exportedImage = await load(`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`);
      const width = canvasImage.naturalWidth;
      const height = canvasImage.naturalHeight;
      const inkOf = (image: HTMLImageElement) => {
        const surface = document.createElement('canvas');
        surface.width = width;
        surface.height = height;
        const context = surface.getContext('2d', { willReadFrequently: true })!;
        context.drawImage(image, 0, 0, width, height);
        const { data } = context.getImageData(0, 0, width, height);
        const ink = new Uint8Array(width * height);
        for (let i = 0; i < ink.length; i += 1) ink[i] = data[i * 4 + 3] > 127 ? 1 : 0;
        return ink;
      };
      const canvasInk = inkOf(canvasImage);
      const exportedInk = inkOf(exportedImage);
      const scale = width / canvasWidth;

      return boxes.map((box) => {
        const x0 = Math.max(0, Math.round(box.x * scale));
        const x1 = Math.min(width, Math.round((box.x + box.width) * scale));
        const y0 = Math.max(0, Math.round(box.y * scale));
        const y1 = Math.min(height, Math.round((box.y + box.height) * scale));
        const near = (ink: Uint8Array, x: number, y: number) => {
          for (let dy = -reach; dy <= reach; dy += 1) {
            const row = y + dy;
            if (row < 0 || row >= height) continue;
            for (let dx = -reach; dx <= reach; dx += 1) {
              const column = x + dx;
              if (column >= 0 && column < width && ink[row * width + column]) return true;
            }
          }
          return false;
        };
        const result = { canvasInk: 0, exportedInk: 0, stray: 0 };
        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const onCanvas = canvasInk[y * width + x] === 1;
            const onExport = exportedInk[y * width + x] === 1;
            if (onCanvas) result.canvasInk += 1;
            if (onExport) result.exportedInk += 1;
            if (onCanvas && !near(exportedInk, x, y)) result.stray += 1;
            if (onExport && !near(canvasInk, x, y)) result.stray += 1;
          }
        }
        return result;
      });
    },
    { svg, pngBase64, canvasWidth, boxes, reach },
  );
}

/** A CFF real number (DICT operand 30), written out in nibbles. */
function cffReal(text: string): number[] {
  const nibbles = [...text.replace('E-', 'm')].map((ch) => '0123456789.Em?-'.indexOf(ch));
  nibbles.push(0xf);
  if (nibbles.length % 2 === 1) nibbles.push(0xf);
  const bytes = [30];
  for (let at = 0; at < nibbles.length; at += 2) bytes.push((nibbles[at] << 4) | nibbles[at + 1]);
  return bytes;
}

/**
 * dredd.otf with a font matrix that leans it: `[4.883e-4 0 2e-4 4.883e-4 0 0]`
 * in place of its plain `[1/2048 0 0 1/2048 0 0]`, the same 18 bytes long. Its
 * outlines stay upright; only the matrix leans them, by 2e-4 / 4.883e-4 (about
 * 0.41), as some obliques are built.
 */
function leaningDredd(): Uint8Array {
  const bytes = Uint8Array.from(readFileSync(path.join(process.cwd(), 'src/assets/fonts/dredd.otf')));
  const plain = [...cffReal('.000488281'), 139, 139, ...cffReal('.000488281'), 139, 139, 12, 7];
  const at = bytes.findIndex((_, index) => plain.every((byte, offset) => bytes[index + offset] === byte));
  expect(at, 'the plain font matrix of dredd.otf').toBeGreaterThan(0);
  const a = cffReal('4.883E-4');
  // 2e-4, with as many zeros after its point as fill the 18 bytes.
  const leaning = ['2E-4', '2.0E-4', '2.00E-4', '2.000E-4']
    .map((skew) => [...a, 139, ...cffReal(skew), ...a, 139, 139, 12, 7])
    .find((candidate) => candidate.length === plain.length);
  expect(leaning, 'a leaning matrix as long as the plain one').toBeDefined();
  bytes.set(leaning!, at);
  return bytes;
}

/**
 * How far the ink of `pngBase64` inside each box leans: how far right the middle
 * of its top quarter is from the middle of its bottom quarter, per pixel of
 * height between them. 0 for upright text.
 */
async function inkLean(
  page: Page,
  pngBase64: string,
  canvasWidth: number,
  boxes: Array<{ x: number; y: number; width: number; height: number }>,
): Promise<number[]> {
  return page.evaluate(
    async ({ pngBase64, canvasWidth, boxes }) => {
      const image = await window.__bbLoadImage!(`data:image/png;base64,${pngBase64}`);
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      const surface = document.createElement('canvas');
      surface.width = width;
      surface.height = height;
      const context = surface.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, width, height);
      const scale = width / canvasWidth;
      return boxes.map((box) => {
        const x0 = Math.round(box.x * scale);
        const x1 = Math.round((box.x + box.width) * scale);
        const rows: Array<{ y: number; x: number }> = [];
        for (let y = Math.round(box.y * scale); y < Math.round((box.y + box.height) * scale); y += 1) {
          let sum = 0;
          let count = 0;
          for (let x = x0; x < x1; x += 1) {
            if (data[(y * width + x) * 4 + 3] > 127) {
              sum += x;
              count += 1;
            }
          }
          if (count > 0) rows.push({ y, x: sum / count });
        }
        const quarter = Math.floor(rows.length / 4);
        const mean = (part: typeof rows, key: 'x' | 'y') => part.reduce((total, row) => total + row[key], 0) / part.length;
        const top = rows.slice(0, quarter);
        const bottom = rows.slice(rows.length - quarter);
        return (mean(top, 'x') - mean(bottom, 'x')) / (mean(bottom, 'y') - mean(top, 'y'));
      });
    },
    { pngBase64, canvasWidth, boxes },
  );
}

// Real-browser validation of the parts unit tests can't exercise: a generator
// rasterized through a real 2D canvas, the download, and the SVG actually parsing
// and rendering. Glyph-shape/text fidelity is covered by the node + unit tests.
test.describe('SVG export', () => {
  test('downloads a well-formed SVG with the generator rasterized as an image and the text outlined', async ({ page }) => {
    await openFreshEditor(page);
    await waitForBundledFonts(page);
    // EA/E2E-11: a text too, so that "no <text" says the text was outlined.
    await uploadProject(
      page,
      {
        ...createProjectDocument([
          createTextFixture({ id: 'svg-text', text: 'Outlined', fontFamily: 'Barlow', x: 100, y: 100, width: 400, height: 80 }),
        ]),
        fonts: [{ family: 'Barlow', sourceName: 'Barlow-Regular.ttf', kind: 'bundled' }],
      },
      'svg-text.json',
    );
    await addGenerator(page, 'Diagonal Bands');

    const download = await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'SVG');
    });
    expect(download.suggestedFilename()).toMatch(/\.svg$/);

    const svg = await readDownloadedSvg(download);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('<image'); // generator rasterized + embedded
    expect(svg).not.toContain('<text'); // outlines/raster only — never renderer-dependent text
    expect(svg).toMatch(/<path d="M/); // the text, as outlines

    // The exported SVG parses and renders as an image in the browser.
    const naturalWidth = await page.evaluate(async (markup) => {
      const img = await window.__bbLoadImage!(`data:image/svg+xml;utf8,${encodeURIComponent(markup)}`);
      return img.naturalWidth;
    }, svg);
    expect(naturalWidth).toBeGreaterThan(0);
  });

  // Regression: with letter spacing 0 the canvas draws a line of text in one
  // piece, so the browser joins letters into the font's ligatures: in Albertus,
  // f + i become one glyph without a dot on the i. The exporter outlined every
  // character on its own, so the exported text had other shapes than the canvas.
  // With any other letter spacing the canvas draws character by character and
  // forms no ligature, and the export must not either. Which glyphs the browser
  // draws only shows in a real browser, and the reference is the canvas itself
  // (Export > PNG), so this lives in e2e.
  test('exports the ligatures the canvas draws, and only where it draws them', async ({ page }) => {
    await openFreshEditor(page);
    // The bundled fonts keep arriving after the editor appears, and a layer
    // drawn before its font is registered keeps its fallback look.
    await waitForBundledFonts(page);

    const fontSize = 200;
    const albertus = { family: 'Albertus MT Std', file: 'Albertus MT Std Regular.otf' };
    const azonix = { family: 'Azonix', file: 'Azonix.otf' };
    // `glyphs`: the characters whose outlines the layer must export as, in order.
    // U+FB01 and U+FB02 are the fi and fl ligatures as characters of their own,
    // which Albertus maps to the glyphs it joins f + i and f + l into.
    const layers = [
      { id: 'fi', font: albertus, text: 'fi', letterSpacing: 0, glyphs: ['\ufb01'] },
      { id: 'fl', font: albertus, text: 'fl', letterSpacing: 0, glyphs: ['\ufb02'] },
      { id: 'fi-spaced', font: albertus, text: 'fi', letterSpacing: 10, glyphs: ['f', 'i'] },
      // A font without ligatures: nothing to join, with or without the fix.
      { id: 'fi-plain-font', font: azonix, text: 'fi', letterSpacing: 0, glyphs: ['f', 'i'] },
    ].map((layer, index) => ({
      ...layer,
      x: 40 + (index % 2) * 480,
      y: 40 + Math.floor(index / 2) * 300,
      width: 440,
      height: 260,
    }));
    const doc = {
      ...createProjectDocument(
        layers.map((layer) =>
          createTextFixture({
            id: layer.id,
            name: layer.id,
            text: layer.text,
            fontFamily: layer.font.family,
            fontSize,
            letterSpacing: layer.letterSpacing,
            x: layer.x,
            y: layer.y,
            width: layer.width,
            height: layer.height,
          }),
        ),
      ),
      fonts: [albertus, azonix].map((font) => ({ family: font.family, sourceName: font.file, kind: 'bundled' })),
    };
    await uploadProject(page, doc, 'ligatures.json');

    const svg = await readDownloadedSvg(
      await captureDownload(page, async () => {
        await clickToolbarPopoverItem(page, 'Export', 'SVG');
      }),
    );
    // How long the text shaper took to load, fetch to ready: the gate's summary reports it.
    const shaperLoad = await page.evaluate(
      () => performance.getEntriesByName('text shaper loaded')[0]?.duration ?? null,
    );
    expect(shaperLoad).not.toBeNull();
    test.info().annotations.push({ type: 'shaper-load', description: `${Math.round(shaperLoad!)} ms` });
    const pngDownload = await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'PNG');
    });
    const png = readFileSync(await pngDownload.path()).toString('base64');

    // One <path> per layer, in layer order.
    const exportedPaths = [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);
    expect(exportedPaths).toHaveLength(layers.length);
    expect(exportedPaths.join(' ')).not.toContain('NaN');

    // Each layer exports exactly the glyphs named for it: the ligature where the
    // canvas joins the letters, the two letters where it does not.
    layers.forEach((layer, index) => {
      let rest: string[] = openContours(exportedPaths[index]);
      for (const ch of layer.glyphs) {
        const expected = openContours(bundledGlyphOutline(layer.font.file, ch, fontSize));
        const count = expected.length;
        expect(
          sameShape(rest.slice(0, count).join(''), expected.join('')),
          `layer ${layer.id} draws the glyph of ${JSON.stringify(ch)}`,
        ).toBe(true);
        rest = rest.slice(count);
      }
      expect(rest, `layer ${layer.id} draws nothing else`).toEqual([]);
    });

    // ...and those glyphs are what the canvas shows, in every layer.
    const compared = await compareShapesWithCanvas(page, svg, png, doc.canvas.width, layers);
    expect(compared).toHaveLength(layers.length);
    layers.forEach((layer, index) => {
      // The canvas drew the text, in the font: two letters at 200px are thousands of pixels.
      expect(compared[index].canvasInk, `canvas ink of ${layer.id}`).toBeGreaterThan(3_000);
      // Every exported shape lies on a canvas shape and the other way round: 0 stray
      // pixels when the glyphs are the same. The separate f and i of the unfixed
      // exporter left the dot of the i and the hook of the f, which the ligature
      // does not have, as 907 stray pixels (1,526 for f and l).
      expect(compared[index].stray, `stray pixels of ${layer.id}`).toBeLessThan(100);
    });
  });

  // The export places a line where the canvas does: the font's capitals centred
  // in the line box, whatever the font's own metrics say. Modernia is the font
  // that shows it. Its accented capitals tower over the plain ones, and its
  // nominal ascent sits well above them: a baseline taken from the first put
  // these capitals 41px below the middle of the first box here, one taken from
  // the second 13px above it. The cap height comes from the browser's
  // `measureText`, so this lives in e2e.
  test('places text baselines so that the capitals are centred in the line box', async ({ page }) => {
    await openFreshEditor(page);
    // Modernia is a background font, asked for once the renderer has started:
    // exported before it is in, the SVG is refused for a font that did not load.
    await waitForBundledFonts(page);

    // One line in a box of its own height, and one centred in a taller box.
    const oneLine = createTextFixture({
      id: 'one-line',
      text: 'H',
      fontFamily: 'Modernia',
      fontSize: 142,
      x: 40,
      y: 60,
      width: 300,
      height: 142,
      align: 'center',
      verticalAlign: 'top',
      lineHeight: 1,
    });
    const inTallBox = createTextFixture({
      id: 'in-tall-box',
      text: 'H',
      fontFamily: 'Barlow Black',
      fontSize: 51,
      x: 400,
      y: 40,
      width: 360,
      height: 127,
      align: 'center',
      verticalAlign: 'middle',
      lineHeight: 1.1,
    });
    const doc = {
      ...createProjectDocument([oneLine, inTallBox]),
      fonts: [
        { family: 'Modernia', sourceName: 'Modernia.otf', kind: 'bundled' },
        { family: 'Barlow Black', sourceName: 'Barlow-Black.ttf', kind: 'bundled' },
      ],
    };
    await uploadProject(page, doc, 'cap-centred-baseline.json');

    const svg = await readDownloadedSvg(
      await captureDownload(page, async () => {
        await clickToolbarPopoverItem(page, 'Export', 'SVG');
      }),
    );

    // Both layers vectorized (no block+warn, no renderer-dependent <text>).
    expect(svg).not.toContain('<text');
    const groups = parseTextGroupBounds(svg);
    expect(groups).toHaveLength(2);

    // groups[0] = Modernia (drawn first), groups[1] = Barlow Black. An "H" is as
    // tall as the font's capitals and stands on the baseline, so the middle of
    // its outline is the middle of its line box, which here is the middle of
    // the layer's box in both cases.
    [oneLine, inTallBox].forEach((layer, index) => {
      const { top, bottom } = groups[index];
      // A real outline, not a dot: Modernia's capitals are 0.8 of the font size, Barlow's 0.7.
      expect(bottom - top, `height of the H of ${layer.id}`).toBeGreaterThan(layer.fontSize * 0.6);
      expect(Math.abs((top + bottom) / 2 - (layer.y + layer.height / 2)), `${layer.id}: off centre`).toBeLessThan(1);
    });
  });

  // Regression: a family that ships several files (Regular, Bold, Italic, ...)
  // used to export every layer with whichever file registered first, so regular
  // text came out with bold glyphs. Which file a layer gets depends on the fonts
  // the running app registered, so the per-variant choice is proven here.
  test('outlines each weight and style of a multi-file family with its own font file', async ({ page }) => {
    await openFreshEditor(page);
    // Its bold may be drawn in any Barlow weight, and the export waits for
    // those still loading (B43): the outlines are what is tested here.
    await waitForBundledFonts(page);

    const fontSize = 100;
    const variants = [
      { id: 'regular', fontWeight: 'normal', fontStyle: 'normal', file: 'Barlow-Regular.ttf' },
      { id: 'bold', fontWeight: 'bold', fontStyle: 'normal', file: 'Barlow-Bold.ttf' },
      { id: 'italic', fontWeight: 'normal', fontStyle: 'italic', file: 'Barlow-Italic.ttf' },
      { id: 'bold-italic', fontWeight: 'bold', fontStyle: 'italic', file: 'Barlow-BoldItalic.ttf' },
    ];
    const doc = {
      ...createProjectDocument(
        variants.map(({ id, fontWeight, fontStyle }, index) =>
          createTextFixture({
            id,
            text: 'a',
            fontFamily: 'Barlow',
            fontSize,
            fontWeight,
            fontStyle,
            x: 40 + index * 180,
            y: 40,
            width: 160,
            height: 160,
          }),
        ),
      ),
      // What the app saves for this family: a single reference, naming the file
      // that registered first. For Barlow that is the bold one.
      fonts: [{ family: 'Barlow', sourceName: 'Barlow-Bold.ttf', kind: 'bundled' }],
    };
    await uploadProject(page, doc, 'font-variants.json');

    const svg = await readDownloadedSvg(
      await captureDownload(page, async () => {
        await clickToolbarPopoverItem(page, 'Export', 'SVG');
      }),
    );

    // One <path> per text layer, in layer order. A coordinate that failed to
    // serialize would make every shape comparison below meaningless.
    const exportedPaths = [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);
    expect(exportedPaths).toHaveLength(variants.length);
    expect(exportedPaths.join(' ')).not.toContain('NaN');

    const files = variants.map(({ file }) => file);
    const exportedWith = exportedPaths.map((exportedPath) =>
      files.filter((file) => sameOutline(exportedPath, bundledGlyphOutline(file, 'a', fontSize))),
    );
    expect(exportedWith).toEqual(files.map((file) => [file]));
  });

  // Regression: the exporter moved the pen by each character's own width, which
  // leaves out the kerning the canvas draws with, so kerned text drifted right of
  // where the canvas shows it. "AVATAR Toy" in Albertus is kerned at almost every
  // pair: at 120px the exported line ended 96px late. Kerning exists only in a
  // real browser's text shaping, and the reference is the canvas itself
  // (Export > PNG), so this lives in e2e. Letter spacing takes a different
  // drawing path on the canvas (character by character), hence the second layer.
  test('places kerned text where the canvas draws it, with and without letter spacing', async ({ page }) => {
    await openFreshEditor(page);
    // The bundled fonts keep arriving after the editor appears, and a layer
    // drawn before its font is registered keeps its fallback look.
    await waitForBundledFonts(page);

    const layers = [
      { id: 'kerned', letterSpacing: 0, x: 20, y: 40, width: 980, height: 170 },
      { id: 'kerned-spaced', letterSpacing: 10, x: 20, y: 240, width: 980, height: 170 },
    ];
    const doc = {
      ...createProjectDocument(
        layers.map((layer) =>
          createTextFixture({
            ...layer,
            name: layer.id,
            text: 'AVATAR Toy',
            fontFamily: 'Albertus MT Std',
            fontSize: 120,
          }),
        ),
      ),
      fonts: [{ family: 'Albertus MT Std', sourceName: 'Albertus MT Std Regular.otf', kind: 'bundled' }],
    };
    await uploadProject(page, doc, 'kerned-text.json');

    const svg = await readDownloadedSvg(
      await captureDownload(page, async () => {
        await clickToolbarPopoverItem(page, 'Export', 'SVG');
      }),
    );
    const pngDownload = await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'PNG');
    });
    const png = readFileSync(await pngDownload.path()).toString('base64');

    const compared = await compareInkWithCanvas(page, svg, png, doc.canvas.width, layers);

    expect(compared).toHaveLength(layers.length);
    for (const layer of compared) {
      // The canvas drew the line, and it fits its box (nothing cut off at the edges).
      expect(layer.canvas.pixels).toBeGreaterThan(10_000);
      expect(layer.canvas.right).toBeLessThan(layer.boxRight - 2);
      // The exported line starts and ends where the canvas line does. Before the
      // fix the end was 96px out; 2px allows for anti-aliasing differences.
      expect(Math.abs(layer.exported.left - layer.canvas.left)).toBeLessThanOrEqual(2);
      expect(Math.abs(layer.exported.right - layer.canvas.right)).toBeLessThanOrEqual(2);
      // And the glyphs in between sit on top of the canvas ones: shared ink over
      // ink in either. About 0.94 when placed right, 0.2 before the fix.
      expect(layer.overlap).toBeGreaterThan(0.8);
    }
  });

  // A TrueType glyph's left side bearing (hmtx) can differ from where its glyf
  // coordinates start (xMin). Browsers draw it by the bearing; the export, which
  // takes the outlines from opentype.js, drew it by the coordinates: Rahkshi
  // Font's B 125 px left of the canvas at 200 px, Sarina's Y 7 px.
  test('places TrueType glyphs by their left side bearing, as the canvas does', async ({ page }) => {
    await openFreshEditor(page);
    await waitForBundledFonts(page);

    const layers = [
      { id: 'rahkshi-b', text: 'B', fontFamily: 'Rahkshi Font', y: 40 },
      { id: 'sarina-y', text: 'Y', fontFamily: 'Sarina', y: 340 },
    ].map((layer) => ({ ...layer, x: 300, width: 500, height: 280 }));
    const doc = {
      ...createProjectDocument(
        layers.map((layer) => createTextFixture({ ...layer, name: layer.id, fontSize: 200, fill: '#000000' })),
      ),
      canvas: { width: 1000, height: 660 },
      fonts: [
        { family: 'Rahkshi Font', sourceName: 'Rahkshi Font.ttf', kind: 'bundled' },
        { family: 'Sarina', sourceName: 'Sarina-Regular.ttf', kind: 'bundled' },
      ],
    };
    await uploadProject(page, doc, 'side-bearings.json');

    const svg = await readDownloadedSvg(
      await captureDownload(page, async () => {
        await clickToolbarPopoverItem(page, 'Export', 'SVG');
      }),
    );
    const pngDownload = await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'PNG');
    });
    const png = readFileSync(await pngDownload.path()).toString('base64');

    // Compared across the whole width: the glyph drawn the other way lands
    // outside its box.
    const rows = layers.map((layer) => ({ x: 0, y: layer.y, width: doc.canvas.width, height: layer.height }));
    const compared = await compareInkWithCanvas(page, svg, png, doc.canvas.width, rows);
    for (const [index, layer] of compared.entries()) {
      const { id } = layers[index];
      expect.soft(layer.canvas.pixels, `${id}: the canvas draws the glyph`).toBeGreaterThan(2_000);
      expect
        .soft(layer.exported.left - layer.canvas.left, `${id}: the export's left edge, less the canvas's`)
        .toBeLessThanOrEqual(1);
      expect
        .soft(layer.canvas.left - layer.exported.left, `${id}: the canvas's left edge, less the export's`)
        .toBeLessThanOrEqual(1);
      expect.soft(Math.abs(layer.exported.right - layer.canvas.right), `${id}: right edges apart`).toBeLessThanOrEqual(1);
    }
  });

  // A family with a single regular file has no bold or italic of its own, so the
  // browser fakes them on the canvas: it leans the glyphs, and grows their
  // outlines. The export outlines the regular file and has to fake the same.
  // How the browser fakes is known only to the browser, so the reference is the
  // canvas itself (Export > PNG). Letter spacing takes the character-by-character
  // drawing path, hence the spaced layer. The last layer fakes nothing: it shows
  // how closely plain outlines match the canvas, which the faked ones are held to.
  // Some obliques store upright outlines and lean them with the CFF font matrix.
  // HarfBuzz, which outlines the export, draws the outlines as stored, so the
  // exporter applies the matrix's lean itself (`fontMatrixSlant`). That is right
  // only if the canvas leans such a font too, which only a real browser shows:
  // no bundled font has such a matrix, so the test uploads dredd.otf with one.
  test('leans a font whose font matrix leans it, as the canvas does', async ({ page }) => {
    await openFreshEditor(page);
    await waitForBundledFonts(page);

    const layers = [
      { id: 'upright', y: 40 },
      { id: 'leaning', y: 340 },
    ].map((layer) => ({ ...layer, x: 100, width: 800, height: 280 }));
    const doc = {
      ...createProjectDocument(
        layers.map((layer) =>
          createTextFixture({ ...layer, name: layer.id, text: 'HIH', fontFamily: 'dredd', fontSize: 200, fill: '#000000' }),
        ),
      ),
      canvas: { width: 1000, height: 660 },
      fonts: [{ family: 'dredd', sourceName: 'dredd.otf', kind: 'bundled' }],
    };
    await uploadProject(page, doc, 'font-matrix.json');

    const fontPath = test.info().outputPath('Leaning Dredd.otf');
    writeFileSync(fontPath, leaningDredd());
    await clickItem(page, 'leaning');
    await openPropertiesTab(page);
    await uploadFont(page, fontPath);
    await page.getByTestId('font-family-picker-trigger').click();
    await page.getByRole('option', { name: 'Leaning Dredd' }).first().click();
    await expect(page.getByTestId('font-family-picker-trigger')).toContainText('Leaning Dredd');

    const svg = await readDownloadedSvg(
      await captureDownload(page, async () => {
        await clickToolbarPopoverItem(page, 'Export', 'SVG');
      }),
    );
    const pngDownload = await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'PNG');
    });
    const png = readFileSync(await pngDownload.path()).toString('base64');

    // The canvas leans the text by the matrix's lean, about 0.41; the same
    // outlines in plain dredd stand upright.
    const [uprightLean, canvasLean] = await inkLean(page, png, doc.canvas.width, layers);
    expect(Math.abs(uprightLean), 'lean of the upright layer on the canvas').toBeLessThan(0.03);
    expect(canvasLean, 'lean of the leaning layer on the canvas').toBeCloseTo(2e-4 / 4.883e-4, 1);

    // And the export draws both where the canvas does. Without the matrix's lean,
    // the leaning layer's export stood upright on the canvas's slanted letters.
    const compared = await compareShapesWithCanvas(page, svg, png, doc.canvas.width, layers);
    layers.forEach((layer, index) => {
      expect(compared[index].canvasInk, `canvas ink of ${layer.id}`).toBeGreaterThan(3_000);
      expect(compared[index].stray, `stray pixels of ${layer.id}`).toBeLessThan(100);
    });
  });

  test('fakes bold and italic the way the canvas does for a family without those files', async ({ page }) => {
    await openFreshEditor(page);
    // The bundled fonts have to be in first: see the kerning test above.
    await waitForBundledFonts(page);

    const row = { x: 20, width: 980, height: 170 };
    const layers = [
      { id: 'faked-bold', fontWeight: 'bold', fontStyle: 'normal', letterSpacing: 0, y: 40, ...row },
      { id: 'faked-italic', fontWeight: 'normal', fontStyle: 'italic', letterSpacing: 0, y: 240, ...row },
      { id: 'faked-bold-italic', fontWeight: 'bold', fontStyle: 'italic', letterSpacing: 0, y: 440, ...row },
      { id: 'faked-bold-italic-spaced', fontWeight: 'bold', fontStyle: 'italic', letterSpacing: 10, y: 640, ...row },
      { id: 'regular', fontWeight: 'normal', fontStyle: 'normal', letterSpacing: 0, y: 840, ...row },
    ];
    const doc = {
      ...createProjectDocument(
        layers.map((layer) =>
          createTextFixture({
            ...layer,
            name: layer.id,
            text: 'AVATAR Toy',
            fontFamily: 'Albertus MT Std',
            fontSize: 120,
          }),
        ),
      ),
      fonts: [{ family: 'Albertus MT Std', sourceName: 'Albertus MT Std Regular.otf', kind: 'bundled' }],
    };
    await uploadProject(page, doc, 'faked-bold-italic.json');

    const svg = await readDownloadedSvg(
      await captureDownload(page, async () => {
        await clickToolbarPopoverItem(page, 'Export', 'SVG');
      }),
    );
    const pngDownload = await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'PNG');
    });
    const png = readFileSync(await pngDownload.path()).toString('base64');

    // Bold is a stroke on the glyphs; italic adds no stroke.
    const strokes = [...svg.matchAll(/<path d="[^"]+"([^>]*)>/g)].map((match) => / stroke-width="/.test(match[1]));
    expect(strokes).toEqual([true, false, true, true, false]);
    // A stroke follows the contours as written, so each has to be closed (as many
    // Zs as Ms): an open one has no stroke on its closing edge and a notch at the
    // corner it starts from.
    for (const [, d, attributes] of svg.matchAll(/<path d="([^"]+)"([^>]*)>/g)) {
      if (/ stroke-width="/.test(attributes)) {
        expect(d.split('Z').length).toBe(d.split('M').length);
      }
    }

    const compared = await compareInkWithCanvas(page, svg, png, doc.canvas.width, layers);

    expect(compared).toHaveLength(layers.length);
    // The canvas draws all text a little heavier than its outlines, so the share
    // of the canvas ink that the export has is taken from the unfaked layer.
    const inkShare = (layer: InkComparison) => layer.exported.pixels / layer.canvas.pixels;
    const regular = compared[compared.length - 1];
    expect(regular.overlap).toBeGreaterThan(0.9);

    compared.slice(0, -1).forEach((layer, index) => {
      const { id } = layers[index];
      expect(layer.canvas.pixels, id).toBeGreaterThan(10_000);
      // The exported line starts and ends where the canvas line does. Unfaked,
      // an italic line ends about 20px early and a bold one 2px.
      expect(Math.abs(layer.exported.left - layer.canvas.left), id).toBeLessThanOrEqual(2);
      expect(Math.abs(layer.exported.right - layer.canvas.right), id).toBeLessThanOrEqual(2);
      // The glyphs sit on the canvas ones: shared ink over ink in either. About
      // 0.92 faked, against 0.94 for the unfaked layer; 0.72 for bold left unfaked.
      expect(layer.overlap, id).toBeGreaterThan(regular.overlap - 0.05);
      // And the export has the share of the canvas ink that unfaked text has:
      // within 0.02 faked, 0.22 short for bold left unfaked.
      expect(Math.abs(inkShare(layer) - inkShare(regular)), id).toBeLessThan(0.04);
    });
  });

  // Regression: bold was exported as faked wherever the family has no bold file.
  // Chromium does not fake bold with a file that is itself heavy: "Barlow Black"
  // is a family of its own with one regular-weight file, and Chromium draws its
  // bold exactly as its regular. The export had about 19% more ink than the
  // canvas there, and an outline around a see-through fill was drawn on the
  // canvas for glyphs grown as faked bold grows them. Firefox and WebKit do fake
  // bold with such a file, so whether the browser does is asked of the browser,
  // and the reference is the canvas (Export > PNG) either way. The outlined
  // layers have a see-through fill, which is where the canvas draws the outline
  // of faked bold from the glyphs' contours.
  test('exports bold in a heavy file the way the canvas draws it', async ({ page }) => {
    await openFreshEditor(page);
    // The bundled fonts have to be in first: see the kerning test above.
    await waitForBundledFonts(page);

    const row = { x: 20, width: 980, height: 170 };
    const outlined = { fill: '#ffffff00', secondaryFill: '#ffffff00', stroke: '#ffffff', strokeWidth: 6 };
    const layers = [
      { id: 'heavy-bold', fontWeight: 'bold', y: 40, ...row },
      { id: 'heavy-regular', fontWeight: 'normal', y: 240, ...row },
      { id: 'heavy-bold-outlined', fontWeight: 'bold', y: 440, ...row, ...outlined },
      { id: 'heavy-regular-outlined', fontWeight: 'normal', y: 640, ...row, ...outlined },
    ];
    const doc = {
      ...createProjectDocument(
        layers.map((layer) =>
          createTextFixture({
            ...layer,
            name: layer.id,
            text: 'Hamburg',
            fontFamily: 'Barlow Black',
            fontSize: 120,
          }),
        ),
      ),
      fonts: [{ family: 'Barlow Black', sourceName: 'Barlow-Black.ttf', kind: 'bundled' }],
    };
    await uploadProject(page, doc, 'heavy-bold.json');

    const svg = await readDownloadedSvg(
      await captureDownload(page, async () => {
        await clickToolbarPopoverItem(page, 'Export', 'SVG');
      }),
    );
    const pngDownload = await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'PNG');
    });
    const png = readFileSync(await pngDownload.path()).toString('base64');

    // Whether this browser fakes the bold of the file: whether it draws an H in
    // bold differently from one in the regular weight.
    const fakesBold = await page.evaluate(() => {
      const drawn = (font: string) => {
        const surface = document.createElement('canvas');
        surface.width = 200;
        surface.height = 200;
        const context = surface.getContext('2d', { willReadFrequently: true })!;
        context.font = font;
        context.fillText('H', 50, 150);
        return context.getImageData(0, 0, 200, 200).data.join();
      };
      return drawn('bold 120px "Barlow Black"') !== drawn('120px "Barlow Black"');
    });

    const compared = await compareInkWithCanvas(page, svg, png, doc.canvas.width, layers);
    expect(compared).toHaveLength(layers.length);
    const inkShare = (layer: InkComparison) => layer.exported.pixels / layer.canvas.pixels;

    // An outline 6 px wide has little ink, and half a pixel of its width is a
    // twelfth of it: Firefox's outline of smeared bold came out 0.07 apart.
    for (const [boldIndex, regularIndex, inkTolerance] of [
      [0, 1, 0.04],
      [2, 3, 0.1],
    ]) {
      const bold = compared[boldIndex];
      const regular = compared[regularIndex];
      const { id } = layers[boldIndex];
      expect(regular.canvas.pixels, id).toBeGreaterThan(5_000);
      expect(regular.overlap, id).toBeGreaterThan(0.85);
      // The exported bold sits on the canvas's bold as closely as the exported
      // regular sits on the canvas's regular, and has the same share of its ink.
      // With bold faked where the canvas does not fake it, the share was 0.19 over.
      expect(Math.abs(bold.exported.left - bold.canvas.left), id).toBeLessThanOrEqual(2);
      expect(Math.abs(bold.exported.right - bold.canvas.right), id).toBeLessThanOrEqual(2);
      expect(bold.overlap, id).toBeGreaterThan(regular.overlap - 0.05);
      expect(Math.abs(inkShare(bold) - inkShare(regular)), id).toBeLessThan(inkTolerance);
      if (!fakesBold) {
        // Nothing is faked: the canvas draws the bold layer as it draws the
        // regular one, its outline included, and the export has no stroke for
        // faked bold.
        expect(bold.canvas, id).toEqual(regular.canvas);
        expect(bold.exported, id).toEqual(regular.exported);
      }
    }
  });

  // Regression: the exporter kept a hyphenated word on one line, where the canvas
  // (Pixi) ends a line after a hyphen. "Double-click to edit" was exported as two
  // lines, the first running far past the box, against three on the canvas.
  test('ends a line after a hyphen where the canvas does', async ({ page }) => {
    await openFreshEditor(page);
    // The bundled fonts have to be in first: see the kerning test above.
    await waitForBundledFonts(page);

    const box = { x: 20, y: 30, width: 300, height: 330 };
    const doc = {
      ...createProjectDocument([
        createTextFixture({
          ...box,
          id: 'hyphenated',
          name: 'hyphenated',
          text: 'Double-click to edit',
          fontFamily: 'Albertus MT Std',
          fontSize: 70,
        }),
      ]),
      fonts: [{ family: 'Albertus MT Std', sourceName: 'Albertus MT Std Regular.otf', kind: 'bundled' }],
    };
    await uploadProject(page, doc, 'hyphenated-text.json');

    const svg = await readDownloadedSvg(
      await captureDownload(page, async () => {
        await clickToolbarPopoverItem(page, 'Export', 'SVG');
      }),
    );
    const pngDownload = await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'PNG');
    });
    const png = readFileSync(await pngDownload.path()).toString('base64');

    // Compared across more than the box, where an unwrapped "Double-click" ends up.
    const [inBox, across] = await compareInkWithCanvas(page, svg, png, doc.canvas.width, [
      box,
      { ...box, width: 700 },
    ]);

    expect(across.canvas.pixels).toBeGreaterThan(3000);
    // "Double-click" is wider than the box, and the canvas kept inside it: it
    // ended the line at the hyphen.
    expect(across.canvas.right).toBeLessThan(inBox.boxRight);
    // So did the export: its lines start and end where the canvas ones do, and
    // its glyphs sit on the canvas ones. About 0.9; under 0.3 before the fix.
    expect(Math.abs(across.exported.left - across.canvas.left)).toBeLessThanOrEqual(2);
    expect(Math.abs(across.exported.right - across.canvas.right)).toBeLessThanOrEqual(2);
    expect(across.overlap).toBeGreaterThan(0.7);
  });

  // Regression: the exporter, and the text height a layer is measured by, broke
  // some texts into other lines than the canvas, by other rules than Pixi's word
  // wrap:
  //  - Letter spacing. Pixi wraps a line once it is wider than the box as drawn,
  //    letter spacing between all its characters included. The layout counted
  //    the spacing inside each word only. "Wrap these words" in Albertus at 48px
  //    with letter spacing 10 is 511px wide as drawn; the export kept it on one
  //    line down to 471px.
  //  - Ink. Pixi takes a word to be as wide as its ink where that reaches past
  //    its advance. Each "Jazz" in Instrument Serif Italic at 120px advances
  //    178px and inks 200px; the export kept "Jazz Jazz" on one line down to
  //    376px, the canvas only from 420px.
  //  - No-break spaces. Pixi never breaks a line at one; the layout did.
  //  - Carriage returns. Pixi starts a new line at one, as at a line feed; the
  //    layout broke at line feeds only and ran "alpha" and "beta" together.
  //  - A line break after a word wider than the box. Pixi gives the word a line
  //    of its own, and the line break then ends a still empty line, so the
  //    canvas shows an empty line before "AND"; the layout drew "AND" right
  //    under the word.
  // Text with tags is laid out by the app and drawn a fragment at a time. Its
  // lines broke by a rule of their own, so tagging a text could re-wrap it: at
  // a no-break space, a carriage return, a leaning last letter and a line break
  // after a word wider than the box it broke otherwise than the same text
  // without tags. Beside each layer stands its text with colour tags, which
  // change no widths, and must break into the same lines.
  // Where Pixi wraps shows only in a real browser, and the reference is the
  // canvas itself (Export > PNG). Lines are compared one by one, each across
  // its half of the canvas, more than its box, where an unwrapped line ends.
  test('wraps text where the canvas does', async ({ page }) => {
    await openFreshEditor(page);
    // The bundled fonts have to be in first: see the kerning test above.
    await waitForBundledFonts(page);

    const albertus = { fontFamily: 'Albertus MT Std', fontSize: 48 };
    const noBreakSpace = String.fromCharCode(0xa0);
    const carriageReturn = String.fromCharCode(13);
    const lineFeed = String.fromCharCode(10);
    // The text fixture's own fill, so a tag changes no pixel either.
    const tag = (text: string) => `<color=#ffffff>${text}</color>`;
    type Layer = {
      id: string;
      fontSize: number;
      text: string;
      /** `text` with tags. */
      tagged: string;
      y: number;
      lines: number;
      /** The lines, counted from 0, on which the canvas draws nothing. */
      emptyLines?: number[];
      [property: string]: unknown;
    };
    const layers: Layer[] = [
      {
        id: 'letter-spaced',
        ...albertus,
        text: 'Wrap these words',
        tagged: `Wrap ${tag('these')} words`,
        letterSpacing: 10,
        y: 30,
        width: 490,
        lines: 2,
      },
      // "alpha beta" alone is wider than the box; the canvas lets it overflow.
      {
        id: 'no-break-space',
        ...albertus,
        text: `alpha${noBreakSpace}beta gamma`,
        tagged: `alpha${tag(noBreakSpace)}beta gamma`,
        y: 170,
        width: 160,
        lines: 2,
      },
      {
        id: 'leaning',
        fontFamily: 'Instrument Serif',
        fontStyle: 'italic',
        fontSize: 120,
        text: 'Jazz Jazz',
        tagged: `Jazz ${tag('Jazz')}`,
        y: 320,
        width: 398,
        lines: 2,
      },
      {
        id: 'carriage-return',
        ...albertus,
        text: `alpha${carriageReturn}beta`,
        tagged: `alpha${tag(carriageReturn)}beta`,
        y: 620,
        width: 490,
        lines: 2,
      },
      // Capitals, so that nothing of the first line reaches into the empty one.
      {
        id: 'oversized-word',
        ...albertus,
        text: `OVERSIZED${lineFeed}AND`,
        tagged: `${tag('OVERSIZED')}${lineFeed}AND`,
        y: 760,
        width: 150,
        lines: 3,
        emptyLines: [1],
      },
    ];
    // Each layer in the left half of the canvas, its text with tags in the right.
    const columns = [
      { x: 20, tagged: false },
      { x: 520, tagged: true },
    ];
    const prepared = columns.flatMap((column) =>
      layers.map(({ lines, emptyLines = [], tagged, ...layer }) => {
        const id = column.tagged ? `${layer.id}-tagged` : layer.id;
        // The text fixture's line height is 1.1 x the font size.
        const lineHeight = layer.fontSize * 1.1;
        return {
          fixture: createTextFixture({
            ...layer,
            id,
            name: id,
            text: column.tagged ? tagged : layer.text,
            x: column.x,
            height: Math.ceil(lines * lineHeight),
          }),
          lineBoxes: Array.from({ length: lines }, (_, line) => ({
            name: `${id}, line ${line + 1}`,
            empty: emptyLines.includes(line),
            x: column.x,
            y: layer.y + line * lineHeight,
            // Short of the next column: an italic "J" there reaches 10px and
            // more left of its layer.
            width: 450,
            height: lineHeight,
          })),
        };
      }),
    );
    const doc = {
      ...createProjectDocument(prepared.map(({ fixture }) => fixture)),
      fonts: [
        { family: 'Albertus MT Std', sourceName: 'Albertus MT Std Regular.otf', kind: 'bundled' },
        { family: 'Instrument Serif', sourceName: 'InstrumentSerif-Italic.ttf', kind: 'bundled' },
      ],
    };
    await uploadProject(page, doc, 'wrapped-text.json');

    const svg = await readDownloadedSvg(
      await captureDownload(page, async () => {
        await clickToolbarPopoverItem(page, 'Export', 'SVG');
      }),
    );
    const pngDownload = await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'PNG');
    });
    const png = readFileSync(await pngDownload.path()).toString('base64');

    const lineBoxes = prepared.flatMap((layer) => layer.lineBoxes);
    const compared = await compareInkWithCanvas(page, svg, png, doc.canvas.width, lineBoxes);

    expect(compared).toHaveLength(lineBoxes.length);
    compared.forEach((line, index) => {
      const { name, empty } = lineBoxes[index];
      if (empty) {
        // Neither drew anything here: about 0 pixels, give or take a stray
        // anti-aliased one at the edge of the box.
        expect(line.canvas.pixels, name).toBeLessThan(30);
        expect(line.exported.pixels, name).toBeLessThan(30);
        return;
      }
      // The canvas drew a line here, so it wrapped the text where this test expects.
      expect(line.canvas.pixels, name).toBeGreaterThan(300);
      // The export drew the same line. Before the fix, the first line of the
      // letter-spaced, the leaning and the carriage-return layer ran on to the
      // last word, leaving the second empty, the no-break space ended the first
      // line at "alpha", and "AND" took the empty line under "OVERSIZED".
      expect(Math.abs(line.exported.left - line.canvas.left), name).toBeLessThanOrEqual(2);
      expect(Math.abs(line.exported.right - line.canvas.right), name).toBeLessThanOrEqual(2);
      expect(line.overlap, name).toBeGreaterThan(0.7);
    });

    // The text with tags broke into the same lines as without: each of its
    // lines starts and ends where its twin does, from the right of its column.
    // Before the fix, the no-break space ended its first line at "alpha", and
    // the leaning one kept "Jazz Jazz" on one line.
    const half = compared.length / 2;
    compared.slice(half).forEach((line, index) => {
      const { name, empty } = lineBoxes[half + index];
      if (empty) return;
      const twin = compared[index];
      expect(Math.abs(line.canvas.left - line.boxRight - (twin.canvas.left - twin.boxRight)), name).toBeLessThanOrEqual(2);
      expect(Math.abs(line.canvas.right - line.boxRight - (twin.canvas.right - twin.boxRight)), name).toBeLessThanOrEqual(2);
    });
  });

  // Regression: the exporter aligned centred and right-aligned lines by another
  // width than the canvas does, so they ended up beside the canvas lines.
  //  - It measured a wrapped line together with the space it wraps at, which Pixi
  //    takes off: in Albertus at 70px the first line sat 23px too far left when
  //    right-aligned, and 15px when centred with letter spacing 6.
  //  - It aligned inside the box, where Pixi aligns inside the widest line once a
  //    word overflows the box: 249px too far left.
  //  - It used the advance width, where Pixi uses the ink width if that is wider:
  //    "Jazz" in Instrument Serif Italic at 120px sat 22px too far right.
  // Where Pixi puts a line is known only to the real canvas, so the reference is
  // Export > PNG and this lives in e2e. Lines are compared one by one, because
  // the lines of one paragraph were off by different amounts.
  test('aligns centred and right-aligned lines where the canvas draws them', async ({ page }) => {
    await openFreshEditor(page);
    // The bundled fonts have to be in first: see the kerning test above.
    await waitForBundledFonts(page);

    const albertus = { fontFamily: 'Albertus MT Std', fontSize: 70 };
    const wrapping = { ...albertus, text: 'To AVATAR Ty Toy', lines: 2 };
    // `reach` widens a layer's line boxes past the box; most layers have none.
    const layers: Array<{
      id: string;
      text: string;
      lines: number;
      align: string;
      x: number;
      y: number;
      width: number;
      fontFamily: string;
      fontSize: number;
      fontStyle?: string;
      letterSpacing?: number;
      reach?: number;
    }> = [
      { id: 'wrapped-right', ...wrapping, align: 'right', x: 20, y: 30, width: 420 },
      { id: 'wrapped-centred-spaced', ...wrapping, align: 'center', letterSpacing: 6, x: 520, y: 30, width: 460 },
      // Left-aligned lines were right before and must stay where they are.
      { id: 'wrapped-left', ...wrapping, align: 'left', x: 20, y: 220, width: 420 },
      // "AVATARAVATAR" is 526px wide in a 300px box. The canvas draws it from the
      // box's left edge and lines the two short lines up with its right end, 226px
      // past the box, so these lines are compared across `reach`, not the box.
      {
        id: 'overflowing-right',
        ...albertus,
        text: 'To AVATARAVATAR Ty',
        lines: 3,
        align: 'right',
        x: 300,
        y: 420,
        width: 300,
        reach: 700,
      },
      {
        id: 'leaning-right',
        fontFamily: 'Instrument Serif',
        fontStyle: 'italic',
        fontSize: 120,
        text: 'Jazz',
        lines: 1,
        align: 'right',
        x: 20,
        y: 700,
        width: 980,
      },
    ];
    const prepared = layers.map(({ lines, reach, ...layer }) => {
      // The text fixture's line height is 1.1 x the font size.
      const lineHeight = layer.fontSize * 1.1;
      return {
        fixture: createTextFixture({
          ...layer,
          name: layer.id,
          height: Math.ceil(lines * lineHeight),
        }),
        lineBoxes: Array.from({ length: lines }, (_, line) => ({
          name: `${layer.id}, line ${line + 1}`,
          x: layer.x,
          y: layer.y + line * lineHeight,
          width: reach ?? layer.width,
          height: lineHeight,
        })),
      };
    });
    const doc = {
      ...createProjectDocument(prepared.map(({ fixture }) => fixture)),
      fonts: [
        { family: 'Albertus MT Std', sourceName: 'Albertus MT Std Regular.otf', kind: 'bundled' },
        { family: 'Instrument Serif', sourceName: 'InstrumentSerif-Italic.ttf', kind: 'bundled' },
      ],
    };
    await uploadProject(page, doc, 'aligned-text.json');

    const svg = await readDownloadedSvg(
      await captureDownload(page, async () => {
        await clickToolbarPopoverItem(page, 'Export', 'SVG');
      }),
    );
    const pngDownload = await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'PNG');
    });
    const png = readFileSync(await pngDownload.path()).toString('base64');

    const lineBoxes = prepared.flatMap((layer) => layer.lineBoxes);
    const compared = await compareInkWithCanvas(page, svg, png, doc.canvas.width, lineBoxes);

    expect(compared).toHaveLength(lineBoxes.length);
    compared.forEach((line, index) => {
      const { name } = lineBoxes[index];
      // The canvas drew a line here, so the text wrapped where this test expects.
      expect(line.canvas.pixels, name).toBeGreaterThan(300);
      // The exported line starts and ends where the canvas line does; 2px allows
      // for anti-aliasing differences.
      expect(Math.abs(line.exported.left - line.canvas.left), name).toBeLessThanOrEqual(2);
      expect(Math.abs(line.exported.right - line.canvas.right), name).toBeLessThanOrEqual(2);
      // And its glyphs sit on the canvas ones: shared ink over ink in either.
      // About 0.9 when aligned; under 0.4 for every line the fix moved.
      expect(line.overlap, name).toBeGreaterThan(0.7);
    });
  });

  // A line height of 0 puts every line on the first, and a negative one stacks
  // the lines upwards, out of the top of the box. Weird, but the canvas and the
  // export have to agree on it, and neither may cut off the lines that leave
  // the box or their outline.
  test('stacks lines where the canvas does for a line height of zero and below', async ({ page }) => {
    await openFreshEditor(page);
    await waitForBundledFonts(page);

    const fontSize = 100;
    const layers = [
      { id: 'upwards', text: 'HO\nVA\nTI', lineHeight: -1, verticalAlign: 'top' },
      { id: 'upwards-middle', text: 'HO\nVA', lineHeight: -0.6, verticalAlign: 'middle' },
      { id: 'upwards-bottom-outlined', text: 'HO\nVA', lineHeight: -1, verticalAlign: 'bottom', strokeWidth: 10 },
      { id: 'on-one-line', text: 'HO\nVA', lineHeight: 0, verticalAlign: 'top' },
      // Tags: every fragment is a text of its own on the canvas.
      { id: 'upwards-tags-outlined', text: 'H<b>O</b>\nV<i>A</i>', lineHeight: -1, verticalAlign: 'top', strokeWidth: 10 },
      { id: 'on-one-line-tags', text: 'H<b>O</b>\nVA', lineHeight: 0, verticalAlign: 'middle' },
    ].map((layer, index) => ({
      ...layer,
      // A cell 500 x 500 around each box, with room above it for the lines.
      cell: { x: (index % 3) * 500, y: Math.floor(index / 3) * 500, width: 500, height: 500 },
    }));
    const doc = {
      ...createProjectDocument(
        layers.map(({ cell, id, ...layer }) =>
          createTextFixture({
            ...layer,
            id,
            name: id,
            fontFamily: 'Barlow',
            fontSize,
            fill: '#ffffff',
            stroke: '#ff0000',
            x: cell.x + 100,
            y: cell.y + 300,
            width: 300,
            height: 140,
          }),
        ),
      ),
      canvas: { width: 1500, height: 1000 },
    };
    await uploadProject(page, doc, 'line-height-zero-and-below.json');

    const svg = await readDownloadedSvg(
      await captureDownload(page, async () => {
        await clickToolbarPopoverItem(page, 'Export', 'SVG');
      }),
    );
    const pngDownload = await captureDownload(page, async () => {
      await clickToolbarPopoverItem(page, 'Export', 'PNG');
    });
    const png = readFileSync(await pngDownload.path()).toString('base64');

    const compared = await compareShapesWithCanvas(
      page,
      svg,
      png,
      doc.canvas.width,
      layers.map(({ cell }) => cell),
    );
    expect(compared).toHaveLength(layers.length);
    layers.forEach((layer, index) => {
      // The canvas drew the lines: each letter at 100px is over a thousand pixels.
      expect(compared[index].canvasInk, `canvas ink of ${layer.id}`).toBeGreaterThan(3_000);
      // The same shapes in the same places, the lines above the box included.
      expect(compared[index].stray, `stray pixels of ${layer.id}`).toBeLessThan(100);
    });
  });
});

interface InkComparison {
  boxRight: number;
  canvas: { left: number; right: number; pixels: number };
  exported: { left: number; right: number; pixels: number };
  overlap: number;
}

/**
 * Compare what the canvas shows (`pngBase64`, from Export > PNG) with an exported
 * SVG rendered at the same size, inside each box (canvas coordinates): where the
 * ink of each starts and ends horizontally, how much there is, and how much of it
 * the two share. All values are in PNG pixels.
 */
async function compareInkWithCanvas(
  page: Page,
  svg: string,
  pngBase64: string,
  canvasWidth: number,
  boxes: Array<{ x: number; y: number; width: number; height: number }>,
): Promise<InkComparison[]> {
  return page.evaluate(
    async ({ svg, pngBase64, canvasWidth, boxes }) => {
      const load = async (src: string) => {
        const image = await window.__bbLoadImage!(src);
        return image;
      };
      const canvasImage = await load(`data:image/png;base64,${pngBase64}`);
      const exportedImage = await load(`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`);
      const width = canvasImage.naturalWidth;
      const height = canvasImage.naturalHeight;
      const alphaOf = (image: HTMLImageElement) => {
        const surface = document.createElement('canvas');
        surface.width = width;
        surface.height = height;
        const context = surface.getContext('2d', { willReadFrequently: true })!;
        context.drawImage(image, 0, 0, width, height);
        const { data } = context.getImageData(0, 0, width, height);
        return (x: number, y: number) => data[(y * width + x) * 4 + 3];
      };
      const canvasAlpha = alphaOf(canvasImage);
      const exportedAlpha = alphaOf(exportedImage);
      const scale = width / canvasWidth;
      const addInk = (ink: { left: number; right: number; pixels: number }, x: number) => {
        ink.pixels += 1;
        if (x < ink.left) ink.left = x;
        if (x > ink.right) ink.right = x;
      };

      return boxes.map((box) => {
        const x0 = Math.max(0, Math.round(box.x * scale));
        const x1 = Math.min(width, Math.round((box.x + box.width) * scale));
        const y0 = Math.max(0, Math.round(box.y * scale));
        const y1 = Math.min(height, Math.round((box.y + box.height) * scale));
        const canvas = { left: Infinity, right: -Infinity, pixels: 0 };
        const exported = { left: Infinity, right: -Infinity, pixels: 0 };
        let shared = 0;
        let either = 0;
        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const onCanvas = canvasAlpha(x, y) > 127;
            const onExport = exportedAlpha(x, y) > 127;
            if (onCanvas) addInk(canvas, x);
            if (onExport) addInk(exported, x);
            if (onCanvas && onExport) shared += 1;
            if (onCanvas || onExport) either += 1;
          }
        }
        return { boxRight: x1, canvas, exported, overlap: either > 0 ? shared / either : 0 };
      });
    },
    { svg, pngBase64, canvasWidth, boxes },
  );
}
