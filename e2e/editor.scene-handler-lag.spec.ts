import { expect, test, type ElementHandle, type Page } from '@playwright/test';

import {
  canvasPointsToPage,
  collectLeafNodes,
  createProjectDocument,
  createRectangleFixture,
  openFreshEditor,
  openLayersTab,
  readRenderSnapshot,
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

async function dispatchPointerSteps(
  page: Page,
  steps: PointerStep[],
  clickFirst: ElementHandle<HTMLElement | SVGElement> | null = null,
) {
  await page.evaluate(
    async ({ steps: pointerSteps, clickFirst: button }) => {
      const flushMicrotasks = async () => {
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      };
      if (button) {
        (button as HTMLElement).click();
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
    },
    { steps, clickFirst },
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

    await dispatchPointerSteps(page, dragSteps(from, to), rectangleButton);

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
