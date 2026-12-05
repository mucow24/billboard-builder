# E1 spike: window pointer events as the only source of moves and releases

Step E1 of the plan (`docs/reviews/plan-to-a-2026-12-03.md`, track E), from the
design move `INT/G8` and its attack verdict in
`docs/reviews/plan-to-a-2026-12-03-designs.md`. Run on 2026-12-03 against
`f1b7149` (Chromium from Playwright, Pixi.js 8.17.1, Windows 11). Nothing here
changes the app.

**Verdict: PASS.** A window `pointermove` / `pointerup` listener saw every
move and every release that Pixi's stage handlers saw: 2,007 of 2,007 moves
and 49 of 49 releases, in 92 cases, with coordinates that agree to 0.0134 CSS
px at worst. It also saw 96 moves and 36 releases the stage handlers never
get (outside the window, or over a DOM panel). The machine can take one
source; the "two sources behind one adapter" fallback is not needed.

## Pass condition (stated before the runs)

Window pointer events pass if, for each gesture the interaction session
handles, they deliver every move and release Pixi's stage handlers deliver
today, including moves that leave the canvas and the window, a release
outside the canvas, a release outside the window, a lost release and a second
button; and the canvas point computed from them (client coordinates less the
canvas rectangle) agrees with Pixi's `e.global` up to float noise. If not, the
machine keeps two sources behind one adapter and the area ends at A-.

## How moves and releases reach the session today

- Inside the canvas, Pixi's stage root (`event-root` in
  `src/editor/rendering/stage/PixiCanvasScene.tsx`) gets federated `onMouseMove`
  and `onMouseUp`, which reach `handleStagePointerMove` and
  `handleStageMouseUp` in `src/editor/rendering/useCanvasInteractionSession.ts`
  through `buildStageSceneHandlers`. Pixi's event system listens for
  `pointermove` on the document and `pointerup` on the window, both in capture,
  and derives its mouse events from them. A release whose target is not the
  canvas element becomes `pointerupoutside` / `mouseupoutside`, which the stage
  root does not handle.
- Outside the canvas the hook's window `mousemove` listener
  (`handleWindowMouseMove`) advances the session; inside it, it returns early
  (`isClientPointInsideStage`) except for crop drags, which advance only from
  window `mousemove`.
- Releases: the hook's window `mouseup` listener in capture
  (`handleWindowMouseUp`), plus the stage's `onMouseUp`. Lost releases: a move
  with `buttons === 0`, `blur` and `pointercancel` call `cancelLostGesture`.
- Pan and the zoom box already use window `pointermove` / `pointerup`
  (`src/editor/rendering/stage/useCanvasViewport.ts`).

## What was run

A scratch Playwright spec (deleted; its code is at the end) and a two-line
probe in the stage root's move and up wrappers (not committed). The probe
recorded each event the stage handlers received, after their capture-phase
early return, with `e.global` and the canvas rectangle. Listeners added from
the spec (an init script) recorded window `pointerdown`, `pointermove`,
`pointerup`, `pointercancel`, `mousedown`, `mousemove`, `mouseup`,
`contextmenu` and `blur`, in capture and in bubble. Every native event got an
id in the capture listener, so a stage record and a window record match only
when they are the same event object. The candidate source is the window
**bubble** listener, as `useCanvasViewport` uses today.

Gestures, all driven by real `page.mouse` input with fractional coordinates
(the DOM test hooks turned off): item drag (pick-up of an unselected
rectangle), resize (bottom-right handle), rotate (rotater), marquee, pan
(middle button) and crop drag (pan of the image in crop mode, entered by a
real double-click). Each in seven cases, at device pixel ratio 1 and 1.25:

| Case | What the mouse does after the press and six moves inside |
|---|---|
| inside | four more moves, release inside, three hover moves |
| release over a panel | ten moves onto the inspector rail (a DOM panel on top of the canvas: the canvas fills the window), release there |
| release off window, right | ten moves to 40 px past the right edge, three more outside, release outside, six moves back in |
| release off window, left | the same past the left edge |
| lost release | three moves sent by CDP with `buttons: 0` (the release never arrived), then the late release |
| blur | a window `blur` event, four moves, release |
| second button | right button down, three moves, right up, three moves, left (or middle) up |

