import { describe, expect, it } from 'vitest';

import { createImageItem, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasTool, ImageCanvasItem } from '../../document/documentTypes';
import type { Point } from '../../geometry/transform2d';
import { cancel, contextChanged, ctxOf, docOf, effectsOf, escape, last, NEW_ITEM_ID, playPure } from '../../../test/gestureTable';
import { startCropMode } from './cropDrag';
import { IDLE_STATE } from './gesture';
import type { GestureContext, GestureEvent, GestureState, PointerSample, PressTarget } from './gestureTypes';
import { boxFromCorners } from './gestureViewport';
import { NO_MODIFIERS, type Modifiers } from './modifiers';

// The gesture machine's rows for pan and the zoom box (4.5, commit 1). The
// titles of the 13 pan and Zoom tool tests of
// stage/viewport/useCanvasViewport.test.tsx are kept, each ported to a row
// (4.5's ledger in docs/reviews/progress/pr-13b.md); the zoom arithmetic the
// effects ask for stays the viewport hook's.

const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 240, height: 120 });

/** The viewport at the mount fit of a 1024px canvas in 1280x720 (zoom 0.625, pan (320, 40)). */
function viewCtx(tool: CanvasTool, spaceHeld: boolean): GestureContext {
  const ctx = ctxOf(docOf([rect]), [rect.id], 0.625, tool);
  return { ...ctx, viewport: { ...ctx.viewport, pan: { x: 320, y: 40 } }, spaceHeld };
}

/** A sample at a viewport point, its canvas point from the context's zoom and pan. */
const atViewport = (ctx: GestureContext, point: Point): PointerSample => ({
  viewport: point,
  canvas: { x: (point.x - ctx.viewport.pan.x) / ctx.viewport.zoom, y: (point.y - ctx.viewport.pan.y) / ctx.viewport.zoom },
  timeMs: 0,
});

const pressAt = (ctx: GestureContext, target: PressTarget, point: Point, button: number, mods: Modifiers): GestureEvent => ({
  type: 'press',
  target,
  at: atViewport(ctx, point),
  button,
  mods,
  newItemId: NEW_ITEM_ID,
  serial: 0,
  pan: ctx.viewport.pan,
});
const moveTo = (ctx: GestureContext, point: Point, buttons: number): GestureEvent => ({
  type: 'move',
  at: atViewport(ctx, point),
  buttons,
  mods: NO_MODIFIERS,
});
const releaseAt = (ctx: GestureContext, point: Point): GestureEvent => ({ type: 'release', at: atViewport(ctx, point), mods: NO_MODIFIERS });

/** The box a zoom box shows, once it is one (4.5's StageView reads it the same way). */
const zoomBoxOf = (state: GestureState) =>
  state.gesture.kind === 'zoom-box' && state.gesture.boxing ? boxFromCorners(state.gesture.start, state.gesture.current) : null;

const blank: PressTarget = { kind: 'canvas', surface: true };
const onItem: PressTarget = { kind: 'item', itemId: rect.id, nodeId: rect.id };
const onHandle: PressTarget = { kind: 'handle', owner: { itemId: rect.id }, handle: 'bottom-right' };
const ALT: Modifiers = { ...NO_MODIFIERS, alt: true };
const MIDDLE = 1;

