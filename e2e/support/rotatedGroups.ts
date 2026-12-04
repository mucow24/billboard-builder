import type { Page } from '@playwright/test';

import { expect } from './test';

import {
  beginGroupHandleDrag,
  movePointerToCanvasPoint,
  releasePointer,
  type CanvasPoint,
} from './editor';
import { readState, type BBTestState } from './harness';

export type RenderGroupFrame = NonNullable<BBTestState['groupFrame']>;
// A frame as a test builds one: no centre of its own.
export type DebugGroupFrame = Omit<RenderGroupFrame, 'center'>;
type RenderSnapshotItem = BBTestState['selectedItems'][number];

export function rotateVector(vector: CanvasPoint, rotationDegrees: number): CanvasPoint {
  const radians = (rotationDegrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    x: vector.x * cos - vector.y * sin,
    y: vector.x * sin + vector.y * cos,
  };
}

export function stageToLocal(point: CanvasPoint, origin: CanvasPoint, rotationDegrees: number): CanvasPoint {
  return rotateVector(
    {
      x: point.x - origin.x,
      y: point.y - origin.y,
    },
    -rotationDegrees
  );
}

export function localToStage(point: CanvasPoint, origin: CanvasPoint, rotationDegrees: number): CanvasPoint {
  const rotated = rotateVector(point, rotationDegrees);
  return {
    x: origin.x + rotated.x,
    y: origin.y + rotated.y,
  };
}

export function frameCenter(frame: DebugGroupFrame): CanvasPoint {
  return {
    x: frame.x + frame.width / 2,
    y: frame.y + frame.height / 2,
  };
}

export function pointForRenderedHandle(frame: RenderGroupFrame, handle: string, delta: CanvasPoint): CanvasPoint {
  return pointForHandle(
    {
      x: frame.center.x - frame.width / 2,
      y: frame.center.y - frame.height / 2,
      width: frame.width,
      height: frame.height,
      rotation: frame.rotation,
    },
    handle,
    delta
  );
}

export function rotaterDestination(frame: DebugGroupFrame, targetRotationDegrees: number): CanvasPoint {
  const center = frameCenter(frame);
  const radius = frame.height / 2 + 50;
  const rotated = rotateVector({ x: 0, y: -radius }, targetRotationDegrees);
  return {
    x: center.x + rotated.x,
    y: center.y + rotated.y,
  };
}

export function pointForHandle(frame: DebugGroupFrame, handle: string, delta: CanvasPoint): CanvasPoint {
  const localPoint = {
    x: handle.includes('left') ? -frame.width / 2 : handle.includes('right') ? frame.width / 2 : 0,
    y: handle.includes('top') ? -frame.height / 2 : handle.includes('bottom') ? frame.height / 2 : 0,
  };
  return localToStage(
    {
      x: localPoint.x + delta.x,
      y: localPoint.y + delta.y,
    },
    frameCenter(frame),
    frame.rotation
  );
}

export function expectPointClose(actual: CanvasPoint, expected: CanvasPoint, tolerance = 3) {
  expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(tolerance);
}

export function requireRenderGroupFrame(snapshot: BBTestState, label: string): RenderGroupFrame {
  expect(snapshot.groupFrame, `${label}: expected a rendered group overlay`).toBeTruthy();
  if (!snapshot.groupFrame) {
    throw new Error(`${label}: expected a rendered group overlay`);
  }
  return snapshot.groupFrame;
}

export function requireRenderSelectedItems(snapshot: BBTestState, label: string): RenderSnapshotItem[] {
  expect(snapshot.selectedItems, `${label}: expected rendered selected items`).toBeTruthy();
  expect(snapshot.selectedItems.length, `${label}: expected rendered selected items`).toBeGreaterThan(0);
  return snapshot.selectedItems;
}

export function requireGroupFrame(debug: BBTestState, label: string): DebugGroupFrame {
  expect(debug.groupFrame, `${label}: expected a group frame`).toBeTruthy();
  if (!debug.groupFrame) {
    throw new Error(`${label}: expected a group frame`);
  }
  return debug.groupFrame;
}

export function assertRenderSelectionUiVisible(snapshot: BBTestState, label: string) {
  requireRenderGroupFrame(snapshot, label);
  expect(Object.keys(snapshot.groupHandleViewportPoints ?? {}), `${label}: expected all group handles`).toHaveLength(8);
  expect(snapshot.groupRotaterViewportPoint, `${label}: expected a rendered rotater`).toBeTruthy();
}

