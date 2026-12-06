/**
 * Reads the editor through its test harness, `window.__BB_TEST__`'s
 * `state()` and `point()` (src/editor/rendering/stage/testHarness), which only the
 * e2e build holds. The harness's synthetic pointer dispatcher is wrapped in
 * `canvas.ts`.
 */
import type { Page } from '@playwright/test';

// Declares `window.__BB_TEST__` for the callbacks below, which run in the page.
import type { BBTestApi } from '../../src/editor/rendering/stage/testHarness/canvasTestApi';
import type {
  BBTestPointUse,
  BBTestState,
  BBTestTarget,
} from '../../src/editor/rendering/stage/testHarness/types';

export type { BBTestState };

interface PagePoint {
  x: number;
  y: number;
}

const MAX_READS = 10;

/**
 * Calls `read` in the page until two calls in a row, a task apart, give the
 * same answer, and returns it. The Pixi scene commits a task after the
 * stage's React state, so a single read can see a mounted label or a point
 * one commit behind the rest; two reads that agree have seen both settle.
 * After MAX_READS reads it returns the last.
 */
async function readSettled<T>(page: Page, read: () => Promise<T>): Promise<T> {
  let previous = await read();
  for (let i = 1; i < MAX_READS; i += 1) {
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
    const next = await read();
    if (JSON.stringify(next) === JSON.stringify(previous)) return next;
    previous = next;
  }
  return previous;
}

function readOnce(page: Page): Promise<BBTestState> {
  return page.evaluate(() => {
    const api: BBTestApi | undefined = window.__BB_TEST__;
    const state = api?.state;
    if (!state) throw new Error('The test harness is not installed: is this the e2e build (VITE_BB_TEST=1)?');
    return state();
  });
}

/** What the editor shows, once it has settled (see readSettled). */
export function readState(page: Page): Promise<BBTestState> {
  return readSettled(page, () => readOnce(page));
}

/** Whether the harness is in and the renderer has started, without waiting for either. */
export function isEditorReady(page: Page): Promise<boolean> {
  return page.evaluate(() => window.__BB_TEST__?.state?.().ready ?? false);
}

/**
 * The page coordinates of a target: a mounted label ('handle:top-left',
 * 'group-handle:rotater', 'vertex:2', 'crop-handle:bottom-right', ...), a
 * canvas point, or `{ item: id }` (the middle of the item's turned box). A
 * 'press' point must be on the canvas, not under a panel; a 'move' point may
 * be anywhere. Throws when a label is not mounted exactly once.
 */
export function pointOf(page: Page, target: BBTestTarget, use: BBTestPointUse = 'press'): Promise<PagePoint> {
  return readSettled(page, () =>
    page.evaluate(
      ([pointTarget, pointUse]) => {
        const point = window.__BB_TEST__?.point;
        if (!point) throw new Error('The test harness is not installed: is this the e2e build (VITE_BB_TEST=1)?');
        return point(pointTarget, pointUse);
      },
      [target, use] as const,
    ),
  );
}

/**
 * Page coordinates of canvas points, all read in one call so they share one
 * pan and zoom. Moves may go anywhere, so nothing is refused.
 */
export function canvasPointsToPage(page: Page, points: PagePoint[]): Promise<PagePoint[]> {
  return readSettled(page, () =>
    page.evaluate((canvasPoints) => {
      const point = window.__BB_TEST__?.point;
      if (!point) throw new Error('The test harness is not installed: is this the e2e build (VITE_BB_TEST=1)?');
      return canvasPoints.map((canvasPoint) => point(canvasPoint, 'move'));
    }, points),
  );
}

export async function canvasPointToPage(page: Page, point: PagePoint): Promise<PagePoint> {
  const [target] = await canvasPointsToPage(page, [point]);
  return target;
}

/**
 * The pan a pan gesture leaves: the view's pan before it, `before`, moved by
 * the pointer's travel in page px, on whole device pixels as the editor keeps
 * its pan. Worked out here, not by the editor's own rounding.
 */
export async function pannedBy(
  page: Page,
  before: { panX: number; panY: number },
  travel: PagePoint,
): Promise<{ panX: number; panY: number }> {
  const ratio = await page.evaluate(() => window.devicePixelRatio);
  const onDevicePixels = (value: number) => Math.round(value * ratio) / ratio;
  return { panX: onDevicePixels(before.panX + travel.x), panY: onDevicePixels(before.panY + travel.y) };
}

/** A single item's box handles are drawn. */
export function hasShapeHandles(state: BBTestState): boolean {
  return state.mounted.includes('handle:top-left');
}

/** A line's vertex handles are drawn. */
export function hasLineHandles(state: BBTestState): boolean {
  return state.mounted.includes('line-selection-overlay');
}

/** The multi-selection overlay is drawn. */
export function hasGroupOverlay(state: BBTestState): boolean {
  return state.mounted.includes('multi-selection-overlay');
}

/** Whether the scene draws a node with this label (see BBTestState.mounted). */
export async function isMounted(page: Page, label: string): Promise<boolean> {
  return (await readState(page)).mounted.includes(label);
}

/**
 * Screen distances, in page pixels, between the handles of a drawn box
 * labelled `<prefix>:<name>` ('handle', 'group-handle', 'crop-full-handle'):
 * its width (top-left to top-right handle) and the rotater's distance from
 * the top edge (top-centre handle to rotater).
 */
export async function handleDistances(page: Page, prefix: string) {
  const [topLeft, topRight, topCenter, rotater] = await Promise.all(
    ['top-left', 'top-right', 'top-center', 'rotater'].map((name) => pointOf(page, `${prefix}:${name}`, 'move')),
  );
  return {
    width: Math.hypot(topRight.x - topLeft.x, topRight.y - topLeft.y),
    rotaterOffset: Math.hypot(rotater.x - topCenter.x, rotater.y - topCenter.y),
  };
}