Plus a hover sweep from the top-left to the bottom-right corner and along the
far right and bottom edges (103 moves) at ratios 1, 1.25 and 1.5 with a
1280 x 720 window (whole-pixel backing store), and at 1.1, 1.25, 1.5 and 1.75
with 1283 x 721 (fractional canvas size, rounded backing store); and one
`dragItemTo` through the in-page test API (synthetic events).

Four runs through the e2e queue: run 1 (76 tests, 2.1 min, three crop cases
passed on retry: the real double-click into crop mode missed under eight
workers), run 2 (16 tests, 31 s: the over-panel case and the fractional
sweeps), run 3 (2 tests, 14 s: the crop release over the panel, with the crop
state), run 4 (the final spec below, 92 tests, 1.4 min, all passed first
time). The numbers below are run 4's; runs 1 to 3 agree with them.

## Results

Summed over the six gestures and both ratios (12 cases per row).

| Case | Stage moves | missed by window | Stage releases | missed by window | Window `pointermove` | Window `pointerup` | Window `mousemove` | Window `mouseup` |
|---|---|---|---|---|---|---|---|---|
| inside | 156 | 0 | 12 | 0 | 156 | 12 | 136 | 10 |
| release over a panel | 264 | 0 | 0 | 0 | 264 | 12 | 226 | 8 |
| release off window, right | 244 | 0 | 0 | 0 | 292 | 12 | 254 | 10 |
| release off window, left | 216 | 0 | 0 | 0 | 264 | 12 | 226 | 10 |
| lost release | 108 | 0 | 12 | 0 | 108 | 12 | 96 | 12 |
| blur | 120 | 0 | 12 | 0 | 120 | 12 | 100 | 10 |
| second button | 168 | 0 | 12 | 0 | 168 | 12 | 120 | 20 |
| hover sweeps (7) | 721 | 0 | 0 | 0 | 721 | 0 | 721 | 0 |
| test API drag (1) | 10 | 0 | 1 | 0 | 10 | 1 | 10 | 1 |
| **total (92)** | **2,007** | **0** | **49** | **0** | **2,103** | **85** | **1,889** | **81** |

Every case of every gesture had zero misses; no gesture differs from the sums.
Read with these facts:

