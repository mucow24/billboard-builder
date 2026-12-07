import { describe, expect, it } from 'vitest';

import { createLineItem, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasItem } from '../../document/documentTypes';
import { isLineItem } from '../../document/polygonVertices';

import type { ResizeHandle } from '../../geometry/handles';
import { buildInteractionCommit } from './commit';
import { createGroupDragSession, createGroupResizeSession, createGroupRotateSession } from './createSession';
import { currentSelectionSetSignature, nextOwnedSelectionFrame, ownedFrameForGroupCommit, selectionFrameFor, type OwnedSelectionFrame } from './selectionFrame';
import { resolveInteractionSession } from './resolveSession';
import { type GroupDragSession, type GroupResizeSession, type GroupRotateSession, type SelectionFrame } from './interactionSession';
import { NO_MODIFIERS, type Modifiers } from './modifiers';
import { buildSnapCandidates } from '../../geometry/snapping';
import { getSelectionRenderBounds } from './selectionGeometry';
import { getItemAABB, getItemSelectionPoints } from '../../geometry/itemBounds';
import { localToStage, rotatePoint, stageToLocal } from '../../geometry/transform2d';
import { getRenderBox, type Point, type RenderBox } from '../../geometry/renderBox';
import { buildStageDerivedState } from '../stage/stageDerived';

const canvasBounds = { x: 0, y: 0, width: 4000, height: 4000 };
// The lines a press builds for a gesture among these siblings.
const snapAmong = (siblings: CanvasItem[], stageRect: typeof canvasBounds) =>
  buildSnapCandidates(siblings.map(getItemAABB), stageRect);

// Two 80x40 boxes in a row: a 200x40 frame at (100,100).
const frameBounds = { x: 100, y: 100, width: 200, height: 40 };
const frameCenter = { x: 200, y: 120 };

function items(): CanvasItem[] {
  return [
    createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 }),
    createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 }),
  ];
}

function startResize(handle: ResizeHandle, press: Point, frame: SelectionFrame, selected: CanvasItem[]) {
  const session = createGroupResizeSession(handle, press, {
    selectedItems: selected,
    snap: snapAmong([], canvasBounds),
    activeSelectionFrame: frame,
  });
  if (!session) throw new Error('Expected a group resize session.');
  return { session, selected };
}

function commitAt(session: GroupResizeSession, modifiers: Modifiers, pointer: Point, selected: CanvasItem[]) {
  const resolved = resolveInteractionSession(session, pointer, modifiers, { zoom: 1 });
  const commit = buildInteractionCommit(resolved, { nodes: selected, pointer, canvasBounds, zoom: 1 });
  if (commit.kind !== 'group' || !commit.selectionFrame) throw new Error('Expected a group commit.');
  return { resolved, commit, frame: commit.selectionFrame };
}

