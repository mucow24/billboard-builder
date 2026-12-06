import { describe, expect, it } from 'vitest';

import { createImageItem, createLineItem, createPolygonItem, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasTool, ImageCanvasItem } from '../../document/documentTypes';
import type { Point } from '../../geometry/transform2d';
import { ctxOf, docOf, escape, LEFT_PRESS, move, play, playPure, press, release, type PressInput, type Script } from '../../../test/gestureTable';
import { startCropMode } from './cropDrag';
import { IDLE_STATE } from './gesture';
import type { GestureContext, GestureEffect, GestureState, PressTarget, StepResult } from './gestureTypes';
import { NO_MODIFIERS } from './modifiers';

// Escape cancels any drag (approved by Mike 12-04; the step list and the
// planning session's answers are in docs/reviews/progress/gestures.md):
// everything goes back as it was before the press, with no undo step. The
// nine sessions, the pending presses, the crop drags, pan and the zoom box.
// A running drag takes Escape before a text field and an open menu.

const rect = createRectangleItem({ id: 'rect', x: 300, y: 300, width: 200, height: 120 });
const other = createRectangleItem({ id: 'other', x: 700, y: 600, width: 100, height: 80 });
const polygon = createPolygonItem({ id: 'poly', x: 100, y: 700, width: 120, height: 100 });
const doc = docOf([rect, other, polygon]);

const onRect: PressTarget = { kind: 'item', itemId: 'rect', nodeId: 'rect' };
const onOther: PressTarget = { kind: 'item', itemId: 'other', nodeId: 'other' };
const BLANK: PressTarget = { kind: 'canvas', surface: true };
const SHIFT_PRESS = { ...LEFT_PRESS, mods: { ...NO_MODIFIERS, shift: true } };
const MIDDLE_PRESS = { ...LEFT_PRESS, button: 1 };
const VERTEX_1 = { itemId: 'poly', vertexIndex: 1 };

const ctxWith = (selected: string[], tool: CanvasTool): GestureContext => ({
  ...ctxOf(doc, selected, 1, tool),
  vertexSelection: null,
});

const by = (point: Point, dx: number, dy: number) => ({ x: point.x + dx, y: point.y + dy });

/** The effects that write the document, add to it or change the tool: an Escape cancel has none. */
const writes = (effects: readonly GestureEffect[]) =>
  effects.filter((effect) => effect.kind === 'update-item' || effect.kind === 'update-items' || effect.kind === 'add-item' || effect.kind === 'set-tool');

/** Plays a press and two moves, then Escape: the results of the press and of the Escape. */
function pressMoveEscape(ctx: GestureContext, target: PressTarget, at: Point, input: PressInput, from: GestureState) {
  const results = playPure(
    ctx,
    [press(ctx, target, at, input), move(ctx, by(at, 30, 10), NO_MODIFIERS, 1), move(ctx, by(at, 80, 40), NO_MODIFIERS, 1), escape(false, false)],
    from,
  );
  return { pressed: results[0], moved: results[2], escaped: results[3] };
}

function expectCancelled(escaped: StepResult) {
  expect(escaped.consumed).toBe(true);
  expect(escaped.state.gesture).toEqual({ kind: 'idle' });
  expect(writes(escaped.effects)).toEqual([]);
  expect(escaped.state.lastItemPress).toBeNull();
  expect(escaped.state.drillClick).toBeNull();
}