- **Outside the window** the stage handlers stop getting moves (they hit-test
  against the stage root's area); the window listener keeps getting them, with
  client coordinates past the edge, while the button is held.
- **Off the canvas element** (over a panel, or outside the window) the stage
  handlers get no release at all; every one of those 36 releases reached the
  window `pointerup` listener.
- **Window `mousemove` / `mouseup` count less** for pan: its press calls
  `preventDefault` on the `pointerdown`, which suppresses the compatibility
  mouse events. Pan already uses pointer events. The two missing `mouseup`s
  over the panel are the crop bug below.
- **Lost release.** Chrome does not invent a `pointerup` when the button is
  found up: the next `pointermove` carries `buttons: 0`, and both sources see
  that same event. The first move after every release outside the window also
  had `buttons: 0` (24 of 24), so the `buttons === 0` rule holds with pointer
  events.
- **Blur** changes nothing in the pointer stream; the window listener sees the
  `blur` itself.
- **Synthetic events** from `src/editor/rendering/stage/canvasTestApi.ts` are
  dispatched on the canvas and bubble: the window listener saw all 12 (press,
  10 moves, release), untrusted.

### Coordinates

The canvas point from the window event, client minus the canvas rectangle as
`getPointerPosition` computes it
(`src/editor/rendering/renderer/pixiRendererHandle.ts`), against Pixi's
`e.global`:

| Ratio | Window | Canvas CSS width | Backing width | Largest difference (CSS px) |
|---|---|---|---|---|
| 1, 1.25, 1.5 | 1280 x 720 | 1280 | 1280, 1600, 1920 | 0 |
| 1.1 | 1283 x 721 | 1282.72 | 1411 | 0.0085 |
| 1.25 | 1283 x 721 | 1283.19 | 1604 | 0.0125 |
| 1.5 | 1283 x 721 | 1283.33 | 1925 | 0.0052 |
| 1.75 | 1283 x 721 | 1282.84 | 2245 | 0.0134 |

The largest differences are at the far right edge, where the rounding of the
backing size has accumulated. 0.0134 CSS px is 0.0134 / zoom canvas units:
about 0.05 at the e2e zoom of 0.28, sub-pixel on screen. All gesture cases
(at 1280 x 720) differed by 0. Browser zoom was not run (Playwright cannot set
it); in Chromium it changes `devicePixelRatio` and the CSS size of the window,
which the fractional-size sweeps cover.

## Facts the machine's event shape needs (G9a, G9d)

1. **Release order.** For one physical release: window capture `pointerup`
   (Pixi's own capture listener runs here and calls the stage's `onMouseUp`),
   then window bubble `pointerup`, then window capture `mouseup` (today's
   `handleWindowMouseUp`), then bubble `mouseup`. So today the stage's
   release runs before the hook's window `mouseup`; a window bubble
   `pointerup` listener runs after Pixi and before any `mouseup`.
2. **Chorded buttons.** A right press and release during a left (or middle)
   drag produce no `pointerdown` / `pointerup`: they arrive as `pointermove`s
   with `button: 2` and `buttons` 3 then 1 (2 per case; Pixi passes them to the
   stage as moves too). `mouseup` does fire for the right button (button 2,
   `buttons: 1`), and `handleWindowMouseUp` does not check the button, so
   today a right click ends a left drag at that point (from the code; the probe
   counted the event, not the outcome). On `pointerup` the drag runs on until
   the last button is up. G9a must pick one and say so; `pointerup` (go on
   until the last button) is what pan already does.
3. **Whole-pixel mouse coordinates.** In all 1,889 pairs, `MouseEvent`
   `clientX`/`clientY` were the `PointerEvent` values floored (difference up to
   0.997 px). Crop drags advance from window `mousemove` today, so moving them
   to `pointermove` moves their pointer by up to 1 CSS px (/ zoom in canvas
   units) when the input is fractional (any ratio other than 1, or synthetic
   input). G9d's byte-identical PNG holds for crop drags only with whole-pixel
   input at ratio 1.
4. **Second button during a lost release** and **pointer capture** were not
   exercised: nothing on the canvas takes pointer capture, so there is no
   `lostpointercapture` to lose. A real window blur could not be produced
   (Playwright emulates focus); the blur cases dispatch a `blur` event.
5. **Limits of the input.** All input is Chrome DevTools Protocol mouse
   input, not the operating system's. Moves and releases "outside the window"
   are CDP events with coordinates past the viewport, which Chrome delivers
   while a button is held; real Windows input behaves the same while Chrome
   holds the mouse capture, but that was not tested here.

## Found outside the spike: a crop drag released over a disabled control is thrown away

In crop mode, a drag of the image released over the inspector rail landed on
a `button.inspector-action-button` (rendered with `disabled` in
`src/editor/ui/inspector/selectionInspectorRenderers.tsx`; presumably disabled
in crop mode). The `pointerup` arrived, but no `mouseup` was dispatched at all,
which fits Chromium's rule of sending no mouse events to a disabled form
control. The crop drag ends
only on the window `mouseup`, so it stayed open; the next move had
`buttons: 0`, `cancelLostGesture` ran, and the pan was undone: the image had
moved from x 600 to 840 (ratio 1) and 784 (1.25) during the drag and was back
at 600 afterwards, in runs 3 and 4. Item drags and the other session gestures
released over the same disabled button should lose their release the same
way (their stage `onMouseUp` does not fire off the canvas either); that was
not run, because the probe's drags ended over an enabled button there.
Window `pointerup` delivers this release, so G9d's single source fixes it.
Not fixed here.

## The probe

Kept here instead of in `e2e/`, so the gate does not run it. To run it again:
restore the stage probe, put the spec in `e2e/` and run it through the queue;
it writes JSON lines to `test-results/`. The stage probe, in the
`handleMouseMove` and `handleMouseUp` wrappers of `PixiCanvasScene.tsx`, right
after the capture-phase return (with `'up'` in the second):

```ts
(window as unknown as { __E1_PIXI__?: (kind: string, ev: FederatedPointerEvent) => void }).__E1_PIXI__?.('move', e);
```

<details>
<summary>The spec (461 lines)</summary>

```ts
// E1 spike probe (scratch, not committed): do window pointer events deliver
// every move and release Pixi's stage handlers see today?
import { appendFileSync } from 'node:fs';

import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  canvasPointsToPage,
  createImageFixture,
  createProjectDocument,
  createRectangleFixture,
  openFreshEditor,
  readStageDebug,
  setCanvasTestHooksEnabled,
  uploadProject,
} from './support/editor';

// Git-ignored, and emptied by Playwright at the start of each run.
const OUT = 'test-results/';

type Rec = {
  src: string;
  id?: number;
  type?: string;
  name?: string;
  t?: number;
  cx?: number;
  cy?: number;
  buttons?: number;
  button?: number;
  trusted?: boolean;
  onCanvas?: boolean;
  tgt?: string;
  gx?: number;
  gy?: number;
  rect?: { l: number; t: number; w: number; h: number; bw: number; bh: number } | null;
};

declare global {
  interface Window {
    __E1__?: { take(): Rec[]; mark(name: string): void; canvasRect(): Rec['rect'] };
  }
}

function installProbe() {
  const log: Rec[] = [];
  let seq = 0;
  const ids = new WeakMap<Event, number>();
  const idOf = (ev: Event) => {
    let id = ids.get(ev);
    if (id === undefined) {
      seq += 1;
      id = seq;
      ids.set(ev, id);
    }
    return id;
  };
  const canvasRect = () => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="canvas-stage-root"] canvas');
    const r = c?.getBoundingClientRect();
    return c && r ? { l: r.left, t: r.top, w: r.width, h: r.height, bw: c.width, bh: c.height } : null;
  };
  const rec = (src: string, ev: MouseEvent, extra: Partial<Rec> = {}) =>
    log.push({
      src,
      id: idOf(ev),
      type: ev.type,
      t: ev.timeStamp,
      cx: ev.clientX,
      cy: ev.clientY,
      buttons: ev.buttons,
      button: ev.button,
      trusted: ev.isTrusted,
      onCanvas: ev.target instanceof HTMLCanvasElement,
      tgt: ev.target instanceof Element ? `${ev.target.tagName.toLowerCase()}.${String(ev.target.className).split(' ')[0]}${ev.target.isConnected ? '' : ' (detached)'}` : String(ev.target),
      ...extra,
    });
  const types = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'mousedown', 'mousemove', 'mouseup', 'contextmenu'];
  for (const type of types) {
    window.addEventListener(type, (ev) => rec('cap', ev as MouseEvent), true);
    window.addEventListener(type, (ev) => rec('bub', ev as MouseEvent), false);
  }
  window.addEventListener('blur', (ev) => log.push({ src: 'cap', type: 'blur', id: idOf(ev), t: ev.timeStamp }), true);
  (window as unknown as { __E1_PIXI__: unknown }).__E1_PIXI__ = (
    kind: string,
    e: { nativeEvent: MouseEvent; global: { x: number; y: number } },
  ) => rec(`pixi-${kind}`, e.nativeEvent, { gx: e.global.x, gy: e.global.y, rect: canvasRect() });
  window.__E1__ = {
    take: () => log.splice(0),
    mark: (name: string) => {
      log.push({ src: 'mark', name, t: performance.now() });
    },
    canvasRect,
  };
}

const UP_TYPES = new Set(['pointerup', 'mouseup', 'pointercancel', 'contextmenu', 'blur']);

function analyse(log: Rec[]) {
  const bub = (type: string) => new Set(log.filter((r) => r.src === 'bub' && r.type === type).map((r) => r.id));
  const bubMove = bub('pointermove');
  const bubUp = bub('pointerup');
  const pixiMoves = log.filter((r) => r.src === 'pixi-move');
  const pixiUps = log.filter((r) => r.src === 'pixi-up');
  const pixiMovesMissed = pixiMoves.filter((r) => !bubMove.has(r.id));
  const pixiUpsMissed = pixiUps.filter((r) => !bubUp.has(r.id));
  // Today's window path: the hook's mousemove (bubble) and mouseup (capture).
  const winMouseMoves = log.filter((r) => r.src === 'bub' && r.type === 'mousemove');
  const winMouseUps = log.filter((r) => r.src === 'cap' && r.type === 'mouseup');
  const winPointerMoves = log.filter((r) => r.src === 'bub' && r.type === 'pointermove');
  const winPointerUps = log.filter((r) => r.src === 'bub' && r.type === 'pointerup');
  // Each mousemove: the pointermove for the same input precedes it.
  const pointerIndexById = new Map<number | undefined, number>();
  log.forEach((r, i) => {
    if (r.src === 'bub' && r.type === 'pointermove') pointerIndexById.set(r.id, i);
  });
  let mouseMovesWithoutPointer = 0;
  let maxMouseVsPointer = 0;
  log.forEach((r, i) => {
    if (!(r.src === 'bub' && r.type === 'mousemove')) return;
    let match: Rec | null = null;
    for (let j = i - 1; j >= 0 && j >= i - 12; j -= 1) {
      const c = log[j];
      if (c.src === 'bub' && c.type === 'pointermove') {
        match = c;
        break;
      }
      if (c.src === 'bub' && c.type === 'mousemove') break;
    }
    if (!match || Math.abs(match.cx! - r.cx!) > 1 || Math.abs(match.cy! - r.cy!) > 1) {
      mouseMovesWithoutPointer += 1;
    } else {
      maxMouseVsPointer = Math.max(maxMouseVsPointer, Math.abs(match.cx! - r.cx!), Math.abs(match.cy! - r.cy!));
    }
  });
  // Coordinates: Pixi's global against client minus the canvas rectangle.
  let maxCoordDiff = 0;
  for (const r of [...pixiMoves, ...pixiUps]) {
    if (!r.rect) continue;
    const dx = Math.abs(r.gx! - (r.cx! - r.rect.l));
    const dy = Math.abs(r.gy! - (r.cy! - r.rect.t));
    maxCoordDiff = Math.max(maxCoordDiff, dx, dy);
  }
  const fractionalPointerMoves = winPointerMoves.filter((r) => !Number.isInteger(r.cx) || !Number.isInteger(r.cy)).length;
  const fractionalMouseMoves = winMouseMoves.filter((r) => !Number.isInteger(r.cx) || !Number.isInteger(r.cy)).length;
  const order = log
    .filter((r) => r.src === 'mark' || (UP_TYPES.has(r.type ?? '') && r.src !== 'bub') || r.src === 'pixi-up' ||
      (r.src === 'bub' && (r.type === 'pointerup' || r.type === 'mouseup')) ||
      (r.src === 'cap' && (r.type === 'pointerdown' || r.type === 'mousedown')))
    .map((r) =>
      r.src === 'mark' ? `[${r.name}]` : `${r.src}:${r.type}(b${r.button}/bs${r.buttons}${r.onCanvas ? '' : ',off'})`,
    );
  // The first window pointermove after each release-like record: its buttons.
  const afterRelease: string[] = [];
  log.forEach((r, i) => {
    if (r.src === 'mark' && /^(lost|after-up|blur)/.test(r.name ?? '')) {
      const next = log.slice(i + 1).find((c) => c.src === 'bub' && c.type === 'pointermove');
      afterRelease.push(`${r.name}: ${next ? `buttons=${next.buttons}` : 'no move'}`);
    }
  });
  return {
    pixiMoves: pixiMoves.length,
    pixiMovesMissedByWindow: pixiMovesMissed.length,
    pixiUps: pixiUps.length,
    pixiUpsMissedByWindow: pixiUpsMissed.length,
    winPointerMoves: winPointerMoves.length,
    winPointerUps: winPointerUps.length,
    winPointerMovesOffCanvas: winPointerMoves.filter((r) => !r.onCanvas).length,
    pixiMovesOffCanvasTarget: pixiMoves.filter((r) => !r.onCanvas).length,
    winMouseMoves: winMouseMoves.length,
    winMouseUps: winMouseUps.length,
    mouseMovesWithoutPointer,
    maxMouseVsPointer,
    fractionalPointerMoves,
    fractionalMouseMoves,
    maxCoordDiff,
    cancels: log.filter((r) => r.src === 'bub' && r.type === 'pointercancel').length,
    order,
    afterRelease,
  };
}

type Pt = { x: number; y: number };
type Geometry = { press: Pt; inside: Pt; offCanvas: Pt; offWindow: Pt; offWindowLeft: Pt };

const RECT = { x: 300, y: 300, width: 300, height: 200 };
const IMAGE = { x: 600, y: 650, width: 240, height: 160 };
const FRACTION = { x: 0.37, y: 0.61 };

async function sessionKind(page: Page) {
  return (await readStageDebug(page)).sessionKind ?? null;
}

async function setUp(page: Page) {
  await page.addInitScript(installProbe);
  await openFreshEditor(page);
  await uploadProject(
    page,
    createProjectDocument([
      createRectangleFixture({ id: 'rect', name: 'rect', ...RECT, zIndex: 0 }),
      createImageFixture({ id: 'img', name: 'img', ...IMAGE, zIndex: 1, crop: { x: 0, y: 0, width: 160, height: 90 }, originalWidth: 160, originalHeight: 90 }),
    ]),
    'e1.json',
  );
  await setCanvasTestHooksEnabled(page, false);
}

async function geometryFor(page: Page, pressCanvas: Pt, screenOffset: Pt = { x: 0, y: 0 }): Promise<Geometry> {
  const [p] = await canvasPointsToPage(page, [pressCanvas]);
  const rect = await page.evaluate(() => window.__E1__!.canvasRect()!);
  const vp = page.viewportSize()!;
  const press = { x: Math.round(p.x + screenOffset.x), y: Math.round(p.y + screenOffset.y) };
  const inside = { x: press.x + 60 + FRACTION.x, y: press.y + 40 + FRACTION.y };
  // The canvas fills the window: off the canvas inside the window means over
  // a DOM panel that lies on top of it (found below).
  const offWindow = { x: vp.width + 40, y: press.y + 20 };
  const offWindowLeft = { x: rect.l - 30 + FRACTION.x, y: press.y + FRACTION.y };
  // A DOM panel over the canvas, inside the window: scan the press row from
  // the right, then other rows, for a point whose element is not the canvas.
  const panel = await page.evaluate(({ y0, w, h }) => {
    for (const y of [y0, h / 2, 40, h - 40]) {
      for (let x = w - 6; x > 0; x -= 6) {
        const el = document.elementFromPoint(x, y);
        if (el && !(el instanceof HTMLCanvasElement)) {
          const label = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}.${String(el.className).split(' ')[0]}`;
          const r = el.getBoundingClientRect();
          const c = { x: r.left + r.width / 2 + 0.37, y: r.top + r.height / 2 + 0.61 };
          const atCentre = document.elementFromPoint(c.x, c.y);
          const at = atCentre && !(atCentre instanceof HTMLCanvasElement) ? c : { x: x + 0.37, y: y + 0.61 };
          return { ...at, label: `${label} ${Math.round(r.width)}x${Math.round(r.height)}` };
        }
      }
    }
    return null;
  }, { y0: press.y, w: vp.width, h: vp.height });
  if (!panel) throw new Error('no DOM panel over the canvas');
  panelLabel = panel.label;
  return { press, inside, offCanvas: { x: panel.x, y: panel.y }, offWindow, offWindowLeft };
}
let panelLabel = '';

