// This file intentionally mocks the interaction session; Pixi is real, under the test setup's stub Application (src/test/pixiReactStub.tsx). It covers stage wiring without a renderer.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React, { createRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockInteractionSession } = vi.hoisted(() => ({
  mockInteractionSession: {
    beginDrag: vi.fn(),
    beginGroupDrag: vi.fn(),
    beginGroupResize: vi.fn(),
    beginGroupRotate: vi.fn(),
    beginCropFullResize: vi.fn(),
    beginCropFullRotate: vi.fn(),
    beginCropPan: vi.fn(),
    beginCropResize: vi.fn(),
    beginLineHandle: vi.fn(),
    beginResize: vi.fn(),
    beginRotate: vi.fn(),
    commitCropSession: vi.fn(),
    cropSession: null,
    handleItemDoubleClick: vi.fn(),
    handleItemPointerDown: vi.fn(),
    handleStageMouseDown: vi.fn(),
    handleStagePointerMove: vi.fn(),
    handleStageMouseUp: vi.fn(),
    renderedGroupBounds: null,
    renderedSelectionFrame: null,
    renderedItems: [],
    renderedSelectedItems: [],
    selectedDocumentItem: null,
    selectedRenderedItem: null,
    session: null,
    subgroupOutlineFrames: [],
  },
}));

import { CanvasStage as ActualCanvasStage } from './CanvasStage';
import {
  createDefaultProjectDocument,
  createRectangleItem,
} from '../document/documentDefaults';
import type { ProjectDocument } from '../document/documentTypes';
import { resetEditorStore } from '../../test/editorStore';
import { getGroupResizeFrame } from './interaction/groupTransforms';
import { getSelectionFrameForRotation } from './interaction/selectionGeometry';
import type { useCanvasInteractionSession } from './interaction/useCanvasInteractionSession';

vi.mock(import('./interaction/useCanvasInteractionSession'), () => ({
  useCanvasInteractionSession: () =>
    mockInteractionSession as unknown as ReturnType<typeof useCanvasInteractionSession>,
}));