describe('step: Escape cancels each of the nine sessions', () => {
  it('a pickup drag: the item stays, the selection before the press comes back', () => {
    const { moved, escaped } = pressMoveEscape(ctxWith(['other'], 'select'), onRect, { x: 320, y: 330 }, LEFT_PRESS, IDLE_STATE);
    expect(moved.state.gesture.kind).toBe('drag');
    expectCancelled(escaped);
    expect(escaped.effects).toEqual([{ kind: 'select-exactly', nodeIds: ['other'] }]);
  });

  it('a drag of a polygon by its body: the vertex selected before the press comes back', () => {
    const ctx: GestureContext = { ...ctxWith(['poly'], 'select'), vertexSelection: VERTEX_1 };
    const { pressed, moved, escaped } = pressMoveEscape(ctx, { kind: 'item', itemId: 'poly', nodeId: 'poly' }, { x: 160, y: 750 }, LEFT_PRESS, IDLE_STATE);
    expect(pressed.effects).toEqual([{ kind: 'select-vertex', selection: null }]);
    expect(moved.state.gesture.kind).toBe('drag');
    expectCancelled(escaped);
    expect(escaped.effects).toEqual([{ kind: 'select-vertex', selection: VERTEX_1 }]);
  });

  it('a drag, a resize and a rotate of the selected item: nothing written, nothing to select again', () => {
    const ctx = ctxWith(['rect'], 'select');
    const targets: Array<[PressTarget, Point, string]> = [
      [onRect, { x: 320, y: 330 }, 'drag'],
      [{ kind: 'handle', owner: { itemId: 'rect' }, handle: 'bottom-right' }, { x: 500, y: 420 }, 'resize'],
      [{ kind: 'handle', owner: { itemId: 'rect' }, handle: 'rotater' }, { x: 400, y: 260 }, 'rotate'],
    ];
    for (const [target, at, kind] of targets) {
      const { moved, escaped } = pressMoveEscape(ctx, target, at, LEFT_PRESS, IDLE_STATE);
      expect(moved.state.gesture.kind).toBe(kind);
      expectCancelled(escaped);
      expect(escaped.effects).toEqual([]);
    }
  });

  it('a polygon vertex and a line point dragged onto a snap: nothing written, the guides gone with the gesture', () => {
    const vertex = polygon.vertices[1];
    const { moved, escaped } = pressMoveEscape({ ...ctxWith(['poly'], 'select'), vertexSelection: VERTEX_1 }, { kind: 'vertex', itemId: 'poly', index: 1 }, vertex, LEFT_PRESS, IDLE_STATE);
    expect(moved.state.gesture.kind).toBe('polygon-vertex');
    expectCancelled(escaped);
    expect(escaped.effects).toEqual([]);

    // PR 280's slanted line: its end dragged on along the first segment snaps there (ST-32).
    const line = createLineItem({ id: 'line', vertices: [{ x: 200, y: 300 }, { x: 400, y: 400 }, { x: 700, y: 360 }] });
    const lineCtx: GestureContext = { ...ctxOf(docOf([line]), ['line'], 0.28, 'select'), vertexSelection: null };
    const results = playPure(
      lineCtx,
      [press(lineCtx, { kind: 'vertex', itemId: 'line', index: 2 }, { x: 700, y: 360 }, LEFT_PRESS), move(lineCtx, { x: 716, y: 568 }, NO_MODIFIERS, 1), escape(false, false)],
      IDLE_STATE,
    );
    expect(results[1].state.gesture).toMatchObject({ kind: 'polygon-vertex', guides: [expect.anything()] });
    expectCancelled(results[2]);
    expect(results[2].effects).toEqual([]);
  });

  it('a marquee: the selection it made goes back to the one before the press', () => {
    const { moved, escaped } = pressMoveEscape(ctxWith(['other'], 'select'), BLANK, { x: 250, y: 250 }, LEFT_PRESS, IDLE_STATE);
    expect(moved.state.gesture.kind).toBe('marquee');
    expectCancelled(escaped);
    expect(escaped.effects).toEqual([{ kind: 'select-exactly', nodeIds: ['other'] }]);
  });

  it('a create session: nothing added, the tool stays', () => {
    const { moved, escaped } = pressMoveEscape(ctxWith(['other'], 'rectangle'), BLANK, { x: 250, y: 250 }, LEFT_PRESS, IDLE_STATE);
    expect(moved.state.gesture.kind).toBe('create');
    expectCancelled(escaped);
    expect(escaped.effects).toEqual([]);
  });

  it('a drag, a resize and a rotate of a multi-selection: the frame as it was before the press', () => {
    const ctx = ctxWith(['rect', 'other'], 'select');
    // The frame fitted to the two items, as a context change after the selection leaves it.
    const [fitted] = play(ctx, [{ ctx }], IDLE_STATE);
    const targets: Array<[PressTarget, Point, string]> = [
      [onRect, { x: 320, y: 330 }, 'group-drag'],
      [{ kind: 'handle', owner: 'selection', handle: 'bottom-right' }, { x: 800, y: 680 }, 'group-resize'],
      [{ kind: 'handle', owner: 'selection', handle: 'rotater' }, { x: 550, y: 260 }, 'group-rotate'],
    ];
    for (const [target, at, kind] of targets) {
      const { moved, escaped } = pressMoveEscape(ctx, target, at, LEFT_PRESS, fitted.state);
      expect(moved.state.gesture.kind).toBe(kind);
      expectCancelled(escaped);
      expect(escaped.effects).toEqual([]);
      expect(escaped.state.frame).toBe(fitted.state.frame);
      expect(escaped.state.frameFittedTo).toBe(fitted.state.frameFittedTo);
    }
  });
});