type GestureName = 'item-drag' | 'resize' | 'rotate' | 'marquee' | 'pan' | 'crop-pan';
type Variant =
  | 'inside'
  | 'release-over-panel'
  | 'release-off-window'
  | 'release-off-window-left'
  | 'lost-release'
  | 'blur'
  | 'second-button';

async function prepare(page: Page, gesture: GestureName): Promise<{ geo: Geometry; button: 'left' | 'middle' }> {
  const rectCentre = { x: RECT.x + RECT.width / 2, y: RECT.y + RECT.height / 2 };
  if (gesture === 'resize' || gesture === 'rotate') {
    const [c] = await canvasPointsToPage(page, [rectCentre]);
    await page.mouse.click(c.x, c.y);
    await expect.poll(async () => (await readStageDebug(page)).documentItem?.id ?? null).toBe('rect');
    await page.waitForTimeout(450);
  }
  if (gesture === 'crop-pan') {
    const [c] = await canvasPointsToPage(page, [{ x: IMAGE.x + IMAGE.width / 2, y: IMAGE.y + IMAGE.height / 2 }]);
    await page.mouse.dblclick(c.x, c.y);
    await expect.poll(async () => (await readStageDebug(page)).cropSession !== null).toBe(true);
    await page.waitForTimeout(450);
  }
  switch (gesture) {
    case 'item-drag':
      return { geo: await geometryFor(page, rectCentre), button: 'left' };
    case 'resize':
      return { geo: await geometryFor(page, { x: RECT.x + RECT.width, y: RECT.y + RECT.height }), button: 'left' };
    case 'rotate':
      return { geo: await geometryFor(page, { x: rectCentre.x, y: RECT.y }, { x: 0, y: -50 }), button: 'left' };
    case 'marquee':
      return { geo: await geometryFor(page, { x: 80, y: 900 }), button: 'left' };
    case 'pan':
      return { geo: await geometryFor(page, { x: 80, y: 900 }), button: 'middle' };
    case 'crop-pan':
      return { geo: await geometryFor(page, { x: IMAGE.x + IMAGE.width / 2, y: IMAGE.y + IMAGE.height / 2 }), button: 'left' };
  }
}