describe('group resize keeps the offset between the press and the handle', () => {
  const upright: SelectionFrame = { bounds: frameBounds, rotation: 0 };

  it('moves the corner by the pointer travel, not onto the pointer', () => {
    // The bottom-right handle is at (300,140); the press lands 8 px past it.
    const { session, selected } = startResize('bottom-right', { x: 308, y: 148 }, upright, items());
    const { frame, commit } = commitAt(session, NO_MODIFIERS, { x: 309, y: 148 }, selected);

    expect(frame.bounds.x).toBeCloseTo(100, 6);
    expect(frame.bounds.y).toBeCloseTo(100, 6);
    expect(frame.bounds.width).toBeCloseTo(201, 6);
    expect(frame.bounds.height).toBeCloseTo(40, 6);
    const second = commit.updates.find((update) => update.itemId === 'second')?.changes;
    expect(Number(second?.x) + Number(second?.width)).toBeCloseTo(301, 6);
    expect(second?.height).toBeCloseTo(40, 6);
  });

  it('changes nothing when the press is released where it landed', () => {
    const { session, selected } = startResize('bottom-right', { x: 308, y: 148 }, upright, items());

    // Before any move the frame drawn for the session is the frame grabbed.
    expect(session.currentPointer).toEqual({ x: 300, y: 140 });

    const { frame, commit } = commitAt(session, NO_MODIFIERS, { x: 308, y: 148 }, selected);
    expect(frame).toEqual(upright);
    commit.updates.forEach((update, index) => {
      expect(update.changes).toMatchObject({
        x: selected[index].x,
        y: selected[index].y,
        width: selected[index].width,
        height: selected[index].height,
      });
    });
  });

  it('keeps the offset on a side handle and ignores travel across it', () => {
    // middle-right is at (300,120); the press is 3 px past it and 15 px above.
    const { session, selected } = startResize('middle-right', { x: 303, y: 105 }, upright, items());
    const { frame } = commitAt(session, NO_MODIFIERS, { x: 313, y: 90 }, selected);

    expect(frame.bounds).toMatchObject({ x: 100, y: 100, height: 40 });
    expect(frame.bounds.width).toBeCloseTo(210, 6);
  });

  it('keeps the offset on the handles of a rotated frame', () => {
    const angle = 30;
    const rotated: SelectionFrame = { bounds: frameBounds, rotation: angle };
    const turned = items().map((item) => {
      const origin = rotatePoint({ x: item.x, y: item.y }, frameCenter, angle);
      return { ...item, x: origin.x, y: origin.y, rotation: angle };
    });
    // The middle-right handle of the turned frame, pressed 5 px right of and
    // 4 px above its centre, then dragged 25 px outward along the frame.
    const handlePoint = rotatePoint({ x: 300, y: 120 }, frameCenter, angle);
    const press = { x: handlePoint.x + 5, y: handlePoint.y - 4 };
    const outward = rotatePoint({ x: 25, y: 0 }, { x: 0, y: 0 }, angle);
    const { session, selected } = startResize('middle-right', press, rotated, turned);
    const { frame, commit } = commitAt(
      session,
      NO_MODIFIERS,
      { x: press.x + outward.x, y: press.y + outward.y },
      selected,
    );

    expect(frame.rotation).toBe(angle);
    expect(frame.bounds.width).toBeCloseTo(225, 6);
    expect(frame.bounds.height).toBeCloseTo(40, 6);
    for (const update of commit.updates) {
      expect(update.changes.width).toBeCloseTo(80 * (225 / 200), 6);
      expect(update.changes.height).toBeCloseTo(40, 6);
    }
  });

  it('holds the Shift ratio from the handle, not from the raw pointer', () => {
    // The pointer travels (+50,+10) from the press, which puts the handle on
    // (350,150): exactly on the 5:1 diagonal from the fixed corner (100,100).
    const { session, selected } = startResize('bottom-right', { x: 308, y: 148 }, upright, items());
    const { frame } = commitAt(session, { ...NO_MODIFIERS, shift: true }, { x: 358, y: 158 }, selected);

    expect(frame.bounds.width).toBeCloseTo(250, 6);
    expect(frame.bounds.height).toBeCloseTo(50, 6);
  });
});

// Rotated multi-selections through rotate, drag and resize, gesture after
// gesture. These checks were browser tests (the rotated-groups specs and the
// every-handle test of the grouped regressions). Those began each gesture
// with the test API's begin* call, not a press on a drawn handle, and compared
// the stage debug snapshot with frame maths of their own, so they needed no
// GPU. Here the gestures run through the functions useCanvasInteraction
// calls, in its order, and the same checks read what that snapshot reported:
// the frame and handles from buildStageDerivedState, the items as the session
// previews them or the commit leaves them.

/** The canvas of the e2e fixtures, at about the zoom the editor opens it at. */
const STAGE = { x: 0, y: 0, width: 1024, height: 1024 };
const ZOOM = 0.28;
const PAN = { x: 36, y: 20 };
const viewport = {
  toViewportPoint: (point: Point) => ({ x: point.x * ZOOM + PAN.x, y: point.y * ZOOM + PAN.y }),
  toViewportRect: (rect: RenderBox) => ({
    left: rect.x * ZOOM + PAN.x,
    top: rect.y * ZOOM + PAN.y,
    width: rect.width * ZOOM,
    height: rect.height * ZOOM,
  }),
};