describe('step: Escape cancels a pending press', () => {
  it('a press on blank canvas: the selection it cleared comes back, and the release selects nothing', () => {
    const ctx = ctxWith(['other'], 'select');
    const results = playPure(ctx, [press(ctx, BLANK, { x: 250, y: 250 }, LEFT_PRESS), escape(false, false), release(ctx, { x: 250, y: 250 }, NO_MODIFIERS)], IDLE_STATE);
    expect(results[0].state.gesture.kind).toBe('pending-marquee');
    expectCancelled(results[1]);
    expect(results[1].effects).toEqual([{ kind: 'select-exactly', nodeIds: ['other'] }]);
    expect(results[2].effects).toEqual([]);
  });

  it('a Shift press on a selected item: its click never toggles it', () => {
    const ctx = ctxWith(['rect'], 'select');
    const results = playPure(ctx, [press(ctx, onRect, { x: 320, y: 330 }, SHIFT_PRESS), escape(false, false), release(ctx, { x: 320, y: 330 }, NO_MODIFIERS)], IDLE_STATE);
    expect(results[0].state.gesture.kind).toBe('pending-click');
    expectCancelled(results[1]);
    expect(results[1].effects).toEqual([]);
    expect(results[2].effects).toEqual([]);
  });
});

describe('step: Escape cancels a crop drag, and crop mode stays', () => {
  const picture: ImageCanvasItem = {
    ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300, x: 300, y: 300, width: 200, height: 150 }),
    id: 'picture',
  };
  const cropDoc = docOf([picture]);
  const ctx: GestureContext = { ...ctxOf(cropDoc, ['picture'], 1, 'select'), vertexSelection: null };
  const cropping: GestureState = { ...IDLE_STATE, crop: startCropMode(picture) };
  const targets: Array<[PressTarget, Point, string]> = [
    [{ kind: 'crop-image' }, { x: 400, y: 375 }, 'crop-pan'],
    [{ kind: 'crop-frame-handle', handle: 'middle-right' }, { x: 500, y: 375 }, 'crop-resize'],
    [{ kind: 'crop-image-handle', handle: 'bottom-right' }, { x: 500, y: 450 }, 'crop-image'],
  ];

  for (const [target, at, kind] of targets) {
    it(`a ${kind}: back where it started, crop mode stays; a second Escape leaves it as today`, () => {
      const results = playPure(
        ctx,
        [press(ctx, target, at, LEFT_PRESS), move(ctx, by(at, 30, 20), NO_MODIFIERS, 1), escape(false, false), release(ctx, by(at, 40, 20), NO_MODIFIERS), escape(false, false)],
        cropping,
      );
      expect(results[1].state.gesture.kind).toBe(kind);
      expect(results[1].state.crop).not.toEqual(cropping.crop);
      expectCancelled(results[2]);
      expect(results[2].effects).toEqual([]);
      expect(results[2].state.crop).toEqual(cropping.crop);
      expect(results[3].effects).toEqual([]);
      expect(results[3].state.crop).toEqual(cropping.crop);
      expect(results[4].consumed).toBe(true);
      expect(results[4].state.crop).toBeNull();
    });
  }
});

