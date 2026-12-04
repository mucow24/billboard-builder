import type { ElementHandle, Page } from '@playwright/test';
import { expect, test } from './support/test';

import {
  canvasPointsToPage,
  collectLeafNodes,
  createPolygonFixture,
  createProjectDocument,
  createRectangleFixture,
  openFreshEditor,
  openLayersTab,
  readRenderSnapshot,
  readStageDebug,
  saveAndReadProject,
  selectTool,
  setCanvasTestHooksEnabled,
  uploadProject,
} from './support/editor';

// @pixi/react renders the Pixi scene in a React root of its own. The DOM tree
// commits in a microtask after a press; the Pixi root's reconciler has no
// microtask support, so the scene commits only in a later Scheduler task. An
// input event already queued by then (Chrome runs input ahead of that task)
// reaches the handlers the scene was given on the render before.
//
// Playwright's page.mouse waits for each event to be handled before sending
// the next, which leaves that task time to run: real-mouse tests land in the
// window only by chance (the #112 flake). These tests dispatch the pointer
// events the browser would send from inside the page instead, letting
// microtasks run between them but no task unless a step asks to `settle`, so
// the press after a gesture always meets the scene as it was. The events go
// to the element under the point, as the browser's would: the Pixi canvas,
// whose event system takes them like real ones.
//
// The DOM test hooks sit above a selected item in ?bb-test mode and would take
// these presses, so they are turned off.

type Point = { x: number; y: number };
type PointerStep = {
  kind: 'down' | 'move' | 'up';
  at: Point;
  /** Let the browser run tasks (and the Pixi scene commit) after this step. */
  settle?: boolean;
};

type KeyStroke = { key: string; code: string; shiftKey?: boolean };
type BeforeSteps = {
  /** Clicked before the first step. */
  click?: ElementHandle<HTMLElement | SVGElement>;
  /**
   * Pressed in order before the first step (after `click`), and all released
   * after the last: a key such as Space is held through the steps.
   */
  keys?: KeyStroke[];
};

async function dispatchPointerSteps(page: Page, steps: PointerStep[], before: BeforeSteps = {}) {
  await page.evaluate(
    async ({ steps: pointerSteps, click: button, keys }) => {
      const flushMicrotasks = async () => {
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      };
      const sendKey = (type: 'keydown' | 'keyup', stroke: KeyStroke) => {
        document.body.dispatchEvent(
          new KeyboardEvent(type, { ...stroke, bubbles: true, cancelable: true, composed: true, view: window }),
        );
      };
      if (button) {
        (button as HTMLElement).click();
        await flushMicrotasks();
      }
      for (const stroke of keys ?? []) {
        sendKey('keydown', stroke);
        await flushMicrotasks();
      }
      let held = false;
      for (const step of pointerSteps) {
        const { x, y } = step.at;
        const target = document.elementFromPoint(x, y) ?? document.body;
        if (step.kind === 'down') held = true;
        if (step.kind === 'up') held = false;
        const init = {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: window,
          clientX: x,
          clientY: y,
          screenX: x,
          screenY: y,
          button: step.kind === 'move' ? -1 : 0,
          buttons: held ? 1 : 0,
        };
        const pointerInit = { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true, pressure: held ? 0.5 : 0 };
        const mouseInit = { ...init, button: 0 };
        const [pointerType, mouseType] =
          step.kind === 'down'
            ? ['pointerdown', 'mousedown']
            : step.kind === 'up'
              ? ['pointerup', 'mouseup']
              : ['pointermove', 'mousemove'];
        target.dispatchEvent(new PointerEvent(pointerType, pointerInit));
        await flushMicrotasks();
        target.dispatchEvent(new MouseEvent(mouseType, mouseInit));
        await flushMicrotasks();
        if (step.settle) {
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
      }
      for (const stroke of keys ?? []) {
        sendKey('keyup', stroke);
      }
    },
    { steps, click: before.click ?? null, keys: before.keys ?? [] },
  );
}

/** A press at `from`, moves in ten settled steps to `to`, and a release. */
function dragSteps(from: Point, to: Point): PointerStep[] {
  const moves = Array.from({ length: 10 }, (_, index) => ({
    kind: 'move' as const,
    at: {
      x: Math.round(from.x + ((to.x - from.x) * (index + 1)) / 10),
      y: Math.round(from.y + ((to.y - from.y) * (index + 1)) / 10),
    },
    settle: true,
  }));
  return [{ kind: 'down', at: from, settle: true }, ...moves, { kind: 'up', at: to }];
}

/** Whole screen pixels, as a real mouse gives them. */
function rounded(points: Point[]) {
  return points.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) }));
}

