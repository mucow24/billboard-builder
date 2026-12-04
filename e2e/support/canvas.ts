/**
 * Canvas gestures with the real mouse and keyboard (step C5's pilot): the
 * same names and signatures as the synthetic-dispatcher helpers in
 * `./editor`, so a spec moves to real input by changing its import.
 *
 * Every press and move goes through `page.mouse` at a page point the harness
 * gives (`pointOf`, which refuses a press the canvas would not get), rounded to
 * a whole pixel. Modifiers are held with `page.keyboard`. A drag returns the
 * canvas point it actually reached after rounding: at the opening zoom of
 * about 0.28 one screen pixel is several canvas units.
 *
 * Pairing. The editor pairs two presses on one item less than 400 ms apart
 * (by Date.now) into a double-click. A page clock that only ever moves
 * forward decides it: every press that must not pair is preceded by a jump of
 * a second, and the two presses of a double-click are made with the clock
 * held, so neither depends on how fast the machine is.
 */
import type { Page } from '@playwright/test';

import { expect } from './test';
import type { CanvasPoint, ClickOpts, DragOpts, HandleName } from './editor';
import { isMounted, pointOf, readState } from './harness';

type MouseButton = 'left' | 'middle' | 'right';

const PAIRING_GAP_MS = 1_000;
const DEFAULT_DRAG_STEPS = 8;

/** Where a drag really pressed and released, in canvas coordinates, once its page points were rounded. */
export interface DragReach {
  from: CanvasPoint;
  to: CanvasPoint;
}

interface PageClock {
  offset: number;
  heldAt: number | null;
  realNow: () => number;
}

declare global {
  interface Window {
    __bbE2eClock?: PageClock;
  }
}

/** Installs the page clock if the page has none (a navigation drops it) and applies `change`. */
async function changeClock(page: Page, change: 'advance' | 'hold' | 'release') {
  await page.evaluate(
    ({ change, gap }) => {
      let clock = window.__bbE2eClock;
      if (!clock) {
        const realNow = Date.now.bind(Date);
        const created: PageClock = { offset: 0, heldAt: null, realNow };
        Date.now = () => created.heldAt ?? created.realNow() + created.offset;
        window.__bbE2eClock = created;
        clock = created;
      }
      if (change === 'advance') {
        clock.offset += gap;
      } else if (change === 'hold') {
        clock.heldAt = clock.realNow() + clock.offset;
      } else {
        // Time goes on from where it was held: it never runs backwards.
        clock.heldAt = null;
      }
    },
    { change, gap: PAIRING_GAP_MS },
  );
}

function buttonOf(opts: ClickOpts): MouseButton {
  return opts.button === 1 ? 'middle' : opts.button === 2 ? 'right' : 'left';
}

function modifiersOf(opts: ClickOpts): string[] {
  return [
    opts.shiftKey ? 'Shift' : null,
    opts.ctrlKey ? 'Control' : null,
    opts.altKey ? 'Alt' : null,
    opts.metaKey ? 'Meta' : null,
  ].filter((key): key is string => key !== null);
}

/** Runs `gesture` with the modifiers of `opts` held down. */
async function withModifiers(page: Page, opts: ClickOpts, gesture: () => Promise<void>) {
  const keys = modifiersOf(opts);
  for (const key of keys) await page.keyboard.down(key);
  try {
    await gesture();
  } finally {
    for (const key of [...keys].reverse()) await page.keyboard.up(key);
  }
}

function round(point: CanvasPoint): CanvasPoint {
  return { x: Math.round(point.x), y: Math.round(point.y) };
}

/** Lets the page run its tasks, so React and then the Pixi scene commit what the input changed. */
async function settle(page: Page) {
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

/** The canvas point under a page point, through the viewport the stage shows now. */
async function canvasPointAt(page: Page, at: CanvasPoint): Promise<CanvasPoint> {
  const origin = await pointOf(page, { x: 0, y: 0 }, 'move');
  const { zoom } = (await readState(page)).viewport;
  return { x: (at.x - origin.x) / zoom, y: (at.y - origin.y) / zoom };
}

async function pressPoint(page: Page, target: Parameters<typeof pointOf>[1]): Promise<CanvasPoint> {
  return round(await pointOf(page, target, 'press'));
}

async function movePoint(page: Page, canvasPoint: CanvasPoint): Promise<CanvasPoint> {
  return round(await pointOf(page, canvasPoint, 'move'));
}

async function clickAt(page: Page, at: CanvasPoint, opts: ClickOpts) {
  const button = buttonOf(opts);
  await withModifiers(page, opts, async () => {
    await page.mouse.move(at.x, at.y);
    await page.mouse.down({ button });
    await page.mouse.up({ button });
  });
  await settle(page);
}

/**
 * A press at page point `from`, moves to `to` and a release there. Returns the
 * canvas points pressed and released at, through the viewport before the drag.
 */
async function dragBetween(page: Page, from: CanvasPoint, to: CanvasPoint, opts: DragOpts): Promise<DragReach> {
  const reach = { from: await canvasPointAt(page, from), to: await canvasPointAt(page, to) };
  const button = buttonOf(opts);
  await withModifiers(page, opts, async () => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down({ button });
    await page.mouse.move(to.x, to.y, { steps: opts.steps ?? DEFAULT_DRAG_STEPS });
    await page.mouse.up({ button });
  });
  await waitForGestureEnd(page);
  return reach;
}

/**
 * Waits for any interaction session to end. Crop mode is not a gesture: it
 * stays open across its handle drags.
 */
async function waitForGestureEnd(page: Page) {
  await expect
    .poll(async () => {
      const kind = (await readState(page)).sessionKind;
      return kind === null || kind === 'image-crop';
    })
    .toBe(true);
}