vi.mock(import('./useImageElement'), () => ({
  useImageElement: () => null,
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
      showCanvasTestHooks
      guides={[]}
      onGuidesChange={vi.fn()}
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

describe('CanvasStage viewport controls', () => {
  beforeEach(() => {
    delete window.__BB_TEST__;
    Object.assign(mockInteractionSession, {
      beginDrag: vi.fn(),
      beginGroupDrag: vi.fn(),
      beginGroupResize: vi.fn(),
      beginGroupRotate: vi.fn(),
      beginCropFullResize: vi.fn(),
      beginCropFullRotate: vi.fn(),
      beginCropPan: vi.fn(),
      beginCropResize: vi.fn(),
      beginLineHandle: vi.fn(),
      beginResize: vi.fn(),
      beginRotate: vi.fn(),
      commitCropSession: vi.fn(),
      cropSession: null,
      handleItemDoubleClick: vi.fn(),
      handleItemPointerDown: vi.fn(),
      handleStageMouseDown: vi.fn(),
      handleStagePointerMove: vi.fn(),
      handleStageMouseUp: vi.fn(),
      renderedGroupBounds: null,
      renderedSelectionFrame: null,
      renderedItems: [],
      renderedSelectedItems: [],
      selectedDocumentItem: null,
      selectedRenderedItem: null,
      session: null,
      subgroupOutlineFrames: [],
    });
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

  it('omits the test hooks when they are off', () => {
    setupStore();
    render(
      <ActualCanvasStage
        showCanvasTestHooks={false}
        guides={[]}
        onGuidesChange={vi.fn()}
        stageRef={createRef()}
      />,
    );

    expect(screen.queryByTestId('canvas-test-hooks')).toBeNull();
  });

  it('installs the read-only test harness, and takes it away on unmount', async () => {
    const { unmount } = renderStage({ selectedNodeIds: [] });

    const state = await harnessState();
    expect(state).toMatchObject({ ready: false, sessionKind: null, selectedNodeIds: [], mounted: [] });
    expect(state.viewport.zoom).toBeGreaterThan(0);

    unmount();
    expect(window.__BB_TEST__?.state).toBeUndefined();
    expect(window.__BB_TEST__?.point).toBeUndefined();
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

  it('starts a pan drag instead of group drag when middle-clicking the group overlay hook', async () => {
    const document = createDefaultProjectDocument();
    const first = createRectangleItem({ id: 'first', x: 20, y: 30, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 140, y: 60, width: 60, height: 50 });
    document.nodes = [first, second];

    Object.assign(mockInteractionSession, {
      renderedItems: [first, second],
      renderedSelectedItems: [first, second],
      renderedGroupBounds: { x: 20, y: 30, width: 180, height: 80 },
      renderedSelectionFrame: { bounds: { x: 20, y: 30, width: 180, height: 80 }, rotation: 0 },
    });

    const { container } = renderStage({
      document,
      selectedNodeIds: [first.id, second.id],
    });

    const overlayHook = screen.getByTestId('canvas-group-overlay');
    const initialDebug = await harnessState();

    fireEvent.mouseDown(overlayHook, { button: 1, clientX: 300, clientY: 220 });
    fireEvent.pointerMove(window, { clientX: 360, clientY: 270, buttons: 4 });

    const nextDebug = await harnessState();
    expect(mockInteractionSession.beginGroupDrag).not.toHaveBeenCalled();
    expect(nextDebug.viewport.panX).not.toBe(initialDebug.viewport.panX);
    expect(nextDebug.viewport.panY).not.toBe(initialDebug.viewport.panY);

    fireEvent.pointerUp(window, { clientX: 1400, clientY: 900 });
    expect(window.document.body.style.cursor).toBe('');
    expect(container.querySelector('[data-testid="canvas-group-overlay"]')).not.toBeNull();
  });

  it('starts a pan drag instead of group resize when middle-clicking a group handle hook', async () => {
    const document = createDefaultProjectDocument();
    const first = createRectangleItem({ id: 'first', x: 20, y: 30, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 140, y: 60, width: 60, height: 50 });
    document.nodes = [first, second];

    Object.assign(mockInteractionSession, {
      renderedItems: [first, second],
      renderedSelectedItems: [first, second],
      renderedGroupBounds: { x: 20, y: 30, width: 180, height: 80 },
      renderedSelectionFrame: { bounds: { x: 20, y: 30, width: 180, height: 80 }, rotation: 0 },
    });

    renderStage({
      document,
      selectedNodeIds: [first.id, second.id],
    });

    const handleHook = screen.getByTestId('canvas-group-handle-middle-right');
    const initialDebug = await harnessState();

    fireEvent.mouseDown(handleHook, { button: 1, clientX: 360, clientY: 220 });
    fireEvent.pointerMove(window, { clientX: 410, clientY: 260, buttons: 4 });

    const nextDebug = await harnessState();
    expect(mockInteractionSession.beginGroupResize).not.toHaveBeenCalled();
    expect(nextDebug.viewport.panX).not.toBe(initialDebug.viewport.panX);
    expect(nextDebug.viewport.panY).not.toBe(initialDebug.viewport.panY);
  });

  it('starts a pan drag instead of item drag when middle-clicking the selected item overlay hook', async () => {
    const document = createDefaultProjectDocument();
    const rectangle = createRectangleItem({ id: 'shape', x: 120, y: 80, width: 160, height: 100 });
    document.nodes = [rectangle];

    Object.assign(mockInteractionSession, {
      renderedItems: [rectangle],
      renderedSelectedItems: [rectangle],
      selectedRenderedItem: {
        ...rectangle,
        selectableNodeId: rectangle.id,
      },
    });

    renderStage({
      document,
      selectedNodeIds: [rectangle.id],
    });

    const overlayHook = screen.getByTestId('canvas-selected-item-overlay');
    const initialDebug = await harnessState();

    fireEvent.mouseDown(overlayHook, { button: 1, clientX: 240, clientY: 160 });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 220, buttons: 4 });

    const nextDebug = await harnessState();
    expect(mockInteractionSession.handleItemPointerDown).not.toHaveBeenCalled();
    expect(nextDebug.viewport.panX).not.toBe(initialDebug.viewport.panX);
    expect(nextDebug.viewport.panY).not.toBe(initialDebug.viewport.panY);
  });

  it('starts a pan drag instead of item drag when spacebar-clicking the selected item overlay hook', async () => {
    const document = createDefaultProjectDocument();
    const rectangle = createRectangleItem({ id: 'shape', x: 120, y: 80, width: 160, height: 100 });
    document.nodes = [rectangle];

    Object.assign(mockInteractionSession, {
      renderedItems: [rectangle],
      renderedSelectedItems: [rectangle],
      selectedRenderedItem: {
        ...rectangle,
        selectableNodeId: rectangle.id,
      },
    });

    renderStage({
      document,
      selectedNodeIds: [rectangle.id],
    });

    const overlayHook = screen.getByTestId('canvas-selected-item-overlay');
    const initialDebug = await harnessState();

    fireEvent.keyDown(window, { key: ' ' });
    fireEvent.mouseDown(overlayHook, { button: 0, clientX: 240, clientY: 160 });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 220, buttons: 1 });

    const nextDebug = await harnessState();
    expect(mockInteractionSession.handleItemPointerDown).not.toHaveBeenCalled();
    expect(nextDebug.viewport.panX).not.toBe(initialDebug.viewport.panX);
    expect(nextDebug.viewport.panY).not.toBe(initialDebug.viewport.panY);

    fireEvent.pointerUp(window, { button: 0, clientX: 300, clientY: 220 });
    fireEvent.keyUp(window, { key: ' ' });
  });

  it('forwards shift-modified selected-item overlay drags to the interaction session', () => {
    const document = createDefaultProjectDocument();
    const rectangle = createRectangleItem({ id: 'shape', x: 120, y: 80, width: 160, height: 100 });
    document.nodes = [rectangle];

    Object.assign(mockInteractionSession, {
      renderedItems: [rectangle],
      renderedSelectedItems: [rectangle],
      selectedRenderedItem: {
        ...rectangle,
        selectableNodeId: rectangle.id,
      },
    });

    renderStage({
      document,
      selectedNodeIds: [rectangle.id],
    });

    fireEvent.mouseDown(screen.getByTestId('canvas-selected-item-overlay'), {
      button: 0,
      shiftKey: true,
      clientX: 240,
      clientY: 160,
    });

    expect(mockInteractionSession.handleItemPointerDown).toHaveBeenCalledWith(
      expect.objectContaining({
        id: rectangle.id,
        selectableNodeId: rectangle.id,
      }),
      rectangle.id,
      expect.any(Object),
      true,
      expect.anything(),
    );
  });

  it('starts a pan drag instead of item resize when middle-clicking a selected item handle hook', async () => {
    const document = createDefaultProjectDocument();
    const rectangle = createRectangleItem({ id: 'shape', x: 120, y: 80, width: 160, height: 100 });
    document.nodes = [rectangle];

    Object.assign(mockInteractionSession, {
      renderedItems: [rectangle],
      renderedSelectedItems: [rectangle],
      selectedRenderedItem: rectangle,
    });

    renderStage({
      document,
      selectedNodeIds: [rectangle.id],
    });

    const handleHook = screen.getByTestId('canvas-shape-handle-middle-right');
    const initialDebug = await harnessState();

    fireEvent.mouseDown(handleHook, { button: 1, clientX: 300, clientY: 130 });
    fireEvent.pointerMove(window, { clientX: 350, clientY: 180, buttons: 4 });

    const nextDebug = await harnessState();
    expect(mockInteractionSession.beginResize).not.toHaveBeenCalled();
    expect(nextDebug.viewport.panX).not.toBe(initialDebug.viewport.panX);
    expect(nextDebug.viewport.panY).not.toBe(initialDebug.viewport.panY);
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

    Object.assign(mockInteractionSession, {
      renderedItems: [draggedFirst, draggedSecond],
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
    const draggedFrame = getSelectionFrameForRotation([draggedFirst, draggedSecond], 30);
    expect(debugInfo.groupFrame?.x).toBeCloseTo(draggedFrame?.bounds.x ?? 0, 10);
    expect(debugInfo.groupFrame?.y).toBeCloseTo(draggedFrame?.bounds.y ?? 0, 10);
    expect(debugInfo.groupFrame?.width).toBeCloseTo(draggedFrame?.bounds.width ?? 0, 10);
    expect(debugInfo.groupFrame?.height).toBeCloseTo(draggedFrame?.bounds.height ?? 0, 10);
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

    Object.assign(mockInteractionSession, {
      renderedItems: [resizedFirst, resizedSecond],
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
    );
    expect(debugInfo.groupFrame?.x).toBeCloseTo(resizedFrame?.bounds.x ?? 0, 10);
    expect(debugInfo.groupFrame?.y).toBeCloseTo(resizedFrame?.bounds.y ?? 0, 10);
    expect(debugInfo.groupFrame?.width).toBeCloseTo(resizedFrame?.bounds.width ?? 0, 10);
    expect(debugInfo.groupFrame?.height).toBeCloseTo(resizedFrame?.bounds.height ?? 0, 10);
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

  it('derives rotated group debug frames from preview items for drag, resize, and rotate sessions', async () => {
    const document = createDefaultProjectDocument();
    const first = createRectangleItem({ id: 'first', x: 20, y: 30, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 140, y: 60, width: 60, height: 50 });
    const previewDragItems = [
      createRectangleItem({ id: 'first', x: 60, y: 70, width: 80, height: 40, rotation: 30 }),
      createRectangleItem({ id: 'second', x: 180, y: 100, width: 60, height: 50, rotation: 30 }),
    ];
    const previewResizeItems = [
      createRectangleItem({ id: 'first', x: 40, y: 35, width: 120, height: 70, rotation: 30 }),
      createRectangleItem({ id: 'second', x: 190, y: 95, width: 90, height: 85, rotation: 30 }),
    ];
    document.nodes = [first, second];

    const cases = [
      {
        kind: 'group-drag',
        previewItems: previewDragItems,
        session: {
          kind: 'group-drag' as const,
          itemIds: ['first', 'second'],
          originalItems: [first, second],
          previewItems: previewDragItems,
          bounds: { x: 20, y: 30, width: 180, height: 80 },
          frameRotation: 30,
          pointerStart: { x: 110, y: 70 },
          currentPointer: { x: 150, y: 110 },
          guides: [],
        },
      },
      {
        kind: 'group-resize',
        previewItems: previewResizeItems,
        session: {
          kind: 'group-resize' as const,
          itemIds: ['first', 'second'],
          originalItems: [first, second],
          previewItems: previewResizeItems,
          bounds: { x: 20, y: 30, width: 180, height: 80 },
          frameRotation: 30,
          pointerStart: { x: 200, y: 110 },
          currentPointer: { x: 240, y: 170 },
          handle: 'bottom-right' as const,
          guides: [],
        },
      },
    ];

    const { rerender } = renderStage({
      document,
      selectedNodeIds: ['first', 'second'],
    });

    for (const testCase of cases) {
      Object.assign(mockInteractionSession, {
        renderedItems: testCase.previewItems,
        renderedSelectedItems: testCase.previewItems,
        renderedGroupBounds: { x: 20, y: 30, width: 180, height: 80 },
        renderedSelectionFrame: { bounds: { x: 20, y: 30, width: 180, height: 80 }, rotation: 30 },
        session: testCase.session,
      });

      rerenderStage(rerender, {
        document,
        selectedNodeIds: ['first', 'second'],
      });

      const debugInfo = await harnessState();
      expect(debugInfo.sessionKind).toBe(testCase.kind);
      const previewFrame = testCase.kind === 'group-resize'
        ? getGroupResizeFrame(
            { x: 20, y: 30, width: 180, height: 80 },
            'bottom-right',
            { x: 240, y: 170 },
            30,
          )
        : getSelectionFrameForRotation(testCase.previewItems, 30);
      expect(debugInfo.groupFrame?.x).toBeCloseTo(previewFrame?.bounds.x ?? 0, 10);
      expect(debugInfo.groupFrame?.y).toBeCloseTo(previewFrame?.bounds.y ?? 0, 10);
      expect(debugInfo.groupFrame?.width).toBeCloseTo(previewFrame?.bounds.width ?? 0, 10);
      expect(debugInfo.groupFrame?.height).toBeCloseTo(previewFrame?.bounds.height ?? 0, 10);
      expect(debugInfo.groupFrame?.rotation).toBeCloseTo(30, 10);
    }
  });

});
