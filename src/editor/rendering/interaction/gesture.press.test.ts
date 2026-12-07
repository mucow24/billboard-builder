import { describe, expect, it } from 'vitest';

import { createDefaultProjectDocument, createGeneratorItem, createImageItem, createRectangleItem, createTextItem } from '../../document/documentDefaults';
import type { ImageCanvasItem, ProjectDocument } from '../../document/documentTypes';
import { createGroupNode } from '../../document/sceneGraph';
import {
  ctxOf,
  docOf,
  doubleClick,
  effectsOf,
  last,
  LEFT_PRESS,
  move,
  NEW_ITEM_ID,
  play,
  playPure,
  press,
  release,
} from '../../../test/gestureTable';
import { startCropMode } from './cropDrag';
import { IDLE_STATE } from './gesture';
import type { GestureState, PressTarget } from './gestureTypes';
import { buildImagePreviewItem } from './imageCropGeometry';
import { getShapeHandlePoints } from './solvers';
import { NO_MODIFIERS, type Modifiers } from './modifiers';

// The gesture machine's rows for presses and an item's double-click.

const ALT: Modifiers = { ...NO_MODIFIERS, alt: true };
const SHIFT: Modifiers = { ...NO_MODIFIERS, shift: true };
const surface: PressTarget = { kind: 'canvas', surface: true };
const itemTarget = (itemId: string): PressTarget => ({ kind: 'item', itemId, nodeId: itemId });

// A stack: a locked item between two others.
const bottom = createRectangleItem({ id: 'bottom', x: 0, y: 0, width: 300, height: 300 });
const lockedMiddle = createRectangleItem({ id: 'locked-middle', x: 50, y: 50, width: 200, height: 200, locked: true });
const top = createRectangleItem({ id: 'top', x: 100, y: 100, width: 100, height: 100 });
const stack = docOf([bottom, lockedMiddle, top]);
const overlap = { x: 150, y: 150 };
const noneSelected = ctxOf(stack, [], 1, 'select');
const topSelected = ctxOf(stack, ['top'], 1, 'select');

// A 200x150 frame onto a 300x225 picture at (300,300); the sibling's left edge, x = 520, is a snap line.
const picture: ImageCanvasItem = buildImagePreviewItem(
  {
    ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300, x: 300, y: 300, width: 200, height: 150 }),
    id: 'picture',
  },
  { x: -40, y: -30, width: 300, height: 225, rotation: 0 },
);
const sibling = createRectangleItem({ id: 'sibling', x: 520, y: 100, width: 50, height: 50 });
const pictureDoc = docOf([picture, sibling]);
const pictureSelected = ctxOf(pictureDoc, ['picture'], 1, 'select');
const pictureUnselected = ctxOf(pictureDoc, [], 1, 'select');
const inCrop: GestureState = { ...IDLE_STATE, crop: startCropMode(picture) };
const frameHandle = getShapeHandlePoints(startCropMode(picture).previewItem)['middle-right'];
const widened = { x: frameHandle.x + 16, y: frameHandle.y };
/** The crop frame's right edge dragged from x = 500 to the sibling's edge at 520, the document not yet written. */
const widenFrame = [
  press(pictureSelected, { kind: 'crop-frame-handle', handle: 'middle-right' }, frameHandle, LEFT_PRESS),
  move(pictureSelected, widened, NO_MODIFIERS, 1),
  release(pictureSelected, widened, NO_MODIFIERS),
];

// A leaf inside a nested group inside an outer group, the outer one selected.
const leaf = createRectangleItem({ id: 'leaf', x: 340, y: 180, width: 130, height: 76 });
const nested = { ...createGroupNode([leaf], 'Nested'), id: 'nested' };
const outer = { ...createGroupNode([nested], 'Outer'), id: 'outer' };
const groupDoc: ProjectDocument = { ...createDefaultProjectDocument(), nodes: [outer] };
const outerSelected = ctxOf(groupDoc, ['outer'], 1, 'select');

