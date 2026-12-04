/**
 * `npm run proof:text-cells` (CLAUDE.md "Proof kit"): draws every cell of the
 * text matrix with Pixi's text generator and with the plug-in rasteriser
 * (src/editor/rendering/stage/textCellRaster.ts), at every text resolution in
 * TEXT_RESOLUTIONS, and writes both as PNGs on one texel grid for
 * scripts/proof.mjs to compare. Without a plug-in, both sides are Pixi's.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';

import type { TextCellCapture } from '../../src/editor/rendering/stage/exportCapture';
import { test } from '../support/test';
import {
  TEXT_RESOLUTIONS,
  cellFilter,
  openReferenceDocument,
  outputDir,
  pngBytes,
  readEnvironment,
  readReferenceDocument,
  setZoom,
  waitForStableExport,
  writePart,
} from './proofSupport';

const ratioName = (value: number) => String(value).replace('.', '_');

for (const { dpr, zooms } of TEXT_RESOLUTIONS) {
  test.describe(`device pixel ratio ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr });

    test('text cells', async ({ page }) => {
      const reference = readReferenceDocument('text-matrix');
      const wanted = cellFilter();
      const cells = reference.cells.filter((cell) => wanted(cell.id));
      await openReferenceDocument(page, reference);
      const plugIn = process.env.BB_PROOF_OURS_SCRIPT;
      if (plugIn) await page.addScriptTag({ path: plugIn });
      const whole = { x: 0, y: 0, ...reference.document.canvas };

      const records: Array<Record<string, unknown>> = [];
      for (const zoom of zooms) {
        await setZoom(page, zoom);
        await waitForStableExport(page, whole, 0.25);
        const folder = posix.join('text-cells', `dpr${ratioName(dpr)}-zoom${ratioName(zoom)}`);
        mkdirSync(join(outputDir(), folder), { recursive: true });
        for (const cell of cells) {
          const began = Date.now();
          const result: TextCellCapture = await page.evaluate((id) => window.__BB_TEST__!.proof!.textCell(id), cell.id);
          const { pixi, ours, ...rest } = result;
          const record: Record<string, unknown> = { cell: cell.id, class: cell.class, dpr, zoom, ...rest, ms: Date.now() - began };
          if (pixi && ours) {
            record.pixiFile = posix.join(folder, `${cell.id}.pixi.png`);
            record.oursFile = posix.join(folder, `${cell.id}.ours.png`);
            writeFileSync(join(outputDir(), record.pixiFile as string), pngBytes(pixi));
            writeFileSync(join(outputDir(), record.oursFile as string), pngBytes(ours));
          }
          records.push(record);
        }
      }
      writePart(`text-cells-dpr${ratioName(dpr)}`, {
        environment: await readEnvironment(page),
        documents: { [reference.name]: reference.sha256 },
        cells: records,
      });
    });
  });
}
