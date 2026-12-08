import { describe, expect, it } from 'vitest';

import type { CanvasTool } from '../../document/documentTypes';
import { ctxOf, docOf, effectsOf, GOLDEN_VARIANTS, goldenDocOf, goldenGesture, goldenResultOf, last, LEFT_PRESS, move, NEW_ITEM_ID, playPure, press, release } from '../../../test/gestureTable';
import { IDLE_STATE } from './gesture';
import type { PressTarget } from './gestureTypes';
import { NO_MODIFIERS } from './modifiers';

// The gesture machine's rows for the create tools (ported from the hook
// test: each title is the old test's).

const blankCanvas: PressTarget = { kind: 'canvas', surface: true };
const empty = ctxOf(docOf([]), [], 1, 'rectangle');

describe('step: the create tools', () => {
  // The stage names the canvas's background and its checkerboard surface
  // alike (`isCanvasSurface`): both reach step as the same press.
  it('starts a create session from a blank-canvas mouse down', () => {
    const results = playPure(empty, [press(empty, blankCanvas, { x: 120, y: 160 }, LEFT_PRESS)], IDLE_STATE);
    expect(effectsOf(results)).toEqual([[]]);
    expect(last(results).state.gesture).toMatchObject({ kind: 'create', itemId: NEW_ITEM_ID, previewItem: null, guides: [] });
  });

  it('starts a create session from checkerboard surface clicks', () => {
    const results = playPure(empty, [press(empty, blankCanvas, { x: 120, y: 160 }, LEFT_PRESS)], IDLE_STATE);
    expect(last(results).state.gesture.kind).toBe('create');
  });

  it('commits a created item and returns to arrow mode on mouse up', () => {
    const results = playPure(
      empty,
      [press(empty, blankCanvas, { x: 120, y: 160 }, LEFT_PRESS), release(empty, { x: 360, y: 280 }, NO_MODIFIERS)],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([
      [],
      [
        { kind: 'add-item', item: expect.objectContaining({ id: NEW_ITEM_ID, kind: 'rectangle', x: 120, y: 160, width: 240, height: 120 }) },
        { kind: 'set-tool', tool: 'select' },
      ],
    ]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  it('cancels a create session when the active tool changes back to select', () => {
    const results = playPure(
      empty,
      [
        press(empty, blankCanvas, { x: 120, y: 160 }, LEFT_PRESS),
        move(empty, { x: 200, y: 220 }, NO_MODIFIERS, 1),
        { ctx: ctxOf(docOf([]), [], 1, 'select') },
      ],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([[], [], []]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  // Rows of the deleted golden table (gestureGolden/create-marquee.json at
  // 8e2c9434^), each titled with its recorded label: a press at (250, 200)
  // among the table's siblings on its stage, dragged by (364, 143) to 6 units
  // short of a sibling's left edge (620), and the item it recorded. That is
  // inside the snap distance at 28% and 100%, not at 800%; Shift squares.
  const box = (kind: string, width: number, height: number) => ({ kind, x: 250, y: 200, width, height, rotation: 0, scaleX: 1, scaleY: 1 });
  it.each<[string, CanvasTool, string, object, object[]]>([
    ['create | rectangle | z0.28 | drag', 'rectangle', 'z0.28', box('rectangle', 370, 143), [{ orientation: 'vertical', position: 620 }]],
    ['create | rectangle | z8 | drag', 'rectangle', 'z8', box('rectangle', 364, 143), []],
    ['create | text | shift z1 | drag', 'text', 'shift z1', box('text', 370, 370), [{ orientation: 'vertical', position: 620 }]],
    ['create | ngon | shift z1 | drag', 'ngon', 'shift z1', box('ngon', 370, 370), [{ orientation: 'vertical', position: 620 }]],
    ['create | polygon | shift z1 | drag', 'polygon', 'shift z1',
      { ...box('polygon', 370, 370), vertices: [{ x: 250, y: 200 }, { x: 620, y: 200 }, { x: 620, y: 570 }, { x: 250, y: 570 }] }, [{ orientation: 'vertical', position: 620 }]],
  ])('%s', (_label, tool, variant, item, guides) => {
    const { zoom, mods } = GOLDEN_VARIANTS[variant];
    const ctx = ctxOf(goldenDocOf([]), [], zoom, tool);
    const result = goldenResultOf(playPure(ctx, goldenGesture(ctx, blankCanvas, { x: 250, y: 200 }, { x: 364, y: 143 }, mods), IDLE_STATE));
    expect(result.guides).toEqual(guides);
    // A new text's box in the panel takes the focus, its words selected.
    const editText = tool === 'text' ? [{ kind: 'edit-text', itemId: NEW_ITEM_ID, selectAll: true, afterPress: false }] : [];
    expect(result.effects).toEqual([
      { kind: 'add-item', item: expect.objectContaining(item) },
      { kind: 'set-tool', tool: 'select' },
      ...editText,
    ]);
  });
});
