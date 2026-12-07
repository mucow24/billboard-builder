/** Gestures on the canvas: the in-page dispatcher's helpers, and real-mouse presses at the points the harness gives. */
import type { Page } from '@playwright/test';

import { expect, test } from './test';
import type { ResizeHandle } from '../../src/editor/geometry/handles';
import { canvasPointToPage, pointOf, readState } from './harness';

export interface CanvasPoint {
  x: number;
  y: number;
}

/**
 * Yield until React has committed any pending state from the most recent
 * Playwright action (toolbar click, keyboard event, etc).  We post a task
 * via `setTimeout(0)` after a paint frame — that gives React's scheduler
 * room to process its work queue including any concurrent-mode deferrals.
 *
 * NOTE: this only synchronizes Playwright→React; it is not a workaround
 * for the in-page dispatch path, which is race-free by construction.
 */
export async function flushCanvasFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() =>
            // setTimeout posts a macrotask, which runs after any React
            // microtask-flush triggered by the rAF callback.
            setTimeout(() => resolve(), 0),
          ),
        ),
      ),
  );
}

// ── ID-based canvas interactions (race-free, in-page dispatch) ───────────────
//
// These thunk through `window.__BB_TEST__` (set up by `useCanvasTestApi`)
// so coordinate computation and event dispatch happen atomically inside
// one `page.evaluate` callback.  No two-RPC race against viewport / layout
// shifts.  See `src/editor/rendering/stage/testHarness/canvasTestApi.ts`.

/** Modifier keys and mouse button of a press: the canvas helpers' own options. */
export interface ClickOpts {
  shiftKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  /** Mouse button: 0 = left (default), 1 = middle, 2 = right. */
  button?: number;
}

export interface DragOpts extends ClickOpts {
  /** Number of intermediate pointer moves between down and up. */
  steps?: number;
}

interface DoubleClickOpts extends ClickOpts {
  /**
   * How long (ms) the page gets after the first click before the second is
   * dispatched, for a test that needs what the first click brings up (the
   * selection handles) to be there. The second click still carries a user's
   * timing (`dispatchDoubleClick` in canvasTestApi.ts).
   */
  waitMs?: number;
}

export type HandleName =
  | ResizeHandle
  | 'rotater'
  | 'line-start'
  | 'line-end'
  | `polygon-vertex-${number}`
  | `polygon-edge-${number}`;

/**
 * Each wrapper does a `flushCanvasFrames` *before* it dispatches.
 *
 * Why: prior Playwright actions (toolbar button click, `keyboard.down(' ')`,
 * etc.) trigger React state changes that don't commit until the next frame.
 * The in-page methods read refs that mirror React props — without this
 * flush, a freshly-pressed spacebar isn't reflected in `spacebarHeld` at the
 * moment the synthetic pointerdown dispatches, etc.
 *
 * This is *not* the bandage we removed.  The bandage was sandwich-flushing
 * around `clickCanvas` to paper over coord/dispatch races that no longer
 * exist with in-page atomicity.  The flush here only synchronizes Playwright
 * → React; the in-page dispatch is still race-free.
 */

/** The editor's double-click limit (`DOUBLE_CLICK_MS` in itemDoubleClick.ts): presses this far apart (ms) or more are two clicks. */
const EDITOR_DOUBLE_CLICK_MS = 400;

// Per-page, per-item memory of the last clickItem time, used to avoid
// accidentally triggering the editor's 400ms double-click detection.  The
// editor pairs two presses only when both are on the same item (a press on
// another item in between breaks the pair), so keying this map by item id
// waits in every case the editor would pair, and sometimes when it would not.
//
// CDP-driven `page.mouse.click` was naturally throttled by ~tens of ms per
// command, so the test never bumped into the 400ms threshold.  Our in-page
// dispatch is sub-millisecond, exposing the race.  The wait is the editor's
// limit and a margin.
const DOUBLE_CLICK_THRESHOLD_MS = EDITOR_DOUBLE_CLICK_MS + 10;

const lastItemClickAt = new WeakMap<Page, Map<string, number>>();