interface Frame extends RenderBox {
  rotation: number;
}

type GroupSession = GroupDragSession | GroupResizeSession | GroupRotateSession;
type GroupHandle = ResizeHandle | 'rotater' | 'overlay';

/** What the browser tests read: the frame drawn, its handles, and the selected items as drawn. */
interface GroupView {
  frame: Frame;
  items: CanvasItem[];
  derived: ReturnType<typeof buildStageDerivedState>;
  sessionKind: GroupSession['kind'] | null;
}

/**
 * A multi-selection of all of `initialItems` (the browser tests selected them
 * with a marquee across them all), worked the way the interaction hook works
 * one: the frame is kept as an OwnedSelectionFrame, a gesture begins on the
 * handle the stage draws, and the frame a commit leaves is refitted once the
 * document holds the committed items.
 */
function selectAll(initialItems: CanvasItem[]) {
  let items = initialItems;
  let owned: OwnedSelectionFrame | null = nextOwnedSelectionFrame(null, items);
  let session: GroupSession | null = null;
  let pointer: Point | null = null;

  function rendered() {
    return session ? session.previewItems : items;
  }

  function selectionFrame(): SelectionFrame | null {
    const kept = selectionFrameFor(owned, currentSelectionSetSignature(items.map((item) => item.id)));
    const bounds = getSelectionRenderBounds(rendered());
    return kept ?? (bounds ? { bounds, rotation: 0 } : null);
  }

  function view(): GroupView {
    const derived = buildStageDerivedState({
      activeTool: 'select',
      canvasBounds: STAGE,
      view: {
        renderedGroupBounds: getSelectionRenderBounds(rendered()),
        renderedSelectedItems: rendered(),
        renderedSelectionFrame: selectionFrame(),
        selectedRenderedItem: null,
        cropMode: null,
        session,
      },
      zoom: ZOOM,
      viewport,
    });
    const overlay = derived.groupOverlayFrame;
    if (!overlay) throw new Error('Expected a group frame.');
    return {
      frame: { ...overlay.bounds, rotation: overlay.rotation },
      items: rendered(),
      derived,
      sessionKind: session?.kind ?? null,
    };
  }

  /** Presses the handle where the stage draws it, as the test API did. */
  function press(handle: GroupHandle) {
    const { derived } = view();
    const overlayRect = derived.groupOverlayFrame && viewport.toViewportRect(derived.groupOverlayFrame.bounds);
    const pressed =
      handle === 'rotater'
        ? derived.groupRotaterViewportPoint
        : handle === 'overlay'
          ? overlayRect && { x: overlayRect.left + overlayRect.width / 2, y: overlayRect.top + overlayRect.height / 2 }
          : derived.groupHandleViewportPoints?.[handle];
    if (!pressed) throw new Error(`Expected a drawn ${handle}.`);
    pointer = { x: (pressed.x - PAN.x) / ZOOM, y: (pressed.y - PAN.y) / ZOOM };
    const args = { selectedItems: items, snap: snapAmong([], STAGE), activeSelectionFrame: selectionFrame() };
    session =
      handle === 'rotater'
        ? createGroupRotateSession(pointer, args)
        : handle === 'overlay'
          ? createGroupDragSession(pointer, args)
          : createGroupResizeSession(handle, pointer, args);
    if (!session) throw new Error(`Expected a session on the ${handle}.`);
  }

  function move(to: Point) {
    if (!session) throw new Error('Expected a gesture in progress.');
    pointer = to;
    session = resolveInteractionSession(session, to, NO_MODIFIERS, { zoom: ZOOM }) as GroupSession;
  }

  function release() {
    if (!session || !pointer) throw new Error('Expected a gesture in progress.');
    // A release resolves with the keys of the last move.
    const resolved = resolveInteractionSession(session, pointer, session.modifiers, { zoom: ZOOM });
    const commit = buildInteractionCommit(resolved, { nodes: items, pointer, canvasBounds: STAGE, zoom: ZOOM });
    session = null;
    if (commit.kind !== 'group') throw new Error(`Expected a group commit, not ${commit.kind}.`);
    owned = ownedFrameForGroupCommit(commit, items);
    const changes = new Map(commit.updates.map((update) => [update.itemId, update.changes] as const));
    items = items.map((item) => ({ ...item, ...changes.get(item.id) }) as CanvasItem);
    // The hook's selection effect, once the document holds the committed items.
    owned = nextOwnedSelectionFrame(owned, items);
  }

  return { view, press, move, release };
}