function renderItemReferencePoints(item: RenderSnapshotItem): Record<string, CanvasPoint> {
  if (item.kind === 'line') {
    return {
      start: item.outlinePoints[0],
      end: item.outlinePoints[1],
      midpoint: {
        x: (item.outlinePoints[0].x + item.outlinePoints[1].x) / 2,
        y: (item.outlinePoints[0].y + item.outlinePoints[1].y) / 2,
      },
    };
  }

  return {
    anchor: item.outlinePoints[0],
    center: {
      x: (item.outlinePoints[0].x + item.outlinePoints[2].x) / 2,
      y: (item.outlinePoints[0].y + item.outlinePoints[2].y) / 2,
    },
  };
}

export function mapPointBetweenFrames(
  point: CanvasPoint,
  fromFrame: DebugGroupFrame,
  toFrame: DebugGroupFrame
): CanvasPoint {
  const fromCenter = frameCenter(fromFrame);
  const toCenter = frameCenter(toFrame);
  const local = stageToLocal(point, fromCenter, fromFrame.rotation);
  const normalized = {
    x: (local.x + fromFrame.width / 2) / Math.max(fromFrame.width, 1),
    y: (local.y + fromFrame.height / 2) / Math.max(fromFrame.height, 1),
  };
  return localToStage(
    {
      x: (normalized.x - 0.5) * toFrame.width,
      y: (normalized.y - 0.5) * toFrame.height,
    },
    toCenter,
    toFrame.rotation
  );
}

function getSignedResizeAxes(
  frame: RenderGroupFrame,
  handle: string,
  pointer: CanvasPoint
) {
  const localPointer = stageToLocal(pointer, frame.center, frame.rotation);
  let left = -frame.width / 2;
  let right = frame.width / 2;
  let top = -frame.height / 2;
  let bottom = frame.height / 2;

  if (handle.includes('left')) {
    left = localPointer.x;
  }
  if (handle.includes('right')) {
    right = localPointer.x;
  }
  if (handle.includes('top')) {
    top = localPointer.y;
  }
  if (handle.includes('bottom')) {
    bottom = localPointer.y;
  }
  if (handle === 'top-center' || handle === 'bottom-center') {
    left = -frame.width / 2;
    right = frame.width / 2;
  }
  if (handle === 'middle-left' || handle === 'middle-right') {
    top = -frame.height / 2;
    bottom = frame.height / 2;
  }

  return {
    left,
    right,
    top,
    bottom,
  };
}

function mapPointThroughSignedResize(
  point: CanvasPoint,
  beforeFrame: RenderGroupFrame,
  handle: string,
  pointer: CanvasPoint
) {
  const local = stageToLocal(point, beforeFrame.center, beforeFrame.rotation);
  const axes = getSignedResizeAxes(beforeFrame, handle, pointer);
  const normalized = {
    x: (local.x + beforeFrame.width / 2) / Math.max(beforeFrame.width, 1),
    y: (local.y + beforeFrame.height / 2) / Math.max(beforeFrame.height, 1),
  };
  return localToStage(
    {
      x: axes.left + (axes.right - axes.left) * normalized.x,
      y: axes.top + (axes.bottom - axes.top) * normalized.y,
    },
    beforeFrame.center,
    beforeFrame.rotation
  );
}

function expectPointSetClose(
  actual: CanvasPoint[],
  expected: CanvasPoint[],
  label: string,
  tolerance = 4
) {
  expect(actual, `${label}: point-count mismatch`).toHaveLength(expected.length);
  const remaining = [...actual];

  for (const target of expected) {
    let matchIndex = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    remaining.forEach((candidate, index) => {
      const deltaX = candidate.x - target.x;
      const deltaY = candidate.y - target.y;
      if (Math.abs(deltaX) > tolerance || Math.abs(deltaY) > tolerance) {
        return;
      }
      const distance = deltaX * deltaX + deltaY * deltaY;
      if (distance < bestDistance) {
        bestDistance = distance;
        matchIndex = index;
      }
    });
    expect(matchIndex, `${label}: missing point near (${target.x.toFixed(2)}, ${target.y.toFixed(2)})`).toBeGreaterThanOrEqual(0);
    if (matchIndex >= 0) {
      remaining.splice(matchIndex, 1);
    }
  }
}

