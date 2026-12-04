import { expect, test } from './support/test';

import { createProjectDocument, createRectangleFixture } from './support/fixtures';
import { openFreshEditor } from './support/startup';
import {
  dragEmptyCanvas,
  moveMouseToCanvasPoint,
  pressAtPagePoint,
  pressHandle,
  pressSelectedItem,
  releaseMouse,
} from './support/canvas';
import { uploadProject } from './support/files';
import { pointOf, readState } from './support/harness';
import {
  assertRenderFrameTightlyWrapsItems,
  assertRenderItemsMatchResizePointer,
  assertRenderItemsFollowFrameTransform,
  assertRenderedResizeMatchesPointer,
  assertRenderSelectionUiVisible,
  moveGroupDragToPointer,
  moveGroupResizeToPointer,
  pointForRenderedHandle,
  readGroupFrameWhen,
  readSettledGroupSnapshot,
  requireRenderGroupFrame,
  rotateRenderedGroupTo,
} from './support/rotatedGroups';

const rectangleGroupFixture = createProjectDocument([
  createRectangleFixture({
    id: 'first',
    x: 120,
    y: 140,
    width: 120,
    height: 64,
    zIndex: 0,
  }),
  createRectangleFixture({
    id: 'second',
    x: 320,
    y: 180,
    width: 110,
    height: 58,
    fill: '#0ea5e9',
    stroke: '#0369a1ff',
    zIndex: 1,
  }),
]);

