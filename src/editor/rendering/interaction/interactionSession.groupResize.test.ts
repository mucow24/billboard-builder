import { describe, expect, it } from 'vitest';

import { createRectangleItem } from '../../document/documentDefaults';
import type { CanvasItem } from '../../document/documentTypes';

import type { ResizeHandle } from '../../geometry/handles';
import {
  buildInteractionCommit,
  createGroupResizeSession,
  resolveInteractionSession,
  type SelectionFrame,
  type SessionWithModifiers,
} from './interactionSession';
import { buildSnapCandidates } from '../../geometry/snapping';
import { getItemAABB } from './selectionGeometry';
import { rotatePoint } from '../../geometry/transform2d';
import type { Point } from '../../geometry/renderBox';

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

function startResize(handle: ResizeHandle, press: Point, frame: SelectionFrame, selected = items()) {
  const session = createGroupResizeSession(handle, press, {
    selectedItems: selected,
    snap: snapAmong([], canvasBounds),
    activeSelectionFrame: frame,
  });
  if (!session) throw new Error('Expected a group resize session.');
  return { session, selected };
}

function commitAt(session: SessionWithModifiers, pointer: Point, selected: CanvasItem[]) {
  const resolved = resolveInteractionSession(session, pointer, { zoom: 1 });
  const commit = buildInteractionCommit(resolved, { nodes: selected, pointer, canvasBounds });
  if (commit.kind !== 'group' || !commit.selectionFrame) throw new Error('Expected a group commit.');
  return { resolved, commit, frame: commit.selectionFrame };
}

describe('group resize keeps the offset between the press and the handle', () => {
  const upright: SelectionFrame = { bounds: frameBounds, rotation: 0 };

  it('moves the corner by the pointer travel, not onto the pointer', () => {
    // The bottom-right handle is at (300,140); the press lands 8 px past it.
    const { session, selected } = startResize('bottom-right', { x: 308, y: 148 }, upright);
    const { frame, commit } = commitAt(session, { x: 309, y: 148 }, selected);

    expect(frame.bounds.x).toBeCloseTo(100, 6);
    expect(frame.bounds.y).toBeCloseTo(100, 6);
    expect(frame.bounds.width).toBeCloseTo(201, 6);
    expect(frame.bounds.height).toBeCloseTo(40, 6);
    const second = commit.updates.find((update) => update.itemId === 'second')?.changes;
    expect(Number(second?.x) + Number(second?.width)).toBeCloseTo(301, 6);
    expect(second?.height).toBeCloseTo(40, 6);
  });

  it('changes nothing when the press is released where it landed', () => {
    const { session, selected } = startResize('bottom-right', { x: 308, y: 148 }, upright);

    // Before any move the frame drawn for the session is the frame grabbed.
    expect(session.currentPointer).toEqual({ x: 300, y: 140 });

    const { frame, commit } = commitAt(session, { x: 308, y: 148 }, selected);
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
    const { session, selected } = startResize('middle-right', { x: 303, y: 105 }, upright);
    const { frame } = commitAt(session, { x: 313, y: 90 }, selected);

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
    const { session, selected } = startResize('bottom-right', { x: 308, y: 148 }, upright);
    const { frame } = commitAt({ ...session, shiftConstrain: true }, { x: 358, y: 158 }, selected);

    expect(frame.bounds.width).toBeCloseTo(250, 6);
    expect(frame.bounds.height).toBeCloseTo(50, 6);
  });
});
