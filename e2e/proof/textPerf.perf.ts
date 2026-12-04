/**
 * `npm run proof:perf` (CLAUDE.md "Proof kit"): the performance and memory
 * baseline of today's text path on the integrated GPU, at device pixel ratio
 * 1.5 and 1920 x 1080. Runs only under playwright.perf.config.ts, which leaves
 * Chromium on its own choice of GPU.
 *
 * Every frame is timed from the start of Pixi's tick to the return of a 1x1
 * gl.readPixels after the render, so the GPU's work is in it
 * (`rendererStats`). Measured, on the text matrix:
 *
 * - the frame in which a zoom to 200% settles and every text is drawn again;
 * - a keystroke in a text item, a drag of it, a resize of its box (at 200%),
 *   and the keystroke again with the item alone in its document;
 * - the textures and memory text takes: the text matrix against the same
 *   canvas with nothing on it, at zoom fit and at 200%;
 * - whether the clamp-test headline still shows at 600%, where its texture
 *   is the largest the resolution clamp allows;
 * - the largest canvas the GPU shows without a long stall, alone and with two
 *   more of its size alive (a rasteriser's final canvas, outline scratch and
 *   silhouette).
 *
 * Writes part-perf.json and the clamp test's screens into BB_PROOF_OUT.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Page } from '@playwright/test';
import { PNG } from 'pngjs';

import type { CanvasLimitResult, TextureStats } from '../../src/editor/rendering/stage/rendererStats';
import { beginCanvasDrag, clickItem, movePointerToCanvasPoint, readStageDebug, releasePointer } from '../support/editor';
import { expect, test } from '../support/test';
import {
  centreOn,
  fitCanvas,
  openReferenceDocument,
  outputDir,
  pngBytes,
  readEnvironment,
  readReferenceDocument,
  setZoom,
  writePart,
} from './proofSupport';

test.use({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1.5 });

/** The text item the interactions use. */
const ITEM = 'wrap-48';
/** A point in the clamp headline's ink ("CLAMP", left-aligned). */
const CLAMP_INK = { x: 308, y: 7808 };
/**
 * Repetitions: the reported figure is the best (the least) of these, after
 * one more at the start that warms up and is left out. The integrated GPU
 * runs a frame at one of two speeds, about 1.6 times apart, and settles into
 * either for seconds at a time, so a median moves between runs by a third;
 * the best does not.
 */
const ZOOM_REPEATS = 7;
const STEP_REPEATS = 40;
const CLAMP_REPEATS = 5;
const CANVAS_REPEATS = 3;
/** A frame past this is a long stall. */
const LONG_STALL_MS = 1000;
/** Canvas sizes the GPU is asked to show, smallest first. */
const CANVAS_LADDER: ReadonlyArray<readonly [number, number]> = [
  [2048, 2048],
  [4096, 2048],
  [4096, 4096],
  [6144, 4096],
  [8192, 4096],
  [8192, 8192],
  [16384, 8192],
  [16384, 16384],
];

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const round = (value: number) => Math.round(value * 100) / 100;

async function waitFrames(page: Page, count: number): Promise<void> {
  await page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        let left = count;
        const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      }),
    count,
  );
}

/** Lets the page go quiet: frames drawn, textures uploaded, memory given back. */
async function settle(page: Page): Promise<void> {
  await waitFrames(page, 30);
  await page.waitForTimeout(1500);
  await waitFrames(page, 10);
}

interface Sample {
  frameMs: number;
  gapMs: number;
  workMs: number;
}

/**
 * Runs `action` with every frame recorded from two frames before it to ten
 * after it. Returns the longest frame (tick start to readPixels); the longest
 * time between two frames' ends, which also holds the work React did between
 * them; and the work of all the frames together, for work that one frame
 * starts and the next finishes.
 */
async function measure(page: Page, action: () => Promise<void>): Promise<Sample> {
  await page.evaluate(() => window.__BB_TEST__!.rendererStats!.startFrames());
  await waitFrames(page, 2);
  await action();
  await waitFrames(page, 10);
  const frames = await page.evaluate(() => window.__BB_TEST__!.rendererStats!.stopFrames());
  expect(frames.length, 'frames recorded').toBeGreaterThan(10);
  const work = frames.map((frame) => frame.end - frame.start);
  const gaps = frames.slice(1).map((frame, index) => frame.end - frames[index].end);
  return { frameMs: Math.max(...work), gapMs: Math.max(...gaps), workMs: work.reduce((sum, ms) => sum + ms, 0) };
}

