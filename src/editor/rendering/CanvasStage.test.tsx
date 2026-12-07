// This file intentionally mocks the interaction session; Pixi is real, under the test setup's stub Application (src/test/pixiReactStub.tsx). It covers stage wiring without a renderer.
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React, { createRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The hook's two returns: press, and the stage view (stageView.ts) with no
// gesture under way, which a test changes field by field.
const { mockInteractionSession, idleView } = vi.hoisted(() => {
  const idleView = (): Record<string, unknown> => ({
    session: null,
    cropMode: null,
    cropDrag: null,
    guides: [],
    gestureActive: false,
    renderedItems: [],
    renderedSelectedItems: [],
    renderedGroupBounds: null,
    renderedSelectionFrame: null,
    selectedDocumentItem: null,
    selectedRenderedItem: null,
    drilldownSource: null,
    marqueeInProgress: false,
    panning: false,
    zoomBox: null,
    selectionLocked: false,
    selectionHasGenerator: false,
    hideTransformHandles: false,
    subgroupOutlineFrames: [],
  });
  // The params of the last render: a test calls their run as the machine would.
  return { idleView, mockInteractionSession: { press: vi.fn(), view: idleView(), params: null as unknown } };
});

import { CanvasStage as ActualCanvasStage } from './CanvasStage';
import {
  createDefaultProjectDocument,
  createPolygonItem,
  createRectangleItem,
} from '../document/documentDefaults';
import type { CanvasItem, ProjectDocument } from '../document/documentTypes';
import { resetEditorStore } from '../../test/editorStore';
import { useEditorStore } from '../state/store';
import { getGroupResizeFrame } from './interaction/groupTransforms';
import { getSelectionFrameForRotation } from './interaction/selectionGeometry';
import type { GestureEffect } from './interaction/gestureTypes';
import type { RenderableCanvasItem } from './interaction/renderAdapter';
import { NO_MODIFIERS } from './interaction/modifiers';
import type { useCanvasInteraction } from './interaction/useCanvasInteraction';

vi.mock(import('./interaction/useCanvasInteraction'), () => ({
  useCanvasInteraction: (params: Parameters<typeof useCanvasInteraction>[0]) => {
    mockInteractionSession.params = params;
    return mockInteractionSession as unknown as ReturnType<typeof useCanvasInteraction>;
  },
}));

vi.mock(import('./stage/items/imageStore'), async (importOriginal) => ({
  ...(await importOriginal()),
  useLoadedImage: () => ({ status: 'loading' }),
}));

/** The e2e test harness's state. Its chunk loads lazily, so the first read waits for it. */
async function harnessState() {
  await waitFor(() => expect(window.__BB_TEST__?.state).toBeTypeOf('function'));
  const state = window.__BB_TEST__?.state;
  if (!state) throw new Error('The test harness is not installed.');
  return state();
}

type StoreOverrides = {
  activeTool?: 'select' | 'zoom' | 'text' | 'rectangle' | 'ellipse' | 'line';
  document?: ProjectDocument;
  selectedNodeIds?: string[];
};

function setupStore(overrides: StoreOverrides = {}) {
  const session: Record<string, unknown> = {};
  if (overrides.selectedNodeIds) session.selectedNodeIds = overrides.selectedNodeIds;
  if (overrides.activeTool) session.activeTool = overrides.activeTool;
  resetEditorStore({
    document: overrides.document,
    session: Object.keys(session).length > 0 ? session : undefined,
  });
}

type StageProps = Partial<React.ComponentProps<typeof ActualCanvasStage>> & StoreOverrides;

function stageElement(rest: Partial<React.ComponentProps<typeof ActualCanvasStage>>) {
  return (
    <ActualCanvasStage
      documentId="document"
      stageRef={createRef()}
      {...rest}
    />
  );
}

// Apply store overrides outside of render() / rerender() so the zustand
// setState doesn't fire while React is rendering — which would trigger a
// "Cannot update a component while rendering a different component" warning.
function renderStage(props: StageProps = {}) {
  const { activeTool, document, selectedNodeIds, ...rest } = props;
  setupStore({ activeTool, document, selectedNodeIds });
  return render(stageElement(rest));
}

function rerenderStage(
  rerender: ReturnType<typeof render>['rerender'],
  props: StageProps = {},
) {
  const { activeTool, document, selectedNodeIds, ...rest } = props;
  // Wrap in act() because setupStore triggers a zustand setState that
  // synchronously notifies mounted subscribers (the rendered CanvasStage),
  // and React requires those updates to be wrapped during tests.
  act(() => {
    setupStore({ activeTool, document, selectedNodeIds });
  });
  rerender(stageElement(rest));
}

/** An item as the stage draws it outside any group. */
function drawnAlone(item: CanvasItem): RenderableCanvasItem {
  return { ...item, groupPath: [], selectableNodeId: item.id, visibleOpacity: item.opacity, fadedGroups: [] };
}

describe('CanvasStage viewport controls', () => {
  beforeEach(() => {
    delete window.__BB_TEST__;
    mockInteractionSession.press = vi.fn();
    mockInteractionSession.view = idleView();
    class TestResizeObserver {
      private callback: ResizeObserverCallback;

      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }

      observe(target: Element) {
        this.callback(
          [
            {
              target,
              contentRect: {
                width: 1280,
                height: 720,
                x: 0,
                y: 0,
                top: 0,
                left: 0,
                bottom: 720,
                right: 1280,
                toJSON: () => ({}),
              },
            } as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver,
        );
      }

      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
    }

    vi.stubGlobal('ResizeObserver', TestResizeObserver);
  });

  it('installs the test harness, and takes it away on unmount', async () => {
    const { unmount } = renderStage({ selectedNodeIds: [] });

    const state = await harnessState();
    expect(state).toMatchObject({ ready: false, sessionKind: null, selectedNodeIds: [], mounted: [] });
    expect(state.viewport.zoom).toBeGreaterThan(0);

    unmount();
    expect(window.__BB_TEST__?.state).toBeUndefined();
    expect(window.__BB_TEST__?.point).toBeUndefined();
  });

  // The gesture machine's effects: `run`, one switch onto the
  // store's and the viewport's own actions.
  it("runs each gesture effect as the store's or the viewport's action", async () => {
    const first = createRectangleItem({ id: 'first', x: 0, y: 0, width: 10, height: 10 });
    const second = createRectangleItem({ id: 'second', x: 50, y: 0, width: 10, height: 10 });
    renderStage({ document: { ...createDefaultProjectDocument(), nodes: [first, second] }, selectedNodeIds: [] });
    const run = (effect: GestureEffect) => act(() => (mockInteractionSession.params as Parameters<typeof useCanvasInteraction>[0]).run(effect));
    const editor = () => useEditorStore.getState().editor;
    const nodeX = (id: string) => {
      const node = editor().document.nodes.find((candidate) => candidate.id === id);
      return node && 'x' in node ? node.x : null;
    };

    run({ kind: 'select', nodeId: 'first' });
    expect(editor().session.selectedNodeIds).toEqual(['first']);
    run({ kind: 'toggle-select', nodeId: 'second' });
    expect(editor().session.selectedNodeIds).toEqual(['first', 'second']);
    run({ kind: 'select', nodeId: null });
    expect(editor().session.selectedNodeIds).toEqual([]);
    run({ kind: 'select-exactly', nodeIds: ['first', 'second'] });
    expect(editor().session.selectedNodeIds).toEqual(['first', 'second']);
    run({ kind: 'update-item', itemId: 'first', changes: { x: 20 } });
    expect(nodeX('first')).toBe(20);
    run({ kind: 'update-items', updates: [{ itemId: 'first', changes: { x: 30 } }, { itemId: 'second', changes: { x: 70 } }] });
    expect([nodeX('first'), nodeX('second')]).toEqual([30, 70]);
    run({ kind: 'add-item', item: { ...createPolygonItem({ x: 0, y: 40 }), id: 'polygon' } });
    expect(editor().document.nodes.map((node) => node.id)).toEqual(['first', 'second', 'polygon']);
    run({ kind: 'select', nodeId: 'polygon' });
    run({ kind: 'select-vertex', selection: { itemId: 'polygon', vertexIndex: 1 } });
    expect(editor().session.selectedPolygonVertex).toEqual({ itemId: 'polygon', vertexIndex: 1 });
    run({ kind: 'set-tool', tool: 'rectangle' });
    expect(editor().session.activeTool).toBe('rectangle');

    const viewport = async () => (await harnessState()).viewport;
    run({ kind: 'set-pan', pan: { x: 120, y: 80 } });
    expect(await viewport()).toMatchObject({ panX: 120, panY: 80 });
    const zoomBefore = (await viewport()).zoom;
    run({ kind: 'zoom-step', around: { x: 0, y: 0 }, zoomOut: false });
    expect((await viewport()).zoom).toBeGreaterThan(zoomBefore);
    const zoomAfterStep = (await viewport()).zoom;
    run({ kind: 'zoom-to-box', box: { left: 0, top: 0, width: 10, height: 10 } });
    expect((await viewport()).zoom).toBeGreaterThan(zoomAfterStep);
  });

  // Guides live in the gesture machine's state: the stage
  // shows the view's, which the harness counts.
  it("shows the view's guides", async () => {
    mockInteractionSession.view = { ...idleView(), guides: [{ orientation: 'vertical', position: 500 }] };
    renderStage({ selectedNodeIds: [] });

    expect((await harnessState()).guideCount).toBe(1);
  });

  // The cursor is set in the commit that first draws the pan, before the
  // browser paints it (a layout effect), and reset whenever the view stops
  // panning: every end of a pan, cancel included, does that
  // (useCanvasInteraction.sources.test.tsx, "ends a pan when ...").
  it('shows the grabbing hand in the render that starts a pan, and puts it back when the pan ends or the stage goes', () => {
    const { rerender, unmount } = renderStage();
    expect(window.document.body.style.cursor).toBe('');

    mockInteractionSession.view = { ...idleView(), panning: true };
    rerenderStage(rerender);
    expect(window.document.body.style.cursor).toBe('grabbing');

    mockInteractionSession.view = idleView();
    rerenderStage(rerender);
    expect(window.document.body.style.cursor).toBe('');

    mockInteractionSession.view = { ...idleView(), panning: true };
    rerenderStage(rerender);
    expect(window.document.body.style.cursor).toBe('grabbing');
    unmount();
    expect(window.document.body.style.cursor).toBe('');
  });

  it('holds the undo gate while the view has a gesture that commits on release', () => {
    const { rerender } = renderStage();
    expect(useEditorStore.getState().canvasGestureActive).toBe(false);

    mockInteractionSession.view = { ...idleView(), gestureActive: true };
    rerenderStage(rerender);
    expect(useEditorStore.getState().canvasGestureActive).toBe(true);

    mockInteractionSession.view = idleView();
    rerenderStage(rerender);
    expect(useEditorStore.getState().canvasGestureActive).toBe(false);
  });

  it('renders zoom controls and updates the readout', async () => {
    const user = userEvent.setup();
    renderStage();

    expect(screen.getByRole('button', { name: 'Fit canvas to viewport' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set zoom to 100%' })).toBeInTheDocument();
    expect(screen.getByTestId('viewport-zoom')).toHaveTextContent('Zoom: 31%');

    await user.click(screen.getByRole('button', { name: 'Set zoom to 100%' }));
    expect(screen.getByTestId('viewport-zoom')).toHaveTextContent('Zoom: 100%');

    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByTestId('viewport-zoom')).toHaveTextContent('Zoom: 109%');

    await user.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(screen.getByTestId('viewport-zoom')).toHaveTextContent('Zoom: 100%');

    await user.click(screen.getByRole('button', { name: 'Fit canvas to viewport' }));
    expect(screen.getByTestId('viewport-zoom')).toHaveTextContent('Zoom: 31%');
  });

  it('zooms to a percentage typed into the readout, within the zoom limits', async () => {
    const user = userEvent.setup();
    renderStage();

    await user.click(screen.getByTestId('viewport-zoom'));
    await user.keyboard('150{Enter}');
    expect(screen.getByTestId('viewport-zoom')).toHaveTextContent('Zoom: 150%');

    await user.click(screen.getByTestId('viewport-zoom'));
    await user.keyboard('99999{Enter}');
    expect(screen.getByTestId('viewport-zoom')).toHaveTextContent('Zoom: 1600%');
  });

  it('uses preview group bounds during rotated drag and resize sessions', async () => {
    const document = createDefaultProjectDocument();
    const first = createRectangleItem({ id: 'first', x: 20, y: 30, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 140, y: 60, width: 60, height: 50 });
    const draggedFirst = createRectangleItem({ id: 'first', x: 60, y: 70, width: 80, height: 40 });
    const draggedSecond = createRectangleItem({ id: 'second', x: 180, y: 100, width: 60, height: 50 });
    const resizedFirst = createRectangleItem({ id: 'first', x: 30, y: 20, width: 110, height: 80 });
    const resizedSecond = createRectangleItem({ id: 'second', x: 170, y: 70, width: 90, height: 90 });
    document.nodes = [first, second];

    Object.assign(mockInteractionSession.view, {
      renderedItems: [draggedFirst, draggedSecond].map(drawnAlone),
      renderedSelectedItems: [draggedFirst, draggedSecond],
      renderedGroupBounds: { x: 60, y: 70, width: 180, height: 80 },
      renderedSelectionFrame: { bounds: { x: 20, y: 30, width: 180, height: 80 }, rotation: 30 },
      session: {
        kind: 'group-drag',
        itemIds: ['first', 'second'],
        originalItems: [first, second],
        previewItems: [draggedFirst, draggedSecond],
        bounds: { x: 20, y: 30, width: 180, height: 80 },
        frameRotation: 30,
        pointerStart: { x: 110, y: 70 },
        currentPointer: { x: 150, y: 110 },
        guides: [],
      },
    });

    const { rerender } = renderStage({
      document,
      selectedNodeIds: ['first', 'second'],
    });

    let debugInfo = await harnessState();
    expect(debugInfo.sessionKind).toBe('group-drag');
    const draggedFrame = getSelectionFrameForRotation([draggedFirst, draggedSecond], 30, null);
    expect(debugInfo.groupFrame?.x).toBeCloseTo(draggedFrame!.bounds.x, 10);
    expect(debugInfo.groupFrame?.y).toBeCloseTo(draggedFrame!.bounds.y, 10);
    expect(debugInfo.groupFrame?.width).toBeCloseTo(draggedFrame!.bounds.width, 10);
    expect(debugInfo.groupFrame?.height).toBeCloseTo(draggedFrame!.bounds.height, 10);
    expect(debugInfo.groupFrame?.rotation).toBeCloseTo(30, 10);
    expect(debugInfo.selectedItems).toEqual([
      expect.objectContaining({
        id: 'first',
        x: draggedFirst.x,
        y: draggedFirst.y,
        width: draggedFirst.width,
        height: draggedFirst.height,
        rotation: draggedFirst.rotation,
      }),
      expect.objectContaining({
        id: 'second',
        x: draggedSecond.x,
        y: draggedSecond.y,
        width: draggedSecond.width,
        height: draggedSecond.height,
        rotation: draggedSecond.rotation,
      }),
    ]);

    Object.assign(mockInteractionSession.view, {
      renderedItems: [resizedFirst, resizedSecond].map(drawnAlone),
      renderedSelectedItems: [resizedFirst, resizedSecond],
      renderedGroupBounds: { x: 30, y: 20, width: 230, height: 140 },
      session: {
        kind: 'group-resize',
        itemIds: ['first', 'second'],
        originalItems: [first, second],
        previewItems: [resizedFirst, resizedSecond],
        bounds: { x: 20, y: 30, width: 180, height: 80 },
        frameRotation: 30,
        pointerStart: { x: 200, y: 110 },
        currentPointer: { x: 240, y: 170 },
        handle: 'bottom-right',
        guides: [],
      },
    });

    rerenderStage(rerender, {
      document,
      selectedNodeIds: ['first', 'second'],
    });

    debugInfo = await harnessState();
    expect(debugInfo.sessionKind).toBe('group-resize');
    const resizedFrame = getGroupResizeFrame(
      { x: 20, y: 30, width: 180, height: 80 },
      'bottom-right',
      { x: 240, y: 170 },
      30,
      false,
    );
    expect(debugInfo.groupFrame?.x).toBeCloseTo(resizedFrame!.bounds.x, 10);
    expect(debugInfo.groupFrame?.y).toBeCloseTo(resizedFrame!.bounds.y, 10);
    expect(debugInfo.groupFrame?.width).toBeCloseTo(resizedFrame!.bounds.width, 10);
    expect(debugInfo.groupFrame?.height).toBeCloseTo(resizedFrame!.bounds.height, 10);
    expect(debugInfo.groupFrame?.rotation).toBeCloseTo(30, 10);
    expect(debugInfo.selectedItems).toEqual([
      expect.objectContaining({
        id: 'first',
        x: resizedFirst.x,
        y: resizedFirst.y,
        width: resizedFirst.width,
        height: resizedFirst.height,
        rotation: resizedFirst.rotation,
      }),
      expect.objectContaining({
        id: 'second',
        x: resizedSecond.x,
        y: resizedSecond.y,
        width: resizedSecond.width,
        height: resizedSecond.height,
        rotation: resizedSecond.rotation,
      }),
    ]);
  });

  // TR/RT-6: the frames are worked out apart from the app's code (by
  // projecting each item's corners onto the frame's turned axes), so a frame
  // built wrongly, or missing, fails here. Numbers to 6 places.
  it('derives rotated group debug frames from preview items for drag, resize, and rotate sessions', async () => {
    const document = createDefaultProjectDocument();
    const first = createRectangleItem({ id: 'first', x: 20, y: 30, width: 80, height: 40, rotation: 30 });
    const second = createRectangleItem({ id: 'second', x: 140, y: 60, width: 60, height: 50, rotation: 30 });
    document.nodes = [first, second];
    const bounds = { x: 20, y: 30, width: 180, height: 80 };
    const base = { itemIds: ['first', 'second'], originalItems: [first, second], bounds, frameRotation: 30, guides: [] };
    const dragItems = [
      createRectangleItem({ id: 'first', x: 60, y: 70, width: 80, height: 40, rotation: 30 }),
      createRectangleItem({ id: 'second', x: 180, y: 100, width: 60, height: 50, rotation: 30 }),
    ];
    // A quarter turn about the frame's centre (110, 70): the pointer goes from
    // straight above it to straight right of it, and the frame turns to 120.
    const rotateItems = [
      createRectangleItem({ id: 'first', x: 150, y: -20, width: 80, height: 40, rotation: 120 }),
      createRectangleItem({ id: 'second', x: 120, y: 100, width: 60, height: 50, rotation: 120 }),
    ];
    const cases = [
      {
        session: { ...base, kind: 'group-drag', previewItems: dragItems, pointerStart: { x: 110, y: 70 }, currentPointer: { x: 150, y: 110 } },
        frame: { x: 46.519238, y: 80.310889, width: 178.923048, height: 74.019238, rotation: 30 },
      },
      {
        // The bottom-right handle dragged to (240, 170); the top-left corner stays.
        session: {
          ...base,
          kind: 'group-resize',
          previewItems: dragItems,
          pointerStart: { x: 200, y: 110 },
          currentPointer: { x: 240, y: 170 },
          handle: 'bottom-right',
          lockRatio: false,
        },
        frame: { x: 19.737206, y: 49.378222, width: 252.583302, height: 61.602540, rotation: 30 },
      },
      {
        session: {
          ...base,
          kind: 'group-rotate',
          previewItems: rotateItems,
          pointerStart: { x: 110, y: -50 },
          currentPointer: { x: 230, y: 70 },
          handle: 'rotater',
          modifiers: NO_MODIFIERS,
        },
        frame: { x: 13.217968, y: 18.971143, width: 178.923048, height: 74.019238, rotation: 120 },
      },
    ];

    const { rerender } = renderStage({ document, selectedNodeIds: ['first', 'second'] });

    for (const { session, frame } of cases) {
      Object.assign(mockInteractionSession.view, {
        renderedItems: session.previewItems.map(drawnAlone),
        renderedSelectedItems: session.previewItems,
        renderedGroupBounds: bounds,
        renderedSelectionFrame: { bounds, rotation: 30 },
        session,
      });
      rerenderStage(rerender, { document, selectedNodeIds: ['first', 'second'] });

      const debugInfo = await harnessState();
      expect(debugInfo.sessionKind).toBe(session.kind);
      const shown = debugInfo.groupFrame!;
      for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const) {
        expect(shown[key], `${session.kind} ${key}`).toBeCloseTo(frame[key], 5);
      }
    }
  });
});
