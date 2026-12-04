import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { CanvasPointerEvent, CanvasRendererHandle } from './renderer/canvasRendererTypes';
import { useCanvasInteractionSession } from './useCanvasInteractionSession';
import { getShapeHandlePoints } from './interactionGeometry';
import { getSelectionFrameForRotation } from './selectionGeometry';
import {
  createGroupNode,
  createDefaultProjectDocument,
  createGeneratorItem,
  createImageItem,
  createLineItem,
  createPolygonItem,
  createRectangleItem,
} from '../document/documentDefaults';
import type {
  CanvasItem,
  CanvasNode,
  CanvasTool,
  ProjectDocument,
} from '../document/documentTypes';

function rotatePoint(
  point: { x: number; y: number },
  origin: { x: number; y: number },
  rotation: number
) {
  const radians = (rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    x: origin.x + (point.x - origin.x) * cos - (point.y - origin.y) * sin,
    y: origin.y + (point.x - origin.x) * sin + (point.y - origin.y) * cos,
  };
}

function mapPointBetweenFrames(
  point: { x: number; y: number },
  fromFrame: { bounds: { x: number; y: number; width: number; height: number }; rotation: number },
  toFrame: { bounds: { x: number; y: number; width: number; height: number }; rotation: number }
) {
  const fromCenter = {
    x: fromFrame.bounds.x + fromFrame.bounds.width / 2,
    y: fromFrame.bounds.y + fromFrame.bounds.height / 2,
  };
  const toCenter = {
    x: toFrame.bounds.x + toFrame.bounds.width / 2,
    y: toFrame.bounds.y + toFrame.bounds.height / 2,
  };
  const local = rotatePoint(point, fromCenter, -fromFrame.rotation);
  const normalized = {
    x: (local.x - fromFrame.bounds.x) / Math.max(fromFrame.bounds.width, 1),
    y: (local.y - fromFrame.bounds.y) / Math.max(fromFrame.bounds.height, 1),
  };
  return rotatePoint(
    {
      x: toFrame.bounds.x + normalized.x * toFrame.bounds.width,
      y: toFrame.bounds.y + normalized.y * toFrame.bounds.height,
    },
    toCenter,
    toFrame.rotation
  );
}

function makeStageRef() {
  let bounds = {
    left: 0,
    top: 0,
    right: 100,
    bottom: 100,
    width: 100,
    height: 100,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } satisfies DOMRect;
  const handle: CanvasRendererHandle = {
    getContainerElement() {
      return {
        getBoundingClientRect: () => bounds,
      } as unknown as HTMLElement;
    },
    getPointerPosition(event?: MouseEvent) {
      if (!event) return null;
      return { x: event.clientX, y: event.clientY };
    },
    async exportToDataURL() {
      return '';
    },
  };

  return {
    ref: {
      current: handle,
    } as React.RefObject<CanvasRendererHandle | null>,
    setBounds(nextBounds: Partial<DOMRect>) {
      bounds = {
        ...bounds,
        ...nextBounds,
      };
    },
  };
}

function makeStageEvent(
  pointer: { x: number; y: number } | null,
  name = 'canvas-background',
  evtOverrides: Partial<MouseEvent> = {},
): CanvasPointerEvent {
  const isCanvasSurface =
    name === 'canvas-background' ||
    name === 'canvas-surface' ||
    name === 'canvas-backdrop';
  const nativeEvent = {
    button: 0,
    buttons: 1,
    clientX: pointer?.x ?? 0,
    clientY: pointer?.y ?? 0,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    timeStamp: 0,
    detail: 1,
    ...evtOverrides,
  } as MouseEvent;
  return {
    viewportPointer: pointer,
    nativeEvent,
    stopPropagation() {},
    isCanvasSurface,
  };
}

function createDocument(nodes: CanvasNode[] = []) {
  return {
    ...createDefaultProjectDocument(),
    nodes,
  } satisfies ProjectDocument;
}

function createHookParamsBase() {
  const stageRef = makeStageRef();

  return {
    activeTool: 'select' as CanvasTool,
    document: createDefaultProjectDocument(),
    selectedNodeIds: [] as string[],
    onGuidesChange: vi.fn(),
    onSelectNode: vi.fn(),
    onSelectNodes: vi.fn(),
    onToggleSelectNode: undefined as undefined | ReturnType<typeof vi.fn>,
    onUpdateItem: vi.fn(),
    onUpdateItems: undefined as undefined | ReturnType<typeof vi.fn>,
    onAddItem: vi.fn(),
    onSetActiveTool: vi.fn(),
    stageRef: stageRef.ref,
    viewport: undefined as undefined | { zoom: number; panX: number; panY: number },
  };
}

function createHookParams(overrides?: Partial<ReturnType<typeof createHookParamsBase>>) {
  return {
    ...createHookParamsBase(),
    ...overrides,
  };
}