describe('step: a press on an item', () => {
  it('picks an unselected item up: it is selected, and a drag past the slop moves it', () => {
    const [result] = playPure(noneSelected, [press(noneSelected, itemTarget('top'), overlap, LEFT_PRESS)], IDLE_STATE);
    expect(result.effects).toEqual([{ kind: 'select', nodeId: 'top' }]);
    expect(result.state.gesture).toMatchObject({ kind: 'drag', itemId: 'top', pickup: true });
  });

  it('records every press on an item for a double-click (4.5 (3a): every press comes with its native event)', () => {
    const [plainPress] = playPure(noneSelected, [press(noneSelected, itemTarget('top'), overlap, LEFT_PRESS)], IDLE_STATE);
    expect(plainPress.state.lastItemPress).toEqual({ itemId: 'top', nodeId: 'top', at: 0, clientX: 150, clientY: 150, pressSerial: 0 });
  });

  // A middle press pans before any item rule (4.5 commit 1), so the other
  // button that reaches the item rules is the back button (3).
  it('Alt-cycles with the primary button only: a back-button press with Alt drags the selection (cyclesSelection)', () => {
    const [primary] = playPure(topSelected, [press(topSelected, itemTarget('top'), overlap, { ...LEFT_PRESS, mods: ALT })], IDLE_STATE);
    expect(primary.effects).toEqual([
      { kind: 'select-vertex', selection: null },
      { kind: 'select', nodeId: 'locked-middle' },
    ]);
    expect(primary.state.gesture).toEqual({ kind: 'idle' });
    const [middle] = playPure(
      topSelected,
      [press(topSelected, itemTarget('top'), overlap, { ...LEFT_PRESS, mods: ALT, button: 3 })],
      IDLE_STATE,
    );
    expect(middle.effects).toEqual([]);
    expect(middle.state.gesture).toMatchObject({ kind: 'drag', itemId: 'top', pickup: false });
  });

  it('with Shift, toggles an unselected item at once and a selected one at the release', () => {
    const [unselected] = playPure(noneSelected, [press(noneSelected, itemTarget('top'), overlap, { ...LEFT_PRESS, mods: SHIFT })], IDLE_STATE);
    expect(unselected.effects).toEqual([{ kind: 'toggle-select', nodeId: 'top' }]);
    expect(unselected.state.gesture).toEqual({ kind: 'idle' });
    const [selected] = playPure(topSelected, [press(topSelected, itemTarget('top'), overlap, { ...LEFT_PRESS, mods: SHIFT })], IDLE_STATE);
    expect(selected.effects).toEqual([]);
    expect(selected.state.gesture).toMatchObject({ kind: 'pending-click', click: { kind: 'toggle', nodeId: 'top' } });
  });

  it('starts nothing on a selection that cannot move, and drops what ran', () => {
    const lockedSelected = ctxOf(stack, ['locked-middle'], 1, 'select');
    const running: GestureState = { ...IDLE_STATE, gesture: { kind: 'pending-marquee', start: { x: 0, y: 0 } } };
    const [result] = playPure(lockedSelected, [press(lockedSelected, itemTarget('locked-middle'), { x: 60, y: 60 }, LEFT_PRESS)], running);
    expect(result.effects).toEqual([]);
    expect(result.state.gesture).toEqual({ kind: 'idle' });
  });

  it('writes crop mode first when it lands on another item', () => {
    const results = playPure(pictureSelected, [...widenFrame, press(pictureSelected, itemTarget('sibling'), { x: 540, y: 120 }, LEFT_PRESS)], inCrop);
    expect(last(results).effects).toEqual([
      { kind: 'update-item', itemId: 'picture', changes: expect.objectContaining({ width: 220 }) },
      { kind: 'select', nodeId: 'sibling' },
    ]);
    expect(last(results).state.crop).toBeNull();
    expect(last(results).state.gesture).toMatchObject({ kind: 'drag', itemId: 'sibling', pickup: true });
  });

  it('records a press on an item the document no longer has, and may Alt-cycle, but selects and drags nothing (declared difference 4a)', () => {
    const [plain] = playPure(noneSelected, [press(noneSelected, itemTarget('gone'), overlap, LEFT_PRESS)], IDLE_STATE);
    expect(plain.effects).toEqual([]);
    expect(plain.state).toEqual({ ...IDLE_STATE, lastItemPress: { itemId: 'gone', nodeId: 'gone', at: 0, clientX: 150, clientY: 150, pressSerial: 0 } });
    // The cycle needs only the point: it reaches the items there now.
    const [alt] = playPure(noneSelected, [press(noneSelected, itemTarget('gone'), overlap, { ...LEFT_PRESS, mods: ALT })], IDLE_STATE);
    expect(alt.effects).toEqual([
      { kind: 'select-vertex', selection: null },
      { kind: 'select', nodeId: 'top' },
    ]);
  });
});