export function assertRenderItemsMatchResizePointer(
  before: BBTestState,
  after: BBTestState,
  handle: string,
  pointer: CanvasPoint,
  label: string
) {
  const beforeFrame = requireRenderGroupFrame(before, `${label} before`);
  const beforeItems = requireRenderSelectedItems(before, `${label} before`);
  const afterItemsById = new Map(
    requireRenderSelectedItems(after, `${label} after`).map((item) => [item.id, item] as const)
  );

  for (const beforeItem of beforeItems) {
    const afterItem = afterItemsById.get(beforeItem.id);
    expect(afterItem, `${label}: expected ${beforeItem.id} to remain selected`).toBeTruthy();
    if (!afterItem) {
      continue;
    }

    const expectedPoints = beforeItem.outlinePoints.map((point) =>
      mapPointThroughSignedResize(point, beforeFrame, handle, pointer)
    );
    expectPointSetClose(
      afterItem.outlinePoints,
      expectedPoints,
      `${label}: ${beforeItem.id}`
    );
  }
}

/**
 * How far (in canvas px) the group overlay frame is from tightly wrapping its
 * selected items. Returns null when there is no overlay/items to measure.
 *
 * The harness reports the frame and the items from the same React commit, so
 * a gap is the editor's own disagreement, not a read that straddles commits.
 * A near-zero deviation means the frame wraps the items as drawn.
 */
export function renderFrameWrapDeviation(snapshot: BBTestState): number | null {
  const frame = snapshot.groupFrame;
  const items = snapshot.selectedItems;
  if (!frame || items.length === 0) {
    return null;
  }
  const localPoints = items
    .flatMap((item) => item.outlinePoints)
    .map((point) => stageToLocal(point, frame.center, frame.rotation));
  const minX = Math.min(...localPoints.map((point) => point.x));
  const maxX = Math.max(...localPoints.map((point) => point.x));
  const minY = Math.min(...localPoints.map((point) => point.y));
  const maxY = Math.max(...localPoints.map((point) => point.y));
  return Math.max(
    Math.abs(minX + frame.width / 2),
    Math.abs(maxX - frame.width / 2),
    Math.abs(minY + frame.height / 2),
    Math.abs(maxY - frame.height / 2)
  );
}

export function assertRenderFrameTightlyWrapsItems(snapshot: BBTestState, label: string) {
  const frame = requireRenderGroupFrame(snapshot, label);
  const localPoints = requireRenderSelectedItems(snapshot, label)
    .flatMap((item) => item.outlinePoints)
    .map((point) => stageToLocal(point, frame.center, frame.rotation));

  const minX = Math.min(...localPoints.map((point) => point.x));
  const maxX = Math.max(...localPoints.map((point) => point.x));
  const minY = Math.min(...localPoints.map((point) => point.y));
  const maxY = Math.max(...localPoints.map((point) => point.y));

  expect(minX).toBeCloseTo(-frame.width / 2, 1);
  expect(maxX).toBeCloseTo(frame.width / 2, 1);
  expect(minY).toBeCloseTo(-frame.height / 2, 1);
  expect(maxY).toBeCloseTo(frame.height / 2, 1);
}

