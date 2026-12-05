import { describe, expect, it } from 'vitest';

import { createImageItem, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasItem, ImageCanvasItem, ProjectDocument } from '../../document/documentTypes';
import {
  cancel,
  contextChanged,
  ctxOf,
  docOf,
  effectsOf,
  last,
  LEFT_PRESS,
  move,
  play,
  playPure,
  press,
  release,
  TABLE_DOCUMENT_ID,
} from '../../../test/gestureTable';
import { startCropMode } from './cropDrag';
import { IDLE_STATE } from './gesture';
import type { GestureEffect, GestureState } from './gestureTypes';
import { NO_MODIFIERS } from './modifiers';

// The gesture machine's rows for context-changed (E8b): the editor changing under it.

const left = createRectangleItem({ id: 'left', x: 100, y: 100, width: 100, height: 60 });
const right = createRectangleItem({ id: 'right', x: 300, y: 100, width: 100, height: 60 });
const third = createRectangleItem({ id: 'third', x: 500, y: 300, width: 80, height: 80 });
const doc = docOf([left, right, third]);
const pair = ['left', 'right'];

/** The document with an effect's updates applied, as the store would. */
function applied(document: ProjectDocument, effect: GestureEffect): ProjectDocument {
  if (effect.kind !== 'update-items') throw new Error('Expected a group commit.');
  return docOf(
    document.nodes.map((node) => ({ ...node, ...effect.updates.find((update) => update.itemId === node.id)?.changes }) as CanvasItem),
  );
}

/** The state once a context has been followed, as the hook's first layout effect leaves it. */
const fitted = (ids: string[], document: ProjectDocument): GestureState =>
  play(ctxOf(document, ids, 1, 'select'), [contextChanged], IDLE_STATE)[0].state;

describe('step: context-changed', () => {
  it('keeps a group rotation\'s frame through a zoom-only change, and when the document holds the turned items', () => {
    const ctx = ctxOf(doc, pair, 1, 'select');
    const from = fitted(pair, doc);
    const frame = from.frame;
    if (!frame) throw new Error('Expected a frame.');
    const rotater = { x: frame.frame.bounds.x + frame.frame.bounds.width / 2, y: frame.frame.bounds.y - 50 };
    const turnedTo = { x: rotater.x + 80, y: rotater.y + 45 };
    const results = playPure(
      ctx,
      [press(ctx, { kind: 'handle', owner: 'selection', handle: 'rotater' }, rotater, LEFT_PRESS), move(ctx, turnedTo, NO_MODIFIERS, 1), release(ctx, turnedTo, NO_MODIFIERS)],
      from,
    );
    expect(results[0].state.gesture).toMatchObject({ kind: 'group-rotate', bounds: frame.frame.bounds, frameRotation: frame.frame.rotation });
    const committed = last(results).state;
    const turn = committed.frame?.frame.rotation;
    expect(turn).not.toBe(0);

    const zoomed = { ...ctx, viewport: { ...ctx.viewport, zoom: 2 } };
    expect(play(zoomed, [contextChanged], committed)[0].state).toBe(committed);

    const turnedDoc = applied(doc, effectsOf(results)[2][0]);
    const [followed] = play(ctx, [{ ctx: ctxOf(turnedDoc, pair, 1, 'select') }], committed);
    expect(followed.state.frame?.frame.rotation).toBeCloseTo(turn ?? 0, 9);
  });

  it('waits during a group drag, and fits the frame to the selection as it is once the drag is dropped', () => {
    const ctx = ctxOf(doc, pair, 1, 'select');
    const from = fitted(pair, doc);
    if (!from.frame) throw new Error('Expected a frame.');
    const all = ['left', 'right', 'third'];
    const results = playPure(
      ctx,
      [press(ctx, { kind: 'item', itemId: 'left', nodeId: 'left' }, { x: 150, y: 120 }, LEFT_PRESS), { ctx: ctxOf(doc, all, 1, 'select') }, cancel],
      from,
    );
    expect(results[0].state.gesture).toMatchObject({ kind: 'group-drag', bounds: from.frame.frame.bounds, frameRotation: from.frame.frame.rotation });
    expect(results[1].state.frame).toBe(from.frame);
    expect(last(results).state.frame?.selectionSignature).toBe(fitted(all, doc).frame?.selectionSignature);
    expect(last(results).state.frame?.frame).toEqual(fitted(all, doc).frame?.frame);
  });

  it('returns the very same state when nothing changed', () => {
    const ctx = ctxOf(doc, pair, 1, 'select');
    const from = play(ctx, [contextChanged], IDLE_STATE)[0].state;
    const results = play(ctx, [contextChanged, contextChanged], from);
    expect(results[0].state).toBe(from);
    expect(results[1].state).toBe(from);
    expect(effectsOf(results)).toEqual([[], []]);
  });

  it('ends a create session, adding nothing, when the tool becomes Select', () => {
    const ctx = ctxOf(doc, [], 1, 'rectangle');
    const results = playPure(ctx, [press(ctx, { kind: 'canvas', surface: true }, { x: 40, y: 40 }, LEFT_PRESS), { ctx: ctxOf(doc, [], 1, 'select') }], IDLE_STATE);
    expect(results[0].state.gesture.kind).toBe('create');
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
    expect(last(results).effects).toEqual([]);
  });

  it('lets crop mode follow an edit of its image between drags', () => {
    const picture: ImageCanvasItem = { ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300 }), id: 'picture' };
    const before = docOf([picture]);
    const from: GestureState = { ...fitted(['picture'], before), crop: startCropMode(picture) };
    const edited = docOf([{ ...picture, x: picture.x + 30 }]);
    const [followed] = playPure(ctxOf(before, ['picture'], 1, 'select'), [{ ctx: ctxOf(edited, ['picture'], 1, 'select') }], from);
    expect(followed.state.crop?.previewItem.x).toBe(picture.x + 30);
    expect(followed.state.crop?.originalItem).toBe(picture);
    expect(followed.effects).toEqual([]);
  });

  // 4.5, step 5: App's guides state reset on a document switch; the switch
  // now drops the gesture, and its guides with it.
  it('drops a drag, committing nothing, when the editor switches to another document', () => {
    const ctx = ctxOf(doc, ['left'], 1, 'select');
    const from: GestureState = { ...IDLE_STATE, documentId: TABLE_DOCUMENT_ID };
    const switched = { ...ctx, documentId: 'other document' };
    const results = playPure(
      ctx,
      [press(ctx, { kind: 'item', itemId: 'left', nodeId: 'left' }, { x: 150, y: 120 }, LEFT_PRESS), move(ctx, { x: 160, y: 120 }, NO_MODIFIERS, 1), { ctx: switched }, release(switched, { x: 170, y: 120 }, NO_MODIFIERS)],
      from,
    );
    expect(results[1].state.gesture.kind).toBe('drag');
    expect(results[2].state.gesture).toEqual({ kind: 'idle' });
    expect(results[2].state.documentId).toBe('other document');
    expect(effectsOf(results).slice(2)).toEqual([[], []]);
  });

  it('follows no document switch while the state follows no document', () => {
    const ctx = ctxOf(doc, ['left'], 1, 'select');
    const [pressed] = play(ctx, [press(ctx, { kind: 'item', itemId: 'left', nodeId: 'left' }, { x: 150, y: 120 }, LEFT_PRESS)], IDLE_STATE);
    const [followed] = play(ctx, [{ ctx: { ...ctx, documentId: 'other document' } }], pressed.state);
    expect(followed.state).toBe(pressed.state);
  });
});