describe('step: pan', () => {
  const ctx = viewCtx('select', false);

  it('updates pan from window pointermove while a button is held', () => {
    const results = playPure(ctx, [pressAt(ctx, blank, { x: 100, y: 100 }, MIDDLE, NO_MODIFIERS), moveTo(ctx, { x: 140, y: 160 }, 4)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[], [{ kind: 'set-pan', pan: { x: 360, y: 100 } }]]);
    expect(results[0].state.gesture).toEqual({ kind: 'pan', start: { x: 100, y: 100 }, startPan: { x: 320, y: 40 } });
  });

  it('stops pan dragging on window pointerup even when the release stays inside the viewport', () => {
    const results = playPure(ctx, [pressAt(ctx, blank, { x: 100, y: 100 }, MIDDLE, NO_MODIFIERS), releaseAt(ctx, { x: 140, y: 160 })], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[], []]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  // B40: the press carries the pan as set when the button went down (a wheel
  // in the same frame sets it before the render that draws it); the context
  // keeps the pan as drawn, and is never swapped for the press.
  it('starts a pan from the pan the press carries, not the pan the context draws (B40)', () => {
    const wheeled = { ...pressAt(ctx, blank, { x: 100, y: 100 }, MIDDLE, NO_MODIFIERS), pan: { x: 50, y: 0 } };
    const results = playPure(ctx, [wheeled, moveTo(ctx, { x: 110, y: 100 }, 4)], IDLE_STATE);
    expect(results[0].state.gesture).toEqual({ kind: 'pan', start: { x: 100, y: 100 }, startPan: { x: 50, y: 0 } });
    expect(effectsOf(results)[1]).toEqual([{ kind: 'set-pan', pan: { x: 60, y: 0 } }]);
  });

  it('recovers a stuck pan when a window pointermove arrives with no buttons held', () => {
    const results = playPure(
      ctx,
      [pressAt(ctx, blank, { x: 100, y: 100 }, MIDDLE, NO_MODIFIERS), moveTo(ctx, { x: 200, y: 200 }, 0), moveTo(ctx, { x: 220, y: 200 }, 4)],
      IDLE_STATE,
    );
    // The pan stays where it is, and later moves move nothing.
    expect(effectsOf(results)).toEqual([[], [], []]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  // The cursor is read from the state (4.5's StageView): idle is no longer grabbing.
  it('puts the cursor back when the window loses focus during a pan drag', () => {
    const hand = viewCtx('pan', false);
    const results = playPure(hand, [pressAt(hand, blank, { x: 10, y: 10 }, 0, NO_MODIFIERS), cancel], IDLE_STATE);
    expect(results[0].state.gesture.kind).toBe('pan');
    expect(effectsOf(results)).toEqual([[], []]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });
});

describe('step: the Zoom tool', () => {
  const ctx = viewCtx('zoom', false);

  it('zooms in two wheel steps around the point a click starts at', () => {
    const results = playPure(
      ctx,
      [pressAt(ctx, blank, { x: 400, y: 300 }, 0, NO_MODIFIERS), moveTo(ctx, { x: 403, y: 302 }, 1), releaseAt(ctx, { x: 403, y: 302 })],
      IDLE_STATE,
    );
    // A release a few pixels away is still a click.
    expect(zoomBoxOf(results[1].state)).toBeNull();
    expect(effectsOf(results)).toEqual([
      [],
      [],
      [
        { kind: 'zoom-step', around: { x: 400, y: 300 }, zoomOut: false },
        { kind: 'set-tool', tool: 'select' },
      ],
    ]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  it('zooms out two wheel steps on an Alt-click', () => {
    const results = playPure(ctx, [pressAt(ctx, blank, { x: 400, y: 300 }, 0, ALT), releaseAt(ctx, { x: 400, y: 300 })], IDLE_STATE);
    expect(last(results).effects).toEqual([
      { kind: 'zoom-step', around: { x: 400, y: 300 }, zoomOut: true },
      { kind: 'set-tool', tool: 'select' },
    ]);
  });

  it('shows the dragged box and zooms to fit it clear of the toolbar, tool palette and panel', () => {
    const results = playPure(
      ctx,
      [
        pressAt(ctx, blank, { x: 600, y: 240 }, 0, NO_MODIFIERS),
        moveTo(ctx, { x: 500, y: 200 }, 1),
        moveTo(ctx, { x: 400, y: 140 }, 1),
        releaseAt(ctx, { x: 400, y: 140 }),
      ],
      IDLE_STATE,
    );
    expect(zoomBoxOf(results[1].state)).toEqual({ left: 500, top: 200, width: 100, height: 40 });
    expect(zoomBoxOf(results[2].state)).toEqual({ left: 400, top: 140, width: 200, height: 100 });
    expect(effectsOf(results)).toEqual([
      [],
      [],
      [],
      [
        { kind: 'zoom-to-box', box: { left: 400, top: 140, width: 200, height: 100 } },
        { kind: 'set-tool', tool: 'select' },
      ],
    ]);
    expect(zoomBoxOf(last(results).state)).toBeNull();
  });

  it('keeps a drag a box once it is one, and drops a box dragged back to almost nothing', () => {
    const results = playPure(
      ctx,
      [
        pressAt(ctx, blank, { x: 400, y: 300 }, 0, NO_MODIFIERS),
        moveTo(ctx, { x: 500, y: 350 }, 1),
        moveTo(ctx, { x: 402, y: 301 }, 1),
        releaseAt(ctx, { x: 402, y: 301 }),
      ],
      IDLE_STATE,
    );
    expect(zoomBoxOf(results[2].state)).toEqual({ left: 400, top: 300, width: 2, height: 1 });
    // Dropped: no zoom, and the tool stays.
    expect(effectsOf(results)).toEqual([[], [], [], []]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  it('treats a release far from the start as a box even with no move in between', () => {
    const results = playPure(ctx, [pressAt(ctx, blank, { x: 600, y: 240 }, 0, NO_MODIFIERS), releaseAt(ctx, { x: 400, y: 140 })], IDLE_STATE);
    expect(last(results).effects).toEqual([
      { kind: 'zoom-to-box', box: { left: 400, top: 140, width: 200, height: 100 } },
      { kind: 'set-tool', tool: 'select' },
    ]);
  });

  it('makes a box of a release exactly 4 viewport px away along one axis, and a click of one 3 px away (zoomBoxPastMin)', () => {
    const boxed = playPure(ctx, [pressAt(ctx, blank, { x: 400, y: 300 }, 0, NO_MODIFIERS), releaseAt(ctx, { x: 404, y: 302 })], IDLE_STATE);
    expect(last(boxed).effects[0]).toEqual({ kind: 'zoom-to-box', box: { left: 400, top: 300, width: 4, height: 2 } });
    const clicked = playPure(ctx, [pressAt(ctx, blank, { x: 400, y: 300 }, 0, NO_MODIFIERS), releaseAt(ctx, { x: 403, y: 297 })], IDLE_STATE);
    expect(last(clicked).effects[0]).toEqual({ kind: 'zoom-step', around: { x: 400, y: 300 }, zoomOut: false });
  });

  // The cursor is read from the state (4.5's StageView): an Alt press is a
  // zoom-out click until it is a box, which always zooms in.
  it('shows the zoom-in cursor while an Alt-drag draws a box', () => {
    const results = playPure(ctx, [pressAt(ctx, blank, { x: 400, y: 300 }, 0, ALT), moveTo(ctx, { x: 500, y: 350 }, 1)], IDLE_STATE);
    expect(results[0].state.gesture).toMatchObject({ kind: 'zoom-box', zoomOut: true, boxing: false });
    expect(results[1].state.gesture).toMatchObject({ kind: 'zoom-box', zoomOut: true, boxing: true });
  });

  it('keeps the box inside the viewport when the pointer leaves it', () => {
    const results = playPure(ctx, [pressAt(ctx, blank, { x: 1000, y: 500 }, 0, NO_MODIFIERS), moveTo(ctx, { x: 1500, y: 900 }, 1)], IDLE_STATE);
    expect(zoomBoxOf(last(results).state)).toEqual({ left: 1000, top: 500, width: 280, height: 220 });
  });

  // One release source from 4.5's 3b on: a second release finds nothing to end.
  it('swallows the stage pointerup and leaves the finish to the window listener', () => {
    const results = playPure(
      ctx,
      [pressAt(ctx, blank, { x: 400, y: 300 }, 0, NO_MODIFIERS), releaseAt(ctx, { x: 400, y: 300 }), releaseAt(ctx, { x: 400, y: 300 })],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([
      [],
      [
        { kind: 'zoom-step', around: { x: 400, y: 300 }, zoomOut: false },
        { kind: 'set-tool', tool: 'select' },
      ],
      [],
    ]);
  });

  it('drops the box without zooming on pointercancel, a lost release or a tool switch', () => {
    const start = pressAt(ctx, blank, { x: 400, y: 140 }, 0, NO_MODIFIERS);
    const boxed = moveTo(ctx, { x: 600, y: 240 }, 1);
    const select = viewCtx('select', false);
    for (const end of [cancel, moveTo(ctx, { x: 620, y: 250 }, 0), { ctx: select }]) {
      const results = playPure(ctx, [start, boxed, end, releaseAt(ctx, { x: 620, y: 250 })], IDLE_STATE);
      expect(effectsOf(results)).toEqual([[], [], [], []]);
      expect(results[2].state.gesture).toEqual({ kind: 'idle' });
    }
    // A context change that keeps the Zoom tool keeps the box.
    const kept = playPure(ctx, [start, boxed, contextChanged], IDLE_STATE);
    expect(zoomBoxOf(last(kept).state)).toEqual({ left: 400, top: 140, width: 200, height: 100 });
  });
});

describe('step: the first press rule, under each tool', () => {
  const pressOn = (ctx: GestureContext, target: PressTarget, button: number) =>
    playPure(ctx, [pressAt(ctx, target, { x: 400, y: 200 }, button, NO_MODIFIERS)], IDLE_STATE)[0];

  it('pans from a handle and from an item under the Hand tool, and with Space held', () => {
    for (const ctx of [viewCtx('pan', false), viewCtx('select', true)]) {
      for (const target of [onHandle, onItem, blank]) {
        const result = pressOn(ctx, target, 0);
        expect(result.state.gesture.kind).toBe('pan');
        expect(result.effects).toEqual([]);
      }
    }
  });

  it('pans from anything, a crop target too, with the middle button under any tool', () => {
    for (const tool of ['select', 'pan', 'zoom', 'rectangle'] as const) {
      for (const target of [onHandle, onItem, blank, { kind: 'crop-image' } as const]) {
        expect(pressOn(viewCtx(tool, false), target, MIDDLE).state.gesture.kind).toBe('pan');
      }
    }
  });

  it('starts a zoom box from a handle and from an item under the Zoom tool; other buttons do nothing', () => {
    const zoom = viewCtx('zoom', false);
    for (const target of [onHandle, onItem, blank]) {
      expect(pressOn(zoom, target, 0).state.gesture).toMatchObject({ kind: 'zoom-box', boxing: false, zoomOut: false });
      const back = pressOn(zoom, target, 3);
      expect(back.state).toBe(IDLE_STATE);
      expect(back.effects).toEqual([]);
    }
  });

  // The declared commit "Hand or Space over crop targets": crop mode's
  // targets pan under the Hand tool and with Space held, as everything else
  // does (before, they checked only the button). The Zoom tool still leaves
  // them to crop mode.
  it('pans from a crop target under the Hand tool and with Space held, and leaves it to crop mode under the Zoom tool', () => {
    const cropTargets: PressTarget[] = [
      { kind: 'crop-image' },
      { kind: 'crop-frame-handle', handle: 'top-left' },
      { kind: 'crop-image-handle', handle: 'rotater' },
    ];
    for (const target of cropTargets) {
      for (const ctx of [viewCtx('pan', false), viewCtx('select', true)]) {
        expect(pressOn(ctx, target, 0).state.gesture.kind).toBe('pan');
      }
      const zoomed = pressOn(viewCtx('zoom', false), target, 0).state.gesture.kind;
      expect(zoomed).not.toBe('pan');
      expect(zoomed).not.toBe('zoom-box');
    }
  });

  it('keeps crop mode as it is through a pan from its picture with Space held', () => {
    const picture: ImageCanvasItem = { ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300 }), id: 'picture' };
    const space = { ...viewCtx('select', true), document: docOf([picture]) };
    const cropping: GestureState = { ...IDLE_STATE, crop: startCropMode(picture) };
    const [panned] = playPure(space, [pressAt(space, { kind: 'crop-image' }, { x: 400, y: 200 }, 0, NO_MODIFIERS)], cropping);
    expect(panned.state.gesture.kind).toBe('pan');
    expect(panned.state.crop).toBe(cropping.crop);
    expect(panned.effects).toEqual([]);
  });

  // Review item 1 of PR 279: before 4.5 a pan or a zoom box ran in the
  // viewport hook, outside crop mode, so whatever ended crop mode left it
  // running. Changed by "Escape cancels any drag" (Mike 12-04): Escape now
  // cancels the pan or the zoom box (the pan back where it started) and
  // leaves crop mode as it is; the picture leaving the document still ends
  // crop mode under a pan or a zoom box that runs on.
  describe('a pan or a zoom box runs on when crop mode ends under it; Escape cancels it instead, crop mode staying', () => {
    const picture: ImageCanvasItem = { ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300 }), id: 'picture' };
    const cropping: GestureState = { ...IDLE_STATE, crop: startCropMode(picture) };
    const starts = [
      { name: 'a Space pan', ctx: { ...viewCtx('select', true), document: docOf([picture]) }, target: { kind: 'crop-image' } as PressTarget },
      { name: 'a zoom box', ctx: { ...viewCtx('zoom', false), document: docOf([picture]) }, target: blank },
    ];
    const ends = [{ name: 'its picture leaving the document', event: contextChanged, document: docOf([]) }];

    for (const start of starts) {
      it(`cancels ${start.name} on Escape and keeps crop mode`, () => {
        const [pressed] = playPure(start.ctx, [pressAt(start.ctx, start.target, { x: 400, y: 200 }, 0, NO_MODIFIERS)], cropping);
        const [ended, moved, released] = playPure(
          start.ctx,
          [escape(false, false), moveTo(start.ctx, { x: 600, y: 300 }, 1), releaseAt(start.ctx, { x: 600, y: 300 })],
          pressed.state,
        );
        expect(ended.consumed).toBe(true);
        expect(ended.state.crop).toBe(cropping.crop);
        expect(ended.state.gesture).toEqual({ kind: 'idle' });
        expect(ended.effects).toEqual(pressed.state.gesture.kind === 'pan' ? [{ kind: 'set-pan', pan: { x: 320, y: 40 } }] : []);
        expect(moved.effects).toEqual([]);
        expect(released.effects).toEqual([]);
      });

      for (const end of ends) {
        it(`keeps ${start.name} running through ${end.name}`, () => {
          const [pressed] = playPure(start.ctx, [pressAt(start.ctx, start.target, { x: 400, y: 200 }, 0, NO_MODIFIERS)], cropping);
          const running = pressed.state.gesture.kind;
          expect(running === 'pan' || running === 'zoom-box').toBe(true);
          const after = { ...start.ctx, document: end.document };
          const [ended, moved, released] = playPure(
            after,
            [end.event, moveTo(after, { x: 600, y: 300 }, 1), releaseAt(after, { x: 600, y: 300 })],
            pressed.state,
          );
          expect(ended.state.crop).toBeNull();
          expect(ended.state.gesture).toBe(pressed.state.gesture);
          // Still moving: a pan sets the pan, a zoom box grows its box.
          expect(moved.effects.length > 0 || moved.state.gesture !== ended.state.gesture).toBe(true);
          expect(moved.state.gesture.kind).toBe(running);
          expect(released.state.gesture.kind).toBe('idle');
        });
      }
    }
  });

  it('does not pan with Space held while a session is under way', () => {
    const space = viewCtx('select', true);
    const plain = viewCtx('select', false);
    const [dragging] = playPure(plain, [pressAt(plain, onItem, { x: 400, y: 200 }, 0, NO_MODIFIERS)], IDLE_STATE);
    expect(dragging.state.gesture.kind).toBe('drag');
    const [handled] = playPure(space, [pressAt(space, onHandle, { x: 600, y: 200 }, 0, NO_MODIFIERS)], dragging.state);
    expect(handled.state.gesture.kind).toBe('resize');
  });
});
