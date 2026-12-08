/**
 * In-page test API exposed on `window.__BB_TEST__`.
 *
 * Why this exists: e2e tests previously dispatched canvas clicks via
 * Playwright's `page.mouse.click(x, y)`, computing screen coords from a
 * separate `evaluate` that read viewport state.  That two-RPC pattern races
 * against React commits and layout shifts — the coord read and the dispatch
 * are not atomic, so anything that moves the canvas between them lands the
 * click on the wrong canvas point.
 *
 * The methods here run inside `page.evaluate` callbacks: they read the
 * latest viewport/items refs and dispatch a synthesized PointerEvent on the
 * `<canvas>` in a single JS frame.  No race window.
 *
 * Tests target items by id (which fixtures already provide) instead of by
 * pixel position, eliminating fragility against zoom, pan, rotation, and
 * layout changes.
 */
import { useEffect, useRef } from 'react';

import type { CanvasItem } from '../../../document/documentTypes';
import { isLineItem } from '../../../document/polygonVertices';
import type { Point } from '../../../geometry/renderBox';
import { getItemAABB } from '../../../geometry/itemBounds';
import type { BBTestHarness } from './types';
import type { StageHandle } from '../../interaction/stageTypes';
import { toViewportPoint } from '../viewport/viewportMath';
import { getShapeOverlayHandlePoints, hasTransformBox } from '../overlays/overlayGeometry';
export type ResizeHandleName =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'middle-left'
  | 'middle-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export type HandleName =
  | ResizeHandleName
  | 'rotater'
  | 'line-start'
  | 'line-end'
  // Vertex handle / edge "+" insert disc of a selected polygon, by index.
  | `polygon-vertex-${number}`
  | `polygon-edge-${number}`;

export interface ClickOpts {
  shiftKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  /** Mouse button: 0 = left (default), 1 = middle, 2 = right. */
  button?: number;
}

export interface DragOpts extends ClickOpts {
  /** Number of intermediate `pointermove` events between down and up. */
  steps?: number;
}

export interface DoubleClickOpts extends ClickOpts {
  /**
   * How long (ms) the page gets after the first click before the second is
   * dispatched, for a test that needs what the first click brings up (the
   * selection handles) to be there. It does not move the time the second
   * click carries (see `dispatchDoubleClick`).
   */
  waitMs?: number;
}

export interface BBTestApi extends Partial<BBTestHarness> {
  /** True once the Pixi `<Application>` has initialized and its canvas is in the DOM. */
  rendererReady?: () => boolean;
  /** Click the center of the item with the given id. */
  clickItem?: (id: string, opts?: ClickOpts) => Promise<void>;
  /**
   * A double-click on the item's centre, timed as a user makes one (see
   * `dispatchDoubleClick`). Resolves to how long the page took between its
   * two presses (ms).
   */
  doubleClickItem?: (id: string, opts?: DoubleClickOpts) => Promise<number>;
  /** Drag the item from its current center to (canvasX, canvasY) in canvas coordinates. */
  dragItemTo?: (id: string, canvasX: number, canvasY: number, opts?: DragOpts) => Promise<void>;
  /**
   * Drag a resize / rotate / line-endpoint handle of an item by (dx, dy)
   * in canvas-space pixels; coords are computed from item geometry.
   */
  dragHandle?: (
    itemId: string,
    handle: HandleName,
    dx: number,
    dy: number,
    opts?: DragOpts,
  ) => Promise<void>;
  /** Click an empty canvas point (e.g. to deselect, or start a marquee gesture). */
  clickEmptyCanvas?: (canvasX: number, canvasY: number, opts?: ClickOpts) => Promise<void>;
  /** A double-click on a canvas point, whatever is there: timed, and resolving, as `doubleClickItem`. */
  doubleClickCanvas?: (canvasX: number, canvasY: number, opts?: DoubleClickOpts) => Promise<number>;
  /** Drag between two canvas points without targeting an item (marquee, create-tool, etc.). */
  dragEmptyCanvas?: (
    fromCanvasX: number,
    fromCanvasY: number,
    toCanvasX: number,
    toCanvasY: number,
    opts?: DragOpts,
  ) => Promise<void>;
  /**
   * Start a drag at a canvas point.  Use with `movePointerCanvas` and
   * `releaseDrag` for tests that need to inspect mid-drag state.
   */
  beginDrag?: (canvasX: number, canvasY: number, opts?: ClickOpts & { button?: number }) => void;
  /** Move the pointer to a canvas point (during an in-progress drag, or as a hover). */
  movePointerCanvas?: (canvasX: number, canvasY: number, opts?: ClickOpts) => void;
  /** Release the pointer at its last known position. */
  releaseDrag?: (opts?: ClickOpts & { button?: number }) => void;
  /**
   * Dispatch a wheel event on the canvas at the given canvas point.  Tests
   * that previously called `page.mouse.wheel` need this — the Playwright
   * mouse cursor is no longer kept in sync with the canvas (we dispatch
   * synthetically), so a CDP wheel lands at (0,0) and gets ignored.
   */
  wheelAt?: (canvasX: number, canvasY: number, deltaY: number, deltaX?: number) => void;
  /** [Diagnostic] Read the current held-modifier state mirrored from window keyboard events. */
  _heldModifiers?: () => { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean };
}