/**
 * The best (least) of `samples`, the first (the warm-up) left out; their
 * medians; and every sample. The medians are not measures: see ZOOM_REPEATS.
 */
function summarise(samples: Sample[]) {
  const counted = samples.slice(1);
  const best = (key: keyof Sample) => round(Math.min(...counted.map((sample) => sample[key])));
  const middle = (key: keyof Sample) => round(median(counted.map((sample) => sample[key])));
  return {
    frameMs: best('frameMs'),
    gapMs: best('gapMs'),
    workMs: best('workMs'),
    medians: [middle('frameMs'), middle('gapMs'), middle('workMs')],
    samples: samples.map((sample) => [round(sample.frameMs), round(sample.gapMs), round(sample.workMs)]),
  };
}

const textureStats = (page: Page): Promise<TextureStats> =>
  page.evaluate(() => window.__BB_TEST__!.rendererStats!.textureStats());

/** The GPU process's memory: private bytes, and Windows' GPU memory counters for it (shared and dedicated). */
function gpuProcessMemory(pid: number) {
  const counter = (name: string) => `'\\GPU Process Memory(pid_${pid}_*)\\${name}'`;
  const script = [
    `$p = Get-Process -Id ${pid}`,
    `$s = (Get-Counter -Counter ${counter('Shared Usage')},${counter('Dedicated Usage')} -ErrorAction SilentlyContinue).CounterSamples`,
    `$shared = ($s | Where-Object Path -like '*shared usage' | Measure-Object CookedValue -Sum).Sum`,
    `$dedicated = ($s | Where-Object Path -like '*dedicated usage' | Measure-Object CookedValue -Sum).Sum`,
    `[pscustomobject]@{ privateBytes = $p.PrivateMemorySize64; sharedGpuBytes = $shared; dedicatedGpuBytes = $dedicated } | ConvertTo-Json -Compress`,
  ].join('; ');
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
  return JSON.parse(out) as { privateBytes: number; sharedGpuBytes: number | null; dedicatedGpuBytes: number | null };
}

async function gpuProcessId(page: Page): Promise<number> {
  const session = await page.context().browser()!.newBrowserCDPSession();
  const { processInfo } = await session.send('SystemInfo.getProcessInfo');
  await session.detach();
  const gpu = processInfo.find((info) => /gpu/i.test(info.type));
  if (!gpu) throw new Error(`no GPU process among ${processInfo.map((info) => info.type).join(', ')}`);
  return gpu.id;
}

/** Textures and the GPU process's memory, once the page is quiet. */
async function snapshot(page: Page, gpuPid: number) {
  await settle(page);
  return { textures: await textureStats(page), memory: gpuProcessMemory(gpuPid) };
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>;

/** `text` less `empty`, field by field. */
function delta(text: Snapshot, empty: Snapshot) {
  const minus = (a: object, b: object) => {
    const before = b as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(a)
        .filter(([, value]) => typeof value === 'number')
        .map(([key, value]) => [key, (value as number) - ((before[key] as number | null) ?? 0)]),
    );
  };
  return { textures: minus(text.textures, empty.textures), memory: minus(text.memory, empty.memory) };
}

/** The selected item's box, from the stage's debug readout. */
async function selectedBox(page: Page) {
  const [item] = (await readStageDebug(page)).selectedItems ?? [];
  if (!item) throw new Error('nothing is selected');
  return item as { x: number; y: number; width: number; height: number };
}

/** The text matrix's text colour (#1f2937), and how far from it a pixel of its ink may be. */
const INK = [0x1f, 0x29, 0x37];
const INK_TOLERANCE = 6;

/** How much of the screen is text ink, and the screen saved as `name`. */
async function screenInk(page: Page, name: string) {
  const png = pngBytes(await page.evaluate(() => window.__BB_TEST__!.proof!.screen()));
  writeFileSync(join(outputDir(), `${name}.png`), png);
  const { data, width, height } = PNG.sync.read(png);
  let ink = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (INK.every((value, channel) => Math.abs(data[i + channel] - value) <= INK_TOLERANCE)) ink += 1;
  }
  return round(ink / (width * height));
}