type Selection = ReturnType<typeof selectAll>;

function centerOf(frame: Frame): Point {
  return { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
}

/** The handle's point on `frame`, moved by `delta` in the frame's own axes. */
function pointForHandle(frame: Frame, handle: string, delta: Point): Point {
  const local = {
    x: handle.includes('left') ? -frame.width / 2 : handle.includes('right') ? frame.width / 2 : 0,
    y: handle.includes('top') ? -frame.height / 2 : handle.includes('bottom') ? frame.height / 2 : 0,
  };
  return localToStage({ x: local.x + delta.x, y: local.y + delta.y }, centerOf(frame), frame.rotation);
}

/** Where to take the rotater so the frame turns to `degrees`. */
function rotaterDestination(frame: Frame, degrees: number): Point {
  return localToStage({ x: 0, y: -(frame.height / 2 + 50) }, centerOf(frame), degrees);
}

function expectPointClose(actual: Point, expected: Point, tolerance: number) {
  expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(tolerance);
}

/** Where `point` goes when `from` becomes `to`, the point keeping its place within the frame. */
function mapPointBetweenFrames(point: Point, from: Frame, to: Frame): Point {
  const local = stageToLocal(point, centerOf(from), from.rotation);
  const normalized = {
    x: (local.x + from.width / 2) / Math.max(from.width, 1),
    y: (local.y + from.height / 2) / Math.max(from.height, 1),
  };
  return localToStage(
    { x: (normalized.x - 0.5) * to.width, y: (normalized.y - 0.5) * to.height },
    centerOf(to),
    to.rotation,
  );
}

/** A line's ends and middle; a box's origin corner and centre. */
function referencePoints(item: CanvasItem): Record<string, Point> {
  if (isLineItem(item)) {
    const start = item.vertices[0];
    const end = item.vertices[item.vertices.length - 1];
    return { start, end, midpoint: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 } };
  }
  const box = getRenderBox(item);
  return {
    anchor: { x: box.x, y: box.y },
    center: localToStage({ x: box.width / 2, y: box.height / 2 }, { x: box.x, y: box.y }, item.rotation),
  };
}

function expectFiniteGeometry(view: GroupView, label: string) {
  const { frame } = view;
  for (const value of [frame.x, frame.y, frame.width, frame.height]) {
    expect(Number.isFinite(value), `${label}: frame`).toBe(true);
  }
  expect(frame.width, `${label}: frame width`).toBeGreaterThan(0.5);
  expect(frame.height, `${label}: frame height`).toBeGreaterThan(0.5);
  for (const item of view.items) {
    const box = getRenderBox(item);
    for (const value of [box.x, box.y, box.width, box.height]) {
      expect(Number.isFinite(value), `${label}: ${item.id}`).toBe(true);
    }
    expect(box.width, `${label}: ${item.id} width`).toBeGreaterThan(0.5);
    expect(box.height, `${label}: ${item.id} height`).toBeGreaterThan(0.5);
    if (isLineItem(item)) {
      for (const vertex of item.vertices) {
        expect(Number.isFinite(vertex.x) && Number.isFinite(vertex.y), `${label}: ${item.id} ends`).toBe(true);
      }
    }
  }
}