async function mark(page: Page, name: string) {
  await page.evaluate((n) => window.__E1__!.mark(n), name);
}

async function moveTo(page: Page, to: Pt, steps: number) {
  await page.mouse.move(to.x, to.y, { steps });
}

async function runCase(page: Page, gesture: GestureName, variant: Variant, dpr: number) {
  const { geo, button } = await prepare(page, gesture);
  await page.mouse.move(geo.press.x, geo.press.y);
  await page.evaluate(() => window.__E1__!.take());
  const cropBefore = (await readStageDebug(page)).cropSession?.fullImageItem ?? null;
  await page.mouse.down({ button });
  await moveTo(page, geo.inside, 6);
  const kindDuring = await sessionKind(page);
  const cropDuring = (await readStageDebug(page)).cropSession?.fullImageItem ?? null;
  const cdp = variant === 'lost-release' ? await page.context().newCDPSession(page) : null;
  switch (variant) {
    case 'inside':
      await moveTo(page, { x: geo.inside.x + 30, y: geo.inside.y + 20 }, 4);
      await page.mouse.up({ button });
      await mark(page, 'after-up');
      await moveTo(page, geo.press, 3);
      break;
    case 'release-off-window-left':
      await moveTo(page, geo.offWindowLeft, 10);
      await moveTo(page, { x: geo.offWindowLeft.x - 25, y: geo.offWindowLeft.y + 10 }, 3);
      await page.mouse.up({ button });
      await mark(page, 'after-up');
      await moveTo(page, geo.press, 3);
      break;
    case 'release-over-panel':
      await moveTo(page, geo.offCanvas, 10);
      await moveTo(page, { x: geo.offCanvas.x + 2, y: geo.offCanvas.y + 1 }, 3);
      await page.mouse.up({ button });
      await mark(page, 'after-up');
      await moveTo(page, geo.press, 3);
      break;
    case 'release-off-window':
      await moveTo(page, geo.offWindow, 10);
      await moveTo(page, { x: geo.offWindow.x + 30, y: geo.offWindow.y - 300 }, 3);
      await page.mouse.up({ button });
      await mark(page, 'after-up');
      await moveTo(page, geo.press, 6);
      break;
    case 'lost-release':
      // The OS release never reaches the page: the next moves come with no
      // button held (as after Alt+Tab, or a release outside the window that
      // the browser did not see).
      await mark(page, 'lost');
      for (const [i, p] of [geo.inside, geo.press, geo.offCanvas].entries()) {
        await cdp!.send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: p.x + i,
          y: p.y,
          button: 'none',
          buttons: 0,
        });
      }
      await mark(page, 'cleanup');
      await page.mouse.up({ button });
      break;
    case 'blur':
      await page.evaluate(() => window.dispatchEvent(new FocusEvent('blur')));
      await mark(page, 'blur');
      await moveTo(page, { x: geo.inside.x + 30, y: geo.inside.y + 20 }, 4);
      await page.mouse.up({ button });
      await mark(page, 'after-up');
      break;
    case 'second-button':
      await page.mouse.down({ button: 'right' });
      await mark(page, 'right-down');
      await moveTo(page, { x: geo.inside.x + 20, y: geo.inside.y + 10 }, 3);
      await page.mouse.up({ button: 'right' });
      await mark(page, 'right-up');
      await moveTo(page, { x: geo.inside.x + 40, y: geo.inside.y + 20 }, 3);
      await page.mouse.up({ button });
      await mark(page, 'after-up');
      await page.keyboard.press('Escape');
      break;
  }
  await page.waitForTimeout(100);
  const kindAfter = await sessionKind(page);
  const cropAfter = (await readStageDebug(page)).cropSession?.fullImageItem ?? null;
  const docAfter = (await readStageDebug(page)).documentItem ?? null;
  const log = await page.evaluate(() => window.__E1__!.take());
  const result = { dpr, gesture, variant, panelLabel, kindDuring, kindAfter, cropBefore, cropDuring, cropAfter, docAfter, ups: log.filter((r) => r.type === 'pointerup' || r.type === 'mouseup').map((r) => `${r.src}:${r.type}:${(r as { tgt?: string }).tgt}`), ...analyse(log) };
  appendFileSync(`${OUT}e1-results.jsonl`, `${JSON.stringify(result)}\n`);
  appendFileSync(`${OUT}e1-raw.jsonl`, `${JSON.stringify({ dpr, gesture, variant, log })}\n`);
}

