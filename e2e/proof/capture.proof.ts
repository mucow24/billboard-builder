/**
 * `npm run proof:capture -- <label>` (CLAUDE.md "Proof kit"): exports the two
 * reference documents into tmp/proof/<label>/ for `npm run proof:compare`.
 *
 * - The render reference: the whole canvas at each device pixel ratio, at
 *   zoom 1, exported at pixel ratio 1 (the file Export > PNG writes) and at
 *   the device pixel ratio (what the screen's textures hold).
 * - The text matrix: each cell on its own, at every text resolution in
 *   TEXT_RESOLUTIONS, exported at that resolution, so the export shows the
 *   text's texture texel for texel; and at pixel ratio 1 at zoom 1.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';

import { test } from '../support/test';
import {
  RENDER_DPRS,
  TEXT_RESOLUTIONS,
  captureRects,
  cellFilter,
  openReferenceDocument,
  outputDir,
  readEnvironment,
  readReferenceDocument,
  setZoom,
  waitForStableExport,
  writePart,
} from './proofSupport';

interface CaptureRecord {
  document: string;
  dpr: number;
  zoom: number;
  pixelRatio: number;
  cell: string | null;
  class?: string;
  rect: { x: number; y: number; width: number; height: number };
  file?: string;
  skipped?: string;
  ms?: number;
}

const ratioName = (value: number) => String(value).replace('.', '_');

for (const dpr of RENDER_DPRS) {
  test.describe(`device pixel ratio ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr });

    test('render reference', async ({ page }) => {
      const reference = readReferenceDocument('render-reference');
      await openReferenceDocument(page, reference);
      await setZoom(page, 1);
      const whole = { x: 0, y: 0, ...reference.document.canvas };
      const settleMs = await waitForStableExport(page, whole, 0.5);

      const captures: CaptureRecord[] = [];
      for (const pixelRatio of [...new Set([1, dpr])]) {
        const file = posix.join('render-reference', `dpr${ratioName(dpr)}-zoom1-pr${ratioName(pixelRatio)}.png`);
        mkdirSync(join(outputDir(), 'render-reference'), { recursive: true });
        const [{ png, ms }] = await captureRects(page, [whole], pixelRatio);
        writeFileSync(join(outputDir(), file), png);
        captures.push({ document: reference.name, dpr, zoom: 1, pixelRatio, cell: null, rect: whole, file, ms });
      }
      writePart(`render-reference-dpr${ratioName(dpr)}`, {
        environment: await readEnvironment(page),
        documents: { [reference.name]: reference.sha256 },
        regions: { [reference.name]: reference.cells },
        settleMs,
        captures,
      });
    });

    test('text matrix', async ({ page }) => {
      const reference = readReferenceDocument('text-matrix');
      const wanted = cellFilter();
      const cells = reference.cells.filter((cell) => wanted(cell.id));
      await openReferenceDocument(page, reference);
      const environment = await readEnvironment(page);
      const whole = { x: 0, y: 0, ...reference.document.canvas };
      const zooms = TEXT_RESOLUTIONS.find((entry) => entry.dpr === dpr)?.zooms ?? [];

      const captures: CaptureRecord[] = [];
      const settleMs: Record<string, number> = {};
      for (const zoom of zooms) {
        await setZoom(page, zoom);
        settleMs[`zoom${zoom}`] = await waitForStableExport(page, whole, 0.25);
        const resolution = Math.max(1, zoom) * dpr;
        // The file Export > PNG writes, once per device pixel ratio.
        const pixelRatios = zoom === 1 && dpr !== 1 ? [1, resolution] : [resolution];
        for (const pixelRatio of pixelRatios) {
          const folder = posix.join('text-matrix', `dpr${ratioName(dpr)}-zoom${ratioName(zoom)}-pr${ratioName(pixelRatio)}`);
          mkdirSync(join(outputDir(), folder), { recursive: true });
          const fits = cells.filter((cell) => Math.max(cell.rect.width, cell.rect.height) * pixelRatio <= environment.maxTextureSize);
          const shots = await captureRects(page, fits.map((cell) => cell.rect), pixelRatio);
          for (const cell of cells) {
            const record: CaptureRecord = { document: reference.name, dpr, zoom, pixelRatio, cell: cell.id, class: cell.class, rect: cell.rect };
            const index = fits.indexOf(cell);
            if (index < 0) {
              record.skipped = `larger than the GPU's ${environment.maxTextureSize} texels`;
            } else {
              record.file = posix.join(folder, `${cell.id}.png`);
              record.ms = shots[index].ms;
              writeFileSync(join(outputDir(), record.file), shots[index].png);
            }
            captures.push(record);
          }
        }
      }
      writePart(`text-matrix-dpr${ratioName(dpr)}`, {
        environment,
        documents: { [reference.name]: reference.sha256 },
        settleMs,
        captures,
      });
    });
  });
}
