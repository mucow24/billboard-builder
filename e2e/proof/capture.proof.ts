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
 * - Both documents exported whole below 1:1 (BELOW_ONE_PIXEL_RATIO).
 * - The screen: both documents in each of SCREEN_VIEWS, read from the stage
 *   canvas with the filters' on-screen branches and the editing overlays,
 *   at zoom fit, below 1:1 and above it.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';

import { test } from '../support/test';
import {
  BELOW_ONE_PIXEL_RATIO,
  RENDER_DPRS,
  SCREEN_VIEWPORT,
  SCREEN_VIEWS,
  TEXT_RESOLUTIONS,
  captureRects,
  cellFilter,
  openReferenceDocument,
  outputDir,
  readEnvironment,
  readReferenceDocument,
  setZoom,
  showScreenView,
  stableScreen,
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
  /** The canvas area the picture shows. */
  rect: { x: number; y: number; width: number; height: number };
  /** A capture of the screen: the view's name, and its pixels per canvas px (zoom x device pixel ratio). */
  view?: string;
  scale?: number;
  pan?: { x: number; y: number };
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
      for (const pixelRatio of [...new Set([1, dpr, BELOW_ONE_PIXEL_RATIO])]) {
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
        if (zoom === 1) {
          // The whole matrix below 1:1, as zoom fit shows it: the text
          // textures' smaller mip levels.
          const file = posix.join('text-matrix', `dpr${ratioName(dpr)}-zoom1-pr${ratioName(BELOW_ONE_PIXEL_RATIO)}.png`);
          mkdirSync(join(outputDir(), 'text-matrix'), { recursive: true });
          const [{ png, ms }] = await captureRects(page, [whole], BELOW_ONE_PIXEL_RATIO);
          writeFileSync(join(outputDir(), file), png);
          captures.push({ document: reference.name, dpr, zoom, pixelRatio: BELOW_ONE_PIXEL_RATIO, cell: null, rect: whole, file, ms });
        }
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
        regions: { [reference.name]: cells },
        settleMs,
        captures,
      });
    });

    test('screen', async ({ page }) => {
      await page.setViewportSize(SCREEN_VIEWPORT);
      const captures: CaptureRecord[] = [];
      const settleMs: Record<string, number> = {};
      const documents: Record<string, string> = {};
      const regions: Record<string, unknown> = {};
      let environment: Awaited<ReturnType<typeof readEnvironment>> | null = null;
      for (const name of ['render-reference', 'text-matrix'] as const) {
        const reference = readReferenceDocument(name);
        const wanted = cellFilter();
        documents[name] = reference.sha256;
        regions[name] = reference.cells.filter((cell) => wanted(cell.id));
        for (const view of SCREEN_VIEWS[name]) {
          // Each view on a freshly opened document, so that no view depends
          // on what an earlier one drew or selected.
          await openReferenceDocument(page, reference);
          environment ??= await readEnvironment(page);
          const shown = await showScreenView(page, view);
          const file = posix.join('screen', `${name}-dpr${ratioName(dpr)}-${view.name}.png`);
          const { png, settleMs: settled, ms } = await stableScreen(page, `${name}-dpr${ratioName(dpr)}-${view.name}`);
          mkdirSync(join(outputDir(), 'screen'), { recursive: true });
          writeFileSync(join(outputDir(), file), png);
          settleMs[`${name}-${view.name}`] = settled;
          captures.push({
            document: name,
            dpr,
            zoom: shown.zoom,
            pixelRatio: dpr,
            cell: null,
            rect: shown.rect,
            view: view.name,
            scale: shown.zoom * dpr,
            pan: shown.pan,
            file,
            ms,
          });
        }
      }
      writePart(`screen-dpr${ratioName(dpr)}`, { environment, documents, regions, settleMs, captures });
    });
  });
}