export function assertRenderItemsFollowFrameTransform(
  before: BBTestState,
  after: BBTestState,
  label: string,
  mode: 'drag' | 'rotate' | 'resize'
) {
  const beforeFrame = requireRenderGroupFrame(before, `${label} before`);
  const afterFrame = requireRenderGroupFrame(after, `${label} after`);
  const beforeItems = requireRenderSelectedItems(before, `${label} before`);
  const afterItemsById = new Map(requireRenderSelectedItems(after, `${label} after`).map((item) => [item.id, item] as const));

  for (const beforeItem of beforeItems) {
    const afterItem = afterItemsById.get(beforeItem.id);
    expect(afterItem, `${label}: expected ${beforeItem.id} to remain selected`).toBeTruthy();
    if (!afterItem) {
      continue;
    }

    for (const [key, point] of Object.entries(renderItemReferencePoints(beforeItem))) {
      const expected = mapPointBetweenFrames(
        point,
        {
          x: beforeFrame.center.x - beforeFrame.width / 2,
          y: beforeFrame.center.y - beforeFrame.height / 2,
          width: beforeFrame.width,
          height: beforeFrame.height,
          rotation: beforeFrame.rotation,
        },
        {
          x: afterFrame.center.x - afterFrame.width / 2,
          y: afterFrame.center.y - afterFrame.height / 2,
          width: afterFrame.width,
          height: afterFrame.height,
          rotation: afterFrame.rotation,
        }
      );
      expectPointClose(renderItemReferencePoints(afterItem)[key], expected, 4);
    }

    if (beforeItem.kind === 'line') {
      continue;
    }

    if (mode === 'resize') {
      const scaleX = afterFrame.width / Math.max(beforeFrame.width, 1);
      const scaleY = afterFrame.height / Math.max(beforeFrame.height, 1);
      expect(afterItem.width).toBeCloseTo(beforeItem.width * scaleX, 0);
      expect(afterItem.height).toBeCloseTo(beforeItem.height * scaleY, 0);
    } else {
      expect(afterItem.width).toBeCloseTo(beforeItem.width, 1);
      expect(afterItem.height).toBeCloseTo(beforeItem.height, 1);
    }
  }
}

/**
 * Compute the group frame (width/height/center) that a signed resize of
 * `beforeFrame` should produce when the given handle is dragged to `pointer`.
 * This is the same math `assertRenderedResizeMatchesPointer` verifies against,
 * factored out so a poll can wait for the rendered frame to actually reach it.
 */
export function expectedResizeFrame(
  beforeFrame: RenderGroupFrame,
  handle: string,
  pointer: CanvasPoint
): { width: number; height: number; center: CanvasPoint } {
  const localPointer = stageToLocal(pointer, beforeFrame.center, beforeFrame.rotation);
  let left = -beforeFrame.width / 2;
  let right = beforeFrame.width / 2;
  let top = -beforeFrame.height / 2;
  let bottom = beforeFrame.height / 2;

  if (handle.includes('left')) {
    left = localPointer.x;
  }
  if (handle.includes('right')) {
    right = localPointer.x;
  }
  if (handle.includes('top')) {
    top = localPointer.y;
  }
  if (handle.includes('bottom')) {
    bottom = localPointer.y;
  }
  if (handle === 'top-center' || handle === 'bottom-center') {
    left = -beforeFrame.width / 2;
    right = beforeFrame.width / 2;
  }
  if (handle === 'middle-left' || handle === 'middle-right') {
    top = -beforeFrame.height / 2;
    bottom = beforeFrame.height / 2;
  }

  const normalizedLeft = Math.min(left, right);
  const normalizedRight = Math.max(left, right);
  const normalizedTop = Math.min(top, bottom);
  const normalizedBottom = Math.max(top, bottom);
  return {
    width: Math.max(1, normalizedRight - normalizedLeft),
    height: Math.max(1, normalizedBottom - normalizedTop),
    center: localToStage(
      {
        x: (normalizedLeft + normalizedRight) / 2,
        y: (normalizedTop + normalizedBottom) / 2,
      },
      beforeFrame.center,
      beforeFrame.rotation
    ),
  };
}

export function assertRenderedResizeMatchesPointer(
  before: BBTestState,
  after: BBTestState,
  handle: string,
  pointer: CanvasPoint,
  label: string,
  sizeTolerance = 2.5
) {
  const beforeFrame = requireRenderGroupFrame(before, `${label} before`);
  const afterFrame = requireRenderGroupFrame(after, `${label} after`);
  const expected = expectedResizeFrame(beforeFrame, handle, pointer);

  expect(afterFrame.rotation).toBeCloseTo(beforeFrame.rotation, 1);
  expect(Math.abs(afterFrame.width - expected.width)).toBeLessThanOrEqual(sizeTolerance);
  expect(Math.abs(afterFrame.height - expected.height)).toBeLessThanOrEqual(sizeTolerance);
  expectPointClose(afterFrame.center, expected.center, 3);
}

// Matches the per-axis tolerance of `assertRenderFrameTightlyWrapsItems`
// (`toBeCloseTo(_, 1)` ⇒ < 0.05), so a snapshot that clears the convergence
// gate also clears that assertion.
const FRAME_WRAP_CONSISTENCY_TOLERANCE = 0.05;