const GESTURES: GestureName[] = ['item-drag', 'resize', 'rotate', 'marquee', 'pan', 'crop-pan'];
const VARIANTS: Variant[] = [
  'inside',
  'release-over-panel',
  'release-off-window',
  'release-off-window-left',
  'lost-release',
  'blur',
  'second-button',
];

for (const dpr of [1, 1.25]) {
  test.describe(`E1 gestures at DPR ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr });
    for (const gesture of GESTURES) {
      for (const variant of VARIANTS) {
        test(`${gesture} ${variant}`, async ({ page }) => {
          await setUp(page);
          await runCase(page, gesture, variant, dpr);
        });
      }
    }
  });
}

// 1280 x 720 gives whole-pixel backing sizes at these ratios; 1283 x 721 does not.
const SWEEPS = [
  ...[1, 1.25, 1.5].map((dpr) => ({ dpr, width: 1280, height: 720 })),
  ...[1.1, 1.25, 1.5, 1.75].map((dpr) => ({ dpr, width: 1283, height: 721 })),
];
for (const { dpr, width, height } of SWEEPS) {
  test.describe(`E1 coordinate sweep at DPR ${dpr}, ${width} x ${height}`, () => {
    test.use({ deviceScaleFactor: dpr, viewport: { width, height } });
    test('hover sweep to the far edge', async ({ page }) => {
      await setUp(page);
      const rect = await page.evaluate(() => window.__E1__!.canvasRect()!);
      await page.mouse.move(rect.l + 1.3, rect.t + 1.7);
      await page.evaluate(() => window.__E1__!.take());
      const n = 60;
      for (let i = 0; i <= n; i += 1) {
        const f = i / n;
        await page.mouse.move(rect.l + 0.4 + f * (rect.w - 1.1), rect.t + 0.3 + f * (rect.h - 0.9));
      }
      // Along the far right and bottom edges.
      for (let i = 0; i <= 20; i += 1) {
        await page.mouse.move(rect.l + rect.w - 0.35, rect.t + (i / 20) * (rect.h - 1) + 0.45);
      }
      for (let i = 0; i <= 20; i += 1) {
        await page.mouse.move(rect.l + (i / 20) * (rect.w - 1) + 0.55, rect.t + rect.h - 0.4);
      }
      const log = await page.evaluate(() => window.__E1__!.take());
      const pixi = log.filter((r) => r.src === 'pixi-move' && r.rect);
      const diffs = pixi.map((r) => ({
        cx: r.cx!,
        cy: r.cy!,
        dx: r.gx! - (r.cx! - r.rect!.l),
        dy: r.gy! - (r.cy! - r.rect!.t),
      }));
      const worst = diffs.reduce((a, b) => (Math.max(Math.abs(b.dx), Math.abs(b.dy)) > Math.max(Math.abs(a.dx), Math.abs(a.dy)) ? b : a), diffs[0]);
      const result = {
        dpr,
        sweep: true,
        rect,
        devicePixelRatio: await page.evaluate(() => window.devicePixelRatio),
        ...analyse(log),
        worst,
        maxAbsDx: Math.max(...diffs.map((d) => Math.abs(d.dx))),
        maxAbsDy: Math.max(...diffs.map((d) => Math.abs(d.dy))),
      };
      appendFileSync(`${OUT}e1-results.jsonl`, `${JSON.stringify(result)}\n`);
    });
  });
}

test('E1 synthetic test-API drag reaches window pointer listeners', async ({ page }) => {
  await setUp(page);
  await setCanvasTestHooksEnabled(page, true);
  await page.evaluate(() => window.__E1__!.take());
  await page.evaluate(() => (window.__BB_TEST__ as unknown as { dragItemTo(id: string, x: number, y: number): Promise<void> }).dragItemTo('rect', 200, 200));
  const log = await page.evaluate(() => window.__E1__!.take());
  const result = {
    synthetic: true,
    untrustedWindowPointerEvents: log.filter((r) => r.src === 'bub' && r.type?.startsWith('pointer') && !r.trusted).length,
    ...analyse(log),
  };
  appendFileSync(`${OUT}e1-results.jsonl`, `${JSON.stringify(result)}\n`);
});
```

</details>
