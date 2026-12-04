import type { Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  assertFocusNotInToolbarOrInputs,
  assertNoDocumentTextSelection,
  canvasPointsToPage,
  clickEmptyCanvas,
  clickItem,
  clickLayerRow,
  clickToolbarPopoverItem,
  createGroupNodeFixture,
  createGroupedProjectDocument,
  createLineFixture,
  createMixedShapeLineGroupFixture,
  createProjectDocument,
  createRectangleFixture,
  createSimpleGroupFixture,
  createTextFixture,
  doubleClickCanvas,
  doubleClickItem,
  dragCanvasHookToPoint,
  dragEmptyCanvas,
  dragItemTo,
  openFreshEditor,
  openLayersTab,
  openPropertiesTab,
  readRenderSnapshot,
  readStageDebug,
  saveAndReadProject,
  savedLineEnds,
  setCanvasTestHooksEnabled,
  uploadProject,
} from './support/editor';
import { frameCenter, localToStage, pointForHandle } from './support/rotatedGroups';

const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';

type SavedNode = {
  id: string;
  kind: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  vertices?: Array<{ x: number; y: number }>;
  children?: SavedNode[];
};

async function expectActiveLayerLabel(page: Page, label: string) {
  await expect(page.locator('.layer-row.active')).toContainText(label);
}


function expectSavedNode(project: Record<string, unknown>, nodeId: string): SavedNode {
  function visit(nodes: SavedNode[]): SavedNode | null {
    for (const node of nodes) {
      if (node.id === nodeId) {
        return node;
      }
      if (node.children) {
        const nested = visit(node.children);
        if (nested) {
          return nested;
        }
      }
    }
    return null;
  }

  const found = visit(project.nodes as SavedNode[]);
  if (!found) {
    throw new Error(`Expected saved project to contain node ${nodeId}.`);
  }
  return found;
}

/** A real mouse click at a point given in canvas coordinates. */
async function clickCanvasPoint(page: Page, point: { x: number; y: number }) {
  const [target] = await canvasPointsToPage(page, [point]);
  await page.mouse.click(target.x, target.y);
}

/**
 * Drags the selection frame's rotater with the real mouse until the frame is
 * turned to `degrees`.
 */
async function dragGroupRotaterTo(page: Page, degrees: number) {
  const stageDebug = await readStageDebug(page);
  const frame = stageDebug.groupFrame;
  const rotater = stageDebug.groupRotaterViewportPoint;
  const stageRoot = await page.getByTestId('canvas-stage-root').boundingBox();
  if (!frame || !rotater || !stageRoot) {
    throw new Error('Expected a selection frame with a rotater.');
  }
  const center = frameCenter(frame);
  const [destination] = await canvasPointsToPage(page, [
    localToStage({ x: 0, y: -frame.height / 2 - 60 }, center, degrees),
  ]);
  await page.mouse.move(stageRoot.x + rotater.x, stageRoot.y + rotater.y);
  await page.mouse.down();
  await page.mouse.move(destination.x, destination.y, { steps: 12 });
  await page.mouse.up();
}

/** The selection frame as the stage reports it; fails when there is none. */
async function readGroupFrame(page: Page) {
  const frame = (await readStageDebug(page)).groupFrame;
  if (!frame) {
    throw new Error('Expected a frame around the selection.');
  }
  return frame;
}

/**
 * Selects the items `pair-left` and `pair-right` (two 80-wide rectangles at
 * 100,100 and 220,100) with a real marquee drag across them.
 */
async function marqueeSelectPair(page: Page) {
  const [marqueeStart, marqueeEnd] = await canvasPointsToPage(page, [
    { x: 70, y: 70 },
    { x: 330, y: 170 },
  ]);
  await page.mouse.move(marqueeStart.x, marqueeStart.y);
  await page.mouse.down();
  await page.mouse.move(marqueeEnd.x, marqueeEnd.y, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () => [...(await readRenderSnapshot(page)).selectedNodeIds].sort())
    .toEqual(['pair-left', 'pair-right']);
}


