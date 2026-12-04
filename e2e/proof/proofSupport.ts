/**
 * What the proof kit's two runs share (CLAUDE.md "Proof kit"): the reference
 * documents, the resolutions they are captured at, opening a document and
 * waiting until it is drawn, and the record of the run's environment.
 *
 * Both specs run only under playwright.proof.config.ts, started by
 * scripts/proof.mjs, which names the output folder in BB_PROOF_OUT.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';

import type { CaptureRect } from '../../src/editor/rendering/stage/exportCapture';
import { openEditorWithSavedCanvas, readStageDebug, waitForBundledFonts } from '../support/editor';
import { expect } from '../support/test';

export const DOCUMENTS_DIR = fileURLToPath(new URL('./documents/', import.meta.url));

/** Where this run writes, from scripts/proof.mjs. */
export function outputDir(): string {
  const dir = process.env.BB_PROOF_OUT;
  if (!dir) throw new Error('BB_PROOF_OUT is not set: run the proof kit through npm run proof:capture or proof:text-cells.');
  return dir;
}

/** Only the cells whose id matches BB_PROOF_CELLS (a regular expression), when it is set. */
export function cellFilter(): (id: string) => boolean {
  const pattern = process.env.BB_PROOF_CELLS;
  if (!pattern) return () => true;
  const regex = new RegExp(pattern);
  return (id) => regex.test(id);
}

/**
 * The device pixel ratios, and at each the zooms, that the text matrix is
 * drawn at. Text is rasterised at max(1, zoom) x device pixel ratio, so these
 * are ten distinct text resolutions: 1, 1.5, 2, 3, 4 and 6, then 1.25, 1.875,
 * 2.5 and 3.75. Captures below 1:1 and of the screen are step 0.2b's.
 */
export const TEXT_RESOLUTIONS: ReadonlyArray<{ dpr: number; zooms: readonly number[] }> = [
  { dpr: 1, zooms: [1, 1.5, 2, 3, 4, 6] },
  { dpr: 1.25, zooms: [1, 1.5, 2, 3] },
];

/** The device pixel ratios the render reference is drawn at, always at zoom 1. */
export const RENDER_DPRS: readonly number[] = [1, 1.25];

export interface ReferenceCell {
  id: string;
  class?: string;
  rect: CaptureRect;
}

export interface ReferenceDocument {
  name: string;
  document: { canvas: { width: number; height: number }; nodes: unknown[] } & Record<string, unknown>;
  cells: ReferenceCell[];
  /** Of the file as committed, so a compare can say when the two runs drew different documents. */
  sha256: string;
}

export function readReferenceDocument(name: 'text-matrix' | 'render-reference'): ReferenceDocument {
  const raw = readFileSync(join(DOCUMENTS_DIR, `${name}.json`));
  const cells = JSON.parse(readFileSync(join(DOCUMENTS_DIR, `${name}.cells.json`), 'utf8')) as { cells: ReferenceCell[] };
  return {
    name,
    document: JSON.parse(raw.toString('utf8')),
    cells: cells.cells,
    sha256: createHash('sha256').update(raw.toString('utf8').replace(/\r\n/g, '\n')).digest('hex'),
  };
}

function countLeaves(nodes: unknown[]): number {
  return nodes.reduce<number>((count, node) => {
    const children = (node as { children?: unknown[] }).children;
    return count + (children ? countLeaves(children) : 1);
  }, 0);
}

/** The families the document's text items use. */
function textFamilies(nodes: unknown[]): string[] {
  const families = new Set<string>();
  const visit = (node: unknown) => {
    const candidate = node as { kind?: string; fontFamily?: string; children?: unknown[] };
    if (candidate.kind === 'text' && candidate.fontFamily) families.add(candidate.fontFamily);
    candidate.children?.forEach(visit);
  };
  nodes.forEach(visit);
  return [...families].sort();
}

/**
 * Opens `reference` in the editor and waits for every bundled font. Fails
 * when a family the document uses has no loaded font file, unless it is a
 * system family (declared `system` in the document's fonts).
 */