async function avoidSameItemDoubleClick(page: Page, id: string) {
  const map = lastItemClickAt.get(page);
  const last = map?.get(id);
  if (last !== undefined) {
    const elapsed = Date.now() - last;
    const remaining = DOUBLE_CLICK_THRESHOLD_MS - elapsed;
    if (remaining > 0) await page.waitForTimeout(remaining);
  }
}

function recordItemClick(page: Page, id: string) {
  let map = lastItemClickAt.get(page);
  if (!map) {
    map = new Map();
    lastItemClickAt.set(page, map);
  }
  map.set(id, Date.now());
}

export async function clickItem(page: Page, id: string, opts: ClickOpts = {}) {
  await avoidSameItemDoubleClick(page, id);
  await flushCanvasFrames(page);
  await page.evaluate(
    ({ id, opts }) => {
      const api = window.__BB_TEST__;
      if (!api?.clickItem) {
        throw new Error('__BB_TEST__.clickItem is not available — is this the e2e build (VITE_BB_TEST=1)?');
      }
      return api.clickItem(id, opts);
    },
    { id, opts },
  );
  recordItemClick(page, id);
}

/**
 * Records on the test, as a `double-click-wait` annotation, a double-click
 * whose second press the page got to 400 ms or more after its first. It is a
 * double-click all the same (see doubleClickItem); while the editor timed a
 * press by its own clock it was two clicks, and the test failed (B74 in
 * docs/reviews/bug-followups.md). Read the annotations in the run's JSON
 * report (test-results/e2e-report.json): they say where a machine is that
 * slow.
 */
function noteSlowDoubleClick(where: string, betweenMs: number) {
  if (betweenMs >= EDITOR_DOUBLE_CLICK_MS) {
    test.info().annotations.push({
      type: 'double-click-wait',
      description: `${where}: the page took ${Math.round(betweenMs)} ms between the two presses`,
    });
  }
}

/**
 * A double-click on the item's centre. Its two presses carry a user's timing
 * however long the page takes over the first one (`dispatchDoubleClick` in
 * canvasTestApi.ts).
 */
export async function doubleClickItem(page: Page, id: string, opts: DoubleClickOpts = {}) {
  // The first click of the double-click pair must NOT form a double-click with
  // a prior single click on the same item — otherwise the editor fires
  // double-click on (prior + first) and the second click is just a stray
  // single click. Wait past the editor's 400ms threshold first.
  await avoidSameItemDoubleClick(page, id);
  await flushCanvasFrames(page);
  const betweenMs = await page.evaluate(
    ({ id, opts }) => {
      const api = window.__BB_TEST__;
      if (!api?.doubleClickItem) {
        throw new Error('__BB_TEST__.doubleClickItem is not available');
      }
      return api.doubleClickItem(id, opts);
    },
    { id, opts },
  );
  noteSlowDoubleClick(`on ${id}`, betweenMs);
  // The editor uses up its press record (lastItemPress) on a double-click. Clear our tracked entry
  // so the next clickItem() doesn't wait unnecessarily.
  lastItemClickAt.get(page)?.delete(id);
}

export async function dragItemTo(
  page: Page,
  id: string,
  canvasX: number,
  canvasY: number,
  opts: DragOpts = {},
) {
  // The drag's pointerdown lands at the item's current center, hitting the
  // item's onMouseDown handler — same double-click pitfall as clickItem.
  await avoidSameItemDoubleClick(page, id);
  await flushCanvasFrames(page);
  await page.evaluate(
    ({ id, canvasX, canvasY, opts }) => {
      const api = window.__BB_TEST__;
      if (!api?.dragItemTo) {
        throw new Error('__BB_TEST__.dragItemTo is not available');
      }
      return api.dragItemTo(id, canvasX, canvasY, opts);
    },
    { id, canvasX, canvasY, opts },
  );
  recordItemClick(page, id);
}

export async function dragHandle(
  page: Page,
  itemId: string,
  handle: HandleName,
  dx: number,
  dy: number,
  opts: DragOpts = {},
) {
  await flushCanvasFrames(page);
  await page.evaluate(
    ({ itemId, handle, dx, dy, opts }) => {
      const api = window.__BB_TEST__;
      if (!api?.dragHandle) {
        throw new Error('__BB_TEST__.dragHandle is not available');
      }
      return api.dragHandle(itemId, handle, dx, dy, opts);
    },
    { itemId, handle, dx, dy, opts },
  );
}