/** The scene label of an item handle, as the dispatcher's handle names call them. */
async function handleLabel(page: Page, handle: HandleName): Promise<string> {
  const polygonHandle = /^polygon-(vertex|edge)-(\d+)$/.exec(handle);
  if (polygonHandle) return `${polygonHandle[1]}:${polygonHandle[2]}`;
  if (handle === 'line-start') return 'vertex:0';
  if (handle === 'line-end') {
    // A line's ends are its first and last vertex; its outline runs through them all.
    const [line] = (await readState(page)).selectedItems;
    if (!line) throw new Error('line-end: no line is selected.');
    return `vertex:${line.outlinePoints.length - 1}`;
  }
  return `handle:${handle}`;
}

export async function clickItem(page: Page, id: string, opts: ClickOpts = {}) {
  await changeClock(page, 'advance');
  await clickAt(page, await pressPoint(page, { item: id }), opts);
}

/**
 * Two presses on the item's middle that pair as a double-click. `pauseMs`
 * waits between them, as a hand does (the selection handles come up first);
 * the held clock still pairs them.
 */
export async function doubleClickItem(page: Page, id: string, opts: ClickOpts = {}, pauseMs = 0) {
  await changeClock(page, 'advance');
  const at = await pressPoint(page, { item: id });
  await changeClock(page, 'hold');
  try {
    await clickAt(page, at, opts);
    if (pauseMs > 0) await page.waitForTimeout(pauseMs);
    await clickAt(page, at, opts);
  } finally {
    await changeClock(page, 'release');
  }
}

/** Drags an item by its middle to a canvas point; returns the points reached (see DragReach). */
export async function dragItemTo(
  page: Page,
  id: string,
  canvasX: number,
  canvasY: number,
  opts: DragOpts = {},
): Promise<DragReach> {
  await changeClock(page, 'advance');
  const from = await pressPoint(page, { item: id });
  return dragBetween(page, from, await movePoint(page, { x: canvasX, y: canvasY }), opts);
}

/**
 * Drags a handle of the selected item by about (dx, dy) canvas units.
 * Returns where the handle was taken: its canvas point moved by the travel
 * the pointer actually made between the rounded press and release points
 * (a gesture keeps the press's offset from the handle).
 */
export async function dragHandle(
  page: Page,
  _itemId: string,
  handle: HandleName,
  dx: number,
  dy: number,
  opts: DragOpts = {},
): Promise<CanvasPoint> {
  await changeClock(page, 'advance');
  const label = await handleLabel(page, handle);
  // The scene draws the handles a task after the selection changes.
  await expect.poll(() => isMounted(page, label), { message: `waiting for ${label} to be drawn` }).toBe(true);
  const exact = await pointOf(page, label, 'press');
  const handleAt = await canvasPointAt(page, exact);
  const from = round(exact);
  const { zoom } = (await readState(page)).viewport;
  const to = round({ x: from.x + dx * zoom, y: from.y + dy * zoom });
  await dragBetween(page, from, to, opts);
  return { x: handleAt.x + (to.x - from.x) / zoom, y: handleAt.y + (to.y - from.y) / zoom };
}

export async function clickEmptyCanvas(page: Page, point: CanvasPoint, opts: ClickOpts = {}) {
  await changeClock(page, 'advance');
  await clickAt(page, await pressPoint(page, point), opts);
}

/** Drags between two canvas points (a marquee, a create tool, a pan); returns the points reached (see DragReach). */
export async function dragEmptyCanvas(
  page: Page,
  from: CanvasPoint,
  to: CanvasPoint,
  opts: DragOpts = {},
): Promise<DragReach> {
  await changeClock(page, 'advance');
  const start = await pressPoint(page, from);
  return dragBetween(page, start, await movePoint(page, to), opts);
}

export async function doubleClickCanvas(page: Page, point: CanvasPoint) {
  await changeClock(page, 'advance');
  const at = await pressPoint(page, point);
  await changeClock(page, 'hold');
  try {
    await clickAt(page, at, {});
    await clickAt(page, at, {});
  } finally {
    await changeClock(page, 'release');
  }
}

export async function dragCanvasWithModifier(
  page: Page,
  modifierKey: 'Shift' | 'Control' | 'Alt' | 'Meta',
  from: CanvasPoint,
  to: CanvasPoint,
  steps = 18,
): Promise<DragReach> {
  const key = { Shift: 'shiftKey', Control: 'ctrlKey', Alt: 'altKey', Meta: 'metaKey' }[modifierKey];
  return dragEmptyCanvas(page, from, to, { steps, [key]: true });
}

export async function middleDragCanvas(page: Page, from: CanvasPoint, to: CanvasPoint, steps = 18) {
  return dragEmptyCanvas(page, from, to, { steps, button: 1 });
}

/** A press that starts a drag, held: follow with movePointerToCanvasPoint and releasePointer. */
export async function beginCanvasDrag(page: Page, from: CanvasPoint) {
  await changeClock(page, 'advance');
  const at = await pressPoint(page, from);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await settle(page);
}

/** Moves the pointer (a button held or not); returns the canvas point reached. */
export async function movePointerToCanvasPoint(page: Page, destination: CanvasPoint): Promise<CanvasPoint> {
  const to = await movePoint(page, destination);
  await page.mouse.move(to.x, to.y, { steps: 2 });
  await settle(page);
  return canvasPointAt(page, to);
}

/** Releases the held button and waits for the gesture to end. */
export async function releasePointer(page: Page, button: MouseButton = 'left') {
  await page.mouse.up({ button });
  await waitForGestureEnd(page);
}
