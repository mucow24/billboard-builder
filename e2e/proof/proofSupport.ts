/**
 * What the proof kit's two runs share (docs/proof-kit.md): the reference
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

import type { ConsoleMessage, Page } from '@playwright/test';

import type { CaptureRect } from '../../src/editor/rendering/stage/testHarness/exportCapture';
import { clickItem, dragEmptyCanvas } from '../support/canvas';
import { readState } from '../support/harness';
import { openEditorWithSavedCanvas, waitForBundledFonts } from '../support/startup';
import { expect } from '../support/test';
import { zoomsMatch } from './zoomMatch';

export const DOCUMENTS_DIR = fileURLToPath(new URL('./documents/', import.meta.url));

/** Where this run writes, from scripts/proof.mjs. */
export function outputDir(): string {
  const dir = process.env.BB_PROOF_OUT;
  if (!dir) throw new Error('BB_PROOF_OUT is not set: run the proof kit through npm run proof:capture.');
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
 * 2.5 and 3.75. Below 1:1 the text matrix is captured whole at pixel ratio
 * `BELOW_ONE_PIXEL_RATIO`, and on the screen (`SCREEN_VIEWS`).
 */
export const TEXT_RESOLUTIONS: ReadonlyArray<{ dpr: number; zooms: readonly number[] }> = [
  { dpr: 1, zooms: [1, 1.5, 2, 3, 4, 6] },
  { dpr: 1.25, zooms: [1, 1.5, 2, 3] },
];

/** The device pixel ratios the render reference is drawn at, always at zoom 1. */
export const RENDER_DPRS: readonly number[] = [1, 1.25];

/**
 * An export below 1:1, as the screen is at zoom fit: Pixi samples the text
 * textures' smaller mip levels, which no capture at or above 1 reaches.
 */
export const BELOW_ONE_PIXEL_RATIO = 0.25;

/** A canvas point. */
export interface CanvasPoint {
  x: number;
  y: number;
}

/**
 * A view of a document on the screen: what Export never draws. The filters'
 * on-screen branches (clipped to the viewport, blur and shadow downsampled for
 * the zoom), the editing overlays, and text sampled below 1:1.
 */
export interface ScreenView {
  /** Names the capture, and its file. */
  name: string;
  /** `fit`, or a zoom typed into the HUD after fitting. */
  zoom: 'fit' | number;
  /** The canvas point dragged (with the middle button) to the middle of the screen at zoom fit, before the zoom. */
  centre?: CanvasPoint;
  /** Items selected, the first by a click and the rest by Shift-clicks, so that the selection overlay is drawn. */
  select?: readonly string[];
}

/** The window the screen is captured in: the e2e config's, which the project's device would otherwise replace. */
export const SCREEN_VIEWPORT = { width: 1600, height: 1200 };

export const SCREEN_VIEWS: Readonly<Record<'render-reference' | 'text-matrix', readonly ScreenView[]>> = {
  'render-reference': [
    // Not below 1:1: at zoom fit and at 25% the stage itself is not the same
    // from one frame to the next, so no two captures would agree. Along the
    // diagonal of every textured quad, pixels change: on the screen by up to
    // 55 levels at fit and up to 7 at 25%; in this readback, which is
    // multisampled too and flickers on its own, by 1 level at fit and up to
    // 52 at 25%. It happens only with the canvas's multisampling on and only
    // on the NVIDIA card through D3D11, which the proof kit forces; on the
    // Intel GPU nothing changes (B6). The
    // export at BELOW_ONE_PIXEL_RATIO and the text matrix's views cover below
    // 1:1.
    //
    // Blur and shadow at 200%, some of them cut by the screen's edge, and a
    // selection of two items with its group frame.
    { name: 'zoom2', zoom: 2, centre: { x: 448, y: 1088 }, select: ['shadow-ellipse-see-through', 'blur-rotation'] },
  ],
  'text-matrix': [
    { name: 'fit', zoom: 'fit' },
    { name: 'zoom0_25', zoom: 0.25, centre: { x: 1408, y: 1400 } },
    { name: 'zoom0_5', zoom: 0.5, centre: { x: 1408, y: 3600 }, select: ['wrap-48'] },
    // At 100%, texel for texel at pixel ratio 1: gradients (opaque and see-through), outlines, shadows and faked bold.
    { name: 'zoom1', zoom: 1, centre: { x: 1400, y: 4700 } },
    // The same cells above 100%, at a zoom whose resolution is not a whole
    // number at either pixel ratio: text is placed on whole canvas px there,
    // a fraction of a texel off the texture's grid (B99).
    { name: 'zoom2_625', zoom: 2.625, centre: { x: 1400, y: 4700 } },
  ],
};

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
  // A bundled font file that fails to load leaves its face out, and the page
  // draws another of the family in its place (Bold for Regular, say): the
  // capture must fail, not record it.
  const skipped: string[] = [];
  const onConsole = (message: ConsoleMessage) => {
    if (/Skipping bundled font/.test(message.text())) skipped.push(message.text());
  };
  page.on('console', onConsole);
  try {
    await openEditorWithSavedCanvas(page, reference.document);
    await waitForBundledFonts(page);
  } finally {
    page.off('console', onConsole);
  }
  expect(skipped, 'bundled fonts the page skipped because they failed to load').toEqual([]);
  // A document the app refuses opens as an empty canvas, which would capture
  // the same twice and prove nothing.
  expect((await readState(page)).renderedItemCount, 'items the stage draws').toBe(countLeaves(reference.document.nodes));
  const systemFamilies = ((reference.document.fonts ?? []) as Array<{ family: string; kind: string }>)
    .filter((font) => font.kind === 'system')
    .map((font) => font.family);
  const wanted = textFamilies(reference.document.nodes).filter((family) => !systemFamilies.includes(family));
  const missing = await page.evaluate((families) => {
    const loaded = new Set([...document.fonts].filter((face) => face.status === 'loaded').map((face) => face.family.replace(/^["']|["']$/g, '')));
    return families.filter((family) => !loaded.has(family));
  }, wanted);
  expect(missing, 'font families the document uses with no loaded font file').toEqual([]);
  // And each face the document's bundled fonts stand for (`Barlow 400
  // normal`), not just some face of each family.
  const bundled = ((reference.document.fonts ?? []) as Array<{ sourceName: string; kind: string }>)
    .filter((font) => font.kind === 'bundled')
    .map((font) => font.sourceName);
  const missingFaces = await page.evaluate((sourceNames) => {
    const loaded = new Set(
      [...document.fonts]
        .filter((face) => face.status === 'loaded')
        .map((face) => `${face.family.replace(/^["']|["']$/g, '')} ${face.weight} ${face.style}`),
    );
    return sourceNames.map((name) => window.__BB_TEST__!.proof!.fontFaceOf(name)).filter((face) => !loaded.has(face));
  }, bundled);
  expect(missingFaces, 'font faces the document names with no loaded font file').toEqual([]);
}

/** Types a zoom into the HUD and waits until the stage rasterises for it. */
export async function setZoom(page: Page, zoom: number): Promise<void> {
  const percent = Math.round(zoom * 100);
  await page.getByTestId('viewport-zoom').click();
  await page.getByTestId('viewport-zoom-input').fill(String(percent));
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('viewport-zoom')).toHaveText(`Zoom: ${percent}%`);
  await expect.poll(async () => zoomsMatch((await readState(page)).viewport.rasterZoom, zoom), { timeout: 10_000 }).toBe(true);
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

/** Fits the canvas to the screen (the HUD's Fit) and waits until the stage rasterises for it. */
export async function fitCanvas(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Fit canvas to viewport' }).click();
  await expect
    .poll(async () => {
      const { viewport } = await readState(page);
      return viewport.rasterZoom === viewport.zoom;
    }, { timeout: 10_000 })
    .toBe(true);
}

/** The canvas point in the middle of the stage, and the canvas area the stage shows. */
async function visibleArea(page: Page) {
  const { viewport, stageSize } = await readState(page);
  const rect = {
    x: -viewport.panX / viewport.zoom,
    y: -viewport.panY / viewport.zoom,
    width: stageSize.width / viewport.zoom,
    height: stageSize.height / viewport.zoom,
  };
  return { viewport, rect, middle: { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } };
}

/** Drags the canvas point `centre`, which must be in view, to the middle of the stage with the middle button. */
export async function centreOn(page: Page, centre: CanvasPoint): Promise<void> {
  const before = await visibleArea(page);
  await dragEmptyCanvas(page, centre, before.middle, { button: 1 });
  await expect
    .poll(async () => {
      const { viewport } = await readState(page);
      return viewport.panX !== before.viewport.panX || viewport.panY !== before.viewport.panY;
    }, { timeout: 10_000 })
    .toBe(true);
}

/**
 * Shows `view` on a freshly opened document: fits the canvas, drags `centre`
 * to the middle with the middle button, zooms, and selects. Returns the zoom
 * and the canvas area the screen then shows.
 */
export async function showScreenView(page: Page, view: ScreenView) {
  await fitCanvas(page);
  if (view.centre) await centreOn(page, view.centre);
  if (view.zoom !== 'fit') await setZoom(page, view.zoom);
  for (const [index, id] of (view.select ?? []).entries()) {
    await clickItem(page, id, index === 0 ? {} : { shiftKey: true });
  }
  const { viewport, rect } = await visibleArea(page);
  return { zoom: viewport.zoom, pan: { x: viewport.panX, y: viewport.panY }, rect };
}

/**
 * The screen as a PNG, once it comes out the same three times in a row (as
 * `waitForStableExport`). If it never does, the last two pictures are written
 * as `unsettled-<name>-a.png` and `-b.png` beside the capture.
 */
export async function stableScreen(page: Page, name: string): Promise<{ png: Buffer; settleMs: number; ms: number }> {
  const started = Date.now();
  let previous = '';
  let same = 0;
  let ms = 0;
  while (same < 2) {
    if (Date.now() - started > 60_000) {
      const last = await page.evaluate(() => window.__BB_TEST__!.proof!.screen());
      writeFileSync(join(outputDir(), `unsettled-${name}-a.png`), pngBytes(previous));
      writeFileSync(join(outputDir(), `unsettled-${name}-b.png`), pngBytes(last));
      throw new Error(`proof kit: the screen (${name}) did not settle within 60 s`);
    }
    const current = await page.evaluate(async () => {
      const began = performance.now();
      const url = await window.__BB_TEST__!.proof!.screen();
      return { url, ms: performance.now() - began };
    });
    same = current.url === previous ? same + 1 : 0;
    previous = current.url;
    ms = current.ms;
    if (same < 2) await page.waitForTimeout(200);
  }
  return { png: pngBytes(previous), settleMs: Date.now() - started, ms };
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