export async function clickEmptyCanvas(page: Page, point: CanvasPoint, opts: ClickOpts = {}) {
  await flushCanvasFrames(page);
  await page.evaluate(
    ({ point, opts }) => {
      const api = window.__BB_TEST__;
      if (!api?.clickEmptyCanvas) {
        throw new Error('__BB_TEST__.clickEmptyCanvas is not available');
      }
      return api.clickEmptyCanvas(point.x, point.y, opts);
    },
    { point, opts },
  );
}

export async function dragEmptyCanvas(
  page: Page,
  from: CanvasPoint,
  to: CanvasPoint,
  opts: DragOpts = {},
) {
  await flushCanvasFrames(page);
  await page.evaluate(
    ({ from, to, opts }) => {
      const api = window.__BB_TEST__;
      if (!api?.dragEmptyCanvas) {
        throw new Error('__BB_TEST__.dragEmptyCanvas is not available');
      }
      return api.dragEmptyCanvas(from.x, from.y, to.x, to.y, opts);
    },
    { from, to, opts },
  );
}

export async function wheelAt(
  page: Page,
  point: CanvasPoint,
  deltaY: number,
  deltaX = 0,
) {
  await flushCanvasFrames(page);
  await page.evaluate(
    ({ point, deltaY, deltaX }) => {
      const api = window.__BB_TEST__;
      if (!api?.wheelAt) {
        throw new Error('__BB_TEST__.wheelAt is not available');
      }
      api.wheelAt(point.x, point.y, deltaY, deltaX);
    },
    { point, deltaY, deltaX },
  );
}

// ── Coord-based double-click ────────────────────────────────────────────────
// Used by tests that intentionally click at a coordinate (e.g. inside a crop
// preview) rather than on a known fixture item.  Delegates to the in-page
// test API for race-free dispatch, and for a user's timing between the two
// presses, as doubleClickItem does.

export async function doubleClickCanvas(page: Page, point: CanvasPoint) {
  await flushCanvasFrames(page);
  const betweenMs = await page.evaluate(
    ({ point }) => {
      const api = window.__BB_TEST__;
      if (!api?.doubleClickCanvas) {
        throw new Error('__BB_TEST__.doubleClickCanvas is not available');
      }
      return api.doubleClickCanvas(point.x, point.y);
    },
    { point },
  );
  noteSlowDoubleClick(`at ${Math.round(point.x)}, ${Math.round(point.y)}`, betweenMs);
}

const MODIFIER_TO_OPT: Record<'Shift' | 'Control' | 'Alt' | 'Meta', keyof ClickOpts> = {
  Shift: 'shiftKey',
  Control: 'ctrlKey',
  Alt: 'altKey',
  Meta: 'metaKey',
};

export async function dragCanvasWithModifier(
  page: Page,
  modifierKey: 'Shift' | 'Control' | 'Alt' | 'Meta',
  from: CanvasPoint,
  to: CanvasPoint,
  steps = 18,
) {
  const opts: DragOpts = { steps, [MODIFIER_TO_OPT[modifierKey]]: true };
  await dragEmptyCanvas(page, from, to, opts);
}

export async function beginCanvasDrag(page: Page, from: CanvasPoint) {
  await flushCanvasFrames(page);
  await page.evaluate(
    ({ from }) => {
      const api = window.__BB_TEST__;
      if (!api?.beginDrag) {
        throw new Error('__BB_TEST__.beginDrag is not available');
      }
      api.beginDrag(from.x, from.y);
    },
    { from },
  );
}

export async function movePointerToCanvasPoint(page: Page, destination: CanvasPoint) {
  await page.evaluate(
    ({ destination }) => {
      const api = window.__BB_TEST__;
      if (!api?.movePointerCanvas) {
        throw new Error('__BB_TEST__.movePointerCanvas is not available');
      }
      api.movePointerCanvas(destination.x, destination.y);
    },
    { destination },
  );
}

export async function releasePointer(page: Page) {
  await page.evaluate(() => {
    const api = window.__BB_TEST__;
    if (!api?.releaseDrag) {
      throw new Error('__BB_TEST__.releaseDrag is not available');
    }
    api.releaseDrag();
  });
  await waitForGestureEnd(page);
}