// Review 1 of PR 285, finding 1: a press on another item in crop mode ends
// crop mode (it writes the preview, which a crop drag's release has already
// written, so nothing) and starts that item's drag. Escape brings crop mode
// back with the selection: crop mode is part of the editor as the press found it.
describe('step: Escape after a press that ended crop mode', () => {
  const picture: ImageCanvasItem = {
    ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300, x: 300, y: 300, width: 200, height: 150 }),
    id: 'picture',
  };
  const box = createRectangleItem({ id: 'box', x: 700, y: 100, width: 100, height: 80 });
  const ctx: GestureContext = { ...ctxOf(docOf([picture, box]), ['picture'], 1, 'select'), vertexSelection: null };
  const cropping: GestureState = { ...IDLE_STATE, crop: startCropMode(picture) };
  const onBox: PressTarget = { kind: 'item', itemId: 'box', nodeId: 'box' };

  it('brings crop mode back on its image, with the image selected again; the press wrote nothing', () => {
    const results = playPure(ctx, [press(ctx, onBox, { x: 720, y: 120 }, LEFT_PRESS), move(ctx, { x: 780, y: 160 }, NO_MODIFIERS, 1), escape(false, false)], cropping);
    expect(results[0].state.crop).toBeNull();
    expect(writes(results[0].effects)).toEqual([]);
    expect(results[1].state.gesture.kind).toBe('drag');
    expectCancelled(results[2]);
    expect(results[2].effects).toEqual([{ kind: 'select-exactly', nodeIds: ['picture'] }]);
    // The same crop, followed to the document copy the scene draws (it carries its group path).
    expect(results[2].state.crop).toMatchObject(cropping.crop!);
  });

  it('after a crop drag released in crop mode, the press still writes nothing, and Escape brings that crop back', () => {
    const results = playPure(
      ctx,
      [
        press(ctx, { kind: 'crop-frame-handle', handle: 'middle-right' }, { x: 500, y: 375 }, LEFT_PRESS),
        move(ctx, { x: 460, y: 375 }, NO_MODIFIERS, 1),
        release(ctx, { x: 460, y: 375 }, NO_MODIFIERS),
      ],
      cropping,
    );
    const released = results[2];
    expect(writes(released.effects)).toHaveLength(1);
    // The release wrote the crop: the document now holds it.
    const written = { ...picture, ...(released.effects[0] as Extract<GestureEffect, { kind: 'update-item' }>).changes } as ImageCanvasItem;
    const after: GestureContext = { ...ctxOf(docOf([written, box]), ['picture'], 1, 'select'), vertexSelection: null };
    // The editor's rerender with that document: crop mode follows it.
    const [followed] = play(after, [{ ctx: after }], released.state);
    const [pressed, , escaped] = playPure(after, [press(after, onBox, { x: 720, y: 120 }, LEFT_PRESS), move(after, { x: 780, y: 160 }, NO_MODIFIERS, 1), escape(false, false)], followed.state);
    expect(writes(pressed.effects)).toEqual([]);
    expect(escaped.state.crop).toEqual(followed.state.crop);
  });

  it('does not bring crop mode back for an image the document no longer has', () => {
    const [pressed] = playPure(ctx, [press(ctx, onBox, { x: 720, y: 120 }, LEFT_PRESS)], cropping);
    const gone: GestureContext = { ...ctxOf(docOf([box]), ['box'], 1, 'select'), vertexSelection: null };
    const [escaped] = play(gone, [escape(false, false)], pressed.state);
    expect(escaped.consumed).toBe(true);
    expect(escaped.state.crop).toBeNull();
  });
});