/** The drawn handles and rotater sit on the drawn frame, turned with it. */
function expectOverlayOnFrame(view: GroupView, label: string) {
  const { frame, derived } = view;
  const overlay = derived.groupOverlayFrame && viewport.toViewportRect(derived.groupOverlayFrame.bounds);
  const handles = derived.groupHandleViewportPoints;
  const rotater = derived.groupRotaterViewportPoint;
  if (!overlay || !handles || !rotater) throw new Error(`${label}: expected the frame's handles and rotater.`);
  const center = { x: overlay.left + overlay.width / 2, y: overlay.top + overlay.height / 2 };
  const rotaterOffset = (frame.height / 2) * ZOOM + 50;
  expectPointClose(handles['middle-right'], localToStage({ x: overlay.width / 2, y: 0 }, center, frame.rotation), 3);
  expectPointClose(
    handles['bottom-right'],
    localToStage({ x: overlay.width / 2, y: overlay.height / 2 }, center, frame.rotation),
    3,
  );
  expectPointClose(rotater, localToStage({ x: 0, y: -rotaterOffset }, center, frame.rotation), 3);
}

function expectSelectionUiVisible(view: GroupView, label: string) {
  expect(Object.keys(view.derived.groupHandleViewportPoints ?? {}), `${label}: handles`).toHaveLength(8);
  expect(view.derived.groupRotaterViewportPoint, `${label}: rotater`).toBeTruthy();
}

/** Every item keeps its place within the frame as the frame moves, turns or resizes. */
function expectItemsFollowFrame(before: GroupView, after: GroupView, label: string, mode: 'drag' | 'rotate' | 'resize') {
  const deltaRotation = after.frame.rotation - before.frame.rotation;
  const scaleX = after.frame.width / Math.max(before.frame.width, 1);
  const scaleY = after.frame.height / Math.max(before.frame.height, 1);
  const afterById = new Map(after.items.map((item) => [item.id, item] as const));
  expect([...afterById.keys()].sort(), label).toEqual(before.items.map((item) => item.id).sort());

  for (const beforeItem of before.items) {
    const afterItem = afterById.get(beforeItem.id);
    if (!afterItem) continue;
    const afterPoints = referencePoints(afterItem);
    for (const [key, point] of Object.entries(referencePoints(beforeItem))) {
      expectPointClose(afterPoints[key], mapPointBetweenFrames(point, before.frame, after.frame), 4);
    }
    if (isLineItem(beforeItem)) continue;

    const beforeBox = getRenderBox(beforeItem);
    const afterBox = getRenderBox(afterItem);
    if (mode === 'resize') {
      expect(afterBox.width, `${label}: ${beforeItem.id} width`).toBeCloseTo(beforeBox.width * scaleX, 0);
      expect(afterBox.height, `${label}: ${beforeItem.id} height`).toBeCloseTo(beforeBox.height * scaleY, 0);
      expect(afterItem.rotation, `${label}: ${beforeItem.id} rotation`).toBeCloseTo(beforeItem.rotation, 1);
      continue;
    }
    expect(afterBox.width, `${label}: ${beforeItem.id} width`).toBeCloseTo(beforeBox.width, 1);
    expect(afterBox.height, `${label}: ${beforeItem.id} height`).toBeCloseTo(beforeBox.height, 1);
    const expectedRotation = mode === 'rotate' ? beforeItem.rotation + deltaRotation : beforeItem.rotation;
    expect(afterItem.rotation, `${label}: ${beforeItem.id} rotation`).toBeCloseTo(expectedRotation, 1);
  }
}

/** The frame touches the items on all four sides, in its own axes. */
function expectFrameWrapsItems(view: GroupView, label: string) {
  const { frame } = view;
  const local = view.items
    .flatMap((item) => getItemSelectionPoints(item))
    .map((point) => stageToLocal(point, centerOf(frame), frame.rotation));
  expect(Math.min(...local.map((point) => point.x)), `${label}: left`).toBeCloseTo(-frame.width / 2, 1);
  expect(Math.max(...local.map((point) => point.x)), `${label}: right`).toBeCloseTo(frame.width / 2, 1);
  expect(Math.min(...local.map((point) => point.y)), `${label}: top`).toBeCloseTo(-frame.height / 2, 1);
  expect(Math.max(...local.map((point) => point.y)), `${label}: bottom`).toBeCloseTo(frame.height / 2, 1);
}