test.describe('grouped manipulation regressions', () => {
  test('UI-05 UI-08 UI-09 GT-02 GT-03 drops stale capture when switching directly from one resize handle to another', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, rectangleGroupFixture, 'grouped-regression-switch.json');
    await dragEmptyCanvas(page, { x: 90, y: 110 }, { x: 470, y: 300 });

    let baseline = await rotateRenderedGroupTo(page, 61);

    const firstDestination = pointForRenderedHandle(
      requireRenderGroupFrame(baseline, 'first handle baseline'),
      'middle-right',
      {
        x: 90,
        y: 0,
      }
    );
    await pressHandle(page, 'group-handle:middle-right');
    await moveGroupResizeToPointer(page, baseline, 'middle-right', firstDestination, 'first handle preview');
    await releaseMouse(page);

    baseline = await readSettledGroupSnapshot(page, 'after first handle commit');
    assertRenderSelectionUiVisible(baseline, 'after first handle commit');

    const secondDestination = pointForRenderedHandle(
      requireRenderGroupFrame(baseline, 'second handle baseline'),
      'bottom-right',
      {
        x: 40,
        y: 60,
      }
    );
    await pressHandle(page, 'group-handle:bottom-right');
    const preview = await moveGroupResizeToPointer(
      page,
      baseline,
      'bottom-right',
      secondDestination,
      'second handle preview'
    );
    assertRenderSelectionUiVisible(preview, 'second handle preview');
    assertRenderItemsMatchResizePointer(
      baseline,
      preview,
      'bottom-right',
      secondDestination,
      'second handle preview'
    );
    assertRenderedResizeMatchesPointer(baseline, preview, 'bottom-right', secondDestination, 'second handle preview');
    assertRenderFrameTightlyWrapsItems(preview, 'second handle preview');
  });

  test('UI-05 UI-08 UI-09 GT-01 GT-02 GT-03 keeps the manipulation UI visible across commit and immediate re-grab', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, rectangleGroupFixture, 'grouped-regression-visibility.json');
    await dragEmptyCanvas(page, { x: 90, y: 110 }, { x: 470, y: 300 });

    let baseline = await rotateRenderedGroupTo(page, 89);

    const resizeDestination = pointForRenderedHandle(
      requireRenderGroupFrame(baseline, 'visibility baseline'),
      'middle-right',
      {
        x: 100,
        y: 0,
      }
    );
    await pressHandle(page, 'group-handle:middle-right');
    const preview = await moveGroupResizeToPointer(
      page,
      baseline,
      'middle-right',
      resizeDestination,
      'visibility preview'
    );
    assertRenderSelectionUiVisible(preview, 'visibility preview');
    assertRenderedResizeMatchesPointer(baseline, preview, 'middle-right', resizeDestination, 'visibility preview');
    await releaseMouse(page);

    baseline = await readSettledGroupSnapshot(page, 'visibility commit');
    assertRenderSelectionUiVisible(baseline, 'visibility commit');
    assertRenderFrameTightlyWrapsItems(baseline, 'visibility commit');

    // Grabbed again at once, by one of its items, as a user drags a selection.
    const grab = await pressSelectedItem(page, 'first');
    const dragPreview = await moveGroupDragToPointer(
      page,
      baseline,
      { x: grab.x + 70, y: grab.y + 50 },
      'regrab preview'
    );
    assertRenderSelectionUiVisible(dragPreview, 'regrab preview');
    assertRenderItemsFollowFrameTransform(baseline, dragPreview, 'regrab preview', 'drag');
  });

  test('pans the viewport when middle-dragging from the multi-select overlay', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, rectangleGroupFixture, 'grouped-middle-pan.json');
    await dragEmptyCanvas(page, { x: 90, y: 110 }, { x: 470, y: 300 });

    const initial = await readState(page);

    // The real middle button, pressed in the middle of the selection frame.
    const frameCenter = requireRenderGroupFrame(initial, 'middle pan start').center;
    await pressAtPagePoint(page, await pointOf(page, frameCenter), 'middle');
    await page.mouse.move(420, 320, { steps: 8 });
    await releaseMouse(page, 'middle');

    const afterOverlayPan = await readState(page);
    expect(afterOverlayPan.viewport.panX).not.toBe(initial.viewport.panX);
    expect(afterOverlayPan.viewport.panY).not.toBe(initial.viewport.panY);
    expect(afterOverlayPan.sessionKind).toBeNull();
  });

  test('GT-01 GT-02 snaps multi-select drag and resize interactions with the same guide behavior as single-item transforms', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, rectangleGroupFixture, 'grouped-snap-regression.json');
    await dragEmptyCanvas(page, { x: 90, y: 110 }, { x: 470, y: 300 });

    let baseline = await readState(page);
    const initialFrame = requireRenderGroupFrame(baseline, 'initial snap baseline');
    // Dragged by one of its items, so the frame's left edge would land at x 4.
    const grab = await pressSelectedItem(page, 'first');
    const dragDestination = { x: grab.x + (4 - initialFrame.x), y: grab.y };
    await moveMouseToCanvasPoint(page, dragDestination);
    // Gate on the snapped geometry (left edge at 0), not just sessionKind:
    // the drag snaps the frame to the guide, and reading on the first
    // 'group-drag' commit can catch the pre-snap frame under load.
    let snapshot = await readGroupFrameWhen(
      page,
      (frame) => Math.abs(frame.x) < 0.05,
      'snapped drag preview',
      'group-drag'
    );
    assertRenderSelectionUiVisible(snapshot, 'snapped drag preview');
    expect(requireRenderGroupFrame(snapshot, 'snapped drag preview').x).toBeCloseTo(0, 1);
    await releaseMouse(page);

    baseline = await readGroupFrameWhen(
      page,
      (frame) => Math.abs(frame.x) < 0.05,
      'snapped drag commit'
    );
    expect(requireRenderGroupFrame(baseline, 'snapped drag commit').x).toBeCloseTo(0, 1);

    const resizedBaseline = requireRenderGroupFrame(baseline, 'snapped resize baseline');
    const resizeDestination = {
      x: 508,
      y: resizedBaseline.center.y,
    };

    await pressHandle(page, 'group-handle:middle-right');
    await moveMouseToCanvasPoint(page, resizeDestination);
    // Gate on the snapped right edge (512), not just sessionKind — the resize
    // snaps to the canvas edge and the first 'group-resize' commit can still
    // show the pre-move frame.
    snapshot = await readGroupFrameWhen(
      page,
      (frame) => Math.abs(frame.x + frame.width - 512) < 0.05,
      'snapped resize preview',
      'group-resize'
    );
    assertRenderSelectionUiVisible(snapshot, 'snapped resize preview');
    const resizedFrame = requireRenderGroupFrame(snapshot, 'snapped resize preview');
    expect(resizedFrame.x + resizedFrame.width).toBeCloseTo(512, 1);
  });

});