describe('step: a press on the canvas', () => {
  it('starts a marquee from an empty selection with Select, and ends the item press a double-click would pair with', () => {
    const results = playPure(
      noneSelected,
      [press(noneSelected, itemTarget('top'), overlap, LEFT_PRESS), release(noneSelected, overlap, NO_MODIFIERS), press(noneSelected, surface, { x: 600, y: 600 }, LEFT_PRESS)],
      IDLE_STATE,
    );
    expect(last(results).effects).toEqual([{ kind: 'select', nodeId: null }]);
    expect(last(results).state).toMatchObject({ gesture: { kind: 'pending-marquee', start: { x: 600, y: 600 } }, lastItemPress: null });
  });

  it('starts a create session under the id the press minted', () => {
    const rectangleTool = ctxOf(stack, [], 1, 'rectangle');
    const [result] = playPure(rectangleTool, [press(rectangleTool, surface, { x: 600, y: 600 }, LEFT_PRESS)], IDLE_STATE);
    expect(result.effects).toEqual([]);
    expect(result.state.gesture).toMatchObject({ kind: 'create', itemId: NEW_ITEM_ID });
  });

  it('Alt-cycles in crop mode over the image where its preview is, not where the document has it (declared difference 3)', () => {
    // x = 510 is inside the widened frame (to 520) and outside the document's image (to 500).
    const results = playPure(pictureSelected, [...widenFrame, press(pictureSelected, surface, { x: 510, y: 375 }, { ...LEFT_PRESS, mods: ALT })], inCrop);
    expect(results[2].state.crop?.previewItem.width).toBe(220);
    expect(last(results).effects).toEqual([
      { kind: 'update-item', itemId: 'picture', changes: expect.objectContaining({ width: 220 }) },
      { kind: 'select-vertex', selection: null },
      { kind: 'select', nodeId: 'picture' },
    ]);
    expect(last(results).state.crop).toBeNull();
  });

  // One double-click limit for the canvas, under 400 ms, as an
  // item's (itemDoubleClick.ts); the drill's was 500 ms inclusive.
  it('drills into the group on a second surface press on the same content 399 ms later and exactly 6 px away', () => {
    const results = playPure(
      outerSelected,
      [
        press(outerSelected, surface, { x: 360, y: 200 }, { ...LEFT_PRESS, timeMs: 1000 }),
        press(outerSelected, surface, { x: 366, y: 200 }, { ...LEFT_PRESS, timeMs: 1399 }),
      ],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([[], [{ kind: 'select', nodeId: 'nested' }]]);
    expect(results[0].state.drillClick).toEqual({ groupId: 'outer', itemId: 'leaf', timeMs: 1000, viewport: { x: 360, y: 200 }, button: 0 });
    expect(last(results).state).toMatchObject({ drillClick: null, drilldownSource: 'stage-surface', gesture: { kind: 'idle' } });
  });

  it('takes a second press 400 ms later, or past 6 px, as a new first press', () => {
    for (const [point, timeMs] of [[{ x: 366, y: 200 }, 1400], [{ x: 366.01, y: 200 }, 1399]] as const) {
      const results = playPure(
        outerSelected,
        [press(outerSelected, surface, { x: 360, y: 200 }, { ...LEFT_PRESS, timeMs: 1000 }), press(outerSelected, surface, point, { ...LEFT_PRESS, timeMs })],
        IDLE_STATE,
      );
      expect(effectsOf(results)).toEqual([[], []]);
      expect(last(results).state.drillClick).toEqual({ groupId: 'outer', itemId: 'leaf', timeMs, viewport: point, button: 0 });
      expect(last(results).state.drilldownSource).toBeNull();
    }
  });
});

// A press that landed on nothing: a generator lets the pointer through where
// it shows too little (its Pixi hit area), and with nothing under it there
// the press comes back to it.
describe('step: a press on the canvas over a generator', () => {
  const generator = { ...createGeneratorItem('scanlines', 800, 600), id: 'scan' };
  const doc = docOf([bottom, generator]);
  const blank = { x: 600, y: 500 };

  it('goes to the top-most generator whose box holds it, as a press on the generator would', () => {
    const ctx = ctxOf(doc, [], 1, 'select');
    const [bare] = playPure(ctx, [press(ctx, surface, blank, LEFT_PRESS)], IDLE_STATE);
    const [direct] = playPure(ctx, [press(ctx, itemTarget('scan'), blank, LEFT_PRESS)], IDLE_STATE);
    expect(bare.effects).toEqual([{ kind: 'select', nodeId: 'scan' }]);
    expect(bare.state).toEqual(direct.state);
  });

  it('does not go to a locked generator, nor to one off the point, nor under another tool', () => {
    const locked = docOf([bottom, { ...generator, locked: true }]);
    const lockedCtx = ctxOf(locked, [], 1, 'select');
    const [onLocked] = playPure(lockedCtx, [press(lockedCtx, surface, blank, LEFT_PRESS)], IDLE_STATE);
    expect(onLocked.state.gesture).toMatchObject({ kind: 'pending-marquee' });

    const ctx = ctxOf(doc, [], 1, 'select');
    const [offCanvas] = playPure(ctx, [press(ctx, surface, { x: 900, y: 500 }, LEFT_PRESS)], IDLE_STATE);
    expect(offCanvas.state.gesture).toMatchObject({ kind: 'pending-marquee' });

    const rectangleTool = ctxOf(doc, [], 1, 'rectangle');
    const [drawing] = playPure(rectangleTool, [press(rectangleTool, surface, blank, LEFT_PRESS)], IDLE_STATE);
    expect(drawing.state.gesture).toMatchObject({ kind: 'create' });
  });
});

describe('step: a press on a handle', () => {
  it('starts a resize from the item as it is now, and nothing when the item is gone', () => {
    const [present] = playPure(topSelected, [press(topSelected, { kind: 'handle', owner: { itemId: 'top' }, handle: 'top-left' }, { x: 100, y: 100 }, LEFT_PRESS)], IDLE_STATE);
    expect(present.state.gesture).toMatchObject({ kind: 'resize', itemId: 'top' });
    const [gone] = play(topSelected, [press(topSelected, { kind: 'handle', owner: { itemId: 'gone' }, handle: 'top-left' }, { x: 100, y: 100 }, LEFT_PRESS)], IDLE_STATE);
    expect(gone).toEqual({ state: IDLE_STATE, effects: [], consumed: false });
  });

  it('starts a crop drag in crop mode only', () => {
    const target: PressTarget = { kind: 'crop-frame-handle', handle: 'middle-right' };
    const [inMode] = playPure(pictureSelected, [press(pictureSelected, target, frameHandle, LEFT_PRESS)], inCrop);
    expect(inMode.state.gesture).toMatchObject({ kind: 'crop-resize', handle: 'middle-right' });
    const [outside] = play(pictureSelected, [press(pictureSelected, target, frameHandle, LEFT_PRESS)], IDLE_STATE);
    expect(outside.state).toBe(IDLE_STATE);
  });
});

describe('step: an item\'s double-click', () => {
  it('drills one level into the selected group', () => {
    const result = last(playPure(outerSelected, doubleClick(outerSelected, { kind: 'item', itemId: 'leaf', nodeId: 'outer' }, { x: 400, y: 220 }, 1), IDLE_STATE));
    expect(result.effects).toEqual([{ kind: 'select', nodeId: 'nested' }]);
    expect(result.state.drilldownSource).toBe('item-hit');
  });

  it('enters crop mode on an image the press just landed on, though the selection has not caught up', () => {
    // play applies the press's selection; the `{ ctx }` entry puts the editor
    // back as it was, the selection not yet caught up when the double-click lands.
    const native = playPure(
      pictureUnselected,
      [
        press(pictureUnselected, itemTarget('picture'), { x: 400, y: 375 }, { ...LEFT_PRESS, serial: 1 }),
        release(pictureUnselected, { x: 400, y: 375 }, NO_MODIFIERS),
        { ctx: pictureUnselected },
        press(pictureUnselected, itemTarget('picture'), { x: 400, y: 375 }, { ...LEFT_PRESS, serial: 2, timeMs: 100 }),
      ],
      IDLE_STATE,
    );
    expect(last(native).state.crop?.itemId).toBe('picture');
    expect(last(native).state.gesture).toEqual({ kind: 'idle' });
  });

  it('enters no crop mode on an image the document has hidden or locked, whatever the scene drew (declared difference 4b)', () => {
    for (const changed of [{ ...picture, hidden: true }, { ...picture, locked: true }]) {
      const changedCtx = ctxOf(docOf([changed, sibling]), ['picture'], 1, 'select');
      const result = last(play(changedCtx, doubleClick(changedCtx, itemTarget('picture'), { x: 400, y: 375 }, 1), IDLE_STATE));
      expect(result.state.crop).toBeNull();
      expect(result.effects).toEqual([]);
    }
    const shown = last(playPure(pictureSelected, doubleClick(pictureSelected, itemTarget('picture'), { x: 400, y: 375 }, 1), IDLE_STATE));
    expect(shown.state.crop?.itemId).toBe('picture');
  });

  it('sends the focus to a text\'s box in the panel, the caret at the end; not for a locked text', () => {
    const words = createTextItem({ id: 'words', x: 100, y: 100, width: 300, height: 80 });
    const wordsCtx = ctxOf(docOf([words]), ['words'], 1, 'select');
    const result = last(playPure(wordsCtx, doubleClick(wordsCtx, itemTarget('words'), { x: 200, y: 140 }, 1), IDLE_STATE));
    expect(result.effects).toEqual([
      { kind: 'select', nodeId: 'words' },
      { kind: 'edit-text', itemId: 'words', selectAll: false, afterPress: true },
    ]);

    const lockedCtx = ctxOf(docOf([{ ...words, locked: true }]), ['words'], 1, 'select');
    const locked = last(play(lockedCtx, doubleClick(lockedCtx, itemTarget('words'), { x: 200, y: 140 }, 1), IDLE_STATE));
    expect(locked.effects).toEqual([]);
  });

  it('does nothing in crop mode', () => {
    const result = last(play(pictureSelected, doubleClick(pictureSelected, itemTarget('picture'), { x: 400, y: 375 }, 1), inCrop));
    expect(result.state.crop).toBe(inCrop.crop);
    expect(result.effects).toEqual([]);
  });
});