/** Keystrokes at the end of `ITEM`'s text, which must be on the screen, each measured. */
async function keystrokes(page: Page) {
  await clickItem(page, ITEM);
  const field = page.getByLabel('Text content');
  await field.click();
  await page.keyboard.press('Control+End');
  const textBefore = await field.inputValue();
  const samples = [];
  for (let i = 0; i <= STEP_REPEATS; i += 1) {
    samples.push(await measure(page, () => page.keyboard.type('x')));
  }
  expect(await field.inputValue(), 'the text after the keystrokes').toBe(`${textBefore}${'x'.repeat(STEP_REPEATS + 1)}`);
  return samples;
}

/**
 * Climbs CANVAS_LADDER until a size does not show or stalls ten times past a
 * long stall. `record` is called after each size: the next may take the GPU
 * process down.
 */
async function canvasLadder(page: Page, canvases: number, record: (results: CanvasLimitResult[]) => void): Promise<CanvasLimitResult[]> {
  const results: CanvasLimitResult[] = [];
  for (const [width, height] of CANVAS_LADDER) {
    const tries: CanvasLimitResult[] = [];
    for (let i = 0; i < CANVAS_REPEATS; i += 1) {
      tries.push(await page.evaluate((options) => window.__BB_TEST__!.rendererStats!.canvasLimit(options), { width, height, canvases }));
      await waitFrames(page, 10);
    }
    const result = {
      width,
      height,
      canvases,
      allocated: tries.every((attempt) => attempt.allocated),
      shows: tries.every((attempt) => attempt.shows),
      drawMs: round(Math.min(...tries.map((attempt) => attempt.drawMs))),
      frameMs: round(Math.min(...tries.map((attempt) => attempt.frameMs))),
    };
    results.push(result);
    record(results);
    await waitFrames(page, 10);
    if (!result.shows || result.frameMs > LONG_STALL_MS * 10) break;
  }
  return results;
}