export async function openReferenceDocument(page: Page, reference: ReferenceDocument): Promise<void> {
  await openEditorWithSavedCanvas(page, reference.document);
  await waitForBundledFonts(page);
  // A document the app refuses opens as an empty canvas, which would capture
  // the same twice and prove nothing.
  expect((await readStageDebug(page)).renderedItemCount, 'items the stage draws').toBe(countLeaves(reference.document.nodes));
  const systemFamilies = ((reference.document.fonts ?? []) as Array<{ family: string; kind: string }>)
    .filter((font) => font.kind === 'system')
    .map((font) => font.family);
  const wanted = textFamilies(reference.document.nodes).filter((family) => !systemFamilies.includes(family));
  const missing = await page.evaluate((families) => {
    const loaded = new Set([...document.fonts].filter((face) => face.status === 'loaded').map((face) => face.family.replace(/^["']|["']$/g, '')));
    return families.filter((family) => !loaded.has(family));
  }, wanted);
  expect(missing, 'font families the document uses with no loaded font file').toEqual([]);
}

/** Types a zoom into the HUD and waits until the stage rasterises for it. */
export async function setZoom(page: Page, zoom: number): Promise<void> {
  const percent = Math.round(zoom * 100);
  await page.getByTestId('viewport-zoom').click();
  await page.getByTestId('viewport-zoom-input').fill(String(percent));
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('viewport-zoom')).toHaveText(`Zoom: ${percent}%`);
  await expect.poll(async () => (await readStageDebug(page)).viewport.rasterZoom, { timeout: 10_000 }).toBe(zoom);
}

/**
 * Waits until the export of `rect` at `pixelRatio` comes out the same three
 * times in a row: images decoded, SVGs and generators drawn for the zoom,
 * outlines read. Returns how long that took.
 */
export async function waitForStableExport(page: Page, rect: CaptureRect, pixelRatio: number): Promise<number> {
  const started = Date.now();
  let previous = '';
  let same = 0;
  while (same < 2) {
    if (Date.now() - started > 60_000) throw new Error('proof kit: the export did not settle within 60 s');
    const current = await page.evaluate((options) => window.__BB_TEST__!.proof!.capture(options), { rect, pixelRatio });
    same = current === previous ? same + 1 : 0;
    previous = current;
    if (same < 2) await page.waitForTimeout(200);
  }
  return Date.now() - started;
}

/** A capture of each rect at `pixelRatio`, as PNG bytes, with how long each took. */
export async function captureRects(
  page: Page,
  rects: readonly CaptureRect[],
  pixelRatio: number,
): Promise<Array<{ png: Buffer; ms: number }>> {
  const results: Array<{ png: Buffer; ms: number }> = [];
  const CHUNK = 12;
  for (let start = 0; start < rects.length; start += CHUNK) {
    const chunk = rects.slice(start, start + CHUNK);
    const urls = await page.evaluate(
      async ({ chunk, pixelRatio }) => {
        const out: Array<{ url: string; ms: number }> = [];
        for (const rect of chunk) {
          const began = performance.now();
          const url = await window.__BB_TEST__!.proof!.capture({ rect, pixelRatio });
          out.push({ url, ms: performance.now() - began });
        }
        return out;
      },
      { chunk, pixelRatio },
    );
    results.push(...urls.map(({ url, ms }) => ({ png: pngBytes(url), ms })));
  }
  return results;
}

export function pngBytes(dataUrl: string): Buffer {
  const prefix = 'data:image/png;base64,';
  if (!dataUrl.startsWith(prefix)) throw new Error(`proof kit: not a PNG data URL: ${dataUrl.slice(0, 40)}`);
  return Buffer.from(dataUrl.slice(prefix.length), 'base64');
}

/** What the run was drawn with: its Chrome, its GPU, the fonts loaded and the largest texture. */
export async function readEnvironment(page: Page) {
  const inPage = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const gpu = gl ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : 'no WebGL2';
    const fonts = [...document.fonts]
      .filter((face) => face.status === 'loaded')
      .map((face) => `${face.family.replace(/^["']|["']$/g, '')} ${face.weight} ${face.style}`)
      .sort();
    return { gpu, fonts, maxTextureSize: window.__BB_TEST__!.proof!.maxTextureSize(), devicePixelRatio: window.devicePixelRatio };
  });
  return { chrome: page.context().browser()?.version() ?? 'unknown', ...inPage };
}

/** Writes one test's part of the manifest; scripts/proof.mjs joins the parts. */
export function writePart(name: string, part: Record<string, unknown>): void {
  writeFileSync(join(outputDir(), `part-${name}.json`), `${JSON.stringify(part, null, 2)}\n`);
}