describe('useCanvasInteractionSession', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('starts a create session from a blank-canvas mouse down', () => {
    const params = createHookParams({
      activeTool: 'rectangle',
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleStageMouseDown(makeStageEvent({ x: 120, y: 160 }));
    });

    expect(result.current.session?.kind).toBe('create');
    expect(result.current.session && 'previewItem' in result.current.session ? result.current.session.previewItem : null).toBeNull();
  });


  it('starts a create session from checkerboard surface clicks', () => {
    const params = createHookParams({
      activeTool: 'rectangle',
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleStageMouseDown(makeStageEvent({ x: 120, y: 160 }, 'canvas-surface'));
    });

    expect(result.current.session?.kind).toBe('create');
  });

  it('commits a created item and returns to arrow mode on mouse up', () => {
    const params = createHookParams({
      activeTool: 'rectangle',
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleStageMouseDown(makeStageEvent({ x: 120, y: 160 }));
    });
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: 360, y: 280 }));
    });

    expect(params.onAddItem).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'rectangle',
        x: 120,
        y: 160,
        width: 240,
        height: 120,
      })
    );
    expect(params.onSetActiveTool).toHaveBeenCalledWith('select');
    expect(result.current.session).toBeNull();
  });

  it('clears selection when the select tool clicks blank canvas', () => {
    const item = createRectangleItem();
    const params = createHookParams({
      document: createDocument([item]),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleStageMouseDown(makeStageEvent({ x: 10, y: 10 }));
    });

    expect(params.onSelectNode).toHaveBeenCalledWith(undefined);
    expect(params.onGuidesChange).toHaveBeenCalledWith([]);
    expect(result.current.session).toBeNull();
  });

  it('commits drag geometry from the final pointer position', () => {
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 240,
      height: 120,
    });
    const params = createHookParams({
      document: createDocument([item]),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.beginDrag(item, { x: 300, y: 180 });
    });
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: 420, y: 210 }, 'shape'));
    });

    expect(params.onUpdateItem).toHaveBeenCalledWith(
      item.id,
      expect.objectContaining({
        x: 320,
        y: 150,
      })
    );
  });

  it('commits an active drag on window mouseup even when the release stays inside the stage', () => {
    const stageRef = makeStageRef();
    stageRef.setBounds({ right: 1000, bottom: 1000, width: 1000, height: 1000 });
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 240,
      height: 120,
    });
    const params = createHookParams({
      document: createDocument([item]),
      stageRef: stageRef.ref,
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.beginDrag(item, { x: 300, y: 180 });
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mouseup', {
          clientX: 420,
          clientY: 210,
        }),
      );
    });

    expect(params.onUpdateItem).toHaveBeenCalledWith(
      item.id,
      expect.objectContaining({
        x: 320,
        y: 150,
      }),
    );
    expect(result.current.session).toBeNull();
  });

  it('adds its window listeners once for a gesture, not again on each render of it', () => {
    const item = createRectangleItem({ x: 200, y: 120, width: 240, height: 120 });
    const params = createHookParams({ document: createDocument([item]) });
    const { result, rerender } = renderHook(() => useCanvasInteractionSession(params));
    const addListener = vi.spyOn(window, 'addEventListener');

    act(() => {
      result.current.beginDrag(item, { x: 300, y: 180 });
    });
    rerender();
    rerender();

    const added = (type: string) => addListener.mock.calls.filter(([added]) => added === type).length;
    expect(added('mousemove')).toBe(1);
    expect(added('pointerup')).toBe(1);
  });

  it('commits resize geometry using the solver output', () => {
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 240,
      height: 120,
    });
    const params = createHookParams({
      document: createDocument([item]),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));
    const handlePoint = getShapeHandlePoints(item)['top-center'];

    act(() => {
      result.current.beginResize(item, 'top-center', handlePoint);
    });
    act(() => {
      result.current.handleStageMouseUp(
        makeStageEvent({ x: handlePoint.x, y: item.y + 60 }, 'shape')
      );
    });

    expect(params.onUpdateItem).toHaveBeenCalledWith(
      item.id,
      expect.objectContaining({
        y: 180,
        height: 60,
      })
    );
  });

  it('commits rotate geometry using the resolved preview box', () => {
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 240,
      height: 120,
    });
    const params = createHookParams({
      document: createDocument([item]),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));
    const center = { x: item.x + item.width / 2, y: item.y + item.height / 2 };

    act(() => {
      result.current.beginRotate(item, { x: center.x, y: center.y - 100 });
    });
    act(() => {
      result.current.handleStageMouseUp(
        makeStageEvent({ x: center.x + 100, y: center.y }, 'shape')
      );
    });

    const changes = params.onUpdateItem.mock.calls.at(-1)?.[1] as {
      rotation: number;
    };
    expect(changes.rotation).toBeCloseTo(90, 0);
  });

  // The handles hand in the item as the Pixi scene last drew it, which can be
  // a render behind the document (a nudge, an undo).
  it('starts no handle gesture on an item that is no longer in the document', () => {
    const kept = createRectangleItem({ x: 200, y: 120, width: 240, height: 120 });
    const gone = createRectangleItem({ x: 500, y: 120, width: 240, height: 120 });
    const gonePolygon = createPolygonItem();
    const params = createHookParams({
      document: createDocument([kept]),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));
    const handlePoint = getShapeHandlePoints(gone)['top-center'];

    act(() => {
      result.current.beginResize(gone, 'top-center', handlePoint);
    });
    expect(result.current.session).toBeNull();
    act(() => {
      result.current.beginRotate(gone, { x: handlePoint.x, y: handlePoint.y - 100 });
    });
    expect(result.current.session).toBeNull();
    act(() => {
      result.current.beginPolygonVertexHandle(gonePolygon, 0, gonePolygon.vertices[0]);
    });
    expect(result.current.session).toBeNull();
    act(() => {
      result.current.beginPolygonEdgeInsert(gonePolygon, 0, gonePolygon.vertices[0]);
    });
    expect(result.current.session).toBeNull();
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: handlePoint.x, y: handlePoint.y + 60 }, 'shape'));
    });

    expect(params.onUpdateItem).not.toHaveBeenCalled();
  });

  it('starts a resize from the item as the document has it, not as the handle handed it in', () => {
    const item = createRectangleItem({ x: 200, y: 120, width: 240, height: 120 });
    // As the scene last drew it: 20 pixels higher, before a nudge down.
    const drawn = { ...item, y: 100 };
    const params = createHookParams({
      document: createDocument([item]),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));
    const pressedAt = getShapeHandlePoints(drawn)['top-center'];

    act(() => {
      result.current.beginResize(drawn, 'top-center', pressedAt);
    });
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: pressedAt.x, y: pressedAt.y + 40 }, 'shape'));
    });

    // The top edge follows the pointer by 40 from where the document has it
    // (120), and the bottom edge stays at the document's 240.
    expect(params.onUpdateItem).toHaveBeenCalledWith(
      item.id,
      expect.objectContaining({
        y: 160,
        height: 80,
      }),
    );
  });

  it('preserves the rotated group selection frame after commit', () => {
    const first = createRectangleItem({ x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ x: 220, y: 100, width: 80, height: 40 });
    const params = createHookParams({
      document: createDocument([first, second]),
      selectedNodeIds: [first.id, second.id],
      onUpdateItems: vi.fn(),
    });
    const { result, rerender } = renderHook((hookParams) => useCanvasInteractionSession(hookParams), { initialProps: params });
    const bounds = result.current.renderedGroupBounds!;
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };

    act(() => {
      result.current.beginGroupRotate({ x: center.x, y: center.y - 100 });
    });
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: center.x + 100, y: center.y }, 'shape'));
    });

    const updates = params.onUpdateItems!.mock.calls.at(-1)?.[0] as Array<{ itemId: string; changes: Partial<CanvasItem> }>;
    const rotatedItems = [first, second].map((item) => ({
      ...item,
      ...(updates.find((entry) => entry.itemId === item.id)?.changes ?? {}),
    } as CanvasItem));

    rerender({ ...params, document: createDocument(rotatedItems) });

    expect(result.current.renderedSelectionFrame?.rotation).toBeCloseTo(90, 0);
  });

  it('turns the selection frame back upright when the group rotation is undone, and forward on redo', () => {
    const first = createRectangleItem({ x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ x: 220, y: 100, width: 80, height: 40 });
    const params = createHookParams({
      document: createDocument([first, second]),
      selectedNodeIds: [first.id, second.id],
      onUpdateItems: vi.fn(),
    });
    const { result, rerender } = renderHook((hookParams) => useCanvasInteractionSession(hookParams), { initialProps: params });
    const bounds = result.current.renderedGroupBounds!;
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };

    act(() => {
      result.current.beginGroupRotate({ x: center.x, y: center.y - 100 });
    });
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: center.x + 100, y: center.y }, 'shape'));
    });

    const updates = params.onUpdateItems!.mock.calls.at(-1)?.[0] as Array<{ itemId: string; changes: Partial<CanvasItem> }>;
    const rotatedItems = [first, second].map((item) => ({
      ...item,
      ...(updates.find((entry) => entry.itemId === item.id)?.changes ?? {}),
    } as CanvasItem));
    const rotatedDocument = createDocument(rotatedItems);
    const uprightDocument = createDocument([first, second]);

    rerender({ ...params, document: rotatedDocument });
    expect(result.current.renderedSelectionFrame?.rotation).toBeCloseTo(90, 6);

    // Undo: the same items are selected and are upright again.
    rerender({ ...params, document: uprightDocument });
    expect(result.current.renderedSelectionFrame?.rotation).toBe(0);
    expect(result.current.renderedSelectionFrame?.bounds).toEqual(bounds);

    // A resize now goes through the upright frame.
    act(() => {
      result.current.beginGroupResize('middle-right', { x: 300, y: 120 });
    });
    const session = result.current.session;
    expect(session?.kind).toBe('group-resize');
    if (session?.kind === 'group-resize') {
      expect(session.frameRotation).toBe(0);
    }
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: 300, y: 120 }, 'shape'));
    });

    // Redo: the frame turns with the items again.
    rerender({ ...params, document: rotatedDocument });
    expect(result.current.renderedSelectionFrame?.rotation).toBeCloseTo(90, 6);
  });

  it('starts a second group rotation from the committed rotated frame', () => {
    const first = createRectangleItem({ x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ x: 220, y: 100, width: 80, height: 40 });
    const params = createHookParams({
      document: createDocument([first, second]),
      selectedNodeIds: [first.id, second.id],
      onUpdateItems: vi.fn(),
    });
    const { result, rerender } = renderHook((hookParams) => useCanvasInteractionSession(hookParams), { initialProps: params });
    const bounds = result.current.renderedGroupBounds!;
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };

    act(() => {
      result.current.beginGroupRotate({ x: center.x, y: center.y - 100 });
    });
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: center.x + 100, y: center.y }, 'shape'));
    });

    const firstUpdates = params.onUpdateItems!.mock.calls.at(-1)?.[0] as Array<{ itemId: string; changes: Partial<CanvasItem> }>;
    const rotatedItems = [first, second].map((item) => ({
      ...item,
      ...(firstUpdates.find((entry) => entry.itemId === item.id)?.changes ?? {}),
    } as CanvasItem));

    rerender({ ...params, document: createDocument(rotatedItems) });

    act(() => {
      result.current.beginGroupRotate({ x: center.x + 100, y: center.y });
    });

    const session = result.current.session;
    expect(session?.kind).toBe('group-rotate');
    if (session?.kind === 'group-rotate') {
      expect(session.frameRotation).toBeCloseTo(90, 0);
      expect(session.bounds).toEqual(bounds);
    }
  });

  it('gives a different multi-selection an upright frame after a rotated one', () => {
    const first = createRectangleItem({ x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ x: 220, y: 100, width: 80, height: 40 });
    const third = createRectangleItem({ x: 100, y: 400, width: 200, height: 50 });
    const fourth = createRectangleItem({ x: 100, y: 500, width: 200, height: 50 });
    const params = createHookParams({
      document: createDocument([first, second, third, fourth]),
      selectedNodeIds: [first.id, second.id],
      onUpdateItems: vi.fn(),
    });
    // Every render's frame, so a frame that is wrong for one render only
    // (until an effect corrects it) is caught as well.
    const renderedFrames: Array<{ selection: string[]; rotation: number | null }> = [];
    const { result, rerender } = renderHook(
      (hookParams) => {
        const hook = useCanvasInteractionSession(hookParams);
        renderedFrames.push({
          selection: hookParams.selectedNodeIds,
          rotation: hook.renderedSelectionFrame?.rotation ?? null,
        });
        return hook;
      },
      { initialProps: params },
    );
    const bounds = result.current.renderedGroupBounds!;
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };

    act(() => {
      result.current.beginGroupRotate({ x: center.x, y: center.y - 100 });
    });
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: center.x + 100, y: center.y }, 'shape'));
    });

    const updates = params.onUpdateItems!.mock.calls.at(-1)?.[0] as Array<{ itemId: string; changes: Partial<CanvasItem> }>;
    const rotatedItems = [first, second].map((item) => ({
      ...item,
      ...(updates.find((entry) => entry.itemId === item.id)?.changes ?? {}),
    } as CanvasItem));
    const rotatedDocument = createDocument([...rotatedItems, third, fourth]);

    rerender({ ...params, document: rotatedDocument });
    expect(result.current.renderedSelectionFrame?.rotation).toBeCloseTo(90, 0);

    const otherSelection = [third.id, fourth.id];
    rerender({ ...params, document: rotatedDocument, selectedNodeIds: otherSelection });

    expect(result.current.renderedSelectionFrame).toEqual({
      bounds: { x: 100, y: 400, width: 200, height: 150 },
      rotation: 0,
    });
    expect(
      renderedFrames.filter((entry) => entry.selection === otherSelection).map((entry) => entry.rotation),
    ).not.toContain(90);
    expect(
      renderedFrames
        .filter((entry) => entry.selection === otherSelection)
        .every((entry) => entry.rotation === 0),
    ).toBe(true);

    // A resize of the new selection goes through that upright frame.
    act(() => {
      result.current.beginGroupResize('middle-right', { x: 300, y: 475 });
    });
    const session = result.current.session;
    expect(session?.kind).toBe('group-resize');
    if (session?.kind === 'group-resize') {
      expect(session.frameRotation).toBe(0);
    }
  });

  it('keeps the rotated frame when the same items are selected again in another order', () => {
    const first = createRectangleItem({ x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ x: 220, y: 100, width: 80, height: 40 });
    const params = createHookParams({
      document: createDocument([first, second]),
      selectedNodeIds: [first.id, second.id],
      onUpdateItems: vi.fn(),
    });
    const { result, rerender } = renderHook((hookParams) => useCanvasInteractionSession(hookParams), { initialProps: params });
    const bounds = result.current.renderedGroupBounds!;
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };

    act(() => {
      result.current.beginGroupRotate({ x: center.x, y: center.y - 100 });
    });
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: center.x + 100, y: center.y }, 'shape'));
    });

    const updates = params.onUpdateItems!.mock.calls.at(-1)?.[0] as Array<{ itemId: string; changes: Partial<CanvasItem> }>;
    const rotatedItems = [first, second].map((item) => ({
      ...item,
      ...(updates.find((entry) => entry.itemId === item.id)?.changes ?? {}),
    } as CanvasItem));

    rerender({
      ...params,
      document: createDocument(rotatedItems),
      selectedNodeIds: [second.id, first.id],
    });

    expect(result.current.renderedSelectionFrame?.rotation).toBeCloseTo(90, 0);
  });

  it('resizes a rotated group using the rotated frame axes', () => {
    const first = createRectangleItem({ x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ x: 220, y: 100, width: 80, height: 40 });
    const params = createHookParams({
      document: createDocument([first, second]),
      selectedNodeIds: [first.id, second.id],
      onUpdateItems: vi.fn(),
    });
    const { result, rerender } = renderHook((hookParams) => useCanvasInteractionSession(hookParams), {
      initialProps: params,
    });
    const bounds = result.current.renderedGroupBounds!;
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };

    act(() => {
      result.current.beginGroupRotate({ x: center.x, y: center.y - 100 });
    });
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: center.x + 100, y: center.y }, 'shape'));
    });

    const rotationUpdates = params.onUpdateItems!.mock.calls.at(-1)?.[0] as Array<{
      itemId: string;
      changes: Partial<CanvasItem>;
    }>;
    const rotatedItems = [first, second].map((item) => ({
      ...item,
      ...(rotationUpdates.find((entry) => entry.itemId === item.id)?.changes ?? {}),
    } as CanvasItem));

    rerender({ ...params, document: createDocument(rotatedItems) });
    const rotatedFrame = result.current.renderedSelectionFrame;
    if (!rotatedFrame) {
      throw new Error('Expected a committed rotated selection frame.');
    }

    act(() => {
      result.current.beginGroupResize('middle-right', {
        x: center.x,
        y: center.y + bounds.width / 2,
      });
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: center.x,
          clientY: center.y + bounds.width / 2 + 80,
        })
      );
    });

    const session = result.current.session;
    expect(session?.kind).toBe('group-resize');
    if (session?.kind !== 'group-resize') {
      throw new Error('Expected a group-resize session.');
    }

    const resizedFrame = getSelectionFrameForRotation(
      session.previewItems,
      rotatedFrame.rotation,
      {
        x: rotatedFrame.bounds.x + rotatedFrame.bounds.width / 2,
        y: rotatedFrame.bounds.y + rotatedFrame.bounds.height / 2,
      }
    );
    if (!resizedFrame) {
      throw new Error('Expected a resized selection frame.');
    }
    session.previewItems.forEach((item, index) => {
      const expected = mapPointBetweenFrames(
        { x: rotatedItems[index].x, y: rotatedItems[index].y },
        rotatedFrame,
        resizedFrame
      );
      expect(item.x).toBeCloseTo(expected.x, 5);
      expect(item.y).toBeCloseTo(expected.y, 5);
    });
  });

  it('keeps rotated group preview frames aligned across all resize handles', () => {
    const handles = [
      'top-left',
      'top-center',
      'top-right',
      'middle-left',
      'middle-right',
      'bottom-left',
      'bottom-center',
      'bottom-right',
    ] as const;
    const first = createRectangleItem({ x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ x: 220, y: 100, width: 80, height: 40 });

    for (const handle of handles) {
      const params = createHookParams({
        document: createDocument([first, second]),
        selectedNodeIds: [first.id, second.id],
        onUpdateItems: vi.fn(),
      });
      const { result, rerender, unmount } = renderHook((hookParams) => useCanvasInteractionSession(hookParams), {
        initialProps: params,
      });
      const bounds = result.current.renderedGroupBounds!;
      const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };

      act(() => {
        result.current.beginGroupRotate({ x: center.x, y: center.y - 100 });
      });
      act(() => {
        result.current.handleStageMouseUp(makeStageEvent({ x: center.x + 100, y: center.y }, 'shape'));
      });

      const rotationUpdates = params.onUpdateItems!.mock.calls.at(-1)?.[0] as Array<{
        itemId: string;
        changes: Partial<CanvasItem>;
      }>;
      const rotatedItems = [first, second].map((item) => ({
        ...item,
        ...(rotationUpdates.find((entry) => entry.itemId === item.id)?.changes ?? {}),
      } as CanvasItem));

      rerender({ ...params, document: createDocument(rotatedItems) });
      const rotatedFrame = result.current.renderedSelectionFrame;
      if (!rotatedFrame) {
        throw new Error(`Expected a committed rotated selection frame for ${handle}.`);
      }

      const rotatedCenter = {
        x: rotatedFrame.bounds.x + rotatedFrame.bounds.width / 2,
        y: rotatedFrame.bounds.y + rotatedFrame.bounds.height / 2,
      };
      const handleStart = rotatePoint(
        {
          x: rotatedCenter.x + (handle.includes('left') ? -rotatedFrame.bounds.width / 2 : handle.includes('right') ? rotatedFrame.bounds.width / 2 : 0),
          y: rotatedCenter.y + (handle.includes('top') ? -rotatedFrame.bounds.height / 2 : handle.includes('bottom') ? rotatedFrame.bounds.height / 2 : 0),
        },
        rotatedCenter,
        rotatedFrame.rotation
      );
      const resizeTarget = rotatePoint(
        {
          x: handleStart.x + (handle.includes('left') ? -40 : handle.includes('right') ? 40 : 0),
          y: handleStart.y + (handle.includes('top') ? -30 : handle.includes('bottom') ? 30 : 0),
        },
        handleStart,
        rotatedFrame.rotation
      );

      act(() => {
        result.current.beginGroupResize(handle, handleStart);
      });
      act(() => {
        window.dispatchEvent(
          new MouseEvent('mousemove', {
            buttons: 1,
            clientX: resizeTarget.x,
            clientY: resizeTarget.y,
          })
        );
      });

      const session = result.current.session;
      expect(session?.kind, `Expected a group-resize session for ${handle}.`).toBe('group-resize');
      if (session?.kind !== 'group-resize') {
        unmount();
        continue;
      }

      const frame = getSelectionFrameForRotation(
        session.previewItems,
        rotatedFrame.rotation,
        {
          x: rotatedFrame.bounds.x + rotatedFrame.bounds.width / 2,
          y: rotatedFrame.bounds.y + rotatedFrame.bounds.height / 2,
        }
      );
      expect(frame, `Expected a preview frame for ${handle}.`).toBeTruthy();
      unmount();
    }
  });

  it('preserves the logical rotated group frame after a resize commit', () => {
    const first = createRectangleItem({ x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ x: 220, y: 100, width: 80, height: 40 });
    const params = createHookParams({
      document: createDocument([first, second]),
      selectedNodeIds: [first.id, second.id],
      onUpdateItems: vi.fn(),
    });
    const { result, rerender } = renderHook((hookParams) => useCanvasInteractionSession(hookParams), {
      initialProps: params,
    });
    const bounds = result.current.renderedGroupBounds!;
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };

    act(() => {
      result.current.beginGroupRotate({ x: center.x, y: center.y - 100 });
    });
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: center.x + 100, y: center.y }, 'shape'));
    });

    const rotationUpdates = params.onUpdateItems!.mock.calls.at(-1)?.[0] as Array<{
      itemId: string;
      changes: Partial<CanvasItem>;
    }>;
    const rotatedItems = [first, second].map((item) => ({
      ...item,
      ...(rotationUpdates.find((entry) => entry.itemId === item.id)?.changes ?? {}),
    } as CanvasItem));

    rerender({ ...params, document: createDocument(rotatedItems) });

    act(() => {
      result.current.beginGroupResize('middle-right', {
        x: center.x,
        y: center.y + bounds.width / 2,
      });
    });
    act(() => {
      result.current.handleStageMouseUp(
        makeStageEvent({ x: center.x, y: center.y + bounds.width / 2 + 80 }, 'shape')
      );
    });

    const resizeUpdates = params.onUpdateItems!.mock.calls.at(-1)?.[0] as Array<{
      itemId: string;
      changes: Partial<CanvasItem>;
    }>;
    const resizedItems = rotatedItems.map((item) => ({
      ...item,
      ...(resizeUpdates.find((entry) => entry.itemId === item.id)?.changes ?? {}),
    } as CanvasItem));

    rerender({ ...params, document: createDocument(resizedItems) });

    expect(result.current.renderedSelectionFrame).toEqual(
      getSelectionFrameForRotation(
        resizedItems,
        90,
        center
      )
    );
  });


  it('commits only the dragged line endpoint', () => {
    const item = createLineItem({
      vertices: [{ x: 160, y: 160 }, { x: 400, y: 184 }],
    });
    const params = createHookParams({
      document: createDocument([item]),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));
    // A line's start handle is vertex 0 of its open polygon.
    act(() => {
      result.current.beginPolygonVertexHandle(item, 0, item.vertices[0]);
    });
    expect(result.current.session?.kind).toBe('polygon-vertex');
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: 240, y: 200 }, 'shape'));
    });

    expect(params.onUpdateItem).toHaveBeenCalledWith(
      item.id,
      expect.objectContaining({
        vertices: [{ x: 240, y: 200 }, { x: 400, y: 184 }],
      })
    );
  });

  it('selects a tapped point of a bent line, and splits a line only when its "+" is dragged', () => {
    const straight = createLineItem({
      id: 'straight',
      vertices: [{ x: 160, y: 160 }, { x: 400, y: 184 }],
    });
    const bent = createLineItem({
      id: 'bent',
      vertices: [{ x: 160, y: 300 }, { x: 280, y: 380 }, { x: 400, y: 300 }],
    });
    const onSelectPolygonVertex = vi.fn();
    const params = {
      ...createHookParams({ document: createDocument([straight, bent]) }),
      onSelectPolygonVertex,
    };
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    // A straight line never holds a vertex sub-selection; the reducer enforces
    // that (see the store tests), so it is not checked here.

    // A no-move click on a bent line's point selects it, like on a polygon.
    act(() => {
      result.current.beginPolygonVertexHandle(bent, 1, bent.vertices[1]);
    });
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent(bent.vertices[1], 'shape'));
    });
    expect(onSelectPolygonVertex).toHaveBeenCalledWith({ itemId: 'bent', vertexIndex: 1 });

    // A tap on a straight line's "+" changes nothing: no point, no selection.
    onSelectPolygonVertex.mockClear();
    vi.mocked(params.onUpdateItem).mockClear();
    act(() => {
      result.current.beginPolygonEdgeInsert(straight, 0, { x: 280, y: 172 });
    });
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: 280, y: 172 }, 'shape'));
    });
    expect(params.onUpdateItem).not.toHaveBeenCalled();
    expect(onSelectPolygonVertex).not.toHaveBeenCalled();

    // Dragging the "+" out splits the line and bends it: the new vertex is selected.
    act(() => {
      result.current.beginPolygonEdgeInsert(straight, 0, { x: 280, y: 172 });
    });
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: 280, y: 240 }, 'shape'));
    });
    expect(onSelectPolygonVertex).toHaveBeenCalledWith({ itemId: 'straight', vertexIndex: 1 });
    expect(params.onUpdateItem).toHaveBeenLastCalledWith(
      'straight',
      expect.objectContaining({
        vertices: [{ x: 160, y: 160 }, { x: 280, y: 240 }, { x: 400, y: 184 }],
      })
    );
  });

  it('updates preview geometry and guides during drag mousemove', () => {
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 240,
      height: 120,
    });
    const sibling = createRectangleItem({
      x: 480,
      y: 120,
      width: 240,
      height: 120,
    });
    const params = createHookParams({
      document: createDocument([item, sibling]),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.beginDrag(item, { x: 300, y: 180 });
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 584,
          clientY: 180,
        })
      );
    });

    expect(result.current.session && 'previewItem' in result.current.session ? result.current.session.previewItem : null).toEqual(
      expect.objectContaining({
        x: 480,
      })
    );
    expect(params.onGuidesChange).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          orientation: 'vertical',
          position: 480,
        }),
      ])
    );
  });

  it('ignores window mousemove while the pointer remains inside the stage bounds for stage-owned drags', () => {
    const stageRef = makeStageRef();
    stageRef.setBounds({ right: 1000, bottom: 1000, width: 1000, height: 1000 });
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 240,
      height: 120,
    });
    const sibling = createRectangleItem({
      x: 480,
      y: 120,
      width: 240,
      height: 120,
    });
    const params = createHookParams({
      document: createDocument([item, sibling]),
      stageRef: stageRef.ref,
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.beginDrag(item, { x: 300, y: 180 });
    });

    params.onGuidesChange.mockClear();

    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 584,
          clientY: 180,
        }),
      );
    });

    expect(result.current.session?.kind).toBe('drag');
    if (result.current.session?.kind !== 'drag') {
      throw new Error('Expected drag session.');
    }
    expect(result.current.session.previewItem).toMatchObject({
      x: 200,
      y: 120,
    });
    expect(params.onGuidesChange).not.toHaveBeenCalled();
  });

  it('cancels a create session when the active tool changes back to select', () => {
    const initialParams = createHookParams({
      activeTool: 'rectangle',
    });
    const { result, rerender } = renderHook(
      ({ params }) => useCanvasInteractionSession(params),
      {
        initialProps: {
          params: initialParams,
        },
      }
    );

    act(() => {
      result.current.handleStageMouseDown(makeStageEvent({ x: 120, y: 160 }));
    });

    rerender({
      params: {
        ...initialParams,
        activeTool: 'select',
      },
    });

    expect(result.current.session).toBeNull();
    expect(initialParams.onGuidesChange).toHaveBeenCalledWith([]);
  });

  it('selects exactly the marquee hits when shift is held (no toggle, CS-10)', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
    const params = createHookParams({
      document: createDocument([first, second]),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleStageMouseDown({
        ...makeStageEvent({ x: 90, y: 90 }),
        nativeEvent: { ...makeStageEvent({ x: 90, y: 90 }).nativeEvent, shiftKey: true } as MouseEvent,
      });
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 320,
          clientY: 180,
        })
      );
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mouseup', {
          clientX: 320,
          clientY: 180,
        })
      );
    });

    expect(params.onSelectNodes).toHaveBeenLastCalledWith([first.id, second.id]);
  });

  describe('live marquee selection', () => {
    // Drives the hook the way the editor does: the selection the hook is
    // handed follows whatever it last asked to select.
    function renderWithLiveSelection(
      document: ProjectDocument,
      initialSelection: string[] = [],
    ) {
      const stageRef = makeStageRef();
      stageRef.setBounds({ right: 1000, bottom: 1000, width: 1000, height: 1000 });
      const params = createHookParams({ document, selectedNodeIds: initialSelection, stageRef: stageRef.ref });
      const hook = renderHook((props) => useCanvasInteractionSession(props), { initialProps: params });
      const setSelection = (selectedNodeIds: string[]) => {
        hook.rerender({ ...params, selectedNodeIds });
      };
      params.onSelectNode.mockImplementation((nodeId?: string) => setSelection(nodeId ? [nodeId] : []));
      params.onSelectNodes.mockImplementation((nodeIds: string[]) => setSelection(nodeIds));
      return { ...hook, params };
    }

    function moveTo(
      result: { current: ReturnType<typeof useCanvasInteractionSession> },
      pointer: { x: number; y: number },
    ) {
      act(() => {
        result.current.handleStagePointerMove(makeStageEvent(pointer));
      });
    }

    it('selects and deselects items while the marquee is still being dragged', () => {
      const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
      const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
      const { result, params } = renderWithLiveSelection(createDocument([first, second]));

      act(() => {
        result.current.handleStageMouseDown(makeStageEvent({ x: 90, y: 90 }));
      });
      moveTo(result, { x: 95, y: 95 });
      expect(params.onSelectNodes).not.toHaveBeenCalled();

      moveTo(result, { x: 150, y: 120 });
      expect(result.current.session?.kind).toBe('marquee');
      expect(params.onSelectNodes).toHaveBeenLastCalledWith([first.id]);

      moveTo(result, { x: 160, y: 125 });
      expect(params.onSelectNodes).toHaveBeenCalledTimes(1);

      moveTo(result, { x: 240, y: 120 });
      expect(params.onSelectNodes).toHaveBeenLastCalledWith([first.id, second.id]);

      moveTo(result, { x: 150, y: 120 });
      expect(params.onSelectNodes).toHaveBeenLastCalledWith([first.id]);

      moveTo(result, { x: 95, y: 95 });
      expect(params.onSelectNodes).toHaveBeenLastCalledWith([]);

      moveTo(result, { x: 240, y: 120 });
      expect(params.onSelectNodes).toHaveBeenLastCalledWith([first.id, second.id]);
      const callsBeforeRelease = params.onSelectNodes.mock.calls.length;

      act(() => {
        result.current.handleStageMouseUp(makeStageEvent({ x: 240, y: 120 }));
      });
      expect(result.current.session).toBeNull();
      // Release always applies the box once more, matching or not.
      expect(params.onSelectNodes).toHaveBeenCalledTimes(callsBeforeRelease + 1);
      expect(params.onSelectNodes).toHaveBeenLastCalledWith([first.id, second.id]);
      expect(result.current.renderedSelectedItems.map((item) => item.id)).toEqual([first.id, second.id]);
    });

    it('leaves the box selected on release after the selection was cleared mid-drag', () => {
      const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
      const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
      const { result, params, rerender } = renderWithLiveSelection(createDocument([first, second]));

      act(() => {
        result.current.handleStageMouseDown(makeStageEvent({ x: 90, y: 90 }));
      });
      moveTo(result, { x: 150, y: 120 });
      expect(params.onSelectNodes).toHaveBeenLastCalledWith([first.id]);

      // Something else (Escape) clears the selection while the button is down.
      rerender({ ...params, selectedNodeIds: [] });
      act(() => {
        result.current.handleStageMouseUp(makeStageEvent({ x: 160, y: 125 }));
      });
      expect(params.onSelectNodes).toHaveBeenLastCalledWith([first.id]);
    });

    it('holds the marquee state from the press through its first move, without waiting for a frame', () => {
      const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
      const syncRequestAnimationFrame = globalThis.requestAnimationFrame;
      // Hold frames back, as a browser does until the next paint.
      vi.stubGlobal('requestAnimationFrame', () => 1);
      try {
        const { result } = renderWithLiveSelection(createDocument([first]));

        act(() => {
          result.current.handleStageMouseDown(makeStageEvent({ x: 90, y: 90 }));
        });
        expect(result.current.marqueeInProgress).toBe(true);

        // The first move selects `first`; the session must already be there
        // so the selection is never drawn with handles under the box.
        moveTo(result, { x: 150, y: 120 });
        expect(result.current.session?.kind).toBe('marquee');
        expect(result.current.marqueeInProgress).toBe(true);
        expect(result.current.renderedSelectedItems.map((item) => item.id)).toEqual([first.id]);

        act(() => {
          result.current.handleStageMouseUp(makeStageEvent({ x: 150, y: 120 }));
        });
        expect(result.current.marqueeInProgress).toBe(false);
      } finally {
        vi.stubGlobal('requestAnimationFrame', syncRequestAnimationFrame);
      }
    });

    it('applies the release point when the last move was missed', () => {
      const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
      const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
      const { result, params } = renderWithLiveSelection(createDocument([first, second]));

      act(() => {
        result.current.handleStageMouseDown(makeStageEvent({ x: 90, y: 90 }));
      });
      moveTo(result, { x: 150, y: 120 });
      expect(params.onSelectNodes).toHaveBeenLastCalledWith([first.id]);

      act(() => {
        result.current.handleStageMouseUp(makeStageEvent({ x: 240, y: 120 }));
      });
      expect(params.onSelectNodes).toHaveBeenLastCalledWith([first.id, second.id]);
    });

    it('keeps selecting a touched group as a whole after selecting it live', () => {
      const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
      const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
      const loose = createRectangleItem({ id: 'loose', x: 100, y: 300, width: 80, height: 40 });
      const group = createGroupNode([first, second], 'Poster Group');
      const { result, params } = renderWithLiveSelection(createDocument([group, loose]));

      act(() => {
        result.current.handleStageMouseDown(makeStageEvent({ x: 90, y: 90 }));
      });
      moveTo(result, { x: 150, y: 120 });
      expect(params.onSelectNodes).toHaveBeenLastCalledWith([group.id]);

      // With the group selected, its children become directly selectable; the
      // marquee must not drill into the group it is selecting.
      moveTo(result, { x: 240, y: 120 });
      moveTo(result, { x: 150, y: 120 });
      expect(params.onSelectNodes).toHaveBeenCalledTimes(1);

      moveTo(result, { x: 150, y: 320 });
      expect(params.onSelectNodes).toHaveBeenLastCalledWith([group.id, loose.id]);

      act(() => {
        result.current.handleStageMouseUp(makeStageEvent({ x: 150, y: 320 }));
      });
      expect(params.onSelectNodes).toHaveBeenLastCalledWith([group.id, loose.id]);
    });
  });

  it('clears a pending marquee without committing when the pointer never moves', () => {
    const params = createHookParams();
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleStageMouseDown(makeStageEvent({ x: 10, y: 10 }));
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mouseup', {
          clientX: 10,
          clientY: 10,
        })
      );
    });

    expect(result.current.session).toBeNull();
    expect(params.onGuidesChange).toHaveBeenLastCalledWith([]);
  });

  it('clears a pending marquee on stage mouseup when the release stays inside the stage', () => {
    const stageRef = makeStageRef();
    stageRef.setBounds({ right: 1000, bottom: 1000, width: 1000, height: 1000 });
    const params = createHookParams({
      stageRef: stageRef.ref,
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleStageMouseDown(makeStageEvent({ x: 10, y: 10 }));
    });
    act(() => {
      result.current.handleStageMouseUp(makeStageEvent({ x: 10, y: 10 }));
    });

    expect(result.current.session).toBeNull();
    expect(params.onGuidesChange).toHaveBeenLastCalledWith([]);
  });

  it('locks drag motion to a dominant axis while shift is held', () => {
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 120,
      height: 80,
    });
    const params = createHookParams({
      document: createDocument([item]),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.beginDrag(item, { x: 220, y: 140 });
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 320,
          clientY: 200,
          shiftKey: true,
        })
      );
    });

    expect(result.current.session?.kind).toBe('drag');
    if (result.current.session?.kind !== 'drag') {
      throw new Error('Expected drag session.');
    }
    expect(result.current.session.axisLock).toBe('x');
    expect(result.current.session.previewItem).toMatchObject({
      x: 300,
      y: 120,
    });
  });

  describe('click-versus-drag thresholds are in screen pixels', () => {
    // The stage is 100x100 at the page origin; every client point below lies
    // outside it, so the hook's own window listeners handle the moves.
    function pressMoveRelease(
      result: { current: ReturnType<typeof useCanvasInteractionSession> },
      item: CanvasItem,
      zoom: number,
      canvasPress: { x: number; y: number },
      screenDelta: { x: number; y: number },
      shiftKey: boolean,
    ) {
      act(() => {
        result.current.handleItemPointerDown(item, item.id, canvasPress, shiftKey);
      });
      const clientX = canvasPress.x * zoom + screenDelta.x;
      const clientY = canvasPress.y * zoom + screenDelta.y;
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { clientX, clientY, shiftKey, buttons: 1 }));
      });
      act(() => {
        window.dispatchEvent(new MouseEvent('mouseup', { clientX, clientY, shiftKey }));
      });
    }

    it('at 800% a 16-screen-pixel drag of an unselected item moves it', () => {
      const item = createRectangleItem({ id: 'r', x: 200, y: 120, width: 120, height: 80 });
      const params = createHookParams({
        document: createDocument([item]),
        viewport: { zoom: 8, panX: 0, panY: 0 },
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      pressMoveRelease(result, item, 8, { x: 220, y: 140 }, { x: 16, y: 0 }, false);

      expect(params.onUpdateItem).toHaveBeenCalledWith('r', expect.objectContaining({ x: 202, y: 120 }));
    });

    it('at 10% a Shift-click with a pixel of jitter on a selected item toggles it and moves nothing', () => {
      const item = createRectangleItem({ id: 'r', x: 2000, y: 1200, width: 1200, height: 800 });
      const params = createHookParams({
        document: createDocument([item]),
        selectedNodeIds: [item.id],
        onToggleSelectNode: vi.fn(),
        viewport: { zoom: 0.1, panX: 0, panY: 0 },
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      pressMoveRelease(result, item, 0.1, { x: 2200, y: 1400 }, { x: 1, y: 0 }, true);

      expect(params.onToggleSelectNode).toHaveBeenCalledWith('r');
      expect(params.onUpdateItem).not.toHaveBeenCalled();
    });

    it('at 800% Shift locks a drag to its axis once it has gone 6 screen pixels', () => {
      const item = createRectangleItem({ id: 'r', x: 200, y: 120, width: 120, height: 80 });
      const params = createHookParams({
        document: createDocument([item]),
        viewport: { zoom: 8, panX: 0, panY: 0 },
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.beginDrag(item, { x: 220, y: 140 });
      });
      act(() => {
        // 16 x 8 screen pixels: 2 x 1 canvas units.
        window.dispatchEvent(new MouseEvent('mousemove', { clientX: 1776, clientY: 1128, shiftKey: true, buttons: 1 }));
      });

      if (result.current.session?.kind !== 'drag') throw new Error('Expected drag session.');
      expect(result.current.session.axisLock).toBe('x');
      expect(result.current.session.previewItem).toMatchObject({ x: 202, y: 120 });
    });
  });

  it('prefers explicit pointer-move modifier state over previously tracked keyboard state', () => {
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 120,
      height: 80,
    });
    const params = createHookParams({
      document: createDocument([item]),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Shift',
          shiftKey: true,
        }),
      );
    });
    act(() => {
      result.current.beginDrag(item, { x: 220, y: 140 });
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 320,
          clientY: 200,
          shiftKey: false,
        }),
      );
    });

    expect(result.current.session?.kind).toBe('drag');
    if (result.current.session?.kind !== 'drag') {
      throw new Error('Expected drag session.');
    }
    expect(result.current.session.axisLock).toBeUndefined();
    expect(result.current.session.previewItem).toMatchObject({
      x: 300,
      y: 180,
    });

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keyup', {
          key: 'Shift',
        }),
      );
    });
  });

  it('applies each move of an overlay-owned drag once, from the stage, while it stays inside the stage', () => {
    const stageRef = makeStageRef();
    stageRef.setBounds({ right: 1000, bottom: 1000, width: 1000, height: 1000 });
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 120,
      height: 80,
    });
    const params = createHookParams({
      document: createDocument([item]),
      stageRef: stageRef.ref,
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));
    const previewItem = () => {
      if (result.current.session?.kind !== 'drag') {
        throw new Error('Expected drag session.');
      }
      return result.current.session.previewItem;
    };

    act(() => {
      result.current.beginDrag(item, { x: 220, y: 140 }, 'overlay');
    });
    // A browser follows each pointer move with a mouse move at whole-pixel
    // coordinates. Only the stage's precise move may count.
    act(() => {
      result.current.handleStagePointerMove(makeStageEvent({ x: 320.4, y: 160.6 }, 'canvas-background', { ctrlKey: true }));
    });
    act(() => {
      window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 320, clientY: 161, ctrlKey: true }));
    });
    expect(previewItem().x).toBeCloseTo(300.4, 6);
    expect(previewItem().y).toBeCloseTo(140.6, 6);

    // Outside the stage, where the stage sees nothing, the window still
    // carries the drag.
    act(() => {
      window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 1100, clientY: 160, ctrlKey: true }));
    });
    expect(previewItem()).toMatchObject({ x: 1080, y: 140 });
  });

  it('advances overlay-owned resize sessions from stage moves, not window moves, inside the stage', () => {
    const stageRef = makeStageRef();
    stageRef.setBounds({ right: 1000, bottom: 1000, width: 1000, height: 1000 });
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 120,
      height: 80,
    });
    const params = createHookParams({
      document: createDocument([item]),
      stageRef: stageRef.ref,
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));
    const handlePoint = getShapeHandlePoints(item)['middle-right'];

    const previewWidth = () => {
      if (result.current.session?.kind !== 'resize') {
        throw new Error('Expected resize session.');
      }
      return result.current.session.previewItem.width;
    };

    act(() => {
      result.current.beginResize(item, 'middle-right', handlePoint, 'overlay');
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 420,
          clientY: 160,
        }),
      );
    });
    expect(previewWidth()).toBe(item.width);

    act(() => {
      result.current.handleStagePointerMove(makeStageEvent({ x: 420, y: 160 }));
    });
    expect(previewWidth()).toBeGreaterThan(item.width);
  });

  it('disables snapping while ctrl-dragging', () => {
    const item = createRectangleItem({
      x: 200,
      y: 120,
      width: 240,
      height: 120,
    });
    const sibling = createRectangleItem({
      x: 480,
      y: 120,
      width: 240,
      height: 120,
    });
    const params = createHookParams({
      document: createDocument([item, sibling]),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.beginDrag(item, { x: 300, y: 180 });
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 584,
          clientY: 180,
          ctrlKey: true,
        })
      );
    });

    expect(result.current.session?.kind).toBe('drag');
    if (result.current.session?.kind !== 'drag') {
      throw new Error('Expected drag session.');
    }
    expect(result.current.session.previewItem).toMatchObject({
      x: 484,
    });
    expect(result.current.session.guides).toEqual([]);
  });

  it('toggles selection instead of dragging when shift-clicking an item', () => {
    const item = createRectangleItem({ id: 'toggle-me' });
    const params = createHookParams({
      document: createDocument([item]),
      onToggleSelectNode: vi.fn(),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemPointerDown(item, item.id, { x: 10, y: 20 }, true);
    });

    expect(params.onToggleSelectNode).toHaveBeenCalledWith(item.id);
    expect(result.current.session).toBeNull();
  });

  it('starts dragging instead of toggling when shift is held on an already-selected item', () => {
    const item = createRectangleItem({ id: 'selected-item', x: 200, y: 120, width: 120, height: 80 });
    const params = createHookParams({
      document: createDocument([item]),
      selectedNodeIds: [item.id],
      onToggleSelectNode: vi.fn(),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemPointerDown(item, item.id, { x: 220, y: 140 }, true);
    });

    expect(params.onToggleSelectNode).not.toHaveBeenCalled();
    expect(result.current.session).toBeNull();

    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 320,
          clientY: 200,
          shiftKey: true,
        }),
      );
    });

    expect(params.onToggleSelectNode).not.toHaveBeenCalled();
    expect(result.current.session?.kind).toBe('drag');

  });

  it('toggles selection on mouseup when shift-clicking an already-selected item without dragging', () => {
    const item = createRectangleItem({ id: 'selected-item', x: 200, y: 120, width: 120, height: 80 });
    const params = createHookParams({
      document: createDocument([item]),
      selectedNodeIds: [item.id],
      onToggleSelectNode: vi.fn(),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemPointerDown(item, item.id, { x: 220, y: 140 }, true);
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mouseup', {
          clientX: 220,
          clientY: 140,
        }),
      );
    });

    expect(params.onToggleSelectNode).toHaveBeenCalledWith(item.id);
    expect(result.current.session).toBeNull();
  });

  it('starts a group drag when clicking an already-selected item in a multi-selection', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
    const params = createHookParams({
      document: createDocument([first, second]),
      selectedNodeIds: [first.id, second.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemPointerDown(first, first.id, { x: 120, y: 120 }, false);
    });

    expect(result.current.session?.kind).toBe('group-drag');
  });

  it('selects a group without committing movement when clicking grouped content that is not already selected', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
    const group = createGroupNode([first, second], 'Poster Group');
    group.id = 'group-1';
    const params = createHookParams({
      document: createDocument([group]),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemPointerDown(first, group.id, { x: 120, y: 120 }, false);
    });

    expect(params.onSelectNode).toHaveBeenCalledWith(group.id);
    expect(result.current.session?.kind).toBe('group-drag');

    act(() => {
      window.dispatchEvent(
        new MouseEvent('mouseup', {
          clientX: 120,
          clientY: 120,
        }),
      );
    });

    expect(params.onUpdateItem).not.toHaveBeenCalled();
    expect(result.current.session).toBeNull();
  });

  it('starts a pickup drag for an unselected leaf item after the pointer moves', () => {
    const item = createRectangleItem({ id: 'pickup-item', x: 100, y: 100, width: 80, height: 40 });
    let params = createHookParams({
      document: createDocument([item]),
    });
    const { result, rerender } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemPointerDown(item, item.id, { x: 120, y: 120 }, false);
    });

    expect(params.onSelectNode).toHaveBeenCalledWith(item.id);
    expect(result.current.session?.kind).toBe('drag');

    params = {
      ...params,
      selectedNodeIds: [item.id],
    };

    rerender();

    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 150,
          clientY: 145,
        }),
      );
    });

    expect(result.current.session?.kind).toBe('drag');
  });

  it('starts a pickup drag for an unselected group after the pointer moves', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
    const group = createGroupNode([first, second], 'Poster Group');
    group.id = 'group-1';
    let params = createHookParams({
      document: createDocument([group]),
    });
    const { result, rerender } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemPointerDown(first, group.id, { x: 120, y: 120 }, false);
    });

    expect(params.onSelectNode).toHaveBeenCalledWith(group.id);
    expect(result.current.session?.kind).toBe('group-drag');

    params = {
      ...params,
      selectedNodeIds: [group.id],
    };

    rerender();

    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 160,
          clientY: 150,
        }),
      );
    });

    expect(result.current.session?.kind).toBe('group-drag');
  });

  it('commits a pickup drag for an unselected leaf item on mouseup when move events were missed', () => {
    const item = createRectangleItem({ id: 'pickup-item', x: 100, y: 100, width: 80, height: 40 });
    let params = createHookParams({
      document: createDocument([item]),
    });
    const { result, rerender } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemPointerDown(item, item.id, { x: 120, y: 120 }, false);
    });

    params = {
      ...params,
      selectedNodeIds: [item.id],
    };
    rerender();

    act(() => {
      window.dispatchEvent(
        new MouseEvent('mouseup', {
          clientX: 170,
          clientY: 150,
        }),
      );
    });

    expect(params.onUpdateItem).toHaveBeenCalledWith(
      item.id,
      expect.objectContaining({
        x: 150,
        y: 130,
      }),
    );
  });

  it('commits a pickup drag for an unselected group on mouseup when move events were missed', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
    const group = createGroupNode([first, second], 'Poster Group');
    group.id = 'group-1';
    let params = createHookParams({
      document: createDocument([group]),
    });
    const { result, rerender } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemPointerDown(first, group.id, { x: 120, y: 120 }, false);
    });

    params = {
      ...params,
      selectedNodeIds: [group.id],
    };
    rerender();

    act(() => {
      window.dispatchEvent(
        new MouseEvent('mouseup', {
          clientX: 180,
          clientY: 150,
        }),
      );
    });

    expect(params.onUpdateItem).toHaveBeenCalledTimes(2);
    expect(params.onUpdateItem).toHaveBeenNthCalledWith(
      1,
      first.id,
      expect.objectContaining({
        x: 160,
        y: 130,
      }),
    );
    expect(params.onUpdateItem).toHaveBeenNthCalledWith(
      2,
      second.id,
      expect.objectContaining({
        x: 280,
        y: 130,
      }),
    );
  });

  it('uses the outermost group as the selectable target before drill-in for nested groups', () => {
    const first = createRectangleItem({ id: 'first' });
    const second = createRectangleItem({ id: 'second' });
    const third = createRectangleItem({ id: 'third' });
    const fourth = createRectangleItem({ id: 'fourth' });
    const leftGroup = createGroupNode([first, second], 'Left');
    leftGroup.id = 'left-group';
    const rightGroup = createGroupNode([third, fourth], 'Right');
    rightGroup.id = 'right-group';
    const parentGroup = createGroupNode([leftGroup, rightGroup], 'Parent');
    parentGroup.id = 'parent-group';
    const params = createHookParams({
      document: createDocument([parentGroup]),
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    const selectableById = new Map(
      result.current.renderedItems.map((item) => [item.id, item.selectableNodeId]),
    );

    expect(selectableById.get(first.id)).toBe(parentGroup.id);
    expect(selectableById.get(fourth.id)).toBe(parentGroup.id);
  });

  it('makes sibling leaves directly selectable when editing a child inside a group', () => {
    const first = createRectangleItem({ id: 'first' });
    const second = createRectangleItem({ id: 'second' });
    const nestedLeaf = createRectangleItem({ id: 'nested-leaf' });
    const nestedGroup = createGroupNode([nestedLeaf], 'Nested');
    nestedGroup.id = 'nested-group';
    const group = createGroupNode([first, second, nestedGroup], 'Outer');
    group.id = 'outer-group';
    const params = createHookParams({
      document: createDocument([group]),
      selectedNodeIds: [first.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    const selectableById = new Map(
      result.current.renderedItems.map((item) => [item.id, item.selectableNodeId]),
    );

    expect(selectableById.get(first.id)).toBe(first.id);
    expect(selectableById.get(second.id)).toBe(second.id);
    expect(selectableById.get(nestedLeaf.id)).toBe(nestedGroup.id);
  });

  it('computes rendered bounds for multi-group selections and drilled-in child editing', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 40, height: 30 });
    const second = createRectangleItem({ id: 'second', x: 180, y: 100, width: 40, height: 30 });
    const third = createRectangleItem({ id: 'third', x: 320, y: 140, width: 50, height: 30 });
    const fourth = createRectangleItem({ id: 'fourth', x: 420, y: 140, width: 50, height: 30 });
    const leftGroup = createGroupNode([first, second], 'Left');
    leftGroup.id = 'left-group';
    const rightGroup = createGroupNode([third, fourth], 'Right');
    rightGroup.id = 'right-group';
    const document = createDocument([leftGroup, rightGroup]);

    const { result, rerender } = renderHook(
      (hookParams) => useCanvasInteractionSession(hookParams),
      {
        initialProps: createHookParams({
          document,
          selectedNodeIds: [leftGroup.id, rightGroup.id],
        }),
      },
    );

    expect(result.current.renderedGroupBounds).toEqual({
      x: 100,
      y: 100,
      width: 370,
      height: 70,
    });

    rerender(
      createHookParams({
        document,
        selectedNodeIds: [first.id],
      }),
    );

    expect(result.current.renderedGroupBounds).toEqual({
      x: 100,
      y: 100,
      width: 40,
      height: 30,
    });
  });

  it('does not drill into the next descendant on single click when a group is selected', () => {
    const nestedLeaf = createRectangleItem({ id: 'nested-leaf' });
    const nestedGroup = createGroupNode([nestedLeaf], 'Nested');
    nestedGroup.id = 'nested-group';
    const outerGroup = createGroupNode([nestedGroup], 'Outer');
    outerGroup.id = 'outer-group';
    const params = createHookParams({
      document: createDocument([outerGroup]),
      selectedNodeIds: [outerGroup.id],
    });
    const { result } = renderHook(
      (hookParams) => useCanvasInteractionSession(hookParams),
      { initialProps: params },
    );

    act(() => {
      result.current.handleItemPointerDown(nestedLeaf, nestedGroup.id, { x: 120, y: 120 }, false);
    });

    expect(params.onSelectNode).not.toHaveBeenCalled();
    expect(result.current.lastDrilldownSource).toBeNull();
  });

  it('treats stage-surface descendant single-click as a no-op when a group is selected', () => {
    const nestedLeaf = createRectangleItem({
      id: 'nested-leaf',
      x: 340,
      y: 180,
      width: 130,
      height: 76,
    });
    const nestedGroup = createGroupNode([nestedLeaf], 'Nested');
    nestedGroup.id = 'nested-group';
    const outerGroup = createGroupNode([nestedGroup], 'Outer');
    outerGroup.id = 'outer-group';
    const params = createHookParams({
      document: createDocument([outerGroup]),
      selectedNodeIds: [outerGroup.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleStageMouseDown(
        makeStageEvent({ x: 360, y: 200 }, 'canvas-background'),
      );
    });

    expect(params.onSelectNode).not.toHaveBeenCalled();
    expect(result.current.session).toBeNull();
    expect(result.current.lastDrilldownSource).toBeNull();
  });

  describe('blank press inside a grouped straight line\'s box, off its stroke', () => {
    function lineGroup() {
      const line = createLineItem({ id: 'line', vertices: [{ x: 0, y: 0 }, { x: 600, y: 600 }], strokeWidth: 6 });
      const rect = createRectangleItem({ id: 'rect', x: 700, y: 700, width: 100, height: 100 });
      return { ...createGroupNode([line, rect]), id: 'group' };
    }

    it('clears the selection and starts a marquee', () => {
      const params = createHookParams({
        document: createDocument([lineGroup()]),
        selectedNodeIds: ['group'],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.handleStageMouseDown(makeStageEvent({ x: 500, y: 100 }, 'canvas-background'));
      });

      expect(params.onSelectNode).toHaveBeenCalledWith(undefined);
      expect(result.current.marqueeInProgress).toBe(true);
    });

    it('still drills into the line on a double-click there', () => {
      const params = createHookParams({
        document: createDocument([lineGroup()]),
        selectedNodeIds: ['group'],
      });
      const { result, rerender } = renderHook(
        (hookParams) => useCanvasInteractionSession(hookParams),
        { initialProps: params },
      );

      act(() => {
        result.current.handleStageMouseDown(makeStageEvent({ x: 500, y: 100 }, 'canvas-background'));
      });
      act(() => {
        result.current.handleStageMouseUp(makeStageEvent({ x: 500, y: 100 }, 'canvas-background'));
      });
      // The first press cleared the selection.
      rerender({ ...params, selectedNodeIds: [] });
      act(() => {
        result.current.handleStageMouseDown(
          makeStageEvent({ x: 500, y: 100 }, 'canvas-background', { detail: 2 }),
        );
      });

      expect(params.onSelectNode.mock.calls).toEqual([[undefined], ['line']]);
      expect(result.current.lastDrilldownSource).toBe('stage-surface');
      expect(result.current.marqueeInProgress).toBe(false);
    });

    it('keeps the group selected for a press on the line\'s stroke', () => {
      const params = createHookParams({
        document: createDocument([lineGroup()]),
        selectedNodeIds: ['group'],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.handleStageMouseDown(makeStageEvent({ x: 300, y: 302 }, 'canvas-background'));
      });

      expect(params.onSelectNode).not.toHaveBeenCalled();
      expect(result.current.marqueeInProgress).toBe(false);
    });

    it("measures the stroke's corridor in screen pixels (#108)", () => {
      // About 10 canvas units off the line: 80 screen pixels at 800%, so off
      // its stroke, though inside 12 canvas units.
      const params = createHookParams({
        document: createDocument([lineGroup()]),
        selectedNodeIds: ['group'],
        viewport: { zoom: 8, panX: 0, panY: 0 },
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.handleStageMouseDown(makeStageEvent({ x: 307 * 8, y: 293 * 8 }, 'canvas-background'));
      });

      expect(params.onSelectNode).toHaveBeenCalledWith(undefined);
      expect(result.current.marqueeInProgress).toBe(true);
    });
  });

  it('treats selected-group descendant drag as group movement instead of drill-in', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
    const group = createGroupNode([first, second], 'Poster Group');
    group.id = 'group-1';
    const params = createHookParams({
      document: createDocument([group]),
      selectedNodeIds: [group.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemPointerDown(first, first.id, { x: 120, y: 120 }, false);
    });

    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 160,
          clientY: 150,
        }),
      );
    });

    act(() => {
      window.dispatchEvent(
        new MouseEvent('mouseup', {
          clientX: 160,
          clientY: 150,
        }),
      );
    });

    expect(params.onSelectNode).not.toHaveBeenCalled();
    expect(result.current.lastDrilldownSource).toBeNull();
    expect(params.onUpdateItem).toHaveBeenCalledTimes(2);
    expect(params.onUpdateItem).toHaveBeenNthCalledWith(
      1,
      first.id,
      expect.objectContaining({
        x: 140,
        y: 130,
      }),
    );
    expect(params.onUpdateItem).toHaveBeenNthCalledWith(
      2,
      second.id,
      expect.objectContaining({
        x: 260,
        y: 130,
      }),
    );
  });

  it('drills into the next descendant on item double-click when a group is selected', () => {
    const nestedLeaf = createRectangleItem({ id: 'nested-leaf' });
    const nestedGroup = createGroupNode([nestedLeaf], 'Nested');
    nestedGroup.id = 'nested-group';
    const outerGroup = createGroupNode([nestedGroup], 'Outer');
    outerGroup.id = 'outer-group';
    const params = createHookParams({
      document: createDocument([outerGroup]),
      selectedNodeIds: [outerGroup.id],
    });
    const { result, rerender } = renderHook(
      (hookParams) => useCanvasInteractionSession(hookParams),
      { initialProps: params },
    );

    act(() => {
      result.current.handleItemPointerDown(
        nestedLeaf,
        nestedGroup.id,
        { x: 120, y: 120 },
        false,
        new MouseEvent('mousedown', { button: 0, clientX: 120, clientY: 120 }),
      );
    });
    act(() => {
      result.current.handleItemPointerDown(
        nestedLeaf,
        nestedGroup.id,
        { x: 120, y: 120 },
        false,
        new MouseEvent('mousedown', { button: 0, clientX: 120, clientY: 120 }),
      );
    });

    act(() => {
      result.current.handleItemDoubleClick(nestedLeaf);
    });

    expect(params.onSelectNode).toHaveBeenCalledWith(nestedGroup.id);
    expect(result.current.lastDrilldownSource).toBe('item-hit');

    const innerParams = {
      ...params,
      onSelectNode: vi.fn(),
      selectedNodeIds: [nestedGroup.id],
    };
    rerender(innerParams);

    act(() => {
      result.current.handleItemPointerDown(
        nestedLeaf,
        nestedLeaf.id,
        { x: 120, y: 120 },
        false,
        new MouseEvent('mousedown', { button: 0, clientX: 120, clientY: 120 }),
      );
    });
    act(() => {
      result.current.handleItemPointerDown(
        nestedLeaf,
        nestedLeaf.id,
        { x: 120, y: 120 },
        false,
        new MouseEvent('mousedown', { button: 0, clientX: 120, clientY: 120 }),
      );
    });

    act(() => {
      result.current.handleItemDoubleClick(nestedLeaf);
    });

    expect(innerParams.onSelectNode).toHaveBeenCalledWith(nestedLeaf.id);
    expect(result.current.lastDrilldownSource).toBe('item-hit');
  });

  it('drills into the next descendant on stage-surface fallback double-click when a group is selected', () => {
    const nestedLeaf = createRectangleItem({
      id: 'nested-leaf',
      x: 340,
      y: 180,
      width: 130,
      height: 76,
    });
    const nestedGroup = createGroupNode([nestedLeaf], 'Nested');
    nestedGroup.id = 'nested-group';
    const outerGroup = createGroupNode([nestedGroup], 'Outer');
    outerGroup.id = 'outer-group';
    const params = createHookParams({
      document: createDocument([outerGroup]),
      selectedNodeIds: [outerGroup.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleStageMouseDown(
        makeStageEvent({ x: 360, y: 200 }, 'canvas-background', { detail: 1, timeStamp: 10 }),
      );
    });

    act(() => {
      result.current.handleStageMouseDown(
        makeStageEvent({ x: 360, y: 200 }, 'canvas-background', { detail: 2, timeStamp: 120 }),
      );
    });

    expect(params.onSelectNode).toHaveBeenCalledWith(nestedGroup.id);
    expect(result.current.lastDrilldownSource).toBe('stage-surface');
  });

  it('keeps grouped-image double-click drill-in precedence before entering crop mode', () => {
    const groupedImage = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 160,
      originalHeight: 90,
    });
    groupedImage.id = 'grouped-image';
    const group = createGroupNode([groupedImage], 'Images');
    group.id = 'image-group';
    const params = createHookParams({
      document: createDocument([group]),
      selectedNodeIds: [group.id],
    });
    const { result, rerender } = renderHook(
      (hookParams) => useCanvasInteractionSession(hookParams),
      { initialProps: params },
    );

    act(() => {
      result.current.handleItemPointerDown(
        groupedImage,
        groupedImage.id,
        { x: 140, y: 140 },
        false,
        new MouseEvent('mousedown', { button: 0, clientX: 140, clientY: 140 }),
      );
    });
    act(() => {
      result.current.handleItemPointerDown(
        groupedImage,
        groupedImage.id,
        { x: 140, y: 140 },
        false,
        new MouseEvent('mousedown', { button: 0, clientX: 140, clientY: 140 }),
      );
    });
    act(() => {
      result.current.handleItemDoubleClick(groupedImage);
    });

    expect(params.onSelectNode).toHaveBeenCalledWith(groupedImage.id);
    expect(result.current.cropSession).toBeNull();

    const selectedImageParams = {
      ...params,
      onSelectNode: vi.fn(),
      selectedNodeIds: [groupedImage.id],
    };
    rerender(selectedImageParams);

    act(() => {
      result.current.handleItemPointerDown(
        groupedImage,
        groupedImage.id,
        { x: 140, y: 140 },
        false,
        new MouseEvent('mousedown', { button: 0, clientX: 140, clientY: 140 }),
      );
    });
    act(() => {
      result.current.handleItemPointerDown(
        groupedImage,
        groupedImage.id,
        { x: 140, y: 140 },
        false,
        new MouseEvent('mousedown', { button: 0, clientX: 140, clientY: 140 }),
      );
    });
    act(() => {
      result.current.handleItemDoubleClick(groupedImage);
    });

    expect(selectedImageParams.onSelectNode).not.toHaveBeenCalled();
    expect(result.current.cropSession).toMatchObject({
      itemId: groupedImage.id,
      crop: groupedImage.crop,
    });
  });

  it('enters crop mode from a selected image double-click without requiring custom pointer cadence samples', () => {
    const image = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 160,
      originalHeight: 90,
    });
    image.id = 'selected-image';
    const params = createHookParams({
      document: createDocument([image]),
      selectedNodeIds: [image.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemDoubleClick(image);
    });

    expect(result.current.cropSession).toMatchObject({
      itemId: image.id,
      crop: image.crop,
    });
  });

  it('enters crop mode when a direct image double-click outruns the selection rerender', () => {
    const image = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 160,
      originalHeight: 90,
    });
    image.id = 'stale-selection-image';
    const params = createHookParams({
      document: createDocument([image]),
      selectedNodeIds: [],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemPointerDown(
        image,
        image.id,
        { x: 140, y: 140 },
        false,
        new MouseEvent('mousedown', { button: 0, clientX: 140, clientY: 140 }),
      );
    });
    act(() => {
      result.current.handleItemDoubleClick(image);
    });

    expect(params.onSelectNode).toHaveBeenCalledWith(image.id);
    expect(result.current.cropSession).toMatchObject({
      itemId: image.id,
      crop: image.crop,
    });
  });

  it('cancels crop mode on Escape before selection-climb behavior can run', () => {
    const image = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 160,
      originalHeight: 90,
    });
    image.id = 'selected-image';
    const params = createHookParams({
      document: createDocument([image]),
      selectedNodeIds: [image.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemPointerDown(
        image,
        image.id,
        { x: 140, y: 140 },
        false,
        new MouseEvent('mousedown', { button: 0, clientX: 140, clientY: 140 }),
      );
    });
    act(() => {
      result.current.handleItemPointerDown(
        image,
        image.id,
        { x: 140, y: 140 },
        false,
        new MouseEvent('mousedown', { button: 0, clientX: 140, clientY: 140 }),
      );
    });
    act(() => {
      result.current.handleItemDoubleClick(image);
    });

    expect(result.current.cropSession).not.toBeNull();

    act(() => {
      window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    expect(result.current.cropSession).toBeNull();
    expect(params.onUpdateItem).not.toHaveBeenCalled();
  });

  it('leaves Escape from a text field to that field during crop mode', () => {
    const image = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 160,
      originalHeight: 90,
    });
    image.id = 'selected-image';
    const params = createHookParams({
      document: createDocument([image]),
      selectedNodeIds: [image.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemDoubleClick(image);
    });
    expect(result.current.cropSession).not.toBeNull();

    const input = window.document.createElement('input');
    const plainTarget = window.document.createElement('div');
    window.document.body.append(input, plainTarget);
    try {
      const fromInput = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        input.dispatchEvent(fromInput);
      });

      expect(result.current.cropSession).not.toBeNull();
      expect(fromInput.defaultPrevented).toBe(false);

      act(() => {
        plainTarget.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
      });

      expect(result.current.cropSession).toBeNull();
      expect(params.onUpdateItem).not.toHaveBeenCalled();
    } finally {
      input.remove();
      plainTarget.remove();
    }
  });

  it('keeps the crop frame fixed while crop-mode rotation changes only the source transform', () => {
    const image = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 160,
      originalHeight: 90,
      x: 520,
      y: 320,
      width: 160,
      height: 90,
    });
    image.id = 'crop-rotate-image';
    image.crop = {
      x: 20,
      y: 10,
      width: 100,
      height: 60,
    };
    const params = createHookParams({
      document: createDocument([image]),
      selectedNodeIds: [image.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemDoubleClick(image);
    });

    const initialCropSession = result.current.cropSession;
    expect(initialCropSession).not.toBeNull();
    if (!initialCropSession) {
      throw new Error('Expected crop session to be active.');
    }

    const rotater = getShapeHandlePoints(initialCropSession.fullImageItem).rotater;
    const fullImageCenter = {
      x: initialCropSession.fullImageItem.x + initialCropSession.fullImageItem.width / 2,
      y: initialCropSession.fullImageItem.y + initialCropSession.fullImageItem.height / 2,
    };

    act(() => {
      result.current.beginCropFullRotate(rotater);
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: fullImageCenter.x + initialCropSession.fullImageItem.width / 2 + 40,
          clientY: fullImageCenter.y,
        }),
      );
    });

    expect(result.current.cropSession?.previewItem.x).toBe(initialCropSession.previewItem.x);
    expect(result.current.cropSession?.previewItem.y).toBe(initialCropSession.previewItem.y);
    expect(result.current.cropSession?.previewItem.width).toBe(initialCropSession.previewItem.width);
    expect(result.current.cropSession?.previewItem.height).toBe(initialCropSession.previewItem.height);
    expect(result.current.cropSession?.previewItem.rotation).toBe(image.rotation);
    expect(Math.abs(result.current.cropSession?.previewItem.sourceTransform.rotation ?? 0)).toBeGreaterThan(10);
    expect(Math.abs(result.current.cropSession?.fullImageItem.rotation ?? 0)).toBeGreaterThan(10);

    act(() => {
      result.current.commitCropSession();
    });

    expect(params.onUpdateItem).toHaveBeenCalledWith(
      image.id,
      expect.objectContaining({
        rotation: image.rotation,
        sourceTransform: expect.objectContaining({
          rotation: expect.any(Number),
        }),
      }),
    );
  });

  it('snaps crop-resize previews to guides and disables that snapping while ctrl is held', () => {
    const image = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 160,
      originalHeight: 50,
      x: 20,
      y: 10,
      width: 100,
      height: 50,
    });
    image.id = 'crop-image';
    image.crop = {
      x: 20,
      y: 0,
      width: 100,
      height: 50,
    };
    const sibling = createRectangleItem({
      id: 'snap-target',
      x: 132,
      y: 0,
      width: 40,
      height: 80,
    });
    const params = createHookParams({
      document: createDocument([image, sibling]),
      selectedNodeIds: [image.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.handleItemDoubleClick(image);
    });
    act(() => {
      result.current.beginCropResize('middle-right', { x: 120, y: 35 });
    });
    params.onGuidesChange.mockClear();
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 126,
          clientY: 35,
        }),
      );
    });

    expect(params.onGuidesChange).toHaveBeenCalledWith([
      { orientation: 'vertical', position: 132 },
    ]);
    expect(result.current.cropSession?.previewItem.width).toBeCloseTo(112, 10);

    act(() => {
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 126, clientY: 35 }));
    });

    act(() => {
      result.current.beginCropResize('middle-right', { x: 132, y: 35 });
    });
    params.onGuidesChange.mockClear();
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 126,
          clientY: 35,
          ctrlKey: true,
        }),
      );
    });

    expect(params.onGuidesChange).toHaveBeenCalledWith([]);
    expect(result.current.cropSession?.previewItem.width).toBeCloseTo(106, 10);
  });

  it('writes each crop gesture to the document as it ends, follows the document, and puts the image back on Escape', () => {
    const image = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 160,
      originalHeight: 50,
      x: 20,
      y: 10,
      width: 160,
      height: 50,
    });
    image.id = 'crop-image';
    const params = createHookParams({
      document: createDocument([image]),
      selectedNodeIds: [image.id],
    });
    const { result, rerender } = renderHook(
      (hookParams) => useCanvasInteractionSession(hookParams),
      { initialProps: params },
    );

    act(() => {
      result.current.handleItemDoubleClick(image);
    });
    act(() => {
      result.current.beginCropResize('middle-right', { x: 180, y: 35 });
    });
    act(() => {
      window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 100, clientY: 35, ctrlKey: true }));
    });
    expect(params.onUpdateItem).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 100, clientY: 35, ctrlKey: true }));
    });

    // The gesture is in the document, where the properties panel can see it,
    // and crop mode carries on.
    expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
    expect(params.onUpdateItem).toHaveBeenCalledWith(
      image.id,
      expect.objectContaining({
        width: 80,
        sourceTransform: expect.objectContaining({ x: 0, width: 160 }),
      }),
    );
    expect(result.current.cropSession).not.toBeNull();

    // The panel's Reset crop then changes the document's copy; the session shows it.
    const reset = {
      ...image,
      width: 80,
      sourceTransform: { x: 0, y: 0, width: 80, height: 50, rotation: 0 },
    };
    rerender({ ...params, document: createDocument([reset]) });
    expect(result.current.cropSession?.previewItem.sourceTransform.width).toBe(80);
    expect(result.current.cropSession?.fullImageItem.width).toBe(80);

    params.onUpdateItem.mockClear();
    act(() => {
      window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(result.current.cropSession).toBeNull();
    expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
    expect(params.onUpdateItem).toHaveBeenCalledWith(
      image.id,
      expect.objectContaining({
        width: 160,
        sourceTransform: image.sourceTransform,
      }),
    );
  });

  it('snaps group drag previews and emits guides', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
    const params = createHookParams({
      document: createDocument([first, second]),
      selectedNodeIds: [first.id, second.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.beginGroupDrag({ x: 200, y: 120 });
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 104,
          clientY: 120,
        })
      );
    });

    expect(result.current.session?.kind).toBe('group-drag');
    if (result.current.session?.kind !== 'group-drag') {
      throw new Error('Expected group-drag session.');
    }
    expect(result.current.session.guides).toEqual([
      expect.objectContaining({
        orientation: 'vertical',
        position: 0,
      }),
    ]);
    expect(result.current.session.currentPointer).toEqual({ x: 100, y: 120 });
    expect(result.current.renderedGroupBounds).toMatchObject({
      x: 0,
      y: 100,
      width: 200,
      height: 40,
    });
  });

  it('disables group drag snapping while ctrl is held', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
    const params = createHookParams({
      document: createDocument([first, second]),
      selectedNodeIds: [first.id, second.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.beginGroupDrag({ x: 200, y: 120 });
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 104,
          clientY: 120,
          ctrlKey: true,
        })
      );
    });

    expect(result.current.session?.kind).toBe('group-drag');
    if (result.current.session?.kind !== 'group-drag') {
      throw new Error('Expected group-drag session.');
    }
    expect(result.current.session.guides).toEqual([]);
    expect(result.current.session.currentPointer).toEqual({ x: 104, y: 120 });
    expect(result.current.renderedGroupBounds).toMatchObject({
      x: 4,
      y: 100,
      width: 200,
      height: 40,
    });
  });

  it('snaps unrotated group resize previews and emits guides', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
    const sibling = createRectangleItem({ id: 'sibling', x: 366, y: 260, width: 80, height: 40 });
    const params = createHookParams({
      document: createDocument([first, second, sibling]),
      selectedNodeIds: [first.id, second.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.beginGroupResize('middle-right', { x: 300, y: 120 });
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 360,
          clientY: 120,
        })
      );
    });

    expect(result.current.session?.kind).toBe('group-resize');
    if (result.current.session?.kind !== 'group-resize') {
      throw new Error('Expected group-resize session.');
    }
    expect(result.current.session.guides).toEqual([
      expect.objectContaining({
        orientation: 'vertical',
        position: 366,
      }),
    ]);
    expect(result.current.session.currentPointer).toEqual({ x: 366, y: 120 });
    expect(result.current.renderedGroupBounds).toMatchObject({
      x: 100,
      y: 100,
      width: 266,
      height: 40,
    });
  });

  it('disables unrotated group resize snapping while ctrl is held', () => {
    const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 220, y: 100, width: 80, height: 40 });
    const sibling = createRectangleItem({ id: 'sibling', x: 366, y: 260, width: 80, height: 40 });
    const params = createHookParams({
      document: createDocument([first, second, sibling]),
      selectedNodeIds: [first.id, second.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.beginGroupResize('middle-right', { x: 300, y: 120 });
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mousemove', {
          buttons: 1,
          clientX: 360,
          clientY: 120,
          ctrlKey: true,
        })
      );
    });

    expect(result.current.session?.kind).toBe('group-resize');
    if (result.current.session?.kind !== 'group-resize') {
      throw new Error('Expected group-resize session.');
    }
    expect(result.current.session.guides).toEqual([]);
    expect(result.current.session.currentPointer).toEqual({ x: 360, y: 120 });
    expect(result.current.renderedGroupBounds).toMatchObject({
      x: 100,
      y: 100,
      width: 260,
      height: 40,
    });
  });

  describe('single-item resize snapping', () => {
    // The right edge (180) is dragged to 297, 3 px short of the sibling's left
    // edge (300).
    function resizeTowardsSibling(ctrlKey: boolean) {
      const item = createRectangleItem({ id: 'item', x: 100, y: 100, width: 80, height: 40 });
      const sibling = createRectangleItem({ id: 'sibling', x: 300, y: 300, width: 80, height: 40 });
      const params = createHookParams({
        document: createDocument([item, sibling]),
        selectedNodeIds: [item.id],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));
      const handlePoint = getShapeHandlePoints(item)['middle-right'];

      act(() => {
        result.current.beginResize(item, 'middle-right', handlePoint, 'overlay');
      });
      act(() => {
        window.dispatchEvent(
          new MouseEvent('mousemove', { clientX: 297, clientY: handlePoint.y, buttons: 1, ctrlKey })
        );
      });

      const session = result.current.session;
      if (session?.kind !== 'resize') {
        throw new Error('Expected resize session.');
      }
      return { session, params };
    }

    it('snaps the dragged edge to a sibling and emits the guide', () => {
      const { session, params } = resizeTowardsSibling(false);

      expect(session.previewItem.width).toBe(200);
      expect(session.guides).toEqual([{ orientation: 'vertical', position: 300 }]);
      expect(params.onGuidesChange).toHaveBeenLastCalledWith([
        { orientation: 'vertical', position: 300 },
      ]);
    });

    it('disables that snapping while ctrl is held', () => {
      const { session, params } = resizeTowardsSibling(true);

      expect(session.previewItem.width).toBe(197);
      expect(session.guides).toEqual([]);
      expect(params.onGuidesChange).toHaveBeenLastCalledWith([]);
    });
  });

  it('ignores non-canvas stage mouse downs and clears selection for pan tool clicks', () => {
    const panParams = createHookParams({
      activeTool: 'pan',
    });
    const nonCanvasParams = createHookParams();

    const { result: panResult } = renderHook(() => useCanvasInteractionSession(panParams));
    const { result: nonCanvasResult } = renderHook(() => useCanvasInteractionSession(nonCanvasParams));

    act(() => {
      panResult.current.handleStageMouseDown(makeStageEvent({ x: 50, y: 60 }));
    });
    act(() => {
      nonCanvasResult.current.handleStageMouseDown(makeStageEvent({ x: 50, y: 60 }, 'shape'));
    });

    expect(panParams.onSelectNode).toHaveBeenCalledWith(undefined);
    expect(nonCanvasParams.onSelectNode).not.toHaveBeenCalled();
  });

  it('blocks group drag when any selected item is locked', () => {
    const unlocked = createRectangleItem({ id: 'unlocked', x: 100, y: 100, width: 80, height: 40 });
    const locked = createRectangleItem({ id: 'locked', x: 220, y: 100, width: 80, height: 40, locked: true });
    const params = createHookParams({
      document: createDocument([unlocked, locked]),
      selectedNodeIds: [unlocked.id, locked.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.beginGroupDrag({ x: 200, y: 120 });
    });

    expect(result.current.session).toBeNull();
  });

  it('treats a selected group as locked when a group nested inside it is locked', () => {
    const innerA = createRectangleItem({ id: 'inner-a', x: 100, y: 100, width: 80, height: 40 });
    const innerB = createRectangleItem({ id: 'inner-b', x: 220, y: 100, width: 80, height: 40 });
    const loose = createRectangleItem({ id: 'loose', x: 340, y: 100, width: 80, height: 40 });
    const inner = { ...createGroupNode([innerA, innerB], 'Inner'), id: 'inner', locked: true };
    const outer = { ...createGroupNode([inner, loose], 'Outer'), id: 'outer' };
    const params = createHookParams({
      document: createDocument([outer]),
      selectedNodeIds: [outer.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    expect(result.current.selectionLocked).toBe(true);
    act(() => {
      result.current.beginGroupDrag({ x: 360, y: 120 });
    });
    expect(result.current.session).toBeNull();
  });

  describe('pressing an unselected item that covers the selection', () => {
    const bottom = createRectangleItem({ id: 'bottom', x: 0, y: 0, width: 300, height: 300 });
    const top = createRectangleItem({ id: 'top', x: 100, y: 100, width: 100, height: 100 });
    const elsewhere = createRectangleItem({ id: 'elsewhere', x: 600, y: 600, width: 50, height: 50 });
    const overlap = { x: 150, y: 150 };
    const dragEnd = { x: 190, y: 170 };

    function itemPress(pointer: { x: number; y: number }, overrides: Partial<MouseEvent> = {}) {
      return makeStageEvent(pointer, 'shape', overrides).nativeEvent as MouseEvent;
    }

    type Hook = { current: ReturnType<typeof useCanvasInteractionSession> };

    /** Press `pressed` at the overlap and release without moving. */
    function click(result: Hook, pressed: CanvasItem) {
      act(() => {
        result.current.handleItemPointerDown(pressed, pressed.id, overlap, false, itemPress(overlap));
      });
      act(() => {
        result.current.handleStageMouseUp(makeStageEvent(overlap, 'shape'));
      });
    }

    /** Press `pressed` at the overlap, move to `dragEnd` and release. */
    function drag(result: Hook, pressed: CanvasItem) {
      act(() => {
        result.current.handleItemPointerDown(pressed, pressed.id, overlap, false, itemPress(overlap));
      });
      act(() => {
        result.current.handleStagePointerMove(makeStageEvent(dragEnd, 'shape'));
      });
      act(() => {
        result.current.handleStageMouseUp(makeStageEvent(dragEnd, 'shape'));
      });
    }

    function movedItemIds(params: ReturnType<typeof createHookParams>) {
      const single = params.onUpdateItem.mock.calls.map((call) => call[0] as string);
      return single.sort();
    }

    const cases: Array<{
      name: string;
      nodes: () => CanvasNode[];
      selectedNodeIds: string[];
      moved: string[];
    }> = [
      {
        name: 'a single covered item',
        nodes: () => [bottom, top],
        selectedNodeIds: ['bottom'],
        moved: ['bottom'],
      },
      {
        name: 'a multi-selection with one item covered',
        nodes: () => [bottom, top, elsewhere],
        selectedNodeIds: ['bottom', 'elsewhere'],
        moved: ['bottom', 'elsewhere'],
      },
      {
        name: 'a selected group with one item covered',
        nodes: () => [{ ...createGroupNode([bottom]), id: 'group' }, top],
        selectedNodeIds: ['group'],
        moved: ['bottom'],
      },
      {
        // Drilled into the group: child A is selected, its sibling B covers it.
        name: 'a drilled-in child covered by a sibling',
        nodes: () => [{ ...createGroupNode([bottom, top]), id: 'group' }],
        selectedNodeIds: ['bottom'],
        moved: ['bottom'],
      },
    ];

    for (const testCase of cases) {
      it(`selects the pressed item on a click over ${testCase.name}`, () => {
        const params = createHookParams({
          document: createDocument(testCase.nodes()),
          selectedNodeIds: testCase.selectedNodeIds,
        });
        const { result } = renderHook(() => useCanvasInteractionSession(params));

        act(() => {
          result.current.handleItemPointerDown(top, top.id, overlap, false, itemPress(overlap));
        });
        // Nothing is decided until the button comes back up.
        expect(params.onSelectNode).not.toHaveBeenCalled();
        act(() => {
          result.current.handleStageMouseUp(makeStageEvent(overlap, 'shape'));
        });

        expect(params.onSelectNode).toHaveBeenCalledTimes(1);
        expect(params.onSelectNode).toHaveBeenCalledWith('top');
        expect(params.onUpdateItem).not.toHaveBeenCalled();
        expect(result.current.session).toBeNull();
      });

      it(`moves the selection on a drag from over ${testCase.name}`, () => {
        const params = createHookParams({
          document: createDocument(testCase.nodes()),
          selectedNodeIds: testCase.selectedNodeIds,
        });
        const { result } = renderHook(() => useCanvasInteractionSession(params));

        drag(result, top);

        expect(params.onSelectNode).not.toHaveBeenCalled();
        expect(movedItemIds(params)).toEqual(testCase.moved);
        expect(result.current.session).toBeNull();
      });
    }

    it('selects the pressed item at once when the selection is not under the pointer', () => {
      const params = createHookParams({
        document: createDocument([bottom, top, elsewhere]),
        selectedNodeIds: ['elsewhere'],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.handleItemPointerDown(top, top.id, overlap, false, itemPress(overlap));
      });

      expect(params.onSelectNode).toHaveBeenCalledWith('top');
    });

    it('still adds the pressed item to the selection on shift-press', () => {
      const params = createHookParams({
        document: createDocument([bottom, top]),
        selectedNodeIds: ['bottom'],
        onToggleSelectNode: vi.fn(),
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.handleItemPointerDown(top, top.id, overlap, true, itemPress(overlap, { shiftKey: true }));
      });

      expect(params.onToggleSelectNode).toHaveBeenCalledWith('top');
    });

    it('picks up the pressed item when the selection underneath is locked or a generator', () => {
      const lockedBottom = { ...bottom, id: 'locked-bottom', locked: true };
      const generator = { ...createGeneratorItem('noise', 800, 600), id: 'generator' };
      for (const [under, id] of [[lockedBottom, 'locked-bottom'], [generator, 'generator']] as const) {
        const params = createHookParams({
          document: createDocument([under, top]),
          selectedNodeIds: [id],
        });
        const { result } = renderHook(() => useCanvasInteractionSession(params));

        drag(result, top);

        expect(params.onSelectNode).toHaveBeenCalledWith('top');
        expect(movedItemIds(params)).toEqual(['top']);
      }
    });

    it('addresses the pressed item, not the covered selection, on double-click', () => {
      const topImage = createImageItem({
        src: 'data:image/png;base64,AAA',
        mimeType: 'image/png',
        originalWidth: 100,
        originalHeight: 100,
      });
      topImage.id = 'top';
      topImage.x = 100;
      topImage.y = 100;
      topImage.width = 100;
      topImage.height = 100;
      const params = createHookParams({
        document: createDocument([bottom, topImage]),
        selectedNodeIds: ['bottom'],
      });
      const { result, rerender } = renderHook((props) => useCanvasInteractionSession(props), {
        initialProps: params,
      });

      // First click of the pair selects the top image...
      click(result, topImage);
      expect(params.onSelectNode).toHaveBeenCalledWith('top');
      rerender({ ...params, selectedNodeIds: ['top'] });

      // ...and the second opens its crop.
      act(() => {
        result.current.handleItemDoubleClick(topImage);
      });
      expect(result.current.cropSession?.itemId).toBe('top');
    });
  });

  describe('alt-click selection cycling', () => {
    const bottom = createRectangleItem({ id: 'bottom', x: 0, y: 0, width: 300, height: 300 });
    const lockedMiddle = createRectangleItem({
      id: 'locked-middle',
      x: 50,
      y: 50,
      width: 200,
      height: 200,
      locked: true,
    });
    const top = createRectangleItem({ id: 'top', x: 100, y: 100, width: 100, height: 100 });
    const overlap = { x: 150, y: 150 };
    const altClick = { altKey: true } as Partial<MouseEvent>;

    function altItemPress(pointer: { x: number; y: number }) {
      return makeStageEvent(pointer, 'shape', altClick).nativeEvent as MouseEvent;
    }

    it('selects the item under the pointer without starting a drag when nothing there is selected', () => {
      const params = createHookParams({ document: createDocument([bottom, lockedMiddle, top]) });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.handleItemPointerDown(top, top.id, overlap, false, altItemPress(overlap));
      });

      expect(params.onSelectNode).toHaveBeenCalledTimes(1);
      expect(params.onSelectNode).toHaveBeenCalledWith('top');
      expect(result.current.session).toBeNull();

      // Moving with the button still down must not pick the item up.
      act(() => {
        result.current.handleStagePointerMove(makeStageEvent({ x: 190, y: 190 }, 'shape', altClick));
      });
      expect(result.current.session).toBeNull();
      expect(params.onUpdateItem).not.toHaveBeenCalled();
    });

    it('steps to the locked item underneath when the pressed item is already selected', () => {
      const params = createHookParams({
        document: createDocument([bottom, lockedMiddle, top]),
        selectedNodeIds: ['top'],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.handleItemPointerDown(top, top.id, overlap, false, altItemPress(overlap));
      });

      expect(params.onSelectNode).toHaveBeenCalledTimes(1);
      expect(params.onSelectNode).toHaveBeenCalledWith('locked-middle');
      expect(result.current.session).toBeNull();
    });

    it('wraps from the bottom of the stack back to the top', () => {
      const params = createHookParams({
        document: createDocument([bottom, lockedMiddle, top]),
        selectedNodeIds: ['bottom'],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.handleItemPointerDown(top, top.id, overlap, false, altItemPress(overlap));
      });

      expect(params.onSelectNode).toHaveBeenCalledWith('top');
    });

    it('selects a locked item from a canvas-surface press, which is where clicks on locked items land', () => {
      const params = createHookParams({ document: createDocument([lockedMiddle]) });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.handleStageMouseDown(makeStageEvent(overlap, 'canvas-background', altClick));
      });

      expect(params.onSelectNode).toHaveBeenCalledTimes(1);
      expect(params.onSelectNode).toHaveBeenCalledWith('locked-middle');

      // No marquee may follow the press.
      act(() => {
        result.current.handleStagePointerMove(makeStageEvent({ x: 240, y: 240 }, 'canvas-background', altClick));
      });
      expect(result.current.session).toBeNull();
    });

    it('behaves like a plain blank-canvas click when nothing is under the pointer', () => {
      const params = createHookParams({
        document: createDocument([top]),
        selectedNodeIds: ['top'],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.handleStageMouseDown(makeStageEvent({ x: 600, y: 600 }, 'canvas-background', altClick));
      });

      expect(params.onSelectNode).toHaveBeenCalledTimes(1);
      expect(params.onSelectNode).toHaveBeenCalledWith(undefined);
    });

    it('leaves a plain click on a locked item alone', () => {
      const params = createHookParams({ document: createDocument([lockedMiddle]) });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.handleStageMouseDown(makeStageEvent(overlap, 'canvas-background'));
      });

      expect(params.onSelectNode).toHaveBeenCalledTimes(1);
      expect(params.onSelectNode).toHaveBeenCalledWith(undefined);
    });

    it('does not cycle with a non-select tool or the middle button', () => {
      const createParams = createHookParams({
        activeTool: 'rectangle',
        document: createDocument([lockedMiddle]),
      });
      const middleParams = createHookParams({ document: createDocument([lockedMiddle]) });
      const { result: createResult } = renderHook(() => useCanvasInteractionSession(createParams));
      const { result: middleResult } = renderHook(() => useCanvasInteractionSession(middleParams));

      act(() => {
        createResult.current.handleStageMouseDown(makeStageEvent(overlap, 'canvas-background', altClick));
      });
      act(() => {
        middleResult.current.handleStageMouseDown(
          makeStageEvent(overlap, 'canvas-background', { altKey: true, button: 1 }),
        );
      });

      expect(createParams.onSelectNode).not.toHaveBeenCalledWith('locked-middle');
      expect(createResult.current.session?.kind).toBe('create');
      expect(middleParams.onSelectNode).not.toHaveBeenCalledWith('locked-middle');
    });

    it('commits an open crop session before moving the selection on', () => {
      const image = createImageItem({
        src: 'data:image/png;base64,AAA',
        mimeType: 'image/png',
        originalWidth: 160,
        originalHeight: 90,
      });
      image.id = 'cropping-image';
      image.x = 600;
      image.y = 600;
      const params = createHookParams({
        document: createDocument([lockedMiddle, image]),
        selectedNodeIds: [image.id],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.handleItemDoubleClick(image);
      });
      expect(result.current.cropSession).not.toBeNull();

      act(() => {
        result.current.handleStageMouseDown(makeStageEvent(overlap, 'canvas-background', altClick));
      });

      expect(result.current.cropSession).toBeNull();
      expect(params.onSelectNode).toHaveBeenCalledWith('locked-middle');
    });
  });

  describe('a gesture whose release is lost', () => {
    function startDrag() {
      const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
      const params = createHookParams({
        document: createDocument([rect]),
        selectedNodeIds: [rect.id],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));
      act(() => {
        result.current.beginDrag(rect, { x: 220, y: 140 });
      });
      act(() => {
        result.current.handleStagePointerMove(makeStageEvent({ x: 260, y: 160 }, 'item'));
      });
      expect(result.current.session?.kind).toBe('drag');
      return { params, result };
    }

    function expectCancelled({ params, result }: ReturnType<typeof startDrag>) {
      expect(result.current.session).toBeNull();
      // Later buttonless moves and a fresh click commit nothing at the cursor.
      act(() => {
        result.current.handleStagePointerMove(makeStageEvent({ x: 700, y: 600 }, 'item', { buttons: 0 }));
      });
      expect(result.current.session).toBeNull();
      act(() => {
        result.current.handleStageMouseDown(makeStageEvent({ x: 700, y: 600 }));
      });
      act(() => {
        result.current.handleStageMouseUp(makeStageEvent({ x: 700, y: 600 }, 'canvas-background', { buttons: 0 }));
      });
      expect(params.onUpdateItem).not.toHaveBeenCalled();
      expect(params.onSelectNode).toHaveBeenCalledWith(undefined);
    }

    it('is cancelled when the window loses focus', () => {
      const hook = startDrag();
      act(() => {
        window.dispatchEvent(new Event('blur'));
      });
      expectCancelled(hook);
    });

    it('is cancelled on pointercancel', () => {
      const hook = startDrag();
      act(() => {
        window.dispatchEvent(new Event('pointercancel'));
      });
      expectCancelled(hook);
    });

    it('is cancelled by a stage move with no button held', () => {
      const hook = startDrag();
      act(() => {
        hook.result.current.handleStagePointerMove(makeStageEvent({ x: 600, y: 540 }, 'item', { buttons: 0 }));
      });
      expectCancelled(hook);
    });

    it('is cancelled by a window move outside the stage with no button held', () => {
      const hook = startDrag();
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { buttons: 0, clientX: 1200, clientY: 160 }));
      });
      expectCancelled(hook);
    });

    it('puts a crop gesture back where it started and stays in crop mode', () => {
      const image = {
        ...createImageItem({
          src: 'data:image/png;base64,AAA',
          mimeType: 'image/png',
          x: 100,
          y: 100,
          width: 200,
          height: 100,
          originalWidth: 200,
          originalHeight: 100,
        }),
        id: 'image',
      };
      const params = createHookParams({
        document: createDocument([image]),
        selectedNodeIds: [image.id],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));
      act(() => {
        result.current.handleItemDoubleClick(image);
      });
      const before = result.current.cropSession?.previewItem;
      expect(before).toBeDefined();
      act(() => {
        result.current.beginCropResize('bottom-right', { x: 300, y: 200 });
      });
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 1200, clientY: 400 }));
      });
      expect(result.current.cropSession?.previewItem).not.toEqual(before);
      act(() => {
        window.dispatchEvent(new Event('blur'));
      });
      expect(result.current.cropSession?.activeInteraction).toBeNull();
      expect(result.current.cropSession?.previewItem).toEqual(before);
      expect(params.onUpdateItem).not.toHaveBeenCalled();
    });
  });

  // Chromium sends a disabled control (Reset crop, say) the pointerup of a
  // release over it but no mouseup, and the next move has no button held.
  describe('a release that arrives as a pointerup with no mouseup', () => {
    function pointerUp(clientX: number, clientY: number, init: PointerEventInit = {}) {
      act(() => {
        window.dispatchEvent(new PointerEvent('pointerup', { clientX, clientY, button: 0, buttons: 0, ...init }));
      });
    }

    function buttonlessMove(hook: { result: { current: ReturnType<typeof useCanvasInteractionSession> } }) {
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { buttons: 0, clientX: 700, clientY: 600 }));
      });
      act(() => {
        hook.result.current.handleStagePointerMove(makeStageEvent({ x: 60, y: 60 }, 'canvas-background', { buttons: 0 }));
      });
    }

    it('ends a crop drag where its last move left it, and the move after it keeps the drag', () => {
      const image = {
        ...createImageItem({
          src: 'data:image/png;base64,AAA',
          mimeType: 'image/png',
          x: 100,
          y: 100,
          width: 200,
          height: 100,
          originalWidth: 200,
          originalHeight: 100,
        }),
        id: 'image',
      };
      const params = createHookParams({
        document: createDocument([image]),
        selectedNodeIds: [image.id],
      });
      const hook = renderHook(() => useCanvasInteractionSession(params));
      const { result } = hook;
      act(() => {
        result.current.handleItemDoubleClick(image);
      });
      const before = result.current.cropSession?.previewItem;
      act(() => {
        result.current.beginCropPan({ x: 200, y: 150 }, 'overlay');
      });
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 260, clientY: 170, ctrlKey: true }));
      });
      const dragged = result.current.cropSession?.previewItem;
      expect(dragged).not.toEqual(before);

      // Chromium's mouse events carry the pointer's coordinates floored; the
      // release reads them as the mouseup would, so it moves nothing.
      pointerUp(260.7, 170.4, { ctrlKey: true });

      expect(result.current.cropSession?.activeInteraction).toBeNull();
      expect(result.current.cropSession?.previewItem).toEqual(dragged);
      expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
      expect(params.onUpdateItem).toHaveBeenCalledWith(
        image.id,
        expect.objectContaining({ sourceTransform: dragged?.sourceTransform }),
      );

      buttonlessMove(hook);
      // A mouseup after the pointerup (an enabled control's release) ends
      // nothing a second time.
      act(() => {
        window.dispatchEvent(new MouseEvent('mouseup', { clientX: 400, clientY: 300, ctrlKey: true }));
      });
      expect(result.current.cropSession?.previewItem).toEqual(dragged);
      expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
    });

    it('commits a drag released outside the stage, once', () => {
      const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
      const params = createHookParams({
        document: createDocument([rect]),
        selectedNodeIds: [rect.id],
      });
      const hook = renderHook(() => useCanvasInteractionSession(params));
      act(() => {
        hook.result.current.beginDrag(rect, { x: 220, y: 140 });
      });
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 300, clientY: 180, ctrlKey: true }));
      });

      // Another pointer's release (a second finger) does not end the drag.
      pointerUp(300, 180, { ctrlKey: true, isPrimary: false, pointerId: 2 });
      expect(hook.result.current.session?.kind).toBe('drag');

      pointerUp(300.6, 180.5, { ctrlKey: true });

      expect(hook.result.current.session).toBeNull();
      expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
      expect(params.onUpdateItem).toHaveBeenCalledWith(rect.id, expect.objectContaining({ x: 280, y: 160 }));

      buttonlessMove(hook);
      act(() => {
        window.dispatchEvent(new MouseEvent('mouseup', { clientX: 400, clientY: 300 }));
      });
      expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
    });

    it('leaves a release inside the stage to the stage, which ends it first', () => {
      const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
      const params = createHookParams({
        document: createDocument([rect]),
        selectedNodeIds: [rect.id],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));
      act(() => {
        result.current.beginDrag(rect, { x: 220, y: 140 });
      });
      act(() => {
        result.current.handleStageMouseUp(makeStageEvent({ x: 260.5, y: 160.5 }, 'item', { ctrlKey: true }));
      });
      expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
      expect(params.onUpdateItem).toHaveBeenCalledWith(rect.id, expect.objectContaining({ x: 240.5, y: 140.5 }));

      pointerUp(260.5, 160.5, { ctrlKey: true });
      expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
    });
  });

  describe('locked selections', () => {
    it('refuses to resize, rotate or drag a selected locked item', () => {
      const locked = createRectangleItem({ id: 'locked', x: 100, y: 100, width: 80, height: 40, locked: true });
      const params = createHookParams({
        document: createDocument([locked]),
        selectedNodeIds: [locked.id],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      expect(result.current.selectionLocked).toBe(true);

      act(() => {
        result.current.beginResize(locked, 'bottom-right', { x: 180, y: 140 });
      });
      expect(result.current.session).toBeNull();

      act(() => {
        result.current.beginRotate(locked, { x: 140, y: 60 });
      });
      expect(result.current.session).toBeNull();

      act(() => {
        result.current.beginDrag(locked, { x: 140, y: 120 });
      });
      expect(result.current.session).toBeNull();
    });

    it('refuses to move the endpoints of a selected locked line', () => {
      const line = createLineItem({ id: 'locked-line', x: 100, y: 100, locked: true });
      const params = createHookParams({
        document: createDocument([line]),
        selectedNodeIds: [line.id],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.beginPolygonVertexHandle(line, 1, line.vertices[1]);
      });
      expect(result.current.session).toBeNull();

      act(() => {
        result.current.beginPolygonEdgeInsert(line, 0, { x: 220, y: 112 });
      });
      expect(result.current.session).toBeNull();
    });

    it('refuses to move or insert vertices on a selected locked polygon', () => {
      const polygon = createPolygonItem({ id: 'locked-polygon', locked: true });
      const params = createHookParams({
        document: createDocument([polygon]),
        selectedNodeIds: [polygon.id],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      act(() => {
        result.current.beginPolygonVertexHandle(polygon, 0, polygon.vertices[0]);
      });
      expect(result.current.session).toBeNull();

      act(() => {
        result.current.beginPolygonEdgeInsert(polygon, 0, polygon.vertices[0]);
      });
      expect(result.current.session).toBeNull();
    });

    it('refuses group resize and rotate when any selected item is locked', () => {
      const unlocked = createRectangleItem({ id: 'unlocked', x: 100, y: 100, width: 80, height: 40 });
      const locked = createRectangleItem({ id: 'locked', x: 220, y: 100, width: 80, height: 40, locked: true });
      const params = createHookParams({
        document: createDocument([unlocked, locked]),
        selectedNodeIds: [unlocked.id, locked.id],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      expect(result.current.selectionLocked).toBe(true);

      act(() => {
        result.current.beginGroupResize('bottom-right', { x: 300, y: 140 });
      });
      expect(result.current.session).toBeNull();

      act(() => {
        result.current.beginGroupRotate({ x: 200, y: 60 });
      });
      expect(result.current.session).toBeNull();
    });

    describe('body drags', () => {
      function pressAndDrag(nodes: CanvasNode[], selectedNodeIds: string[], item: CanvasItem, nodeId: string) {
        const params = createHookParams({
          document: createDocument(nodes),
          selectedNodeIds,
          onToggleSelectNode: vi.fn(),
          onUpdateItems: vi.fn(),
        });
        const { result } = renderHook(() => useCanvasInteractionSession(params));
        act(() => {
          result.current.handleItemPointerDown(item, nodeId, { x: 120, y: 120 }, false);
        });
        act(() => {
          result.current.handleStagePointerMove(makeStageEvent({ x: 220, y: 220 }, 'item'));
        });
        const sessionDuringDrag = result.current.session;
        act(() => {
          result.current.handleStageMouseUp(makeStageEvent({ x: 220, y: 220 }, 'item'));
        });
        return {
          params,
          sessionDuringDrag,
          updates: [...params.onUpdateItems!.mock.calls, ...params.onUpdateItem.mock.calls],
        };
      }

      function lockedGroup() {
        const a = createRectangleItem({ id: 'a', x: 100, y: 100, width: 80, height: 40 });
        const b = createRectangleItem({ id: 'b', x: 300, y: 100, width: 80, height: 40 });
        return { a, group: { ...createGroupNode([a, b]), id: 'g', locked: true } };
      }

      it('does not move a selected locked group dragged by a child, and keeps it selected', () => {
        const { a, group } = lockedGroup();
        const { params, sessionDuringDrag, updates } = pressAndDrag([group], ['g'], a, 'g');
        expect(sessionDuringDrag).toBeNull();
        expect(updates).toEqual([]);
        expect(params.onSelectNode).not.toHaveBeenCalled();
      });

      it('selects an unselected locked group on a press-drag without picking it up', () => {
        const { a, group } = lockedGroup();
        const { params, sessionDuringDrag, updates } = pressAndDrag([group], [], a, 'g');
        expect(sessionDuringDrag).toBeNull();
        expect(updates).toEqual([]);
        expect(params.onSelectNode).toHaveBeenCalledWith('g');
      });

      it('does not pick up an unselected group that holds a locked item', () => {
        const a = createRectangleItem({ id: 'a', x: 100, y: 100, width: 80, height: 40 });
        const b = createRectangleItem({ id: 'b', x: 300, y: 100, width: 80, height: 40, locked: true });
        const group = { ...createGroupNode([a, b]), id: 'g' };
        const { sessionDuringDrag, updates } = pressAndDrag([group], [], a, 'g');
        expect(sessionDuringDrag).toBeNull();
        expect(updates).toEqual([]);
      });

      it('does not move a multi-selection holding a locked item when its unlocked member is dragged', () => {
        const a = createRectangleItem({ id: 'a', x: 100, y: 100, width: 80, height: 40 });
        const b = createRectangleItem({ id: 'b', x: 300, y: 100, width: 80, height: 40, locked: true });
        const { params, sessionDuringDrag, updates } = pressAndDrag([a, b], ['a', 'b'], a, 'a');
        expect(sessionDuringDrag).toBeNull();
        expect(updates).toEqual([]);
        expect(params.onSelectNode).not.toHaveBeenCalled();
      });
    });

    it('still transforms an unlocked selection', () => {
      const unlocked = createRectangleItem({ id: 'unlocked', x: 100, y: 100, width: 80, height: 40 });
      const params = createHookParams({
        document: createDocument([unlocked]),
        selectedNodeIds: [unlocked.id],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      expect(result.current.selectionLocked).toBe(false);

      act(() => {
        result.current.beginResize(unlocked, 'bottom-right', { x: 180, y: 140 });
      });

      expect(result.current.session?.kind).toBe('resize');
    });
  });

  describe('generator selections', () => {
    it('refuses to resize, rotate or drag a selected generator', () => {
      const generator = { ...createGeneratorItem('noise', 1024, 1024), id: 'generator' };
      const params = createHookParams({
        document: createDocument([generator]),
        selectedNodeIds: [generator.id],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      expect(result.current.selectionHasGenerator).toBe(true);
      expect(result.current.selectionLocked).toBe(false);

      // The handle callbacks are typed for shapes; the overlay reaches them
      // with whatever item is selected.
      const asShape = generator as unknown as Parameters<typeof result.current.beginResize>[0];
      act(() => {
        result.current.beginResize(asShape, 'bottom-right', { x: 1024, y: 1024 });
      });
      expect(result.current.session).toBeNull();

      act(() => {
        result.current.beginRotate(asShape, { x: 512, y: -20 });
      });
      expect(result.current.session).toBeNull();

      act(() => {
        result.current.beginDrag(generator, { x: 512, y: 512 });
      });
      expect(result.current.session).toBeNull();
    });

    it('refuses group drag, resize and rotate when the selection includes a generator', () => {
      const generator = { ...createGeneratorItem('noise', 1024, 1024), id: 'generator' };
      const rectangle = createRectangleItem({ id: 'rectangle', x: 100, y: 100, width: 80, height: 40 });
      const params = createHookParams({
        document: createDocument([generator, rectangle]),
        selectedNodeIds: [generator.id, rectangle.id],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      expect(result.current.selectionHasGenerator).toBe(true);

      act(() => {
        result.current.beginGroupDrag({ x: 500, y: 500 });
      });
      expect(result.current.session).toBeNull();

      act(() => {
        result.current.beginGroupResize('bottom-right', { x: 1024, y: 1024 });
      });
      expect(result.current.session).toBeNull();

      act(() => {
        result.current.beginGroupRotate({ x: 512, y: -20 });
      });
      expect(result.current.session).toBeNull();
    });

    describe('shift-click on a selection that holds a generator', () => {
      function shiftClick(nodes: CanvasNode[], selectedNodeIds: string[], item: CanvasItem, nodeId: string) {
        const params = createHookParams({
          document: createDocument(nodes),
          selectedNodeIds,
          onToggleSelectNode: vi.fn(),
        });
        const { result } = renderHook(() => useCanvasInteractionSession(params));
        const pointer = { x: 400, y: 400 };
        act(() => {
          result.current.handleItemPointerDown(item, nodeId, pointer, true);
        });
        act(() => {
          result.current.handleStageMouseUp(makeStageEvent(pointer, 'item', { shiftKey: true }));
        });
        return params;
      }

      it('removes a selected generator from the selection', () => {
        const generator = { ...createGeneratorItem('noise', 800, 600), id: 'generator' };
        const rectangle = createRectangleItem({ id: 'rectangle', x: 10, y: 10, width: 50, height: 50 });
        const params = shiftClick([generator, rectangle], ['rectangle', 'generator'], generator, 'generator');
        expect(params.onSelectNode).not.toHaveBeenCalled();
        expect(params.onToggleSelectNode).toHaveBeenCalledWith('generator');
      });

      it('removes a selected group that holds a generator from the selection', () => {
        const generator = { ...createGeneratorItem('noise', 800, 600), id: 'generator' };
        const inGroup = createRectangleItem({ id: 'in-group', x: 350, y: 350, width: 100, height: 100 });
        const group = { ...createGroupNode([generator, inGroup]), id: 'group' };
        const rectangle = createRectangleItem({ id: 'rectangle', x: 10, y: 10, width: 50, height: 50 });
        const params = shiftClick([group, rectangle], ['rectangle', 'group'], inGroup, 'group');
        expect(params.onSelectNode).not.toHaveBeenCalled();
        expect(params.onToggleSelectNode).toHaveBeenCalledWith('group');
      });

      it('removes the other member of the selection, not the generator', () => {
        const generator = { ...createGeneratorItem('noise', 800, 600), id: 'generator' };
        const rectangle = createRectangleItem({ id: 'rectangle', x: 350, y: 350, width: 100, height: 100 });
        const params = shiftClick([generator, rectangle], ['rectangle', 'generator'], rectangle, 'rectangle');
        expect(params.onSelectNode).not.toHaveBeenCalled();
        expect(params.onToggleSelectNode).toHaveBeenCalledWith('rectangle');
      });
    });

    it('reports no generator for an ordinary selection', () => {
      const rectangle = createRectangleItem({ id: 'rectangle', x: 100, y: 100, width: 80, height: 40 });
      const params = createHookParams({
        document: createDocument([rectangle]),
        selectedNodeIds: [rectangle.id],
      });
      const { result } = renderHook(() => useCanvasInteractionSession(params));

      expect(result.current.selectionHasGenerator).toBe(false);
    });
  });
});
