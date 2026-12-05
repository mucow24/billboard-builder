import { describe, expect, it } from 'vitest';

import { createLineItem, createPolygonItem, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasItem } from '../../document/documentTypes';
import type { Point } from '../../geometry/transform2d';
import type { ResizeHandle } from '../../geometry/handles';
import { ctxOf, docOf, effectsOf, GOLDEN_BENT_LINE, GOLDEN_PENTAGON, GOLDEN_STRAIGHT_LINE, GOLDEN_VARIANTS, goldenDocOf, goldenGesture, goldenImage, goldenResultOf, last, LEFT_PRESS, move, playPure, press, release } from '../../../test/gestureTable';
import { guidesOf, IDLE_STATE } from './gesture';
import type { GestureContext, PressTarget } from './gestureTypes';
import { getShapeHandlePoints } from './solvers';
import { NO_MODIFIERS, type Modifiers } from './modifiers';

// The gesture machine's rows for one item's drags and handles (E9, ported
// from the hook test: each title is the old test's, H5, H6, H8 to H11, H20 to
// H22, H33, H39, H74 and H75 of the E9 ledger in
// docs/reviews/progress/pr-13b.md). The old tests began a body drag with
// `beginDrag`, which made no selection decision; a press on the selected item
// starts the same plain drag (pickup: false).

const SHIFT: Modifiers = { ...NO_MODIFIERS, shift: true };
const CTRL: Modifiers = { ...NO_MODIFIERS, ctrl: true };
const body = (itemId: string): PressTarget => ({ kind: 'item', itemId, nodeId: itemId });
const handleOf = (itemId: string, handle: Extract<PressTarget, { kind: 'handle' }>['handle']): PressTarget => ({
  kind: 'handle',
  owner: { itemId },
  handle,
});

const item = createRectangleItem({ id: 'item', x: 200, y: 120, width: 240, height: 120 });
const sibling = createRectangleItem({ id: 'sibling', x: 480, y: 120, width: 240, height: 120 });
const alone = ctxOf(docOf([item]), ['item'], 1, 'select');
const besideSibling = ctxOf(docOf([item, sibling]), ['item'], 1, 'select');

/** A press on the selected item's body at `from`, and a release at `to` with no move between. */
const pressRelease = (ctx: GestureContext, target: PressTarget, from: Point, to: Point) => [
  press(ctx, target, from, LEFT_PRESS),
  release(ctx, to, NO_MODIFIERS),
];

