import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { countedPress, doubleClickThroughHook, leftDown } from '../../../test/scenePress';
import type { StagePointerEvent, StageHandle } from './stageTypes';
import { useCanvasInteractionSession } from './useCanvasInteractionSession';
import { getShapeHandlePoints } from './interactionGeometry';
import {
  createDefaultProjectDocument,
  createImageItem,
  createRectangleItem,
} from '../../document/documentDefaults';
import type {
  CanvasNode,
  CanvasTool,
  ProjectDocument,
} from '../../document/documentTypes';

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
  const handle: StageHandle = {
    getSceneRoot: () => null,
    pickSceneNode: () => null,
    getCanvasElement() {
      return {
        getBoundingClientRect: () => bounds,
      } as unknown as HTMLCanvasElement;
    },
    async exportToDataURL() {
      return '';
    },
  };

  return {
    ref: {
      current: handle,
    } as React.RefObject<StageHandle | null>,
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
): StagePointerEvent {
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
    onToggleSelectNode: vi.fn(),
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

// The hook's listeners and event sources, as hook tests beside the gesture
// machine's table tests (E9 ledger in docs/reviews/progress/pr-13b.md): the
// wiring the types document's section 6 names (PR 3's window pointerup, blur
// and pointercancel, the listeners added once, the marquee's first move
// without a frame, Escape's consumed and inEditableField), and the four
// inside-stage move-source tests kept until 4.5 removes the second move
// source. Every other test of the old hook test is a row of a
// gesture.<topic>.test.ts file, a derived value
// (useCanvasInteractionSession.derived.test.tsx), or was deleted.
describe('useCanvasInteractionSession: listeners and event sources', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });


  it('adds its window listeners once for a gesture, not again on each render of it', () => {
    const item = createRectangleItem({ x: 200, y: 120, width: 240, height: 120 });
    const params = createHookParams({ document: createDocument([item]), selectedNodeIds: [item.id] });
    const { result, rerender } = renderHook(() => useCanvasInteractionSession(params));
    const addListener = vi.spyOn(window, 'addEventListener');

    act(() => {
      result.current.press({ kind: 'item', itemId: item.id, nodeId: item.id }, leftDown(), { x: 300, y: 180 });
    });
    rerender();
    rerender();

    const added = (type: string) => addListener.mock.calls.filter(([added]) => added === type).length;
    expect(added('mousemove')).toBe(1);
    expect(added('pointerup')).toBe(1);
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
      selectedNodeIds: [item.id],
      stageRef: stageRef.ref,
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    act(() => {
      result.current.press({ kind: 'item', itemId: item.id, nodeId: item.id }, leftDown(), { x: 300, y: 180 });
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

    it('holds the marquee state from the press through its first move, without waiting for a frame', () => {
      const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
      const syncRequestAnimationFrame = globalThis.requestAnimationFrame;
      // Hold frames back, as a browser does until the next paint.
      vi.stubGlobal('requestAnimationFrame', () => 1);
      try {
        const { result } = renderWithLiveSelection(createDocument([first]));

        act(() => {
          result.current.press({ kind: 'canvas', surface: true }, leftDown(), { x: 90, y: 90 });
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
      selectedNodeIds: [item.id],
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
      result.current.press({ kind: 'item', itemId: item.id, nodeId: item.id }, leftDown(), { x: 220, y: 140 });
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
      result.current.press({ kind: 'handle', owner: { itemId: item.id }, handle: 'middle-right' }, leftDown(), handlePoint);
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

    doubleClickThroughHook(() => result.current.press, { kind: 'item', itemId: image.id, nodeId: image.id }, { x: 40, y: 40 });

    expect(result.current.cropMode).not.toBeNull();

    act(() => {
      window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    expect(result.current.cropMode).toBeNull();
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

    doubleClickThroughHook(() => result.current.press, { kind: 'item', itemId: image.id, nodeId: image.id }, { x: 40, y: 40 });
    expect(result.current.cropMode).not.toBeNull();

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

      expect(result.current.cropMode).not.toBeNull();
      expect(fromInput.defaultPrevented).toBe(false);

      act(() => {
        plainTarget.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
      });

      expect(result.current.cropMode).toBeNull();
      expect(params.onUpdateItem).not.toHaveBeenCalled();
    } finally {
      input.remove();
      plainTarget.remove();
    }
  });

  // The crop overlay starts every crop gesture, and the stage hands it no
  // moves: the window's moves advance it inside the stage as well as outside.
  it('advances a crop gesture from window moves inside the stage', () => {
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
    image.crop = { x: 20, y: 0, width: 100, height: 50 };
    const params = createHookParams({
      document: createDocument([image]),
      selectedNodeIds: [image.id],
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));

    doubleClickThroughHook(() => result.current.press, { kind: 'item', itemId: image.id, nodeId: image.id }, { x: 60, y: 30 });
    act(() => {
      countedPress(result.current.press, { kind: 'crop-frame-handle', handle: 'middle-right' }, { x: 120, y: 35 }, leftDown());
    });
    // The fixture's stage spans 0 to 100 on both axes.
    act(() => {
      window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 90, clientY: 35, ctrlKey: true }));
    });

    expect(result.current.cropMode?.previewItem.width).toBeCloseTo(70, 10);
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
        result.current.press({ kind: 'item', itemId: rect.id, nodeId: rect.id }, leftDown(), { x: 220, y: 140 });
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
        result.current.press({ kind: 'canvas', surface: true }, leftDown(), { x: 700, y: 600 });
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
      doubleClickThroughHook(() => result.current.press, { kind: 'item', itemId: image.id, nodeId: image.id }, { x: 50, y: 50 });
      const before = result.current.cropMode?.previewItem;
      act(() => {
        countedPress(result.current.press, { kind: 'crop-image' }, { x: 200, y: 150 }, leftDown());
      });
      act(() => {
        window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 260, clientY: 170, ctrlKey: true }));
      });
      const dragged = result.current.cropMode?.previewItem;
      expect(dragged).not.toEqual(before);

      // Chromium's mouse events carry the pointer's coordinates floored; the
      // release reads them as the mouseup would, so it moves nothing.
      pointerUp(260.7, 170.4, { ctrlKey: true });

      expect(result.current.cropDrag).toBeNull();
      expect(result.current.cropMode?.previewItem).toEqual(dragged);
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
      expect(result.current.cropMode?.previewItem).toEqual(dragged);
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
        hook.result.current.press({ kind: 'item', itemId: rect.id, nodeId: rect.id }, leftDown(), { x: 220, y: 140 });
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
        result.current.press({ kind: 'item', itemId: rect.id, nodeId: rect.id }, leftDown(), { x: 220, y: 140 });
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

  // Today's chord rule (pinned before 4.5, call 11): a second button's release
  // inside the stage reaches the hook as the stage's pointermove, with that
  // event's keys, then the window's mouseup at whole pixels. The drag stores
  // the move's keys and resolves its release with them.
  it('ends a drag at a chord release inside the stage: a move with its keys, then a floored release with the stored keys', () => {
    const stageRef = makeStageRef();
    stageRef.setBounds({ right: 1000, bottom: 1000, width: 1000, height: 1000 });
    const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
    const params = createHookParams({
      document: createDocument([rect]),
      selectedNodeIds: [rect.id],
      stageRef: stageRef.ref,
    });
    const { result } = renderHook(() => useCanvasInteractionSession(params));
    act(() => {
      result.current.press({ kind: 'item', itemId: rect.id, nodeId: rect.id }, leftDown(), { x: 220, y: 140 });
    });
    // The right button goes down: a move, no Shift.
    act(() => {
      result.current.handleStagePointerMove(makeStageEvent({ x: 240.4, y: 145.2 }, 'item', { buttons: 3 }));
    });
    // Shift goes down, then the right button comes up: the chord's move carries
    // Shift, and the window's mouseup follows at whole pixels.
    act(() => {
      result.current.handleStagePointerMove(makeStageEvent({ x: 260.6, y: 150.7 }, 'item', { buttons: 1, shiftKey: true }));
    });
    act(() => {
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 260, clientY: 150, button: 2, buttons: 1, shiftKey: true }));
    });

    // Floored (260, 150) with Shift's axis lock: x moves by 40, y stays.
    expect(result.current.session).toBeNull();
    expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
    expect(params.onUpdateItem).toHaveBeenCalledWith(rect.id, expect.objectContaining({ x: 240, y: 120 }));
  });
});