/** The frame's edges, in its own axes, once `handle` has been taken to `pointer`; flipped edges stay flipped. */
function signedResizeEdges(frame: Frame, handle: string, pointer: Point) {
  const localPointer = stageToLocal(pointer, centerOf(frame), frame.rotation);
  let left = -frame.width / 2;
  let right = frame.width / 2;
  let top = -frame.height / 2;
  let bottom = frame.height / 2;
  if (handle.includes('left')) left = localPointer.x;
  if (handle.includes('right')) right = localPointer.x;
  if (handle.includes('top')) top = localPointer.y;
  if (handle.includes('bottom')) bottom = localPointer.y;
  return { left, right, top, bottom };
}

function mapPointThroughSignedResize(point: Point, frame: Frame, handle: string, pointer: Point): Point {
  const local = stageToLocal(point, centerOf(frame), frame.rotation);
  const edges = signedResizeEdges(frame, handle, pointer);
  const normalized = {
    x: (local.x + frame.width / 2) / Math.max(frame.width, 1),
    y: (local.y + frame.height / 2) / Math.max(frame.height, 1),
  };
  return localToStage(
    {
      x: edges.left + (edges.right - edges.left) * normalized.x,
      y: edges.top + (edges.bottom - edges.top) * normalized.y,
    },
    centerOf(frame),
    frame.rotation,
  );
}

function expectedResizeFrame(frame: Frame, handle: string, pointer: Point) {
  const edges = signedResizeEdges(frame, handle, pointer);
  const left = Math.min(edges.left, edges.right);
  const right = Math.max(edges.left, edges.right);
  const top = Math.min(edges.top, edges.bottom);
  const bottom = Math.max(edges.top, edges.bottom);
  return {
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
    center: localToStage({ x: (left + right) / 2, y: (top + bottom) / 2 }, centerOf(frame), frame.rotation),
  };
}

/** Each item's outline is where the handle's pull puts it, point for point in any order. */
function expectItemsMatchResizePointer(before: GroupView, after: GroupView, handle: string, pointer: Point, label: string) {
  const afterById = new Map(after.items.map((item) => [item.id, item] as const));
  for (const beforeItem of before.items) {
    const afterItem = afterById.get(beforeItem.id);
    expect(afterItem, `${label}: ${beforeItem.id} is still selected`).toBeTruthy();
    if (!afterItem) continue;
    const remaining = getItemSelectionPoints(afterItem);
    const expected = getItemSelectionPoints(beforeItem).map((point) =>
      mapPointThroughSignedResize(point, before.frame, handle, pointer),
    );
    expect(remaining, `${label}: ${beforeItem.id} point count`).toHaveLength(expected.length);
    for (const target of expected) {
      const index = remaining.findIndex(
        (candidate) => Math.abs(candidate.x - target.x) <= 4 && Math.abs(candidate.y - target.y) <= 4,
      );
      expect(index, `${label}: ${beforeItem.id} has a point near (${target.x.toFixed(2)}, ${target.y.toFixed(2)})`)
        .toBeGreaterThanOrEqual(0);
      remaining.splice(index, 1);
    }
  }
}

function expectFrameMatchesResizePointer(
  before: GroupView,
  after: GroupView,
  handle: string,
  pointer: Point,
  sizeTolerance: number,
) {
  const expected = expectedResizeFrame(before.frame, handle, pointer);
  expect(after.frame.rotation).toBeCloseTo(before.frame.rotation, 1);
  expect(Math.abs(after.frame.width - expected.width)).toBeLessThanOrEqual(sizeTolerance);
  expect(Math.abs(after.frame.height - expected.height)).toBeLessThanOrEqual(sizeTolerance);
  expectPointClose(centerOf(after.frame), expected.center, 3);
}

/** Turns the selection by its rotater to `degrees`, checking the preview and the commit. */
function rotateGroupTo(selection: Selection, degrees: number): GroupView {
  const before = selection.view();
  selection.press('rotater');
  selection.move(rotaterDestination(before.frame, degrees));
  const preview = selection.view();
  const label = `rotation ${degrees}`;
  expect(preview.sessionKind).toBe('group-rotate');
  expect(Math.abs(preview.frame.rotation)).toBeGreaterThan(Math.abs(degrees) - 5);
  expectFiniteGeometry(preview, `${label} preview`);
  expectOverlayOnFrame(preview, `${label} preview`);
  expectSelectionUiVisible(preview, `${label} preview`);
  expectItemsFollowFrame(before, preview, `${label} preview`, 'rotate');
  expectFrameWrapsItems(preview, `${label} preview`);
  selection.release();

  const committed = selection.view();
  expectFiniteGeometry(committed, `${label} commit`);
  expectOverlayOnFrame(committed, `${label} commit`);
  expectItemsFollowFrame(before, committed, `${label} commit`, 'rotate');
  expectFrameWrapsItems(committed, `${label} commit`);
  return committed;
}