describe('step: one item dragged by its body', () => {
  it('commits drag geometry from the final pointer position', () => {
    const results = playPure(alone, pressRelease(alone, body('item'), { x: 300, y: 180 }, { x: 420, y: 210 }), IDLE_STATE);
    expect(effectsOf(results)).toEqual([[], [{ kind: 'update-item', itemId: 'item', changes: expect.objectContaining({ x: 320, y: 150 }) }]]);
  });

  // Section 6's release row: the window's mouseup inside the stage is a release like any other.
  it('commits an active drag on window mouseup even when the release stays inside the stage', () => {
    const results = playPure(alone, pressRelease(alone, body('item'), { x: 300, y: 180 }, { x: 420, y: 210 }), IDLE_STATE);
    expect(last(results).effects).toEqual([{ kind: 'update-item', itemId: 'item', changes: expect.objectContaining({ x: 320, y: 150 }) }]);
    expect(last(results).state.gesture).toEqual({ kind: 'idle' });
  });

  it('updates preview geometry and guides during drag mousemove', () => {
    const results = playPure(
      besideSibling,
      [press(besideSibling, body('item'), { x: 300, y: 180 }, LEFT_PRESS), move(besideSibling, { x: 584, y: 180 }, NO_MODIFIERS, 1)],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([[], []]);
    expect(last(results).state.gesture).toMatchObject({ kind: 'drag', previewItem: { x: 480 } });
    expect(guidesOf(last(results).state)).toEqual(expect.arrayContaining([expect.objectContaining({ orientation: 'vertical', position: 480 })]));
  });

  it('disables snapping while ctrl-dragging', () => {
    const results = playPure(
      besideSibling,
      [press(besideSibling, body('item'), { x: 300, y: 180 }, LEFT_PRESS), move(besideSibling, { x: 584, y: 180 }, CTRL, 1)],
      IDLE_STATE,
    );
    expect(last(results).state.gesture).toMatchObject({ kind: 'drag', previewItem: { x: 484 }, guides: [] });
  });

  it('locks drag motion to a dominant axis while shift is held', () => {
    const small = createRectangleItem({ id: 'small', x: 200, y: 120, width: 120, height: 80 });
    const ctx = ctxOf(docOf([small]), ['small'], 1, 'select');
    const results = playPure(ctx, [press(ctx, body('small'), { x: 220, y: 140 }, LEFT_PRESS), move(ctx, { x: 320, y: 200 }, SHIFT, 1)], IDLE_STATE);
    expect(last(results).state.gesture).toMatchObject({ kind: 'drag', axisLock: 'x', previewItem: { x: 300, y: 120 } });
  });
});

describe('step: one item resized or turned by its handles', () => {
  it('commits resize geometry using the solver output', () => {
    const ctx = ctxOf(docOf([item]), [], 1, 'select');
    const handlePoint = getShapeHandlePoints(item)['top-center'];
    const results = playPure(ctx, pressRelease(ctx, handleOf('item', 'top-center'), handlePoint, { x: handlePoint.x, y: item.y + 60 }), IDLE_STATE);
    expect(effectsOf(results)).toEqual([[], [{ kind: 'update-item', itemId: 'item', changes: expect.objectContaining({ y: 180, height: 60 }) }]]);
  });

  it('commits rotate geometry using the resolved preview box', () => {
    const ctx = ctxOf(docOf([item]), [], 1, 'select');
    const center = { x: item.x + item.width / 2, y: item.y + item.height / 2 };
    const results = playPure(ctx, pressRelease(ctx, handleOf('item', 'rotater'), { x: center.x, y: center.y - 100 }, { x: center.x + 100, y: center.y }), IDLE_STATE);
    const [commit] = last(results).effects;
    expect(commit.kind === 'update-item' && commit.changes.rotation).toBeCloseTo(90, 0);
  });

  // The handles hand in the item as the Pixi scene last drew it, which can be
  // a render behind the document (a nudge, an undo).
  it('starts no handle gesture on an item that is no longer in the document', () => {
    const kept = createRectangleItem({ id: 'kept', x: 200, y: 120, width: 240, height: 120 });
    const gone = createRectangleItem({ id: 'gone', x: 500, y: 120, width: 240, height: 120 });
    const gonePolygon = createPolygonItem({ id: 'gone-polygon' });
    const ctx = ctxOf(docOf([kept]), [], 1, 'select');
    const handlePoint = getShapeHandlePoints(gone)['top-center'];
    const vertex = gonePolygon.vertices[0];
    const results = playPure(
      ctx,
      [
        press(ctx, handleOf('gone', 'top-center'), handlePoint, LEFT_PRESS),
        press(ctx, handleOf('gone', 'rotater'), { x: handlePoint.x, y: handlePoint.y - 100 }, LEFT_PRESS),
        press(ctx, { kind: 'vertex', itemId: 'gone-polygon', index: 0 }, vertex, LEFT_PRESS),
        press(ctx, { kind: 'edge', itemId: 'gone-polygon', index: 0 }, vertex, LEFT_PRESS),
        release(ctx, { x: handlePoint.x, y: handlePoint.y + 60 }, NO_MODIFIERS),
      ],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([[], [], [], [], []]);
    results.forEach((result) => expect(result.state.gesture).toEqual({ kind: 'idle' }));
  });

  it('starts a resize from the item as the document has it, not as the handle handed it in', () => {
    // As the scene last drew it: 20 pixels higher, before a nudge down.
    const drawn: CanvasItem = { ...item, y: 100 };
    const ctx = ctxOf(docOf([item]), [], 1, 'select');
    const pressedAt = getShapeHandlePoints(drawn)['top-center'];
    const results = playPure(ctx, pressRelease(ctx, handleOf('item', 'top-center'), pressedAt, { x: pressedAt.x, y: pressedAt.y + 40 }), IDLE_STATE);
    // The top edge follows the pointer by 40 from where the document has it
    // (120), and the bottom edge stays at the document's 240.
    expect(last(results).effects).toEqual([{ kind: 'update-item', itemId: 'item', changes: expect.objectContaining({ y: 160, height: 80 }) }]);
  });

  describe('single-item resize snapping', () => {
    // The right edge (180) is dragged to 297, 3 px short of the sibling's left edge (300).
    const small = createRectangleItem({ id: 'small', x: 100, y: 100, width: 80, height: 40 });
    const far = createRectangleItem({ id: 'far', x: 300, y: 300, width: 80, height: 40 });
    const ctx = ctxOf(docOf([small, far]), ['small'], 1, 'select');
    const handlePoint = getShapeHandlePoints(small)['middle-right'];
    const resizeTowardsSibling = (mods: Modifiers) =>
      last(playPure(ctx, [press(ctx, handleOf('small', 'middle-right'), handlePoint, LEFT_PRESS), move(ctx, { x: 297, y: handlePoint.y }, mods, 1)], IDLE_STATE)).state;

    it('snaps the dragged edge to a sibling and emits the guide', () => {
      const state = resizeTowardsSibling(NO_MODIFIERS);
      expect(state.gesture).toMatchObject({ kind: 'resize', previewItem: { width: 200 } });
      expect(guidesOf(state)).toEqual([{ orientation: 'vertical', position: 300 }]);
    });

    it('disables that snapping while ctrl is held', () => {
      const state = resizeTowardsSibling(CTRL);
      expect(state.gesture).toMatchObject({ kind: 'resize', previewItem: { width: 197 } });
      expect(guidesOf(state)).toEqual([]);
    });
  });
});

describe('step: a line and its points', () => {
  it('commits only the dragged line endpoint', () => {
    const line = createLineItem({ id: 'line', vertices: [{ x: 160, y: 160 }, { x: 400, y: 184 }] });
    const ctx = ctxOf(docOf([line]), [], 1, 'select');
    // A line's start handle is vertex 0 of its open polygon.
    const results = playPure(ctx, pressRelease(ctx, { kind: 'vertex', itemId: 'line', index: 0 }, line.vertices[0], { x: 240, y: 200 }), IDLE_STATE);
    expect(results[0].state.gesture.kind).toBe('polygon-vertex');
    expect(last(results).effects).toEqual([
      { kind: 'update-item', itemId: 'line', changes: expect.objectContaining({ vertices: [{ x: 240, y: 200 }, { x: 400, y: 184 }] }) },
    ]);
  });

  it('selects a tapped point of a bent line, and splits a line only when its "+" is dragged', () => {
    const straight = createLineItem({ id: 'straight', vertices: [{ x: 160, y: 160 }, { x: 400, y: 184 }] });
    const bent = createLineItem({ id: 'bent', vertices: [{ x: 160, y: 300 }, { x: 280, y: 380 }, { x: 400, y: 300 }] });
    const ctx = ctxOf(docOf([straight, bent]), [], 1, 'select');
    const plus = { x: 280, y: 172 };
    const results = playPure(
      ctx,
      [
        // A no-move click on a bent line's point selects it, like on a polygon.
        ...pressRelease(ctx, { kind: 'vertex', itemId: 'bent', index: 1 }, bent.vertices[1], bent.vertices[1]),
        // A tap on a straight line's "+" changes nothing: no point, no selection.
        ...pressRelease(ctx, { kind: 'edge', itemId: 'straight', index: 0 }, plus, plus),
        // Dragging the "+" out splits the line and bends it: the new vertex is selected.
        ...pressRelease(ctx, { kind: 'edge', itemId: 'straight', index: 0 }, plus, { x: 280, y: 240 }),
      ],
      IDLE_STATE,
    );
    expect(effectsOf(results)).toEqual([
      [],
      [
        { kind: 'update-item', itemId: 'bent', changes: expect.objectContaining({ vertices: bent.vertices }) },
        { kind: 'select-vertex', selection: { itemId: 'bent', vertexIndex: 1 } },
      ],
      [],
      [],
      [],
      [
        { kind: 'update-item', itemId: 'straight', changes: expect.objectContaining({ vertices: [{ x: 160, y: 160 }, { x: 280, y: 240 }, { x: 400, y: 184 }] }) },
        { kind: 'select-vertex', selection: { itemId: 'straight', vertexIndex: 1 } },
      ],
    ]);
  });
});

// Rows of the deleted golden table (gestureGolden/single-items.json at
// 8e2c9434^), each titled with its recorded label: the table's item alone
// among its siblings on its stage, its press and path for the gesture, its
// zoom and keys, and what it recorded (the guides and the commit). The snap
// distance is 8 screen pixels (about 28.6 canvas units at 28%, 1 at 800%);
// Ctrl turns snapping off and changes nothing in a rotation; Alt scales.
describe('step: the golden table\'s recorded gestures of one item', () => {
  const items = new Map(
    [
      createRectangleItem({ id: 'rect r0', x: 300, y: 300, width: 200, height: 120 }),
      createRectangleItem({ id: 'rect-scaled r0', x: 300, y: 300, width: 200, height: 120, scaleX: 1.5, scaleY: 0.75 }),
      goldenImage('image-locked r0', true, 0),
      goldenImage('image-free r0', false, 0),
      GOLDEN_PENTAGON,
      GOLDEN_BENT_LINE,
      GOLDEN_STRAIGHT_LINE,
    ].map((entry): [string, CanvasItem] => [entry.id, entry]),
  );
  /** The table's press and path: the body 20, 10 in; a handle 2, -1 off; a vertex 1, -1 off; an edge's middle. */
  function gestureOf(item: CanvasItem, part: string): [PressTarget, Point, Point] {
    const handles = getShapeHandlePoints(item);
    const vertices = item.kind === 'polygon' ? item.vertices : [];
    const [kind, index] = [part.split(' ')[0], Number(part.split(' ')[1])];
    if (kind === 'body') return [body(item.id), { x: item.x + 20, y: item.y + 10 }, { x: 113, y: -6 }];
    if (kind === 'rotater') return [handleOf(item.id, 'rotater'), handles.rotater, { x: 80, y: 45 }];
    if (kind === 'vertex') return [{ kind, itemId: item.id, index }, { x: vertices[index].x + 1, y: vertices[index].y - 1 }, { x: 29, y: 17 }];
    if (kind === 'edge') {
      const [from, to] = [vertices[index], vertices[(index + 1) % vertices.length]];
      return [{ kind, itemId: item.id, index }, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, { x: 31, y: -19 }];
    }
    const handle = kind as ResizeHandle;
    return [handleOf(item.id, handle), { x: handles[handle].x + 2, y: handles[handle].y - 1 }, { x: 37, y: 23 }];
  }
  const V = (position: number) => ({ orientation: 'vertical', position });
  const H = (position: number) => ({ orientation: 'horizontal', position });
  const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, rotation: 0, scaleX: 1, scaleY: 1 });
  const points = (x: number, y: number, width: number, height: number, vertices: Point[]) => ({ vertices, x, y, width, height, scaleX: 1, scaleY: 1 });
  const pentagon = (moved: Record<number, Point>, extra: Point[]) =>
    [...GOLDEN_PENTAGON.vertices.map((vertex, index) => moved[index] ?? vertex), ...extra];
  const UNSTYLED = { shadow: { color: '#000000', blur: 0, offsetX: 0, offsetY: 0, opacity: 0 }, blurRadius: 0 };
  const rows: Array<[string, string, string, string, object, object[]]> = [
    ['drag | rect r0 | z0.28 | snap', 'rect r0', 'body', 'z0.28', box(420, 280, 200, 120), [V(420), H(400)]],
    ['drag | rect r0 | z1 | snap', 'rect r0', 'body', 'z1', box(420, 294, 200, 120), [V(420)]],
    ['drag | rect r0 | z8 | snap', 'rect r0', 'body', 'z8', box(413, 294, 200, 120), []],
    ['drag | pentagon | z0.28 | snap', 'pentagon', 'body', 'z0.28', points(390, 310, 230, 170, GOLDEN_PENTAGON.vertices.map(({ x, y }) => ({ x: x + 100, y: y + 10 }))), [V(620), H(480)]],
    ['drag | pentagon | z1 | snap', 'pentagon', 'body', 'z1', points(403, 294, 230, 170, GOLDEN_PENTAGON.vertices.map(({ x, y }) => ({ x: x + 113, y: y - 6 }))), []],
    ['drag | bent-line | z1 | snap', 'bent-line', 'body', 'z1', points(420, 294, 220, 80, [{ x: 420, y: 294 }, { x: 540, y: 374 }, { x: 640, y: 324 }]), [V(420)]],
    ['drag | straight-line | z1 | snap', 'straight-line', 'body', 'z1', points(420, 294, 200, 60, [{ x: 420, y: 294 }, { x: 620, y: 354 }]), [V(420)]],
    ['drag | straight-line | z8 | snap', 'straight-line', 'body', 'z8', points(413, 294, 200, 60, [{ x: 413, y: 294 }, { x: 613, y: 354 }]), []],
    ['resize | rect-scaled r0 | middle-right | z0.28', 'rect-scaled r0', 'middle-right', 'z0.28', box(300, 300, 320, 90), [V(620)]],
    ['resize | rect-scaled r0 | middle-right | z1', 'rect-scaled r0', 'middle-right', 'z1', box(300, 300, 337, 90), []],
    ['resize | image-free r0 | bottom-center | z1', 'image-free r0', 'bottom-center', 'z1',
      { ...box(300, 300, 200, 180), crop: { x: 0, y: 0, width: 400, height: 300 }, sourceTransform: { x: 0, y: 0, width: 200, height: 180, rotation: 0 } }, [H(480)]],
    ['resize | image-free r0 | bottom-center | z8', 'image-free r0', 'bottom-center', 'z8',
      { ...box(300, 300, 200, 173), crop: { x: 0, y: 0, width: 400, height: 300 }, sourceTransform: { x: 0, y: 0, width: 200, height: 173, rotation: 0 } }, []],
    ['resize | rect r0 | bottom-right | alt z1', 'rect r0', 'bottom-right', 'alt z1',
      { ...box(300, 300, 238.333333333, 143), ...UNSTYLED, strokeWidth: 0, cornerRadius: 0 }, []],
    ['resize | image-locked r0 | bottom-right | alt z1', 'image-locked r0', 'bottom-right', 'alt z1',
      { ...box(300, 300, 240, 180), crop: { x: 0, y: 0, width: 400, height: 300 }, sourceTransform: { x: 0, y: 0, width: 240, height: 180, rotation: 0 }, ...UNSTYLED }, [H(480)]],
    ['resize | pentagon | bottom-right | alt z1', 'pentagon', 'bottom-right', 'alt z1', {
      ...points(290, 300, 267, 197.347826087, [{ x: 301.608695652, y: 300 }, { x: 510.565217391, y: 323.217391304 }, { x: 557, y: 439.304347826 }, { x: 394.47826087, y: 497.347826087 }, { x: 290, y: 416.086956522 }]),
      ...UNSTYLED, strokeWidth: 0, curveRadius: 0 }, []],
    ['resize | bent-line | bottom-right | alt z1', 'bent-line', 'bottom-right', 'alt z1',
      { ...points(300, 300, 275, 100, [{ x: 300, y: 300 }, { x: 450, y: 400 }, { x: 575, y: 337.5 }]), ...UNSTYLED, strokeWidth: 7.5, curveRadius: 0 }, [H(400)]],
    ['vertex | pentagon | 3 | z0.28', 'pentagon', 'vertex 3', 'z0.28', points(290, 300, 230, 180, pentagon({ 3: { x: 420, y: 480 } }, [])), [V(420), H(480)]],
    ['vertex | pentagon | 3 | z1', 'pentagon', 'vertex 3', 'z1', points(290, 300, 230, 180, pentagon({ 3: { x: 409, y: 480 } }, [])), [H(480)]],
    ['vertex | pentagon | 3 | z8', 'pentagon', 'vertex 3', 'z8', points(290, 300, 230, 187, pentagon({ 3: { x: 409, y: 487 } }, [])), []],
    ['vertex | pentagon | 3 | ctrl z1', 'pentagon', 'vertex 3', 'ctrl z1', points(290, 300, 230, 187, pentagon({ 3: { x: 409, y: 487 } }, [])), []],
    ['edge-insert | pentagon | 0 | z1 | drag', 'pentagon', 'edge 0', 'z1', points(290, 291, 230, 179, [GOLDEN_PENTAGON.vertices[0], { x: 420, y: 291 }, ...GOLDEN_PENTAGON.vertices.slice(1)]), [V(420)]],
    ['edge-insert | pentagon | 0 | ctrl z1 | drag', 'pentagon', 'edge 0', 'ctrl z1', points(290, 291, 230, 179, [GOLDEN_PENTAGON.vertices[0], { x: 421, y: 291 }, ...GOLDEN_PENTAGON.vertices.slice(1)]), []],
    ['rotate | rect r0 | free | a', 'rect r0', 'rotater', 'z1', { ...box(383.507577498, 244.553042483, 200, 120), rotation: 50.906141114 }, []],
    ['rotate | rect r0 | ctrl | a', 'rect r0', 'rotater', 'ctrl z1', { ...box(383.507577498, 244.553042483, 200, 120), rotation: 50.906141114 }, []],
  ];

  it.each(rows)('%s', (_label, itemId, part, variant, changes, guides) => {
    const item = items.get(itemId);
    if (!item) throw new Error(`No item ${itemId}.`);
    const { zoom, mods } = GOLDEN_VARIANTS[variant];
    const ctx = ctxOf(goldenDocOf([item]), [itemId], zoom, 'select');
    const [target, from, by] = gestureOf(item, part);
    const result = goldenResultOf(playPure(ctx, goldenGesture(ctx, target, from, by, mods), IDLE_STATE));
    expect(result.guides).toEqual(guides);
    expect(result.effects).toEqual([{ kind: 'update-item', itemId, changes }, ...(part.startsWith('edge') ? [expect.anything()] : [])]);
  });
});