/**
 * Waits for any active interaction session to finalize. The session is
 * settled when sessionKind is null (no session) or 'image-crop' (crop mode
 * persists across handle drags within the crop session).
 */
async function waitForGestureEnd(page: Page) {
  await expect.poll(async () => {
    const kind = (await readState(page)).sessionKind;
    return kind === null || kind === undefined || kind === 'image-crop';
  }).toBe(true);
}

// Real-mouse gestures. Page points are rounded: the canvas opens at a zoom of
// about 0.28, and a fractional mouse position is not one a user can make.

function roundPoint(point: CanvasPoint): CanvasPoint {
  return { x: Math.round(point.x), y: Math.round(point.y) };
}

/** Moves the real mouse to a page point and presses a button there. */
export async function pressAtPagePoint(page: Page, at: CanvasPoint, button: 'left' | 'middle' = 'left') {
  const { x, y } = roundPoint(at);
  await page.mouse.move(x, y);
  await page.mouse.down({ button });
}

/**
 * A real press on a handle the scene draws, by its label ('handle:middle-right',
 * 'group-handle:rotater', 'crop-handle:top-left', ...). Fails when a panel covers it.
 */
export async function pressHandle(page: Page, label: string) {
  await pressAtPagePoint(page, await pointOf(page, label));
}

/** Moves the real mouse, in steps, to a canvas point. */
export async function moveMouseToCanvasPoint(page: Page, destination: CanvasPoint, steps = 8) {
  const { x, y } = roundPoint(await canvasPointToPage(page, destination));
  await page.mouse.move(x, y, { steps });
}

/** Releases the real mouse and waits for the gesture to end. */
export async function releaseMouse(page: Page, button: 'left' | 'middle' = 'left') {
  await page.mouse.up({ button });
  await waitForGestureEnd(page);
}

/** A real drag of a handle the scene draws (see pressHandle) to a canvas point. */
export async function dragHandleToCanvasPoint(page: Page, label: string, destination: CanvasPoint) {
  await pressHandle(page, label);
  await moveMouseToCanvasPoint(page, destination);
  await releaseMouse(page);
}

/**
 * A real press on a selected item, as a user grabs a selection to drag it,
 * at the middle of its box. Returns that point in canvas coordinates.
 */
export async function pressSelectedItem(page: Page, itemId: string): Promise<CanvasPoint> {
  const item = (await readState(page)).selectedItems.find((candidate) => candidate.id === itemId);
  if (!item) {
    throw new Error(`${itemId} is not selected.`);
  }
  const xs = item.outlinePoints.map((point) => point.x);
  const ys = item.outlinePoints.map((point) => point.y);
  const middle = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  await pressAtPagePoint(page, await pointOf(page, middle));
  return middle;
}

/**
 * Drags the selection with a real press on one of its items, by the travel
 * that takes the selection frame's centre to `frameCenterDestination`.
 */
export async function dragSelectionFrameTo(page: Page, itemId: string, frameCenterDestination: CanvasPoint) {
  const frame = (await readState(page)).groupFrame;
  if (!frame) {
    throw new Error('Expected a selection frame.');
  }
  const grab = await pressSelectedItem(page, itemId);
  await moveMouseToCanvasPoint(page, {
    x: grab.x + frameCenterDestination.x - frame.center.x,
    y: grab.y + frameCenterDestination.y - frame.center.y,
  });
  await releaseMouse(page);
}

export async function middleDragCanvas(page: Page, from: CanvasPoint, to: CanvasPoint, steps = 18) {
  // Middle-button gestures use real CDP mouse events. Pixi v8's federated
  // event dispatcher treats CDP-routed middle-button pointerdowns differently
  // from synthesized PointerEvents — CDP middle-button events skip the
  // handle's onMouseDown (which only fires for left button), so the gesture
  // bubbles to the item's pan branch. Synthesizing a PointerEvent(button:1)
  // and dispatching it on the canvas instead routes through the handle,
  // starting a resize. Use the real input pipeline here to preserve pan
  // semantics for VP-06 and any other middle-drag-on-handle test.
  const start = await canvasPointToPage(page, from);
  const end = await canvasPointToPage(page, to);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(end.x, end.y, { steps });
  await page.mouse.up({ button: 'middle' });
}