/** Drags the selection by its frame so the frame's centre would land `delta` away. */
function dragGroupBy(selection: Selection, baseline: GroupView, delta: Point): GroupView {
  selection.press('overlay');
  const center = centerOf(baseline.frame);
  selection.move({ x: center.x + delta.x, y: center.y + delta.y });
  const preview = selection.view();
  expect(preview.sessionKind).toBe('group-drag');
  return preview;
}

/** Takes `handle` `delta` past where it is, in the frame's own axes. */
function resizeGroupBy(selection: Selection, baseline: GroupView, handle: ResizeHandle, delta: Point): GroupView {
  selection.press(handle);
  selection.move(pointForHandle(baseline.frame, handle, delta));
  const preview = selection.view();
  expect(preview.sessionKind).toBe('group-resize');
  return preview;
}

function expectCoherentPreview(before: GroupView, preview: GroupView, label: string, mode: 'drag' | 'rotate' | 'resize') {
  expectFiniteGeometry(preview, label);
  expectOverlayOnFrame(preview, label);
  expectItemsFollowFrame(before, preview, label, mode);
  expectFrameWrapsItems(preview, label);
}

function rectanglePair(): CanvasItem[] {
  return [
    createRectangleItem({ id: 'first', x: 120, y: 140, width: 120, height: 64 }),
    createRectangleItem({ id: 'second', x: 320, y: 180, width: 110, height: 58 }),
  ];
}

function mixedTrio(): CanvasItem[] {
  return [
    createRectangleItem({ id: 'rect-a', x: 100, y: 120, width: 100, height: 50 }),
    createLineItem({
      id: 'line-b',
      x: 250,
      y: 120,
      width: 110,
      height: 90,
      vertices: [
        { x: 250, y: 120 },
        { x: 360, y: 210 },
      ],
    }),
    createRectangleItem({ id: 'rect-c', x: 390, y: 170, width: 90, height: 70 }),
  ];
}

describe('rotated group gesture matrix', () => {
  const fixtures = [
    { name: 'rectangles', build: rectanglePair },
    { name: 'mixed', build: mixedTrio },
  ];
  const cases = [
    { name: 'side resize after rotate', angle: 33, handle: 'middle-right', delta: { x: 100, y: 0 } },
    { name: 'corner resize after rotate', angle: 61, handle: 'bottom-right', delta: { x: 90, y: 80 } },
    { name: 'drag after second rotate', angle: 121, handle: 'drag', delta: { x: 90, y: 70 } },
  ] as const;

  for (const fixture of fixtures) {
    for (const matrixCase of cases) {
      it(`${fixture.name}: ${matrixCase.name}`, () => {
        const selection = selectAll(fixture.build());
        const label = `${fixture.name} ${matrixCase.name}`;
        let baseline = rotateGroupTo(selection, matrixCase.angle);

        let preview: GroupView;
        if (matrixCase.handle === 'drag') {
          baseline = rotateGroupTo(selection, matrixCase.angle + 28);
          preview = dragGroupBy(selection, baseline, matrixCase.delta);
          expectCoherentPreview(baseline, preview, `${label} preview`, 'drag');
        } else {
          preview = resizeGroupBy(selection, baseline, matrixCase.handle, matrixCase.delta);
          expectCoherentPreview(baseline, preview, `${label} preview`, 'resize');
        }
        selection.release();

        const committed = selection.view();
        expectFiniteGeometry(committed, `${label} commit`);
        expectFrameWrapsItems(committed, `${label} commit`);
      });
    }
  }
});