test('text performance on the integrated GPU', async ({ page }) => {
  test.setTimeout(30 * 60_000);
  const matrix = readReferenceDocument('text-matrix');
  const empty = { ...matrix, name: 'empty', document: { ...matrix.document, nodes: [] }, cells: [] };

  // The empty canvas, of the text matrix's size.
  await openReferenceDocument(page, empty);
  const environment = await readEnvironment(page);
  expect(environment.gpu, 'the GPU Chromium chose (it must be the integrated one)').toMatch(/Intel/i);
  const gpuPid = await gpuProcessId(page);
  await fitCanvas(page);
  const emptyFit = await snapshot(page, gpuPid);
  await setZoom(page, 2);
  const emptyZoom2 = await snapshot(page, gpuPid);
  await setZoom(page, 6);
  const emptyZoom6 = await snapshot(page, gpuPid);

  // The text matrix.
  await openReferenceDocument(page, matrix);
  await fitCanvas(page);
  const textFit = await snapshot(page, gpuPid);
  await setZoom(page, 2);
  const textZoom2 = await snapshot(page, gpuPid);

  // The frame in which a zoom to 200% settles: every text drawn again at 3
  // texels per px. From 100%, centred on the item the interactions use.
  await fitCanvas(page);
  const itemNode = matrix.document.nodes.find((node) => (node as { id: string }).id === ITEM) as { x: number; y: number; width: number; height: number };
  await centreOn(page, { x: itemNode.x + itemNode.width / 2, y: itemNode.y + itemNode.height / 2 });
  const zoomSamples = [];
  for (let i = 0; i <= ZOOM_REPEATS; i += 1) {
    await setZoom(page, 1);
    await settle(page);
    zoomSamples.push(await measure(page, () => setZoom(page, 2)));
  }
  await settle(page);

  // One keystroke in the item's text, at 200%.
  const keySamples = await keystrokes(page);

  // A drag of the item, one step of 8 px at a time, right and then back, so
  // that it stays on the screen.
  const box = await selectedBox(page);
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const turn = Math.ceil((STEP_REPEATS + 1) / 2);
  const offsetAt = (step: number) => 8 * (step <= turn ? step : 2 * turn - step);
  await beginCanvasDrag(page, middle);
  const dragSamples = [];
  for (let i = 1; i <= STEP_REPEATS + 1; i += 1) {
    dragSamples.push(await measure(page, () => movePointerToCanvasPoint(page, { x: middle.x + offsetAt(i), y: middle.y })));
  }
  await releasePointer(page);
  const moved = await selectedBox(page);
  // Within a step: snapping may move the item a few px.
  expect(Math.abs(moved.x - box.x - offsetAt(STEP_REPEATS + 1)), 'how far the drag moved the item from the pointer').toBeLessThan(8);

  // A resize of its box from the right edge, 6 px narrower at a time: the
  // text wraps anew at each step.
  const edge = { x: moved.x + moved.width, y: moved.y + moved.height / 2 };
  await beginCanvasDrag(page, edge);
  const resizeSamples = [];
  for (let i = 1; i <= STEP_REPEATS + 1; i += 1) {
    resizeSamples.push(await measure(page, () => movePointerToCanvasPoint(page, { x: edge.x - 6 * i, y: edge.y })));
  }
  await releasePointer(page);
  // Within a step: snapping may move the last edge a few px.
  const resizedBy = moved.width - (await selectedBox(page)).width;
  expect(Math.abs(resizedBy - 6 * (STEP_REPEATS + 1)), 'how far the resize is from the drag').toBeLessThan(12);

  // The same keystrokes with the item alone in the document: what one text
  // costs, whatever else the document holds.
  const alone = { ...matrix, name: 'alone', document: { ...matrix.document, nodes: [itemNode] }, cells: [] };
  await openReferenceDocument(page, alone);
  await fitCanvas(page);
  await centreOn(page, { x: itemNode.x + itemNode.width / 2, y: itemNode.y + itemNode.height / 2 });
  await setZoom(page, 2);
  await settle(page);
  const aloneKeySamples = await keystrokes(page);

  // The clamp-test headline at 200% and at 600%, where every text of the
  // matrix is drawn at 9 texels per px, or as near as the clamp allows.
  await openReferenceDocument(page, matrix);
  await fitCanvas(page);
  await centreOn(page, CLAMP_INK);
  await setZoom(page, 2);
  await settle(page);
  const clampInkAt2 = await screenInk(page, 'clamp-zoom2');
  const clampSamples = [];
  for (let i = 0; i <= CLAMP_REPEATS; i += 1) {
    if (i > 0) {
      await setZoom(page, 2);
      await settle(page);
    }
    clampSamples.push(await measure(page, () => setZoom(page, 6)));
  }
  const clampTextures = await snapshot(page, gpuPid);
  const clampInkAt6 = await screenInk(page, 'clamp-zoom6');

  const measures: Record<string, unknown> = {
      zoomSettle: summarise(zoomSamples),
      keystroke: summarise(keySamples),
      keystrokeItemAlone: summarise(aloneKeySamples),
      drag: summarise(dragSamples),
      resize: summarise(resizeSamples),
      textAtFit: delta(textFit, emptyFit),
      textAtZoom2: delta(textZoom2, emptyZoom2),
      textAtZoom6: delta(clampTextures, emptyZoom6),
      clamp: {
        settle: summarise(clampSamples),
        largestTextureAtZoom6: clampTextures.textures.largest,
        inkAtZoom2: clampInkAt2,
        inkAtZoom6: clampInkAt6,
      },
  };
  const raw: Record<string, unknown> = { emptyFit, emptyZoom2, emptyZoom6, textFit, textZoom2, clampTextures };
  const write = () => writePart('perf', { environment: { ...environment, viewport: page.viewportSize() }, measures, raw });
  // Written now as well: the canvas ladder may take the GPU process down.
  write();

  // The largest canvas that shows: alone, and with two more of its size alive.
  await openReferenceDocument(page, empty);
  const single = await canvasLadder(page, 1, (results) => {
    raw.single = results;
    write();
  });
  const triple = await canvasLadder(page, 3, (results) => {
    raw.triple = results;
    write();
  });
  const largest = (results: CanvasLimitResult[]) => {
    const shown = results.filter((result) => result.shows && result.frameMs <= LONG_STALL_MS);
    const last = shown.at(-1);
    return last ? { width: last.width, height: last.height, texels: last.width * last.height, frameMs: last.frameMs } : null;
  };
  measures.largestCanvas = { alone: largest(single), withTwoMore: largest(triple), longStallMs: LONG_STALL_MS };
  raw.single = single;
  raw.triple = triple;
  write();
});