describe('step: Escape cancels a pan and a zoom box', () => {
  it('a pan: the pan goes back to where it started; in crop mode, crop mode stays', () => {
    const picture: ImageCanvasItem = {
      ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300 }),
      id: 'picture',
    };
    const ctx: GestureContext = { ...ctxOf(docOf([picture]), [], 1, 'select'), vertexSelection: null };
    // The press carries the pan as set (B40), here other than the context's.
    const wheeled = { ...press(ctx, BLANK, { x: 100, y: 100 }, MIDDLE_PRESS), pan: { x: 40, y: 20 } };
    for (const from of [IDLE_STATE, { ...IDLE_STATE, crop: startCropMode(picture) }]) {
      const results = playPure(ctx, [wheeled, move(ctx, { x: 160, y: 130 }, NO_MODIFIERS, 4), escape(false, false), move(ctx, { x: 200, y: 130 }, NO_MODIFIERS, 4)], from);
      expect(results[1].effects).toEqual([{ kind: 'set-pan', pan: { x: 100, y: 50 } }]);
      expectCancelled(results[2]);
      expect(results[2].effects).toEqual([{ kind: 'set-pan', pan: { x: 40, y: 20 } }]);
      expect(results[2].state.crop).toBe(from.crop);
      expect(results[3].effects).toEqual([]);
    }
  });

  it('a zoom box: no zoom, the tool stays Zoom', () => {
    const ctx = ctxWith([], 'zoom');
    const results = playPure(ctx, [press(ctx, BLANK, { x: 100, y: 100 }, LEFT_PRESS), move(ctx, { x: 300, y: 260 }, NO_MODIFIERS, 1), escape(false, false), release(ctx, { x: 300, y: 260 }, NO_MODIFIERS)], IDLE_STATE);
    expect(results[1].state.gesture).toMatchObject({ kind: 'zoom-box', boxing: true });
    expectCancelled(results[2]);
    expect(results[2].effects).toEqual([]);
    expect(results[3].effects).toEqual([]);
  });
});

describe('step: the order of Escape\'s takers', () => {
  it('a running drag takes Escape first, with a text field focused or a menu open', () => {
    const ctx = ctxWith(['rect'], 'select');
    for (const [inEditableField, heldElsewhere] of [[true, false], [false, true], [true, true]] as const) {
      const results = playPure(ctx, [press(ctx, onRect, { x: 320, y: 330 }, LEFT_PRESS), move(ctx, { x: 380, y: 360 }, NO_MODIFIERS, 1), escape(inEditableField, heldElsewhere)], IDLE_STATE);
      expectCancelled(results[2]);
    }
  });

  it('with nothing running, Escape is not the gesture machine\'s outside crop mode, and a kept item press stays', () => {
    const ctx = ctxWith(['rect'], 'select');
    const results = playPure(ctx, [press(ctx, onRect, { x: 320, y: 330 }, LEFT_PRESS), release(ctx, { x: 320, y: 330 }, NO_MODIFIERS), escape(false, false)], IDLE_STATE);
    expect(results[1].state.lastItemPress).not.toBeNull();
    expect(results[2].consumed).toBe(false);
    expect(results[2].state).toBe(results[1].state);
  });

  it('after the cancel the held button does nothing: its moves and its release step nothing', () => {
    const ctx = ctxWith(['rect'], 'select');
    const script: Script = [
      press(ctx, onRect, { x: 320, y: 330 }, LEFT_PRESS),
      move(ctx, { x: 380, y: 360 }, NO_MODIFIERS, 1),
      escape(false, false),
      move(ctx, { x: 420, y: 380 }, NO_MODIFIERS, 1),
      release(ctx, { x: 420, y: 380 }, NO_MODIFIERS),
    ];
    const results = playPure(ctx, script, IDLE_STATE);
    expect(results[3].effects).toEqual([]);
    expect(results[4].effects).toEqual([]);
    expect(results[4].state.gesture).toEqual({ kind: 'idle' });
  });

  it('a press cancelled by Escape pairs with nothing: the next press on the item is a press of its own', () => {
    const ctx = ctxWith(['rect'], 'select');
    const results = playPure(
      ctx,
      [
        press(ctx, onOther, { x: 720, y: 620 }, { ...LEFT_PRESS, serial: 1, timeMs: 0 }),
        escape(false, false),
        release(ctx, { x: 720, y: 620 }, NO_MODIFIERS),
        press(ctx, onOther, { x: 720, y: 620 }, { ...LEFT_PRESS, serial: 2, timeMs: 100 }),
      ],
      IDLE_STATE,
    );
    expect(results[1].state.lastItemPress).toBeNull();
    expect(results[3].state.lastItemPress).toMatchObject({ itemId: 'other', pressSerial: 2 });
  });
});