// Minimum overlay-center shift (canvas px) that proves a group drag actually
// landed, versus a stale pre-move commit whose center hasn't budged. Well
// below any drag the specs perform and well above measurement noise.
const GROUP_DRAG_MIN_SHIFT = 20;

/** True when the state's group frame tightly wraps its selected items. */
export function isRenderSnapshotSelfConsistent(snapshot: BBTestState): boolean {
  const deviation = renderFrameWrapDeviation(snapshot);
  return deviation !== null && deviation < FRAME_WRAP_CONSISTENCY_TOLERANCE;
}

/**
 * Move the pointer to `pointer` during an in-progress group resize and return
 * the rendered snapshot once its geometry actually reflects that pointer.
 *
 * Why this exists: the editor coalesces gesture updates to one React commit
 * per animation frame (`updateSession` in useCanvasInteractionSession), and
 * the harness state reports that committed React state — not the live pointer.
 * `session.kind` flips to 'group-resize' on the *first* commit after the
 * gesture begins (before the move lands), so polling only on `sessionKind`
 * can read a stale, zero-delta frame under parallel/SwiftShader load where
 * animation frames are irregular. Instead we dispatch the move once and poll
 * (reads only) until the rendered frame converges on the pointer-derived
 * geometry — the same shape as `rotateRenderedGroupTo`, which waits on the
 * actual rotation. The poll must not re-dispatch the move: repeated moves
 * leave extra coalesced commits in flight, and the release that follows then
 * commits a frame that trails the items by a pixel or two.
 */
export async function moveGroupResizeToPointer(
  page: Page,
  before: BBTestState,
  handle: string,
  pointer: CanvasPoint,
  label: string,
  sizeTolerance = 5,
  centerTolerance = 3
): Promise<BBTestState> {
  const beforeFrame = requireRenderGroupFrame(before, `${label} before`);
  const expected = expectedResizeFrame(beforeFrame, handle, pointer);
  await movePointerToCanvasPoint(page, pointer);

  let converged: BBTestState | null = null;
  await expect
    .poll(
      async () => {
        const snapshot = await readState(page);
        const frame = snapshot.groupFrame;
        if (snapshot.sessionKind !== 'group-resize' || !frame) {
          return false;
        }
        // The frame must both reflect the pointer *and* tightly wrap the items.
        const matches =
          Math.abs(frame.width - expected.width) <= sizeTolerance &&
          Math.abs(frame.height - expected.height) <= sizeTolerance &&
          Math.abs(frame.center.x - expected.center.x) <= centerTolerance &&
          Math.abs(frame.center.y - expected.center.y) <= centerTolerance &&
          isRenderSnapshotSelfConsistent(snapshot);
        if (matches) {
          converged = snapshot;
        }
        return matches;
      },
      { message: `${label}: waiting for rendered group resize to reach the pointer` }
    )
    .toBe(true);

  if (!converged) {
    throw new Error(`${label}: group resize preview never converged on the pointer`);
  }
  return converged;
}

/**
 * Read a group-selection state once its frame tightly wraps its items. Use
 * this for reads taken right after a commit (post-`releasePointer`).
 */
export async function readSettledGroupSnapshot(page: Page, label: string): Promise<BBTestState> {
  let settled: BBTestState | null = null;
  await expect
    .poll(
      async () => {
        const snapshot = await readState(page);
        const ok = isRenderSnapshotSelfConsistent(snapshot);
        if (ok) {
          settled = snapshot;
        }
        return ok;
      },
      { message: `${label}: waiting for a self-consistent committed group snapshot` }
    )
    .toBe(true);

  if (!settled) {
    throw new Error(`${label}: group snapshot never settled`);
  }
  return settled;
}

/**
 * Move the pointer to `destination` during an in-progress group drag and
 * return the state once the drag has both landed (the frame's centre has
 * shifted off its pre-drag position) and settled (frame and items agree).
 * Like `moveGroupResizeToPointer`, this replaces a bare
 * `sessionKind === 'group-drag'` gate, which can read the commit before the
 * move landed.
 */