declare global {
  interface Window {
    __BB_TEST__?: BBTestApi;
  }
}

interface UseCanvasTestApiParams {
  stageRef: React.RefObject<StageHandle | null>;
  renderedItems: CanvasItem[];
  pan: Point;
  zoom: number;
  /** Set to true once Pixi `<Application>`'s `onInit` has fired. */
  rendererReady: boolean;
}

export function useCanvasTestApi({
  stageRef,
  renderedItems,
  pan,
  zoom,
  rendererReady,
}: UseCanvasTestApiParams) {
  // Mirror inputs into refs so the registered methods always observe the
  // current values.  Re-registering on every render would churn `__BB_TEST__`
  // and risk dropping a method between cleanup and re-add; refs avoid that.
  const stageRefRef = useRef(stageRef);
  stageRefRef.current = stageRef;
  const renderedItemsRef = useRef(renderedItems);
  renderedItemsRef.current = renderedItems;
  const panRef = useRef(pan);
  panRef.current = pan;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const rendererReadyRef = useRef(rendererReady);
  rendererReadyRef.current = rendererReady;

  useEffect(() => {
    // Mirror Playwright's modifier-key state so synthetic events carry the
    // right shiftKey/ctrlKey/altKey/metaKey when the test does
    // `page.keyboard.down('Shift')` then calls `clickItem(...)` without
    // passing an explicit modifier.  KeyboardEvent already exposes the full
    // post-event state via `.getModifierState()`, so we don't need to track
    // each key individually — just snapshot from the latest event.
    const heldModifiers = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
    const onKey = (e: KeyboardEvent) => {
      heldModifiers.shiftKey = e.getModifierState('Shift');
      heldModifiers.ctrlKey = e.getModifierState('Control');
      heldModifiers.altKey = e.getModifierState('Alt');
      heldModifiers.metaKey = e.getModifierState('Meta');
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);

    function applyHeldModifiers(opts: ClickOpts): ClickOpts {
      // Caller-provided modifier flags override the held state.
      return {
        button: opts.button,
        shiftKey: opts.shiftKey ?? heldModifiers.shiftKey,
        ctrlKey: opts.ctrlKey ?? heldModifiers.ctrlKey,
        altKey: opts.altKey ?? heldModifiers.altKey,
        metaKey: opts.metaKey ?? heldModifiers.metaKey,
      };
    }

    function getCanvas(): HTMLCanvasElement | null {
      const node = stageRefRef.current.current?.getCanvasElement() ?? null;
      // StageHandle.getCanvasElement returns HTMLCanvasElement here,
      // but its return type is the broader Element. Narrow without an unsafe cast.
      return node instanceof HTMLCanvasElement ? node : null;
    }

    function rendererReady(): boolean {
      // Two conditions: Pixi finished `<Application>` init (signaled via
      // onInit → React state → ref), AND the canvas is in the DOM.
      return rendererReadyRef.current && getCanvas() != null;
    }

    function requireCanvas(): HTMLCanvasElement {
      const canvas = getCanvas();
      if (!canvas) {
        throw new Error(
          '__BB_TEST__: Pixi <Application> has not finished initializing — no canvas in DOM.',
        );
      }
      if (!rendererReadyRef.current) {
        throw new Error(
          '__BB_TEST__: Pixi <Application> onInit has not yet fired; events would be dropped.',
        );
      }
      return canvas;
    }

    function findItem(id: string): CanvasItem {
      const item = renderedItemsRef.current.find((i) => i.id === id);
      if (!item) {
        throw new Error(
          `__BB_TEST__: no rendered item with id "${id}". ` +
            `Available: [${renderedItemsRef.current.map((i) => i.id).join(', ')}]`,
        );
      }
      return item;
    }

    function itemCenterCanvas(item: CanvasItem): Point {
      // Use rotation-aware AABB so rotated items still get a center on the
      // visible shape rather than its un-rotated bounding box.
      const box = getItemAABB(item);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }

    function canvasPointToClient(canvasPoint: Point): { clientX: number; clientY: number } {
      const canvas = requireCanvas();
      const viewportPoint = toViewportPoint(canvasPoint, zoomRef.current, panRef.current);
      const rect = canvas.getBoundingClientRect();
      return {
        clientX: rect.left + viewportPoint.x,
        clientY: rect.top + viewportPoint.y,
      };
    }

    function getHandleCanvasPoint(item: CanvasItem, handle: HandleName): Point {
      const polygonHandleMatch = /^polygon-(vertex|edge)-(\d+)$/.exec(handle);
      if (polygonHandleMatch) {
        if (item.kind !== 'polygon') {
          throw new Error(
            `__BB_TEST__: handle "${handle}" requires a polygon item but item "${item.id}" is "${item.kind}"`,
          );
        }
        const index = Number(polygonHandleMatch[2]);
        const vertices = item.vertices;
        if (polygonHandleMatch[1] === 'vertex') {
          const vertex = vertices[index];
          if (!vertex) {
            throw new Error(`__BB_TEST__: polygon "${item.id}" has no vertex ${index}`);
          }
          return { x: vertex.x, y: vertex.y };
        }
        const edgeCount = item.closed ? vertices.length : vertices.length - 1;
        if (index < 0 || index >= edgeCount) {
          throw new Error(`__BB_TEST__: polygon "${item.id}" has no edge ${index}`);
        }
        const a = vertices[index];
        const b = vertices[(index + 1) % vertices.length];
        return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      }
      if (handle === 'line-start' || handle === 'line-end') {
        // A line is an open polygon; its ends are its first and last vertex.
        if (!isLineItem(item)) {
          throw new Error(
            `__BB_TEST__: handle "${handle}" requires a line item but item "${item.id}" is "${item.kind}"`,
          );
        }
        const end = handle === 'line-start' ? item.vertices[0] : item.vertices[item.vertices.length - 1];
        return { x: end.x, y: end.y };
      }
      if (!hasTransformBox(item)) {
        throw new Error(
          `__BB_TEST__: shape handle "${handle}" is not valid for a straight line item`,
        );
      }
      const points = getShapeOverlayHandlePoints(item, zoomRef.current);
      // Polygon handles were fully handled by the regex branch above; TS can't
      // narrow template-literal names away, so assert the remaining shape set.
      return points[handle as ResizeHandleName | 'rotater'];
    }

    // Tracks whether a button is currently pressed in our synthetic gesture.
    // pointermoves dispatched while no button is held must report buttons=0
    // (hover); during a drag they report the held bitmask.  Without this,
    // a hover-pointermove before pointerdown would look like a drag-move
    // and the editor's click-vs-drag heuristics misroute the gesture.
    let pressedButton: number | null = null;

    // Browser `buttons` bitfield doesn't match the `button` enum:
    //   left  (button=0) → bit 0x1
    //   right (button=2) → bit 0x2
    //   middle(button=1) → bit 0x4
    // So `1 << button` is wrong — middle would be 2 (right's bit).  Use a
    // lookup so middle-drag actually presents as the middle button held.
    const BUTTON_TO_BUTTONS_BIT: Record<number, number> = { 0: 1, 1: 4, 2: 2 };
    function buttonsBit(button: number): number {
      return BUTTON_TO_BUTTONS_BIT[button] ?? 1 << button;
    }

    /**
     * `madeAtMs`: the time the events carry (their `timeStamp`), for input a
     * user made earlier than the page gets to dispatch it. Left out, an event
     * carries the time it is built at, as every script-made event does.
     */
    function dispatchPointerEvent(
      type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointerover',
      clientX: number,
      clientY: number,
      opts: ClickOpts,
      madeAtMs?: number,
    ) {
      const madeAt = <E extends Event>(event: E): E =>
        madeAtMs === undefined ? event : Object.defineProperty(event, 'timeStamp', { value: madeAtMs });
      const canvas = requireCanvas();
      // Real browser pointerdowns blur whatever input/button currently has
      // focus.  Our synthetic dispatch doesn't.  Be conservative: only blur
      // toolbar/aside controls so we don't disturb file-picker or other
      // focus-dependent flows.
      if (type === 'pointerdown') {
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          (active.closest('.top-toolbar') ||
            active.closest('aside.canvas-stage-aside') ||
            active.closest('[data-testid="tool-palette"]'))
        ) {
          active.blur();
        }
      }
      const button = opts.button ?? 0;
      let buttons: number;
      if (type === 'pointerdown') {
        pressedButton = button;
        buttons = buttonsBit(button);
      } else if (type === 'pointerup') {
        pressedButton = null;
        buttons = 0;
      } else {
        // pointermove / pointerover
        buttons = pressedButton == null ? 0 : buttonsBit(pressedButton);
      }
      const eventInit = {
        bubbles: true,
        cancelable: true,
        composed: true,
        button: type === 'pointermove' ? -1 : button,
        buttons,
        clientX,
        clientY,
        shiftKey: opts.shiftKey ?? false,
        ctrlKey: opts.ctrlKey ?? false,
        altKey: opts.altKey ?? false,
        metaKey: opts.metaKey ?? false,
      };
      canvas.dispatchEvent(
        madeAt(
          new PointerEvent(type, {
            ...eventInit,
            pointerType: 'mouse',
            pointerId: 1,
            isPrimary: true,
          }),
        ),
      );
      // Real browsers fire BOTH pointer and mouse events for mouse input.
      // The interaction hook hears only the pointer track (its one event
      // source, 4.5), but this API's own button mirror (`onMouseButton`
      // below) reads the mouse track, so the copies stay.
      const mouseType: Record<string, string> = {
        pointerdown: 'mousedown',
        pointermove: 'mousemove',
        pointerup: 'mouseup',
        pointerover: 'mouseover',
      };
      const m = mouseType[type];
      if (m) canvas.dispatchEvent(madeAt(new MouseEvent(m, eventInit)));
    }

    // Yield to the event loop between dispatched events so React can commit
    // state changes triggered by the previous event before the next fires.
    // Specifically: handlers like `useCanvasInteraction`'s window
    // mousemove listener are added by a `useEffect` that depends on session
    // state.  React schedules effect callbacks via `MessageChannel` postMessage
    // (a macrotask), so we need to yield past that — a `setTimeout(0)` queues
    // a macrotask after React's effect flush.  rAF alone isn't enough: it
    // fires before React's macrotask, so the window listener hasn't been
    // installed yet and the next pointermove sails past unhandled.
    function yieldFrame(): Promise<void> {
      // Multiple MessageChannel round-trips.  We avoid requestAnimationFrame
      // because headless Chromium throttles rAF in non-visible windows to
      // ~1/sec, which would push our dispatched clicks past the editor's
      // 400ms double-click window.  React's scheduler also runs on
      // MessageChannel; queueing several macrotasks gives any pending
      // useEffect (e.g. the window mousemove listener registration when
      // a session begins) time to flush before the next event fires.
      return new Promise((resolve) => {
        let count = 0;
        function tick() {
          count++;
          if (count >= 5) {
            resolve();
            return;
          }
          const channel = new MessageChannel();
          channel.port1.onmessage = tick;
          channel.port2.postMessage(null);
        }
        tick();
      });
    }

    /** How long `stageDrawn` waits for a frame that is due (ms): three of a hidden window's one frame a second. */
    const STAGE_DRAWN_LIMIT_MS = 3000;

    /**
     * Resolves once the stage has drawn what it holds: no frame is due
     * (`drawOnChange`). Every press this harness makes waits for it first,
     * before it works out where to press. A handle or an item takes a press
     * where Pixi last drew it, so one that was mounted or moved and not yet
     * drawn (a selection made a moment ago) takes none there, and the press
     * goes to whatever is under it: B97. A
     * user cannot press in that one frame; a dispatched press can, above all
     * in a headless window, whose animation frames come as slowly as one a
     * second. Gives up after `STAGE_DRAWN_LIMIT_MS`, for a page whose frames
     * a test has stopped.
     */
    async function stageDrawn(): Promise<void> {
      const frameDue = () => window.__BB_TEST__?.rendererStats?.frames().due ?? false;
      const deadline = performance.now() + STAGE_DRAWN_LIMIT_MS;
      while (frameDue() && performance.now() < deadline) {
        await new Promise<void>((resolve) => {
          const giveUp = window.setTimeout(resolve, 100);
          requestAnimationFrame(() => {
            window.clearTimeout(giveUp);
            resolve();
          });
        });
      }
      if (frameDue()) {
        // Recorded on the test as a `console-error` annotation: a press that
        // went ahead on a stage not yet drawn is the first thing to know of a
        // test that then fails.
        console.error(`__BB_TEST__: a frame was still due after ${STAGE_DRAWN_LIMIT_MS} ms; pressing anyway.`);
      }
    }

    async function dispatchClick(clientX: number, clientY: number, opts: ClickOpts, madeAtMs?: number) {
      const merged = applyHeldModifiers(opts);
      // pointermove primes Pixi's hover/hit state for the upcoming press.
      // No yield between down and up — keeping these synchronous preserves
      // the editor's double-click cadence (it pairs only presses on the same
      // item, less than 400ms apart).
      // Only a single trailing yield so tests see the post-up commit.
      dispatchPointerEvent('pointermove', clientX, clientY, merged, madeAtMs);
      dispatchPointerEvent('pointerdown', clientX, clientY, merged, madeAtMs);
      dispatchPointerEvent('pointerup', clientX, clientY, merged, madeAtMs);
      await yieldFrame();
    }

    /** A user's pause between the two presses of a double-click (ms): well inside the editor's 400 ms limit. */
    const DOUBLE_CLICK_PAUSE_MS = 150;

    /**
     * Two clicks as a user makes a double-click, at the point `at` gives.
     * The second is dispatched once the page has handled the first
     * (dispatchClick yields), and `waitMs` later when the test asks. On a
     * slow machine that takes longer than a double-click lasts: the first
     * press makes a selection, and a frame draws it. A user does not wait for
     * the page, so the second click carries the time a user makes it at:
     * DOUBLE_CLICK_PAUSE_MS after the first, or now when that is sooner. The
     * editor pairs presses by the time their events carry (B74 in
     * docs/reviews/bug-followups.md). Carrying the time it was built at, the
     * second click made the double-click two clicks wherever the page took
     * 400 ms over the first.
     *
     * Resolves to how long the page did take between the two presses (ms).
     */
    async function dispatchDoubleClick(at: () => { clientX: number; clientY: number }, opts: DoubleClickOpts): Promise<number> {
      const { waitMs = 0, ...clickOpts } = opts;
      const firstMadeAt = performance.now();
      const first = at();
      await dispatchClick(first.clientX, first.clientY, clickOpts, firstMadeAt);
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      // Read again: what the first click did may have moved the point.
      const second = at();
      const betweenMs = performance.now() - firstMadeAt;
      await dispatchClick(second.clientX, second.clientY, clickOpts, firstMadeAt + Math.min(betweenMs, DOUBLE_CLICK_PAUSE_MS));
      return betweenMs;
    }

    async function dispatchDrag(
      from: { clientX: number; clientY: number },
      to: { clientX: number; clientY: number },
      opts: DragOpts,
    ) {
      const merged = applyHeldModifiers(opts);
      const steps = Math.max(1, opts.steps ?? 8);
      dispatchPointerEvent('pointermove', from.clientX, from.clientY, merged);
      dispatchPointerEvent('pointerdown', from.clientX, from.clientY, merged);
      // Yield so React commits the session state and the window mousemove
      // listener is wired before the next event.
      await yieldFrame();
      for (let i = 1; i <= steps; i++) {
        const t = i / (steps + 1);
        dispatchPointerEvent(
          'pointermove',
          from.clientX + (to.clientX - from.clientX) * t,
          from.clientY + (to.clientY - from.clientY) * t,
          merged,
        );
      }
      dispatchPointerEvent('pointermove', to.clientX, to.clientY, merged);
      // Yield once more so all the move-driven state updates commit before
      // pointerup.  Without this, a fast-firing series of moves can race
      // against React batching and the last move's commit may not land
      // before the test reads state.
      await yieldFrame();
      dispatchPointerEvent('pointerup', to.clientX, to.clientY, merged);
      // Final yield so the post-up commit (session cleanup, finalized item
      // state) is visible to the next test step.
      await yieldFrame();
    }

    async function clickItem(id: string, opts: ClickOpts = {}) {
      await stageDrawn();
      const item = findItem(id);
      const { clientX, clientY } = canvasPointToClient(itemCenterCanvas(item));
      await dispatchClick(clientX, clientY, opts);
    }

    async function doubleClickItem(id: string, opts: DoubleClickOpts = {}) {
      // Before the first press only: the second keeps a double-click's pace.
      await stageDrawn();
      // Re-resolve the item position before each click. If something between
      // the two clicks shifts the item's document position (e.g. a layout
      // commit, a viewport pan, or a stray gesture commit during React's
      // batched flush), the second click still lands on the item's actual
      // current center — not where it was before the first click.
      return dispatchDoubleClick(() => canvasPointToClient(itemCenterCanvas(findItem(id))), opts);
    }

    async function dragItemTo(id: string, canvasX: number, canvasY: number, opts: DragOpts = {}) {
      await stageDrawn();
      const item = findItem(id);
      const from = canvasPointToClient(itemCenterCanvas(item));
      const to = canvasPointToClient({ x: canvasX, y: canvasY });
      await dispatchDrag(from, to, opts);
    }

    async function dragHandle(
      itemId: string,
      handle: HandleName,
      dx: number,
      dy: number,
      opts: DragOpts = {},
    ) {
      await stageDrawn();
      const item = findItem(itemId);
      const fromCanvas = getHandleCanvasPoint(item, handle);
      const from = canvasPointToClient(fromCanvas);
      const to = canvasPointToClient({ x: fromCanvas.x + dx, y: fromCanvas.y + dy });
      await dispatchDrag(from, to, opts);
    }

    async function clickEmptyCanvas(canvasX: number, canvasY: number, opts: ClickOpts = {}) {
      await stageDrawn();
      const { clientX, clientY } = canvasPointToClient({ x: canvasX, y: canvasY });
      await dispatchClick(clientX, clientY, opts);
    }

    async function doubleClickCanvas(canvasX: number, canvasY: number, opts: DoubleClickOpts = {}) {
      await stageDrawn();
      return dispatchDoubleClick(() => canvasPointToClient({ x: canvasX, y: canvasY }), opts);
    }

    async function dragEmptyCanvas(
      fromCanvasX: number,
      fromCanvasY: number,
      toCanvasX: number,
      toCanvasY: number,
      opts: DragOpts = {},
    ) {
      await stageDrawn();
      const from = canvasPointToClient({ x: fromCanvasX, y: fromCanvasY });
      const to = canvasPointToClient({ x: toCanvasX, y: toCanvasY });
      await dispatchDrag(from, to, opts);
    }

    // ── Pause-able drag (for tests that inspect mid-drag state) ─────────
    // Each method is its own page.evaluate from the test side; between
    // calls Playwright can poll session state.  The "last pointer" is
    // tracked here so releaseDrag can complete the gesture without the
    // caller re-supplying coordinates.
    let lastPointerClient: { clientX: number; clientY: number; opts: ClickOpts } | null = null;

    function beginDrag(canvasX: number, canvasY: number, opts: ClickOpts = {}) {
      const merged = applyHeldModifiers(opts);
      const { clientX, clientY } = canvasPointToClient({ x: canvasX, y: canvasY });
      dispatchPointerEvent('pointermove', clientX, clientY, merged);
      dispatchPointerEvent('pointerdown', clientX, clientY, merged);
      lastPointerClient = { clientX, clientY, opts: merged };
    }

    function movePointerCanvas(canvasX: number, canvasY: number, opts: ClickOpts = {}) {
      const merged = applyHeldModifiers(opts);
      const { clientX, clientY } = canvasPointToClient({ x: canvasX, y: canvasY });
      dispatchPointerEvent('pointermove', clientX, clientY, merged);
      lastPointerClient = { clientX, clientY, opts: merged };
    }

    function releaseDrag(opts: ClickOpts = {}) {
      if (!lastPointerClient) {
        throw new Error('__BB_TEST__: releaseDrag called without a prior beginDrag/movePointerCanvas');
      }
      const merged = applyHeldModifiers({ ...lastPointerClient.opts, ...opts });
      dispatchPointerEvent('pointerup', lastPointerClient.clientX, lastPointerClient.clientY, merged);
      lastPointerClient = null;
    }

    function wheelAt(canvasX: number, canvasY: number, deltaY: number, deltaX = 0) {
      const canvas = requireCanvas();
      const { clientX, clientY } = canvasPointToClient({ x: canvasX, y: canvasY });
      const event = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX,
        clientY,
        deltaX,
        deltaY,
        deltaMode: 0,
      });
      canvas.dispatchEvent(event);
    }

    window.__BB_TEST__ = {
      ...window.__BB_TEST__,
      rendererReady,
      clickItem,
      doubleClickItem,
      dragItemTo,
      dragHandle,
      clickEmptyCanvas,
      doubleClickCanvas,
      dragEmptyCanvas,
      beginDrag,
      movePointerCanvas,
      releaseDrag,
      wheelAt,
      _heldModifiers: () => ({ ...heldModifiers }),
    };

    // A press dispatched some other way (with page.mouse) holds its button for the moves dispatched here too: the
    // editor drops a gesture on a move with no button held.
    function onMouseButton(event: MouseEvent) {
      pressedButton = event.type === 'mousedown' ? event.button : null;
    }
    window.addEventListener('mousedown', onMouseButton, true);
    window.addEventListener('mouseup', onMouseButton, true);

    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('mousedown', onMouseButton, true);
      window.removeEventListener('mouseup', onMouseButton, true);
      const api = window.__BB_TEST__;
      if (!api) return;
      delete api.rendererReady;
      delete api.clickItem;
      delete api.doubleClickItem;
      delete api.dragItemTo;
      delete api.dragHandle;
      delete api.clickEmptyCanvas;
      delete api.doubleClickCanvas;
      delete api.dragEmptyCanvas;
      delete api.beginDrag;
      delete api.movePointerCanvas;
      delete api.releaseDrag;
      delete api.wheelAt;
      delete api._heldModifiers;
      if (Object.keys(api).length === 0) {
        delete window.__BB_TEST__;
      }
    };
  }, []);
}