test.describe('editor groups', () => {
  test('GD-11 GD-12 GD-13 groups and ungroups sibling nodes through the real toolbar and keyboard flows', async ({
    page,
  }) => {
    const alpha = createRectangleFixture({
      id: 'alpha-rect',
      name: 'Alpha Rect',
      x: 120,
      y: 140,
      width: 160,
      height: 96,
      zIndex: 0,
    });
    const beta = createRectangleFixture({
      id: 'beta-rect',
      name: 'Beta Rect',
      x: 320,
      y: 220,
      width: 140,
      height: 88,
      fill: '#0ea5e9',
      stroke: '#0369a1ff',
      zIndex: 1,
    });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([alpha, beta]), 'ungrouped.json');

    await expect(page.getByRole('button', { name: /^Group/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^Ungroup/ })).toBeDisabled();

    // Select both siblings through the real canvas so the toolbar enablement
    // and grouping commands exercise the app shell instead of store internals.
    await dragEmptyCanvas(page, { x: 90, y: 110 }, { x: 500, y: 340 });
    await expect(page.getByRole('button', { name: /^Group/ })).toBeEnabled();

    await page.getByRole('button', { name: /^Group/ }).click();

    const groupedDocument = await saveAndReadProject(page);
    expect(groupedDocument.version).toBe(2);
    expect(groupedDocument.nodes).toEqual([
      expect.objectContaining({
        kind: 'group',
        children: [
          expect.objectContaining({ id: alpha.id }),
          expect.objectContaining({ id: beta.id }),
        ],
      }),
    ]);

    await clickToolbarPopoverItem(page, 'Canvas', 'New');
    await uploadProject(page, groupedDocument, 'grouped.json');

    await openLayersTab(page);
    await expect(page.locator('.layer-list').getByRole('button', { name: /^Group/ })).toBeVisible();
    await clickItem(page, 'alpha-rect');
    await expect(page.getByRole('button', { name: /^Ungroup/ })).toBeEnabled();

    await page.keyboard.press(`Shift+${modifier}+G`);

    const ungroupedDocument = await saveAndReadProject(page);
    expect(ungroupedDocument.version).toBe(2);
    expect(ungroupedDocument.nodes).toEqual([
      expect.objectContaining({ id: alpha.id, kind: 'rectangle' }),
      expect.objectContaining({ id: beta.id, kind: 'rectangle' }),
    ]);
  });

  test('GT-10 starts a one-gesture pickup drag from an unselected real group node on the canvas', async ({
    page,
  }) => {
    await openFreshEditor(page);
    await uploadProject(page, createSimpleGroupFixture(), 'pickup-group.json');
    await setCanvasTestHooksEnabled(page, false);

    await dragItemTo(page, 'group-rect-1', 330, 280);

    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Simple Group');

    await openPropertiesTab(page);
    await expect(page.getByRole('slider', { name: 'Group Opacity' })).toBeVisible();

    const stageDebug = await readStageDebug(page);
    expect(stageDebug.hasGroupOverlay).toBe(true);
    expect(stageDebug.hasShapeHandles).toBe(false);

    const savedProject = await saveAndReadProject(page);
    expect(Number(expectSavedNode(savedProject, 'group-rect-1').x)).toBeGreaterThan(240);
    expect(Number(expectSavedNode(savedProject, 'group-rect-1').y)).toBeGreaterThan(220);
    expect(Number(expectSavedNode(savedProject, 'group-rect-2').x)).toBeGreaterThan(430);
    expect(Number(expectSavedNode(savedProject, 'group-rect-2').y)).toBeGreaterThan(280);
  });

  test('GT-11 GD-15 keeps a selected group on single-click, drags it as a unit, and drills into a child on double-click', async ({
    page,
  }) => {
    await openFreshEditor(page);
    await uploadProject(page, createSimpleGroupFixture(), 'selected-group-click-drag-drill.json');
    await setCanvasTestHooksEnabled(page, false);

    await clickItem(page, 'group-rect-1');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Simple Group');

    await clickItem(page, 'group-rect-1');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Simple Group');

    await dragItemTo(page, 'group-rect-1', 330, 280);
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Simple Group');
    await openPropertiesTab(page);
    await expect(page.getByRole('slider', { name: 'Group Opacity' })).toBeVisible();

    const draggedProject = await saveAndReadProject(page);
    expect(Number(expectSavedNode(draggedProject, 'group-rect-1').x)).toBeGreaterThan(240);
    expect(Number(expectSavedNode(draggedProject, 'group-rect-1').y)).toBeGreaterThan(220);
    expect(Number(expectSavedNode(draggedProject, 'group-rect-2').x)).toBeGreaterThan(430);
    expect(Number(expectSavedNode(draggedProject, 'group-rect-2').y)).toBeGreaterThan(280);

    await doubleClickItem(page, 'group-rect-1');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Rectangle');
  });

  test('GD-01 GD-02 GD-04 GD-05 GD-06 GD-07 CS-01 KB-11 UI-01 UI-04 selects from the canvas, drills into nested descendants, clears, and escapes back out', async ({
    page,
  }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'outer-rect',
            name: 'Outer Rectangle',
            x: 120,
            y: 140,
            width: 140,
            height: 90,
            zIndex: 0,
          }),
          createGroupNodeFixture(
            [
              createRectangleFixture({
                id: 'inner-rect',
                name: 'Inner Rectangle',
                x: 340,
                y: 180,
                width: 130,
                height: 76,
                fill: '#22c55e',
                stroke: '#15803dff',
                zIndex: 1,
              }),
            ],
            {
              id: 'inner-group',
              name: 'Inner Group',
            },
          ),
        ],
        {
          id: 'outer-group',
          name: 'Outer Group',
        },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'nested-groups.json');
    await setCanvasTestHooksEnabled(page, false);

    await clickItem(page, 'outer-rect');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Outer Group');
    await openPropertiesTab(page);
    await expect(page.getByRole('slider', { name: 'Group Opacity' })).toBeVisible();
    // UI-01: a top-level group gets the group overlay (border, eight handles,
    // rotater) and no child's own handles. Canvas affordances have no DOM, so
    // the debug state is the check: the handle and rotater points are null
    // when the overlay is drawn as an outline only.
    const groupStageDebug = await readStageDebug(page);
    expect(groupStageDebug.hasGroupOverlay).toBe(true);
    expect(Object.keys(groupStageDebug.groupHandleViewportPoints ?? {})).toHaveLength(8);
    expect(groupStageDebug.groupRotaterViewportPoint).toBeTruthy();
    expect(groupStageDebug.hasShapeHandles).toBe(false);
    expect(groupStageDebug.hasLineHandles).toBe(false);

    await doubleClickItem(page, 'inner-rect');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Inner Group');
    await openPropertiesTab(page);
    await expect(page.getByRole('slider', { name: 'Group Opacity' })).toBeVisible();

    await doubleClickItem(page, 'inner-rect');
    await assertNoDocumentTextSelection(page);
    await assertFocusNotInToolbarOrInputs(page);
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Rectangle');
    await openPropertiesTab(page);
    await expect(page.getByLabel('Fill', { exact: true })).toBeVisible();
    await expect(page.getByRole('slider', { name: 'Group Opacity' })).toHaveCount(0);
    // subgroupOutlineFrames is only verifiable via debug state (no DOM element)
    const stageDebug = await readStageDebug(page);
    expect(stageDebug.subgroupOutlineFrames ?? []).toHaveLength(1);
    // UI-04: the nested child gets its own handles, the group overlay is gone,
    // and the one outline is its parent's (Inner Group, from x 340), not the
    // outer group's (from x 120).
    expect(stageDebug.hasShapeHandles).toBe(true);
    expect(stageDebug.hasGroupOverlay).toBe(false);
    expect(stageDebug.subgroupOutlineFrames?.[0]?.x ?? 0).toBeGreaterThan(300);

    await clickEmptyCanvas(page, { x: 40, y: 40 });
    await expect(page.locator('.layer-row.active')).toHaveCount(0);

    await clickItem(page, 'outer-rect');
    await doubleClickItem(page, 'inner-rect');
    await doubleClickItem(page, 'inner-rect');
    await clickItem(page, 'inner-rect');

    await page.keyboard.press('Escape');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Inner Group');

    await page.keyboard.press('Escape');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Outer Group');

    await page.keyboard.press('Escape');
    await expect(page.locator('.layer-row.active')).toHaveCount(0);
  });

  test('GD-08 UI-02 drills into grouped text from the canvas without leaving browser text selection or stealing toolbar focus', async ({
    page,
  }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'text-drill-rect',
            name: 'Text Drill Rect',
            x: 140,
            y: 180,
            width: 220,
            height: 140,
            zIndex: 0,
          }),
          createTextFixture({
            id: 'text-drill-child',
            name: 'Grouped Text Child',
            x: 200,
            y: 210,
            width: 260,
            height: 90,
            text: 'Grouped text child',
            zIndex: 1,
          }),
        ],
        {
          id: 'text-drill-group',
          name: 'Text Drill Group',
        },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'grouped-text.json');
    await setCanvasTestHooksEnabled(page, false);

    await doubleClickItem(page, 'text-drill-child');

    await assertNoDocumentTextSelection(page);
    await assertFocusNotInToolbarOrInputs(page);
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Text');
    await openPropertiesTab(page);
    await expect(page.getByLabel('Text content')).toBeVisible();
    await expect(page.getByRole('slider', { name: 'Group Opacity' })).toHaveCount(0);

    const stageDebug = await readStageDebug(page);
    expect(stageDebug.hasGroupOverlay).toBe(false);
    expect(stageDebug.hasShapeHandles).toBe(true);
    expect(stageDebug.hasLineHandles).toBe(false);
    expect(stageDebug.subgroupOutlineFrames ?? []).toHaveLength(1);
  });

  test('GD-09 UI-02 drills into a grouped child through the direct item-hit path', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, createSimpleGroupFixture(), 'group-drill-item-hit.json');
    await setCanvasTestHooksEnabled(page, false);

    await clickItem(page, 'group-rect-1');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Simple Group');

    await doubleClickItem(page, 'group-rect-1');
    const stageDebug = await readStageDebug(page);

    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Rectangle');
    await openPropertiesTab(page);
    await expect(page.getByLabel('Fill', { exact: true })).toBeVisible();
    await expect(page.getByRole('slider', { name: 'Group Opacity' })).toHaveCount(0);
    expect(stageDebug.hasGroupOverlay).toBe(false);
    expect(stageDebug.hasShapeHandles).toBe(true);
    expect(stageDebug.hasLineHandles).toBe(false);
    expect(stageDebug.subgroupOutlineFrames ?? []).toHaveLength(1);
  });

  test('GD-14 drills into a grouped child through the direct item-hit path when the child hit is fully off-canvas', async ({ page }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'off-canvas-group-child',
            name: 'Off Canvas Child',
            x: -220,
            y: 180,
            width: 120,
            height: 80,
            zIndex: 0,
          }),
          createRectangleFixture({
            id: 'visible-group-child',
            name: 'Visible Group Child',
            x: 180,
            y: 220,
            width: 140,
            height: 90,
            fill: '#0ea5e9',
            stroke: '#0369a1ff',
            zIndex: 1,
          }),
        ],
        {
          id: 'off-canvas-group',
          name: 'Off Canvas Group',
        },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'group-drill-off-canvas.json');
    await setCanvasTestHooksEnabled(page, false);

    await clickItem(page, 'visible-group-child');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Off Canvas Group');

    await doubleClickItem(page, 'off-canvas-group-child');
    const stageDebug = await readStageDebug(page);

    await openPropertiesTab(page);
    await expect(page.getByLabel('Fill', { exact: true })).toBeVisible();
    await expect(page.getByRole('slider', { name: 'Group Opacity' })).toHaveCount(0);
    expect(stageDebug.selectedItems?.map((item) => item.id)).toEqual(['off-canvas-group-child']);
    expect(stageDebug.lastDrilldownSource).toBe('item-hit');
    expect(stageDebug.hasGroupOverlay).toBe(false);
    expect(stageDebug.hasShapeHandles).toBe(true);
    expect(stageDebug.hasLineHandles).toBe(false);
    expect(stageDebug.subgroupOutlineFrames ?? []).toHaveLength(1);
  });

  test('GD-10 drills into a grouped child through the stage-surface fallback path', async ({ page }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'fallback-rect',
            name: 'Fallback Rect',
            x: 140,
            y: 160,
            width: 120,
            height: 60,
            zIndex: 0,
          }),
          createLineFixture({
            id: 'fallback-line',
            name: 'Fallback Line',
            x: 180,
            y: 220,
            startX: 180,
            startY: 220,
            endX: 440,
            endY: 280,
            width: 260,
            height: 60,
            zIndex: 1,
          }),
        ],
        {
          id: 'fallback-group',
          name: 'Fallback Group',
        },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'group-drill-stage-surface.json');
    await setCanvasTestHooksEnabled(page, false);

    await clickItem(page, 'fallback-rect');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Fallback Group');

    // This point misses the rendered stroke but remains inside the line's
    // descendant-resolvable bounds, so the stage-surface drill-in path owns it.
    await doubleClickCanvas(page, { x: 320, y: 228 });
    const stageDebug = await readStageDebug(page);

    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Line');
    await openPropertiesTab(page);
    await expect(page.getByRole('slider', { name: 'Group Opacity' })).toHaveCount(0);
    expect(stageDebug.hasGroupOverlay).toBe(false);
    expect(stageDebug.hasShapeHandles).toBe(false);
    expect(stageDebug.hasLineHandles).toBe(true);
    expect(stageDebug.subgroupOutlineFrames ?? []).toHaveLength(1);
  });

  test.describe('GD-18 a double-click drills into a grouped line from the same screen distance at any zoom', () => {
    // A thin diagonal line: presses just past the right edge of its bounding
    // box, near the top, are far from the stroke, so only the box's padding
    // can catch them. All presses are real mouse input on the Pixi canvas.
    const lineEnd = { x: 800, y: 800 };
    const pressY = 320;

    async function openGroupWithThinLine(page: Page) {
      await openFreshEditor(page);
      await uploadProject(
        page,
        createGroupedProjectDocument([
          createGroupNodeFixture(
            [
              createRectangleFixture({
                id: 'pad-rect',
                name: 'Pad Rect',
                x: 120,
                y: 120,
                width: 120,
                height: 80,
                zIndex: 0,
              }),
              createLineFixture({
                id: 'pad-line',
                name: 'Pad Line',
                startX: 300,
                startY: 300,
                endX: lineEnd.x,
                endY: lineEnd.y,
                strokeWidth: 1,
                zIndex: 1,
              }),
            ],
            { id: 'pad-group', name: 'Pad Group' },
          ),
        ]),
        'group-drill-line-pad.json',
      );
      await setCanvasTestHooksEnabled(page, false);
    }

    async function selectGroup(page: Page) {
      await clickItem(page, 'pad-rect');
      await openLayersTab(page);
      await expectActiveLayerLabel(page, 'Pad Group');
    }

    /** Real double-click `screenPx` screen pixels right of the line's box. */
    async function doubleClickRightOfLine(page: Page, screenPx: number) {
      const { zoom } = (await readStageDebug(page)).viewport;
      const [at] = await canvasPointsToPage(page, [{ x: lineEnd.x + screenPx / zoom, y: pressY }]);
      await page.mouse.dblclick(at.x, at.y);
    }

    async function zoomInAt(page: Page, canvasPoint: { x: number; y: number }, minZoom: number) {
      for (let step = 0; step < 40; step += 1) {
        const zoom = (await readStageDebug(page)).viewport.zoom;
        if (zoom >= minZoom) return zoom;
        const [at] = await canvasPointsToPage(page, [canvasPoint]);
        await page.mouse.move(at.x, at.y);
        await page.mouse.wheel(0, -100);
        await expect.poll(async () => (await readStageDebug(page)).viewport.zoom).toBeGreaterThan(zoom);
      }
      throw new Error(`could not zoom in to ${minZoom}`);
    }

    test('at the zoom the editor opens at, 5 screen pixels off the box drills into the line', async ({ page }) => {
      await openGroupWithThinLine(page);
      expect((await readStageDebug(page)).viewport.zoom).toBeLessThan(0.5);
      await selectGroup(page);

      await doubleClickRightOfLine(page, 5);

      await expect(page.getByTestId('layers-row-pad-line')).toHaveAttribute('aria-pressed', 'true');
      expect((await readStageDebug(page)).hasLineHandles).toBe(true);
    });

    test('zoomed in past 800%, 20 screen pixels off the box drills into nothing; 5 off still drills', async ({ page }) => {
      await openGroupWithThinLine(page);
      await selectGroup(page);
      await zoomInAt(page, { x: lineEnd.x, y: pressY }, 8);

      await doubleClickRightOfLine(page, 20);
      await expect(page.locator('.layer-row.active')).toHaveCount(0);
      expect((await readRenderSnapshot(page)).selectedItems).toEqual([]);

      // The group's rectangle is off screen now: select the group from Layers.
      await clickLayerRow(page, 'Pad Group');
      await expectActiveLayerLabel(page, 'Pad Group');
      await doubleClickRightOfLine(page, 5);
      await expect(page.getByTestId('layers-row-pad-line')).toHaveAttribute('aria-pressed', 'true');
      expect((await readStageDebug(page)).hasLineHandles).toBe(true);
    });
  });

  test('GD-03 NI-01 selects sibling children from the canvas and drags only the drilled-in child', async ({
    page,
  }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'alpha-child',
            name: 'Alpha Child',
            x: 120,
            y: 160,
            width: 140,
            height: 96,
            zIndex: 0,
          }),
          createRectangleFixture({
            id: 'beta-child',
            name: 'Beta Child',
            x: 320,
            y: 220,
            width: 130,
            height: 90,
            fill: '#0ea5e9',
            stroke: '#0369a1ff',
            zIndex: 1,
          }),
        ],
        {
          id: 'drag-group',
          name: 'Drag Group',
        },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'drag-child.json');
    await setCanvasTestHooksEnabled(page, false);

    await doubleClickItem(page, 'alpha-child');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Rectangle');
    await openPropertiesTab(page);
    await expect(page.getByLabel('Fill', { exact: true })).toBeVisible();

    let stageDebug = await readStageDebug(page);
    expect(stageDebug.hasGroupOverlay).toBe(false);
    expect(stageDebug.hasShapeHandles).toBe(true);
    expect(stageDebug.subgroupOutlineFrames ?? []).toHaveLength(1);

    await clickItem(page, 'beta-child');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Rectangle');
    await dragItemTo(page, 'beta-child', 505, 345);

    stageDebug = await readStageDebug(page);
    expect(stageDebug.hasGroupOverlay).toBe(false);
    expect(stageDebug.hasShapeHandles).toBe(true);

    const savedProject = await saveAndReadProject(page);
    expect(expectSavedNode(savedProject, 'alpha-child')).toEqual(
      expect.objectContaining({
        x: 120,
        y: 160,
      }),
    );
    expect(expectSavedNode(savedProject, 'beta-child')).toEqual(
      expect.objectContaining({
        x: expect.any(Number),
        y: expect.any(Number),
      }),
    );
    expect(Number(expectSavedNode(savedProject, 'beta-child').x)).toBeGreaterThan(430);
    expect(Number(expectSavedNode(savedProject, 'beta-child').y)).toBeGreaterThan(295);

    await page.keyboard.press('Escape');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Drag Group');
  });

  test('NI-02 NI-03 rotates and resizes only the drilled-in child, not the parent group', async ({ page }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'rotate-child',
            name: 'Rotate Child',
            x: 150,
            y: 170,
            width: 160,
            height: 100,
            zIndex: 0,
          }),
          createRectangleFixture({
            id: 'sibling-child',
            name: 'Sibling Child',
            x: 380,
            y: 200,
            width: 140,
            height: 90,
            fill: '#22c55e',
            stroke: '#15803dff',
            zIndex: 1,
          }),
        ],
        {
          id: 'precision-group',
          name: 'Precision Group',
        },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'precision-group.json');
    await setCanvasTestHooksEnabled(page, false);

    await doubleClickItem(page, 'rotate-child');

    await openPropertiesTab(page);
    await expect(page.getByLabel('Fill', { exact: true })).toBeVisible();

    let stageDebug = await readStageDebug(page);
    expect(stageDebug.hasGroupOverlay).toBe(false);
    expect(stageDebug.hasShapeHandles).toBe(true);
    expect(stageDebug.subgroupOutlineFrames ?? []).toHaveLength(1);
    const preManipulationProject = await saveAndReadProject(page);
    const siblingBefore = expectSavedNode(preManipulationProject, 'sibling-child');

    await setCanvasTestHooksEnabled(page, true);
    await dragCanvasHookToPoint(page, 'canvas-shape-handle-middle-right', { x: 420, y: 220 }); // hook-ok: child handles inside group are hard to target by coordinate
    await dragCanvasHookToPoint(page, 'canvas-shape-handle-rotater', { x: 420, y: 360 }); // hook-ok: child handles inside group are hard to target by coordinate

    stageDebug = await readStageDebug(page);
    expect(stageDebug.hasGroupOverlay).toBe(false);
    expect(stageDebug.hasShapeHandles).toBe(true);

    // Visible assertion: properties panel still shows the drilled-in child (not group) after transforms
    await openPropertiesTab(page);
    await expect(page.getByLabel('Fill', { exact: true })).toBeVisible();
    await expect(page.getByRole('slider', { name: 'Group Opacity' })).toHaveCount(0);

    const savedProject = await saveAndReadProject(page);
    expect(expectSavedNode(savedProject, 'precision-group')).toEqual(
      expect.objectContaining({
        kind: 'group',
      }),
    );
    expect(expectSavedNode(savedProject, 'rotate-child')).toEqual(
      expect.objectContaining({
        width: expect.any(Number),
        rotation: expect.any(Number),
      }),
    );
    expect(Number(expectSavedNode(savedProject, 'rotate-child').width)).toBeGreaterThan(160);
    expect(Math.abs(Number(expectSavedNode(savedProject, 'rotate-child').rotation))).toBeGreaterThan(10);
    expect(expectSavedNode(savedProject, 'sibling-child')).toEqual(
      expect.objectContaining({
        x: siblingBefore.x,
        y: siblingBefore.y,
        width: siblingBefore.width,
        rotation: siblingBefore.rotation,
      }),
    );
  });

  test('NI-06 NI-07 NI-08 UI-03 drags, rotates, and resizes only the drilled-in inner group', async ({ page }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'outer-anchor',
            name: 'Outer Anchor',
            x: 100,
            y: 130,
            width: 120,
            height: 90,
            zIndex: 0,
          }),
          createGroupNodeFixture(
            [
              createRectangleFixture({
                id: 'inner-left-leaf',
                name: 'Inner Left Leaf',
                x: 320,
                y: 200,
                width: 140,
                height: 92,
                fill: '#0ea5e9',
                stroke: '#0369a1ff',
                zIndex: 1,
              }),
              createRectangleFixture({
                id: 'inner-right-leaf',
                name: 'Inner Right Leaf',
                x: 500,
                y: 220,
                width: 120,
                height: 80,
                fill: '#22c55e',
                stroke: '#15803dff',
                zIndex: 2,
              }),
            ],
            {
              id: 'inner-group-node',
              name: 'Inner Group Node',
            },
          ),
        ],
        {
          id: 'outer-group-node',
          name: 'Outer Group Node',
        },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'nested-precision-group.json');
    await setCanvasTestHooksEnabled(page, false);

    await clickItem(page, 'outer-anchor');
    await doubleClickItem(page, 'inner-left-leaf');

    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Inner Group Node');
    await openPropertiesTab(page);
    await expect(page.getByRole('slider', { name: 'Group Opacity' })).toBeVisible();

    // UI-03: the group overlay frames the inner group (from x 320), not the
    // outer group around it (from x 100), and no child has its own handles.
    let stageDebug = await readStageDebug(page);
    expect(stageDebug.hasGroupOverlay).toBe(true);
    expect(stageDebug.hasShapeHandles).toBe(false);
    expect(stageDebug.groupFrame?.x ?? 0).toBeGreaterThan(280);

    await setCanvasTestHooksEnabled(page, true);
    await dragCanvasHookToPoint(page, 'canvas-group-overlay', { x: 470, y: 330 }); // hook-ok: inner group overlay inside outer group
    await dragCanvasHookToPoint(page, 'canvas-group-handle-middle-right', { x: 560, y: 330 }); // hook-ok: inner group handle inside outer group
    await dragCanvasHookToPoint(page, 'canvas-group-rotater', { x: 560, y: 440 }); // hook-ok: inner group rotater inside outer group

    stageDebug = await readStageDebug(page);
    expect(stageDebug.hasGroupOverlay).toBe(true);
    expect(stageDebug.hasShapeHandles).toBe(false);

    // Visible assertion: properties panel still shows the inner group (not a child shape) after transforms
    await openPropertiesTab(page);
    await expect(page.getByRole('slider', { name: 'Group Opacity' })).toBeVisible();

    const savedProject = await saveAndReadProject(page);
    expect(expectSavedNode(savedProject, 'outer-anchor')).toEqual(
      expect.objectContaining({
        x: 100,
        y: 130,
        width: 120,
        rotation: 0,
      }),
    );
    expect(expectSavedNode(savedProject, 'inner-left-leaf')).toEqual(
      expect.objectContaining({
        x: expect.any(Number),
        y: expect.any(Number),
        width: expect.any(Number),
        rotation: expect.any(Number),
      }),
    );
    expect(Number(expectSavedNode(savedProject, 'inner-left-leaf').x)).toBeGreaterThan(320);
    expect(Number(expectSavedNode(savedProject, 'inner-left-leaf').width)).not.toBeCloseTo(140, 3);
    expect(Math.abs(Number(expectSavedNode(savedProject, 'inner-left-leaf').rotation))).toBeGreaterThan(10);
    expect(expectSavedNode(savedProject, 'inner-right-leaf')).toEqual(
      expect.objectContaining({
        x: expect.any(Number),
        y: expect.any(Number),
        width: expect.any(Number),
        rotation: expect.any(Number),
      }),
    );
  });

  test('NI-04 NI-05 drills into and manipulates only the grouped line child', async ({
    page,
  }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'line-parent-rect',
            name: 'Line Parent Rect',
            x: 140,
            y: 160,
            width: 120,
            height: 60,
            zIndex: 0,
          }),
          createLineFixture({
            id: 'line-child',
            name: 'Line Child',
            x: 180,
            y: 240,
            startX: 180,
            startY: 240,
            endX: 440,
            endY: 300,
            width: 260,
            height: 60,
            zIndex: 1,
          }),
        ],
        {
          id: 'line-child-group',
          name: 'Line Child Group',
        },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'grouped-line-child.json');
    await setCanvasTestHooksEnabled(page, false);

    await clickItem(page, 'line-parent-rect');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Line Child Group');

    // This double-click lands inside the line bounding box but away from the visible
    // stroke, so the stage-surface fallback path is the one that must resolve the drill-in.
    // It also keeps 70+ canvas px from every group handle: their hit areas are a fixed
    // 24 screen px, so they cover more of the canvas the further the view is zoomed out.
    await doubleClickCanvas(page, { x: 360, y: 250 });
    await assertNoDocumentTextSelection(page);
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Line');

    let stageDebug = await readStageDebug(page);
    expect(stageDebug.hasGroupOverlay).toBe(false);
    expect(stageDebug.hasShapeHandles).toBe(false);
    expect(stageDebug.hasLineHandles).toBe(true);
    expect(stageDebug.subgroupOutlineFrames ?? []).toHaveLength(1);

    // Drag line start handle (now at 180,240 — clear of the rectangle's bottom edge at y=220)
    await dragEmptyCanvas(page, { x: 180, y: 240 }, { x: 260, y: 280 });
    // Drag line body (midpoint after start moved). The line is too short on
    // screen here to show the "+" that splits it, so its middle is still body.
    await dragEmptyCanvas(page, { x: 350, y: 290 }, { x: 470, y: 360 });

    stageDebug = await readStageDebug(page);
    expect(stageDebug.hasGroupOverlay).toBe(false);
    expect(stageDebug.hasLineHandles).toBe(true);

    const savedProject = await saveAndReadProject(page);
    expect(expectSavedNode(savedProject, 'line-parent-rect')).toEqual(
      expect.objectContaining({
        x: 140,
        y: 160,
        width: 120,
        rotation: 0,
      }),
    );
    // A line is saved as an open polygon whose first and last vertex are its ends.
    const lineChildEnds = savedLineEnds(expectSavedNode(savedProject, 'line-child'));
    // After start-handle drag (delta 80,40) then body drag (delta ~120,70):
    // startX ≈ 180+80+120=380, startY ≈ 240+40+70=350
    expect(lineChildEnds.startX).toBeGreaterThan(340);
    expect(lineChildEnds.startY).toBeGreaterThan(310);
    expect(lineChildEnds.endX).toBeGreaterThan(520);
    expect(lineChildEnds.endY).toBeGreaterThan(340);
  });

  test('NI-11 NI-12 true grouped-node child manipulation survives undo, redo, and escape with the correct hierarchy state', async ({
    page,
  }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'undo-child',
            name: 'Undo Child',
            x: 160,
            y: 180,
            width: 180,
            height: 120,
            zIndex: 0,
          }),
          createRectangleFixture({
            id: 'undo-sibling',
            name: 'Undo Sibling',
            x: 420,
            y: 220,
            width: 140,
            height: 96,
            fill: '#22c55e',
            stroke: '#15803dff',
            zIndex: 1,
          }),
        ],
        {
          id: 'undo-group',
          name: 'Undo Group',
        },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'undo-group-child.json');
    await setCanvasTestHooksEnabled(page, false);

    await doubleClickItem(page, 'undo-child');
    await dragItemTo(page, 'undo-child', 370, 340);

    const draggedProject = await saveAndReadProject(page);
    const draggedChild = expectSavedNode(draggedProject, 'undo-child');

    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Rectangle');
    await openPropertiesTab(page);
    await expect(page.getByLabel('Fill', { exact: true })).toBeVisible();
    await expect(page.getByRole('slider', { name: 'Group Opacity' })).toHaveCount(0);

    expect(Number(draggedChild.x)).toBeGreaterThan(250);
    expect(Number(draggedChild.y)).toBeGreaterThan(250);

    await page.keyboard.press(`${modifier}+Z`);
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Rectangle');
    await openPropertiesTab(page);
    await expect(page.getByLabel('Fill', { exact: true })).toBeVisible();

    let savedProject = await saveAndReadProject(page);
    expect(expectSavedNode(savedProject, 'undo-child')).toEqual(
      expect.objectContaining({
        x: 160,
        y: 180,
      }),
    );

    await page.keyboard.press(`${modifier}+Shift+Z`);
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Rectangle');
    await openPropertiesTab(page);
    await expect(page.getByLabel('Fill', { exact: true })).toBeVisible();

    savedProject = await saveAndReadProject(page);
    expect(expectSavedNode(savedProject, 'undo-child')).toEqual(
      expect.objectContaining({
        x: draggedChild.x,
        y: draggedChild.y,
      }),
    );

    await page.keyboard.press('Escape');
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Group');
  });

  test('GT-05 resizes a true group node through the real canvas overlay', async ({
    page,
  }) => {
    const groupedDocument = createGroupedProjectDocument([
      createGroupNodeFixture(
        [
          createRectangleFixture({
            id: 'transform-group-left',
            name: 'Transform Group Left',
            x: 140,
            y: 180,
            width: 160,
            height: 100,
            zIndex: 0,
          }),
          createRectangleFixture({
            id: 'transform-group-right',
            name: 'Transform Group Right',
            x: 360,
            y: 220,
            width: 150,
            height: 96,
            fill: '#0ea5e9',
            stroke: '#0369a1ff',
            zIndex: 1,
          }),
        ],
        {
          id: 'transform-group-node',
          name: 'Transform Group Node',
        },
      ),
    ]);

    await openFreshEditor(page);
    await uploadProject(page, groupedDocument, 'true-group-transform.json');
    await setCanvasTestHooksEnabled(page, false);

    await clickItem(page, 'transform-group-left');

    let stageDebug = await readStageDebug(page);
    const initialFrame = stageDebug.groupFrame;
    expect(initialFrame).not.toBeNull();
    if (!initialFrame) {
      throw new Error('Expected an initial true group frame.');
    }
    expect(stageDebug.hasGroupOverlay).toBe(true);
    expect(stageDebug.hasShapeHandles).toBe(false);

    const resizeStart = pointForHandle(initialFrame, 'middle-right', { x: 0, y: 0 });
    await dragEmptyCanvas(page, resizeStart, { x: resizeStart.x + 90, y: resizeStart.y });

    stageDebug = await readStageDebug(page);
    const resizedFrame = stageDebug.groupFrame;
    expect(resizedFrame).not.toBeNull();
    if (!resizedFrame) {
      throw new Error('Expected a committed resized true group frame.');
    }
    expect(resizedFrame.width).toBeGreaterThan(initialFrame.width + 40);

    const savedProject = await saveAndReadProject(page);
    expect(expectSavedNode(savedProject, 'transform-group-left')).toEqual(
      expect.objectContaining({
        x: expect.any(Number),
        y: expect.any(Number),
        width: expect.any(Number),
      }),
    );
    expect(expectSavedNode(savedProject, 'transform-group-right')).toEqual(
      expect.objectContaining({
        x: expect.any(Number),
        y: expect.any(Number),
        width: expect.any(Number),
      }),
    );
    expect(Number(expectSavedNode(savedProject, 'transform-group-left').x)).toBeCloseTo(140, 0);
    expect(Number(expectSavedNode(savedProject, 'transform-group-right').width)).toBeGreaterThan(180);
  });

  test('GT-09 transforms a true mixed line-and-shape group through the real group overlay', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, createMixedShapeLineGroupFixture(), 'mixed-line-shape-group.json');
    await setCanvasTestHooksEnabled(page, false);

    await clickItem(page, 'line-group-rect');

    const stageDebug = await readStageDebug(page);
    const initialFrame = stageDebug.groupFrame;
    expect(initialFrame).not.toBeNull();
    if (!initialFrame) {
      throw new Error('Expected an initial true group frame for the mixed line-and-shape group.');
    }

    const resizeStart = pointForHandle(initialFrame, 'middle-right', { x: 0, y: 0 });
    await dragEmptyCanvas(page, resizeStart, { x: resizeStart.x + 90, y: resizeStart.y });

    const savedProject = await saveAndReadProject(page);
    const savedRectangle = expectSavedNode(savedProject, 'line-group-rect');
    const savedLine = expectSavedNode(savedProject, 'line-group-line');

    expect(savedRectangle).toEqual(
      expect.objectContaining({
        x: expect.any(Number),
        y: expect.any(Number),
        width: expect.any(Number),
      }),
    );
    expect(Number(savedRectangle.x)).toBeCloseTo(140, 0);
    expect(Number(savedRectangle.width)).toBeGreaterThan(220);
    expect(Number(savedRectangle.height)).toBeCloseTo(100, 0);

    const savedLineEndPoints = savedLineEnds(savedLine);
    expect(savedLineEndPoints.startX).toBeGreaterThanOrEqual(180);
    expect(savedLineEndPoints.startY).toBeCloseTo(220, 0);
    expect(savedLineEndPoints.endX).toBeGreaterThan(440);
    expect(savedLineEndPoints.endY).toBeCloseTo(280, 0);
    expect(savedLineEndPoints.endX - savedLineEndPoints.startX).toBeGreaterThan(290);
  });

  // How the items follow the frame through each of these gestures, at many
  // angles and on every handle, is checked in Vitest
  // (src/editor/rendering/interactionSession.groupResize.test.ts). This test
  // proves the real pointer reaches those gestures and the saved file holds
  // their result.
  test('GT-06 GT-07 GT-08 rotates a true group by its rotater, then drags and resizes it turned, with the real mouse', async ({
    page,
  }) => {
    await openFreshEditor(page);
    await uploadProject(page, createSimpleGroupFixture(), 'rotated-group-gestures.json');
    await setCanvasTestHooksEnabled(page, false);

    const centerOf = (node: SavedNode) =>
      localToStage(
        { x: Number(node.width) / 2, y: Number(node.height) / 2 },
        { x: Number(node.x), y: Number(node.y) },
        Number(node.rotation ?? 0),
      );
    const realDrag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
      const [start, end] = await canvasPointsToPage(page, [from, to]);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 12 });
      await page.mouse.up();
    };

    // A click on a child selects the group.
    await clickCanvasPoint(page, { x: 210, y: 200 });
    await expect
      .poll(async () => (await readRenderSnapshot(page)).selectedNodeIds)
      .toEqual(['simple-group']);

    // GT-06: the rotater turns both children with the group, as one body.
    await dragGroupRotaterTo(page, 30);
    await expect
      .poll(async () => (await readStageDebug(page)).groupFrame?.rotation ?? 0)
      .toBeGreaterThan(25);
    const rotated = await saveAndReadProject(page);
    const turnedLeft = expectSavedNode(rotated, 'group-rect-1');
    const turnedRight = expectSavedNode(rotated, 'group-rect-2');
    const turn = Number(turnedLeft.rotation);
    expect(turn).toBeGreaterThan(25);
    expect(turn).toBeLessThan(35);
    expect(Number(turnedRight.rotation)).toBeCloseTo(turn, 3);
    expect(Number(turnedLeft.width)).toBeCloseTo(140, 3);
    expect(Number(turnedRight.height)).toBeCloseTo(72, 3);
    // The children's centres were (210,200) and (400,256): a turn keeps them as far apart.
    const turnedSpan = Math.hypot(
      centerOf(turnedRight).x - centerOf(turnedLeft).x,
      centerOf(turnedRight).y - centerOf(turnedLeft).y,
    );
    expect(turnedSpan).toBeCloseTo(Math.hypot(190, 56), 1);

    // GT-07: dragging the turned group by its other child moves both children
    // by the same distance and leaves them turned.
    const pressAt = centerOf(turnedRight);
    await realDrag(pressAt, { x: pressAt.x + 150, y: pressAt.y + 100 });
    const dragged = await saveAndReadProject(page);
    const movedLeft = expectSavedNode(dragged, 'group-rect-1');
    const movedRight = expectSavedNode(dragged, 'group-rect-2');
    const moveX = Number(movedLeft.x) - Number(turnedLeft.x);
    const moveY = Number(movedLeft.y) - Number(turnedLeft.y);
    expect(moveX).toBeGreaterThan(100);
    expect(moveY).toBeGreaterThan(50);
    expect(Number(movedRight.x) - Number(turnedRight.x)).toBeCloseTo(moveX, 3);
    expect(Number(movedRight.y) - Number(turnedRight.y)).toBeCloseTo(moveY, 3);
    for (const node of [movedLeft, movedRight]) {
      expect(Number(node.rotation), `${node.id} rotation after the drag`).toBeCloseTo(turn, 3);
    }
    expect(Number(movedLeft.width)).toBeCloseTo(140, 3);

    // GT-08: the turned frame's right-hand handle, pulled 120 further along the
    // frame, stretches both children along it by the same factor and keeps
    // them turned.
    const frame = await readGroupFrame(page);
    expect(frame.rotation).toBeCloseTo(turn, 1);
    await realDrag(
      pointForHandle(frame, 'middle-right', { x: 0, y: 0 }),
      pointForHandle(frame, 'middle-right', { x: 120, y: 0 }),
    );
    const resized = await saveAndReadProject(page);
    const stretchedLeft = expectSavedNode(resized, 'group-rect-1');
    const stretchedRight = expectSavedNode(resized, 'group-rect-2');
    const stretch = Number(stretchedLeft.width) / 140;
    expect(stretch).toBeCloseTo((frame.width + 120) / frame.width, 1);
    expect(Number(stretchedRight.width) / 120).toBeCloseTo(stretch, 2);
    expect(Number(stretchedLeft.height)).toBeCloseTo(80, 1);
    expect(Number(stretchedRight.height)).toBeCloseTo(72, 1);
    for (const node of [stretchedLeft, stretchedRight]) {
      expect(Number(node.rotation), `${node.id} rotation after the resize`).toBeCloseTo(turn, 3);
    }
  });

  test('GT-12 gives a group clicked straight after rotating another group an upright frame', async ({
    page,
  }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createGroupedProjectDocument([
        createGroupNodeFixture(
          [
            createRectangleFixture({ id: 'turned-left', x: 100, y: 100, width: 80, height: 40, zIndex: 0 }),
            createRectangleFixture({ id: 'turned-right', x: 220, y: 100, width: 80, height: 40, zIndex: 1 }),
          ],
          { id: 'turned-group', name: 'Turned Group' },
        ),
        createGroupNodeFixture(
          [
            createRectangleFixture({ id: 'upright-top', x: 100, y: 400, width: 200, height: 50, zIndex: 2 }),
            createRectangleFixture({ id: 'upright-bottom', x: 100, y: 500, width: 200, height: 50, zIndex: 3 }),
          ],
          { id: 'upright-group', name: 'Upright Group' },
        ),
      ]),
      'two-groups-frame-rotation.json',
    );
    await setCanvasTestHooksEnabled(page, false);

    // Select the first group with a click on one of its children and turn it
    // by its rotater.
    await clickCanvasPoint(page, { x: 140, y: 120 });
    await expect
      .poll(async () => (await readRenderSnapshot(page)).selectedNodeIds)
      .toEqual(['turned-group']);
    await dragGroupRotaterTo(page, 30);
    await expect
      .poll(async () => (await readStageDebug(page)).groupFrame?.rotation ?? 0)
      .toBeGreaterThan(25);

    // Click a child of the other group directly, with no click on empty
    // canvas in between.
    await clickCanvasPoint(page, { x: 200, y: 425 });
    await expect
      .poll(async () => (await readRenderSnapshot(page)).selectedNodeIds)
      .toEqual(['upright-group']);
    await openLayersTab(page);
    await expectActiveLayerLabel(page, 'Upright Group');

    const uprightFrame = (await readStageDebug(page)).groupFrame;
    if (!uprightFrame) {
      throw new Error('Expected a frame around the second group.');
    }
    expect(uprightFrame.rotation).toBeCloseTo(0, 5);
    expect(uprightFrame.x).toBeCloseTo(100, 1);
    expect(uprightFrame.y).toBeCloseTo(400, 1);
    expect(uprightFrame.width).toBeCloseTo(200, 1);
    expect(uprightFrame.height).toBeCloseTo(150, 1);
    expect((await readRenderSnapshot(page)).groupOverlay?.rotation ?? Number.NaN).toBeCloseTo(0, 5);

    // Stretching that frame by its right-hand side only widens the items.
    const [handle, handleEnd] = await canvasPointsToPage(page, [
      { x: 300, y: 475 },
      { x: 400, y: 475 },
    ]);
    await page.mouse.move(handle.x, handle.y);
    await page.mouse.down();
    await page.mouse.move(handleEnd.x, handleEnd.y, { steps: 12 });
    await page.mouse.up();

    const savedProject = await saveAndReadProject(page);
    for (const id of ['upright-top', 'upright-bottom']) {
      const node = expectSavedNode(savedProject, id);
      expect(Number(node.rotation ?? 0), `${id} rotation`).toBeCloseTo(0, 5);
      expect(Number(node.height), `${id} height`).toBeCloseTo(50, 1);
      expect(Number(node.width), `${id} width`).toBeCloseTo(300, 0);
      expect(Number(node.x), `${id} x`).toBeCloseTo(100, 0);
    }
  });

  test('GT-13 gives the selection an upright frame when Ctrl+A widens a rotated multi-selection', async ({
    page,
  }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'pair-left', x: 100, y: 100, width: 80, height: 40, zIndex: 0 }),
        createRectangleFixture({ id: 'pair-right', x: 220, y: 100, width: 80, height: 40, zIndex: 1 }),
        createRectangleFixture({ id: 'far-away', x: 500, y: 500, width: 120, height: 60, zIndex: 2 }),
      ]),
      'select-all-frame-rotation.json',
    );
    await setCanvasTestHooksEnabled(page, false);

    // Marquee the first two rectangles and turn them together.
    const [marqueeStart, marqueeEnd] = await canvasPointsToPage(page, [
      { x: 70, y: 70 },
      { x: 330, y: 170 },
    ]);
    await page.mouse.move(marqueeStart.x, marqueeStart.y);
    await page.mouse.down();
    await page.mouse.move(marqueeEnd.x, marqueeEnd.y, { steps: 8 });
    await page.mouse.up();
    await expect
      .poll(async () => [...(await readRenderSnapshot(page)).selectedNodeIds].sort())
      .toEqual(['pair-left', 'pair-right']);
    await dragGroupRotaterTo(page, 30);
    await expect
      .poll(async () => (await readStageDebug(page)).groupFrame?.rotation ?? 0)
      .toBeGreaterThan(25);

    await page.keyboard.press(`${modifier}+a`);
    await expect
      .poll(async () => (await readRenderSnapshot(page)).selectedNodeIds.length)
      .toBe(3);
    await expect(page.getByRole('heading', { name: '3 items selected' })).toBeVisible();

    const frame = (await readStageDebug(page)).groupFrame;
    if (!frame) {
      throw new Error('Expected a frame around the whole selection.');
    }
    expect(frame.rotation).toBeCloseTo(0, 5);
    expect((await readRenderSnapshot(page)).groupOverlay?.rotation ?? Number.NaN).toBeCloseTo(0, 5);
    // An upright frame ends at the far rectangle's right and bottom edges.
    expect(frame.x + frame.width).toBeCloseTo(620, 1);
    expect(frame.y + frame.height).toBeCloseTo(560, 1);
  });

  test('GT-20 turns the selection frame back with its items on undo, and forward again on redo', async ({
    page,
  }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'pair-left', x: 100, y: 100, width: 80, height: 160, zIndex: 0 }),
        createRectangleFixture({ id: 'pair-right', x: 220, y: 100, width: 80, height: 160, zIndex: 1 }),
      ]),
      'undo-frame-rotation.json',
    );
    await setCanvasTestHooksEnabled(page, false);

    await marqueeSelectPair(page);
    await dragGroupRotaterTo(page, 30);
    await expect
      .poll(async () => (await readStageDebug(page)).groupFrame?.rotation ?? 0)
      .toBeGreaterThan(25);
    const turnedFrame = await readGroupFrame(page);

    // Moving the turned selection keeps its frame turned: the items are still
    // arranged the way the frame was made for.
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await readGroupFrame(page)).x).toBeCloseTo(turnedFrame.x + 1, 3);
    expect((await readGroupFrame(page)).rotation).toBeCloseTo(turnedFrame.rotation, 3);
    await page.keyboard.press(`${modifier}+z`);
    await expect.poll(async () => (await readGroupFrame(page)).x).toBeCloseTo(turnedFrame.x, 3);
    expect((await readGroupFrame(page)).rotation).toBeCloseTo(turnedFrame.rotation, 3);

    // Undo the rotation with the same two items still selected: the items are
    // upright again, and so is the frame around them.
    await page.keyboard.press(`${modifier}+z`);
    await expect.poll(async () => (await readGroupFrame(page)).rotation).toBeCloseTo(0, 5);
    await expect(page.getByRole('heading', { name: '2 items selected' })).toBeVisible();
    const uprightFrame = await readGroupFrame(page);
    expect(uprightFrame.x).toBeCloseTo(100, 1);
    expect(uprightFrame.y).toBeCloseTo(100, 1);
    expect(uprightFrame.width).toBeCloseTo(200, 1);
    expect(uprightFrame.height).toBeCloseTo(160, 1);
    expect((await readRenderSnapshot(page)).groupOverlay?.rotation ?? Number.NaN).toBeCloseTo(0, 5);

    // Redo turns the items again, and the frame with them.
    await page.keyboard.press(`${modifier}+y`);
    await expect
      .poll(async () => (await readGroupFrame(page)).rotation)
      .toBeCloseTo(turnedFrame.rotation, 3);
    const redoneFrame = await readGroupFrame(page);
    expect(redoneFrame.x).toBeCloseTo(turnedFrame.x, 1);
    expect(redoneFrame.y).toBeCloseTo(turnedFrame.y, 1);
    expect(redoneFrame.width).toBeCloseTo(turnedFrame.width, 1);
    expect(redoneFrame.height).toBeCloseTo(turnedFrame.height, 1);

    // Back to upright, then stretch the frame by its right-hand side: the
    // items only get wider.
    await page.keyboard.press(`${modifier}+z`);
    await expect.poll(async () => (await readGroupFrame(page)).rotation).toBeCloseTo(0, 5);
    const [handle, handleEnd] = await canvasPointsToPage(page, [
      { x: 300, y: 180 },
      { x: 400, y: 180 },
    ]);
    await page.mouse.move(handle.x, handle.y);
    await page.mouse.down();
    await page.mouse.move(handleEnd.x, handleEnd.y, { steps: 12 });
    await page.mouse.up();

    const savedProject = await saveAndReadProject(page);
    for (const id of ['pair-left', 'pair-right']) {
      const node = expectSavedNode(savedProject, id);
      expect(Number(node.rotation ?? 0), `${id} rotation`).toBeCloseTo(0, 5);
      expect(Number(node.height), `${id} height`).toBeCloseTo(160, 1);
      expect(Number(node.y), `${id} y`).toBeCloseTo(100, 1);
    }
    expect(Number(expectSavedNode(savedProject, 'pair-left').width)).toBeGreaterThan(100);
  });

  test('GT-21 gives a turned multi-selection an upright frame when a rotation typed in Properties sets its items upright', async ({
    page,
  }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'pair-left', x: 100, y: 100, width: 80, height: 40, zIndex: 0 }),
        createRectangleFixture({ id: 'pair-right', x: 220, y: 100, width: 80, height: 40, zIndex: 1 }),
      ]),
      'typed-rotation-frame.json',
    );
    await setCanvasTestHooksEnabled(page, false);

    await marqueeSelectPair(page);
    await dragGroupRotaterTo(page, 30);
    await expect
      .poll(async () => (await readStageDebug(page)).groupFrame?.rotation ?? 0)
      .toBeGreaterThan(25);

    await openPropertiesTab(page);
    await expect(page.getByRole('heading', { name: '2 items selected' })).toBeVisible();
    await page.getByRole('button', { name: 'Geometry' }).click();
    await page.getByRole('spinbutton', { name: 'Rotation' }).fill('0');
    await page.getByRole('spinbutton', { name: 'Rotation' }).press('Enter');

    // Each item was turned on its own, so the frame's rotation no longer
    // describes them: it is upright and wraps them.
    await expect.poll(async () => (await readGroupFrame(page)).rotation).toBeCloseTo(0, 5);
    expect((await readRenderSnapshot(page)).groupOverlay?.rotation ?? Number.NaN).toBeCloseTo(0, 5);
    const savedProject = await saveAndReadProject(page);
    const left = expectSavedNode(savedProject, 'pair-left');
    const right = expectSavedNode(savedProject, 'pair-right');
    for (const node of [left, right]) {
      expect(Number(node.rotation ?? 0), `${node.id} rotation`).toBeCloseTo(0, 5);
    }
    const frame = await readGroupFrame(page);
    expect(frame.x).toBeCloseTo(Math.min(Number(left.x), Number(right.x)), 1);
    expect(frame.y).toBeCloseTo(Math.min(Number(left.y), Number(right.y)), 1);
    expect(frame.x + frame.width).toBeCloseTo(Math.max(Number(left.x), Number(right.x)) + 80, 1);
    expect(frame.y + frame.height).toBeCloseTo(Math.max(Number(left.y), Number(right.y)) + 40, 1);
  });

  test('does not pair two quick presses on an item into a double-click when another item is pressed in between', async ({
    page,
  }) => {
    const first = createRectangleFixture({ id: 'pair-first', x: 140, y: 240, width: 140, height: 80, zIndex: 0 });
    const second = createRectangleFixture({ id: 'pair-second', x: 560, y: 240, width: 140, height: 80, zIndex: 1 });

    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([first, second]), 'double-click-pairing.json');
    // Real mouse input, with the points worked out beforehand: the three
    // presses come at a quick hand's pace, the first and third well inside
    // the double-click interval.
    const [onFirst, onSecond] = await canvasPointsToPage(
      page,
      [first, second].map((item) => ({ x: item.x + 70, y: item.y + 40 })),
    );

    await page.mouse.click(onFirst.x, onFirst.y);
    await page.waitForTimeout(100);
    await page.mouse.click(onSecond.x, onSecond.y);
    await page.waitForTimeout(100);
    await page.mouse.click(onFirst.x, onFirst.y);
    // The third press is a plain click: it selects the item again.
    await expect
      .poll(async () => (await readRenderSnapshot(page)).selectedNodeIds)
      .toEqual(['pair-first']);
  });

});