export async function moveGroupDragToPointer(
  page: Page,
  before: BBTestState,
  destination: CanvasPoint,
  label: string
): Promise<BBTestState> {
  const beforeFrame = requireRenderGroupFrame(before, `${label} before`);
  await movePointerToCanvasPoint(page, destination);

  let converged: BBTestState | null = null;
  await expect
    .poll(
      async () => {
        const snapshot = await readState(page);
        const frame = snapshot.groupFrame;
        if (snapshot.sessionKind !== 'group-drag' || !frame) {
          return false;
        }
        const shift = Math.hypot(
          frame.center.x - beforeFrame.center.x,
          frame.center.y - beforeFrame.center.y
        );
        const ok = shift > GROUP_DRAG_MIN_SHIFT && isRenderSnapshotSelfConsistent(snapshot);
        if (ok) {
          converged = snapshot;
        }
        return ok;
      },
      { message: `${label}: waiting for the group drag to land and settle` }
    )
    .toBe(true);

  if (!converged) {
    throw new Error(`${label}: group drag preview never settled`);
  }
  return converged;
}

/**
 * Poll during (or right after) a group gesture until the rendered overlay
 * frame satisfies `predicate`, then return that snapshot. Use it for snapped
 * gestures whose settled geometry is a known guide value rather than the raw
 * pointer: gating on `sessionKind` alone reads whatever frame the first
 * coalesced commit happened to carry — often the pre-snap (or pre-move) one —
 * so the assertion sees a half-finished transform under load. Pass
 * `expectedSessionKind` to also require an active/'null' session phase.
 */
export async function readGroupFrameWhen(
  page: Page,
  predicate: (frame: RenderGroupFrame) => boolean,
  label: string,
  expectedSessionKind?: string | null
): Promise<BBTestState> {
  let matched: BBTestState | null = null;
  await expect
    .poll(
      async () => {
        const snapshot = await readState(page);
        const frame = snapshot.groupFrame;
        if (!frame) {
          return false;
        }
        if (expectedSessionKind !== undefined && snapshot.sessionKind !== expectedSessionKind) {
          return false;
        }
        const ok = predicate(frame);
        if (ok) {
          matched = snapshot;
        }
        return ok;
      },
      { message: `${label}: waiting for the rendered group frame to settle` }
    )
    .toBe(true);

  if (!matched) {
    throw new Error(`${label}: group frame never settled`);
  }
  return matched;
}

export async function rotateRenderedGroupTo(page: Page, targetRotationDegrees: number) {
  const beforeRotate = await readState(page);
  const initialFrame = requireRenderGroupFrame(beforeRotate, 'before rotating rendered group');

  await beginGroupHandleDrag(page, 'rotater');
  await movePointerToCanvasPoint(page, rotaterDestination({
    x: initialFrame.center.x - initialFrame.width / 2,
    y: initialFrame.center.y - initialFrame.height / 2,
    width: initialFrame.width,
    height: initialFrame.height,
    rotation: initialFrame.rotation,
  }, targetRotationDegrees));
  await expect
    .poll(async () => Math.abs((await readState(page)).groupFrame?.rotation ?? 0))
    .toBeGreaterThan(Math.abs(targetRotationDegrees) - 5);

  const rotatePreview = await readState(page);
  assertRenderSelectionUiVisible(rotatePreview, `rotation ${targetRotationDegrees} preview`);
  assertRenderItemsFollowFrameTransform(beforeRotate, rotatePreview, `rotation ${targetRotationDegrees} preview`, 'rotate');
  assertRenderFrameTightlyWrapsItems(rotatePreview, `rotation ${targetRotationDegrees} preview`);

  await releasePointer(page);
  return readState(page);
}

/**
 * Turns the selection by its rotater to `targetRotationDegrees` and returns
 * the harness state after the release. How the items follow the frame is
 * checked in Vitest (interactionSession.groupResize.test.ts), not here.
 */
export async function rotateGroupTo(page: Page, targetRotationDegrees: number) {
  const initialFrame = requireGroupFrame(await readState(page), 'before rotating group');

  await beginGroupHandleDrag(page, 'rotater');
  await movePointerToCanvasPoint(page, rotaterDestination(initialFrame, targetRotationDegrees));
  await expect
    .poll(async () => Math.abs((await readState(page)).groupFrame?.rotation ?? 0))
    .toBeGreaterThan(Math.abs(targetRotationDegrees) - 5);

  await releasePointer(page);
  return readState(page);
}