const toolButton = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name} \\(`) });

async function savedItems(page: Page) {
  const project = (await saveAndReadProject(page)) as { nodes: Array<Record<string, unknown>> };
  return Object.fromEntries(
    collectLeafNodes(project.nodes).map((node) => [
      node.id,
      { x: node.x as number, y: node.y as number, width: node.width as number },
    ]),
  );
}

test.describe('a press right after a gesture sees the state that gesture left', () => {
  test('drawing a rectangle, then at once clicking blank canvas, draws one rectangle', async ({ page }) => {
    await openFreshEditor(page);
    await setCanvasTestHooksEnabled(page, false);
    await selectTool(page, 'Rect');
    const [from, to, blank] = rounded(
      await canvasPointsToPage(page, [{ x: 120, y: 120 }, { x: 340, y: 280 }, { x: 760, y: 800 }]),
    );

    // Drawing hands the canvas back to the Select tool, so the click after it
    // only clears the selection.
    await dispatchPointerSteps(page, [
      ...dragSteps(from, to),
      { kind: 'down', at: blank },
      { kind: 'up', at: blank },
    ]);

    await expect(toolButton(page, 'Select')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await readRenderSnapshot(page)).selectedNodeIds).toEqual([]);
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(1);
  });

  test('choosing the Rectangle tool, then at once dragging on the canvas, draws a rectangle', async ({ page }) => {
    await openFreshEditor(page);
    await setCanvasTestHooksEnabled(page, false);
    const [from, to] = rounded(await canvasPointsToPage(page, [{ x: 120, y: 120 }, { x: 340, y: 280 }]));
    const rectangleButton = await toolButton(page, 'Rect').elementHandle();

    await dispatchPointerSteps(page, dragSteps(from, to), { click: rectangleButton ?? undefined });

    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Rectangle', exact: true })).toBeVisible();
  });

  test('dragging a multi-selection, then at once resizing it by a handle, keeps the drag', async ({ page }) => {
    await openFreshEditor(page);
    // Clear of the canvas edges and centre lines, before and after each
    // gesture, so no snap moves anything.
    await uploadProject(
      page,
      createProjectDocument([
        createRectangleFixture({ id: 'left', x: 100, y: 640, width: 100, height: 100 }),
        createRectangleFixture({ id: 'right', x: 300, y: 640, width: 100, height: 100 }),
      ]),
    );
    await setCanvasTestHooksEnabled(page, false);
    await page.keyboard.press('ControlOrMeta+a');
    await expect.poll(async () => (await readRenderSnapshot(page)).selectedNodeIds.sort()).toEqual(['left', 'right']);

    // The selection spans x 100..400. Dragged 200 to the right, its east
    // handle is at (600, 690); that handle is then dragged 100 further.
    const [grab, drop, eastHandle, eastEnd] = rounded(
      await canvasPointsToPage(page, [
        { x: 150, y: 690 },
        { x: 350, y: 690 },
        { x: 600, y: 690 },
        { x: 700, y: 690 },
      ]),
    );

    // The moves settle, so the scene draws the handles where the drag left
    // them; the release and the press on the handle come together.
    await dispatchPointerSteps(page, [...dragSteps(grab, drop), ...dragSteps(eastHandle, eastEnd)]);

    // Frame 300..600 stretched to 300..700: the left item stays at 300.
    await expect.poll(async () => (await readRenderSnapshot(page)).sessionKind ?? null).toBeNull();
    const saved = await savedItems(page);
    expect(saved.left.x).toBeGreaterThan(290);
    expect(saved.left.x).toBeLessThan(310);
    expect(saved.right.x + saved.right.width).toBeGreaterThan(680);
  });
});

// The items and the selection handles are Pixi components: what they do with
// a press must not depend on the props of the scene's last render either.
test.describe('a press on an item or a handle right after a change sees that change', () => {
  const shiftRight: KeyStroke = { key: 'ArrowRight', code: 'ArrowRight', shiftKey: true };

  test('choosing the Rectangle tool, then at once dragging on an item, draws a rectangle over it', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createRectangleFixture({ id: 'existing', x: 100, y: 600, width: 300, height: 300 })]),
    );
    await setCanvasTestHooksEnabled(page, false);
    const [from, to] = rounded(await canvasPointsToPage(page, [{ x: 180, y: 680 }, { x: 340, y: 840 }]));
    const rectangleButton = await toolButton(page, 'Rect').elementHandle();

    await dispatchPointerSteps(page, dragSteps(from, to), { click: rectangleButton ?? undefined });

    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(2);
    const saved = await savedItems(page);
    expect(saved.existing).toEqual({ x: 100, y: 600, width: 300 });
  });

  test('pressing Space, then at once dragging on an item, pans the view and leaves the item', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createRectangleFixture({ id: 'existing', x: 100, y: 600, width: 300, height: 300 })]),
    );
    await setCanvasTestHooksEnabled(page, false);
    const [originBefore] = await canvasPointsToPage(page, [{ x: 0, y: 0 }]);
    const [from, to] = rounded(await canvasPointsToPage(page, [{ x: 200, y: 700 }, { x: 360, y: 860 }]));

    await dispatchPointerSteps(page, dragSteps(from, to), { keys: [{ key: ' ', code: 'Space' }] });

    const [originAfter] = await canvasPointsToPage(page, [{ x: 0, y: 0 }]);
    expect(originAfter.x - originBefore.x).toBeCloseTo(to.x - from.x, 0);
    expect(originAfter.y - originBefore.y).toBeCloseTo(to.y - from.y, 0);
    const saved = await savedItems(page);
    expect(saved.existing).toEqual({ x: 100, y: 600, width: 300 });
  });

  test('drawing a rectangle, then at once clicking an item, selects the item', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createRectangleFixture({ id: 'existing', x: 640, y: 100, width: 200, height: 200 })]),
    );
    await setCanvasTestHooksEnabled(page, false);
    await selectTool(page, 'Rect');
    const [from, to, onItem] = rounded(
      await canvasPointsToPage(page, [{ x: 120, y: 620 }, { x: 340, y: 780 }, { x: 740, y: 200 }]),
    );

    // Drawing hands the canvas back to the Select tool: the click must reach
    // the item, not the canvas handler the Rectangle tool sends presses to.
    await dispatchPointerSteps(page, [
      ...dragSteps(from, to),
      { kind: 'down', at: onItem },
      { kind: 'up', at: onItem },
    ]);

    await expect.poll(async () => (await readRenderSnapshot(page)).selectedNodeIds).toEqual(['existing']);
    await openLayersTab(page);
    await expect(page.locator('.layer-row')).toHaveCount(2);
  });

  test('nudging an item, then at once resizing it by a handle, keeps the nudge', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createRectangleFixture({ id: 'box', x: 100, y: 640, width: 200, height: 100 })]),
    );
    await setCanvasTestHooksEnabled(page, false);
    await page.keyboard.press('ControlOrMeta+a');
    await expect.poll(async () => (await readRenderSnapshot(page)).selectedNodeIds).toEqual(['box']);
    // The scene still draws the east handle where it was before the nudge.
    const [eastHandle, eastEnd] = rounded(await canvasPointsToPage(page, [{ x: 300, y: 690 }, { x: 400, y: 690 }]));

    // Four Shift+Right nudges: 20 canvas pixels to the right.
    await dispatchPointerSteps(page, dragSteps(eastHandle, eastEnd), {
      keys: [shiftRight, shiftRight, shiftRight, shiftRight],
    });

    await expect.poll(async () => (await readRenderSnapshot(page)).sessionKind ?? null).toBeNull();
    const saved = await savedItems(page);
    expect(saved.box.x).toBeGreaterThan(115);
    expect(saved.box.x).toBeLessThan(125);
    expect(saved.box.width).toBeGreaterThan(250);
  });

  test('pressing Space, then at once dragging a handle, pans the view and leaves the item', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(
      page,
      createProjectDocument([createRectangleFixture({ id: 'box', x: 100, y: 640, width: 200, height: 100 })]),
    );
    await setCanvasTestHooksEnabled(page, false);
    await page.keyboard.press('ControlOrMeta+a');
    await expect.poll(async () => (await readRenderSnapshot(page)).selectedNodeIds).toEqual(['box']);
    const [originBefore] = await canvasPointsToPage(page, [{ x: 0, y: 0 }]);
    const [eastHandle, eastEnd] = rounded(await canvasPointsToPage(page, [{ x: 300, y: 690 }, { x: 400, y: 690 }]));

    await dispatchPointerSteps(page, dragSteps(eastHandle, eastEnd), { keys: [{ key: ' ', code: 'Space' }] });

    const [originAfter] = await canvasPointsToPage(page, [{ x: 0, y: 0 }]);
    expect(originAfter.x - originBefore.x).toBeCloseTo(eastEnd.x - eastHandle.x, 0);
    expect(originAfter.y - originBefore.y).toBeCloseTo(eastEnd.y - eastHandle.y, 0);
    const saved = await savedItems(page);
    expect(saved.box).toEqual({ x: 100, y: 640, width: 200 });
  });

  test('nudging a polygon, then at once dragging one of its vertices, keeps the nudge', async ({ page }) => {
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([createPolygonFixture({ id: 'poly' })]));
    await setCanvasTestHooksEnabled(page, false);
    await page.keyboard.press('ControlOrMeta+a');
    await expect.poll(async () => (await readRenderSnapshot(page)).selectedNodeIds).toEqual(['poly']);
    // The scene still draws the first vertex where it was before the nudge.
    const [vertex, vertexEnd] = rounded(await canvasPointsToPage(page, [{ x: 200, y: 200 }, { x: 150, y: 150 }]));

    await dispatchPointerSteps(page, dragSteps(vertex, vertexEnd), {
      keys: [shiftRight, shiftRight, shiftRight, shiftRight],
    });

    await expect.poll(async () => (await readRenderSnapshot(page)).sessionKind ?? null).toBeNull();
    const project = (await saveAndReadProject(page)) as { nodes: Array<Record<string, unknown>> };
    const [polygon] = collectLeafNodes(project.nodes);
    const vertices = polygon.vertices as Point[];
    // The vertices that were not dragged keep the nudge: 440 + 20.
    expect(vertices[2].x).toBeGreaterThan(455);
    expect(vertices[2].x).toBeLessThan(465);
  });
});

// Whether a press on a selection handle resizes or rotates, or pans or zooms
// like a press anywhere else, follows the tool as it is when the press comes,
// not as the scene last drew the handles. Space is tested above (CT-13).
test.describe('a press on a selection handle right after a tool change sees that change', () => {
  const box = { id: 'box', x: 100, y: 640, width: 200, height: 100 };

  async function openWithBoxSelected(page: Page) {
    await openFreshEditor(page);
    await uploadProject(page, createProjectDocument([createRectangleFixture(box)]));
    await setCanvasTestHooksEnabled(page, false);
    await page.keyboard.press('ControlOrMeta+a');
    await expect.poll(async () => (await readRenderSnapshot(page)).selectedNodeIds).toEqual(['box']);
    // The east handle, and a point 100 canvas pixels to its right.
    return rounded(await canvasPointsToPage(page, [{ x: 300, y: 690 }, { x: 400, y: 690 }]));
  }

  async function expectBoxUntouched(page: Page) {
    await expect.poll(async () => (await readRenderSnapshot(page)).sessionKind ?? null).toBeNull();
    const saved = await savedItems(page);
    expect(saved.box).toEqual({ x: box.x, y: box.y, width: box.width });
  }

  async function expectPannedBy(page: Page, originBefore: Point, from: Point, to: Point) {
    const [originAfter] = await canvasPointsToPage(page, [{ x: 0, y: 0 }]);
    expect(originAfter.x - originBefore.x).toBeCloseTo(to.x - from.x, 0);
    expect(originAfter.y - originBefore.y).toBeCloseTo(to.y - from.y, 0);
  }

  test('choosing the Hand tool, then at once dragging a handle, pans the view and leaves the item', async ({ page }) => {
    const [eastHandle, eastEnd] = await openWithBoxSelected(page);
    const [originBefore] = await canvasPointsToPage(page, [{ x: 0, y: 0 }]);
    const handButton = await toolButton(page, 'Hand').elementHandle();

    await dispatchPointerSteps(page, dragSteps(eastHandle, eastEnd), { click: handButton ?? undefined });

    await expectPannedBy(page, originBefore, eastHandle, eastEnd);
    await expectBoxUntouched(page);
  });

  test('choosing the Zoom tool, then at once clicking a handle, zooms in and leaves the item', async ({ page }) => {
    const [eastHandle] = await openWithBoxSelected(page);
    const zoomBefore = (await readStageDebug(page)).viewport.zoom;
    const zoomButton = await toolButton(page, 'Zoom').elementHandle();

    await dispatchPointerSteps(
      page,
      [
        { kind: 'down', at: eastHandle, settle: true },
        { kind: 'up', at: eastHandle },
      ],
      { click: zoomButton ?? undefined },
    );

    await expect.poll(async () => (await readStageDebug(page)).viewport.zoom).toBeGreaterThan(zoomBefore);
    await expectBoxUntouched(page);
  });

  test('going from the Hand tool back to Select, then at once dragging a handle, resizes the item', async ({ page }) => {
    const [eastHandle, eastEnd] = await openWithBoxSelected(page);
    await selectTool(page, 'Hand');
    await expect.poll(async () => (await readRenderSnapshot(page)).selectedNodeIds).toEqual(['box']);
    const selectButton = await toolButton(page, 'Select').elementHandle();

    await dispatchPointerSteps(page, dragSteps(eastHandle, eastEnd), { click: selectButton ?? undefined });

    await expect.poll(async () => (await readRenderSnapshot(page)).sessionKind ?? null).toBeNull();
    const saved = await savedItems(page);
    expect(saved.box.x).toBe(box.x);
    expect(saved.box.width).toBeGreaterThan(250);
  });
});