describe('rotated group gesture sequences', () => {
  it('keeps a rectangle pair coherent across rotate, drag, and repeated resizes', () => {
    const selection = selectAll(rectanglePair());
    let baseline = rotateGroupTo(selection, 33);

    let preview = dragGroupBy(selection, baseline, { x: 96, y: 68 });
    expectCoherentPreview(baseline, preview, 'group drag preview', 'drag');
    selection.release();
    baseline = selection.view();
    expectFiniteGeometry(baseline, 'group drag commit');
    expectItemsFollowFrame(preview, baseline, 'group drag commit', 'drag');

    baseline = rotateGroupTo(selection, 121);
    preview = resizeGroupBy(selection, baseline, 'middle-right', { x: 110, y: 0 });
    expectCoherentPreview(baseline, preview, 'side resize preview', 'resize');
    selection.release();
    baseline = selection.view();
    expectFiniteGeometry(baseline, 'side resize commit');

    preview = resizeGroupBy(selection, baseline, 'bottom-right', { x: 90, y: 70 });
    expectCoherentPreview(baseline, preview, 'corner resize preview', 'resize');
    selection.release();
    const committed = selection.view();
    expectFiniteGeometry(committed, 'corner resize commit');
    expectOverlayOnFrame(committed, 'corner resize commit');
  });

  it('keeps a line among shapes coherent through rotate, drag, and resize', () => {
    const selection = selectAll(mixedTrio());
    let baseline = rotateGroupTo(selection, 127);

    selection.press('rotater');
    selection.move(rotaterDestination(baseline.frame, 41));
    let preview = selection.view();
    expect(preview.sessionKind).toBe('group-rotate');
    expectCoherentPreview(baseline, preview, 'mixed rotate preview', 'rotate');
    selection.release();
    baseline = selection.view();
    expectFiniteGeometry(baseline, 'mixed rotate commit');

    preview = dragGroupBy(selection, baseline, { x: -84, y: 72 });
    expectCoherentPreview(baseline, preview, 'mixed drag preview', 'drag');
    selection.release();
    baseline = selection.view();
    expectFiniteGeometry(baseline, 'mixed drag commit');

    preview = resizeGroupBy(selection, baseline, 'bottom-right', { x: 80, y: 90 });
    expectCoherentPreview(baseline, preview, 'mixed resize preview', 'resize');
    selection.release();
    const committed = selection.view();
    expectFiniteGeometry(committed, 'mixed resize commit');
    expectOverlayOnFrame(committed, 'mixed resize commit');
  });

  it('takes every handle of a rotated pair to the pointer, one resize after another', () => {
    const resizeCases: Array<{ handle: ResizeHandle; delta: Point }> = [
      { handle: 'top-left', delta: { x: -50, y: -40 } },
      { handle: 'top-center', delta: { x: 0, y: -70 } },
      { handle: 'top-right', delta: { x: 40, y: -50 } },
      { handle: 'middle-left', delta: { x: -90, y: 0 } },
      { handle: 'middle-right', delta: { x: 90, y: 0 } },
      { handle: 'bottom-left', delta: { x: -50, y: 50 } },
      { handle: 'bottom-center', delta: { x: 0, y: 75 } },
      { handle: 'bottom-right', delta: { x: 60, y: 55 } },
    ];
    const selection = selectAll(rectanglePair());
    let baseline = rotateGroupTo(selection, 33);

    for (const { handle, delta } of resizeCases) {
      const destination = pointForHandle(baseline.frame, handle, delta);
      selection.press(handle);
      selection.move(destination);
      const preview = selection.view();
      expect(preview.sessionKind).toBe('group-resize');
      expectSelectionUiVisible(preview, `${handle} preview`);
      expectItemsMatchResizePointer(baseline, preview, handle, destination, `${handle} preview`);
      expectFrameMatchesResizePointer(baseline, preview, handle, destination, 5);
      expectFrameWrapsItems(preview, `${handle} preview`);

      selection.release();
      baseline = selection.view();
      expectSelectionUiVisible(baseline, `${handle} commit`);
      expectFrameWrapsItems(baseline, `${handle} commit`);
    }
  });
});
