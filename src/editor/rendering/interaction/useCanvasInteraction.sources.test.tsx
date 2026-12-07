import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { countedPress, doubleClickThroughHook, IGNORE_EFFECTS, leftDown, mouseDown, NO_KEYS, PLAIN_VIEWPORT, pointerMove, pointerUp, runThrough } from '../../../test/scenePress';
import type { StageHandle } from './stageTypes';
import { useCanvasInteraction } from './useCanvasInteraction';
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
  let hasCanvas = true;
  const handle: StageHandle = {
    getSceneRoot: () => null,
    pickSceneNode: () => null,
    getCanvasElement() {
      return hasCanvas ? ({ getBoundingClientRect: () => bounds } as unknown as HTMLCanvasElement) : null;
    },
    async exportToCanvas() {
      return document.createElement('canvas');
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
    dropCanvas() {
      hasCanvas = false;
    },
  };
}

/** A stage spanning 0 to 1000 on both axes, so the points of a test are on the canvas. */
function bigStage() {
  const stageRef = makeStageRef();
  stageRef.setBounds({ right: 1000, bottom: 1000, width: 1000, height: 1000 });
  return stageRef;
}

function createDocument(nodes: CanvasNode[]) {
  return {
    ...createDefaultProjectDocument(),
    nodes,
  } satisfies ProjectDocument;
}

/** The editor the hook is handed, and a spy for each effect's action. */
function createHookParamsBase() {
  const stageRef = makeStageRef();

  return {
    ...IGNORE_EFFECTS,
    activeTool: 'select' as CanvasTool,
    document: createDefaultProjectDocument(),
    selectedNodeIds: [] as string[],
    documentId: 'document',
    onSelectNode: vi.fn(),
    onSelectNodes: vi.fn(),
    onToggleSelectNode: vi.fn(),
    onUpdateItem: vi.fn(),
    onAddItem: vi.fn(),
    onSetActiveTool: vi.fn(),
    stageRef: stageRef.ref,
    viewport: PLAIN_VIEWPORT,
  };
}

type HookParams = ReturnType<typeof createHookParamsBase>;

function createHookParams(overrides: Partial<HookParams>) {
  return {
    ...createHookParamsBase(),
    ...overrides,
  };
}

/** The hook on those params, with no key held. */
const useHookOn = (params: HookParams) =>
  useCanvasInteraction({
    tool: params.activeTool,
    document: params.document,
    documentId: params.documentId,
    selectedNodeIds: params.selectedNodeIds,
    spaceHeld: false,
    altHeld: false,
    vertexSelection: null,
    viewport: params.viewport,
    readPan: () => params.viewport.pan,
    stageRef: params.stageRef,
    run: runThrough(params),
  });

const CTRL = { ...NO_KEYS, ctrlKey: true };

// The hook's listeners and its one event source (4.5, 3b): the window's
// pointermove, pointerup, pointercancel and blur, the press counter, and
// Escape (section 6 of the types document; E9 ledger in
// docs/reviews/progress/pr-13b.md). Every other test of the old hook test is
// a row of a gesture.<topic>.test.ts file, a derived value
// (stageView.test.ts, read from the stage view), or was deleted.
describe('useCanvasInteraction: listeners and event sources', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('adds its listeners once, at mount, and none during a gesture', () => {
    const item = createRectangleItem({ x: 200, y: 120, width: 240, height: 120 });
    const params = createHookParams({ document: createDocument([item]), selectedNodeIds: [item.id] });
    const addListener = vi.spyOn(window, 'addEventListener');
    const { result, rerender } = renderHook(() => useHookOn(params));
    const added = (type: string) => addListener.mock.calls.filter(([added]) => added === type).length;
    expect(added('pointermove')).toBe(1);
    expect(added('pointerup')).toBe(1);
    const atMount = addListener.mock.calls.length;

    act(() => {
      result.current.press({ kind: 'item', itemId: item.id, nodeId: item.id }, leftDown(), { x: 300, y: 180 });
    });
    rerender();
    rerender();

    expect(addListener.mock.calls.length).toBe(atMount);
    expect(added('mousemove')).toBe(0);
    expect(added('mouseup')).toBe(0);
  });

  // The counter is a capture-phase window listener (D2, "Stays"): it numbers
  // a press before the target the scene listens on reports it. Reported first
  // and numbered after, the first press would read the number before its own,
  // and a report with no pointerdown of its own would pair with it.
  it('numbers a press before the scene reports it', () => {
    const image = createImageItem({ src: 'data:image/png;base64,AAA', mimeType: 'image/png', originalWidth: 160, originalHeight: 90 });
    image.id = 'image';
    const params = createHookParams({ document: createDocument([image]), selectedNodeIds: [image.id] });
    const { result } = renderHook(() => useHookOn(params));
    const target = { kind: 'item', itemId: image.id, nodeId: image.id } as const;
    const canvas = window.document.createElement('canvas');
    window.document.body.append(canvas);
    const reportPress = () => result.current.press(target, leftDown(), { x: 40, y: 40 });
    canvas.addEventListener('pointerdown', reportPress);
    try {
      act(() => {
        canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1 }));
      });
      act(() => pointerUp({ x: 40, y: 40 }, NO_KEYS));
      // A report with no press of its own shares the first one's number.
      act(() => reportPress());
      act(() => pointerUp({ x: 40, y: 40 }, NO_KEYS));
      expect(result.current.view.cropMode).toBeNull();

      act(() => {
        canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1 }));
      });
      expect(result.current.view.cropMode).not.toBeNull();
    } finally {
      canvas.remove();
    }
  });

  // The source follows the pointer while no gesture runs but a press a
  // double-click may pair with is kept (commit 2's rule): a held move away
  // from it drops it, so the next press is a press.
  it('hears a held move with no gesture under way while a press it may pair with is kept', () => {
    const image = createImageItem({ src: 'data:image/png;base64,AAA', mimeType: 'image/png', originalWidth: 160, originalHeight: 90 });
    image.id = 'image';
    const params = createHookParams({ document: createDocument([image]), selectedNodeIds: [image.id], stageRef: bigStage().ref });
    const { result } = renderHook(() => useHookOn(params));
    const target = { kind: 'item', itemId: image.id, nodeId: image.id } as const;
    act(() => countedPress(result.current.press, target, { x: 40, y: 40 }, leftDown()));
    act(() => pointerUp({ x: 40, y: 40 }, NO_KEYS));
    expect(result.current.view.session).toBeNull();
    act(() => pointerMove({ x: 50, y: 40 }, 1, NO_KEYS));
    act(() => countedPress(result.current.press, target, { x: 40, y: 40 }, leftDown()));
    expect(result.current.view.cropMode).toBeNull();
  });

  // B37: the release that ends a gesture activates no control. Only the click
  // the browser derives from it, in the same task: not one after a press, nor
  // one in a later task.
  it('stops the click of the release that ended a gesture, and no later click', async () => {
    const rect = createRectangleItem({ id: 'rect', x: 0, y: 0, width: 100, height: 100 });
    const params = createHookParams({ document: createDocument([rect]), stageRef: bigStage().ref });
    const { result } = renderHook(() => useHookOn(params));
    const button = document.body.appendChild(document.createElement('button'));
    const onClick = vi.fn();
    button.addEventListener('click', onClick);
    const drag = () => {
      act(() => countedPress(result.current.press, { kind: 'canvas', surface: true }, { x: 40, y: 40 }, leftDown()));
      act(() => pointerMove({ x: 90, y: 90 }, 1, NO_KEYS));
      act(() => pointerUp({ x: 90, y: 90 }, NO_KEYS));
    };
    try {
      drag();
      expect(button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(false);
      expect(onClick).not.toHaveBeenCalled();
      button.click();
      expect(onClick).toHaveBeenCalledTimes(1);

      drag();
      act(() => {
        window.dispatchEvent(new Event('pointerdown'));
      });
      button.click();
      expect(onClick).toHaveBeenCalledTimes(2);

      drag();
      await new Promise((resolve) => setTimeout(resolve, 0));
      button.click();
      expect(onClick).toHaveBeenCalledTimes(3);

      // A press on an item is kept for a double-click after its release; a
      // release elsewhere while it is kept ends no gesture, so its click is heard.
      act(() => countedPress(result.current.press, { kind: 'item', itemId: 'rect', nodeId: 'rect' }, { x: 40, y: 40 }, leftDown()));
      act(() => pointerUp({ x: 40, y: 40 }, NO_KEYS));
      await new Promise((resolve) => setTimeout(resolve, 0));
      act(() => {
        window.dispatchEvent(new Event('pointerdown'));
      });
      act(() => pointerUp({ x: 40, y: 40 }, NO_KEYS));
      button.click();
      expect(onClick).toHaveBeenCalledTimes(4);
    } finally {
      button.remove();
    }
  });

  describe('live marquee selection', () => {
    // Drives the hook the way the editor does: the selection the hook is
    // handed follows whatever it last asked to select.
    function renderWithLiveSelection(
      document: ProjectDocument,
      initialSelection: string[],
    ) {
      const params = createHookParams({ document, selectedNodeIds: initialSelection, stageRef: bigStage().ref });
      const hook = renderHook((props) => useHookOn(props), { initialProps: params });
      const setSelection = (selectedNodeIds: string[]) => {
        hook.rerender({ ...params, selectedNodeIds });
      };
      params.onSelectNode.mockImplementation((nodeId: string | undefined) => setSelection(nodeId ? [nodeId] : []));
      params.onSelectNodes.mockImplementation((nodeIds: string[]) => setSelection(nodeIds));
      return { ...hook, params };
    }

    it('holds the marquee state from the press through its first move, without waiting for a frame', () => {
      const first = createRectangleItem({ id: 'first', x: 100, y: 100, width: 80, height: 40 });
      const syncRequestAnimationFrame = globalThis.requestAnimationFrame;
      // Hold frames back, as a browser does until the next paint.
      vi.stubGlobal('requestAnimationFrame', () => 1);
      try {
        const { result } = renderWithLiveSelection(createDocument([first]), []);

        act(() => {
          result.current.press({ kind: 'canvas', surface: true }, leftDown(), { x: 90, y: 90 });
        });
        expect(result.current.view.marqueeInProgress).toBe(true);

        // The first move selects `first`; the session must already be there
        // so the selection is never drawn with handles under the box.
        act(() => pointerMove({ x: 150, y: 120 }, 1, NO_KEYS));
        expect(result.current.view.session?.kind).toBe('marquee');
        expect(result.current.view.marqueeInProgress).toBe(true);
        expect(result.current.view.renderedSelectedItems.map((item) => item.id)).toEqual([first.id]);

        act(() => pointerUp({ x: 150, y: 120 }, NO_KEYS));
        expect(result.current.view.marqueeInProgress).toBe(false);
      } finally {
        vi.stubGlobal('requestAnimationFrame', syncRequestAnimationFrame);
      }
    });
  });

  // The fractional-coordinates declared commit: a move keeps the pointer's
  // fractions on the canvas and off it. Before, a move off the canvas (the
  // window's mousemove carried those) and a crop drag's every move were
  // floored to whole pixels.
  it('takes a move at the pointer\'s fractions, on the canvas and off it', () => {
    const item = createRectangleItem({ x: 200, y: 120, width: 120, height: 80 });
    const params = createHookParams({ document: createDocument([item]), selectedNodeIds: [item.id], stageRef: bigStage().ref });
    const { result } = renderHook(() => useHookOn(params));
    const previewItem = () => {
      if (result.current.view.session?.kind !== 'drag') {
        throw new Error('Expected drag session.');
      }
      return result.current.view.session.previewItem;
    };

    act(() => {
      result.current.press({ kind: 'item', itemId: item.id, nodeId: item.id }, leftDown(), { x: 220, y: 140 });
    });
    act(() => pointerMove({ x: 320.4, y: 160.6 }, 1, CTRL));
    expect(previewItem().x).toBeCloseTo(300.4, 6);
    expect(previewItem().y).toBeCloseTo(140.6, 6);

    act(() => pointerMove({ x: 1100.7, y: 160.6 }, 1, CTRL));
    expect(previewItem().x).toBeCloseTo(1080.7, 6);
    expect(previewItem().y).toBeCloseTo(140.6, 6);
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
    const { result } = renderHook(() => useHookOn(params));

    doubleClickThroughHook(() => result.current.press, { kind: 'item', itemId: image.id, nodeId: image.id }, { x: 40, y: 40 });

    expect(result.current.view.cropMode).not.toBeNull();

    act(() => {
      window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    expect(result.current.view.cropMode).toBeNull();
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
    const { result } = renderHook(() => useHookOn(params));

    doubleClickThroughHook(() => result.current.press, { kind: 'item', itemId: image.id, nodeId: image.id }, { x: 40, y: 40 });
    expect(result.current.view.cropMode).not.toBeNull();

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

      expect(result.current.view.cropMode).not.toBeNull();
      expect(fromInput.defaultPrevented).toBe(false);

      act(() => {
        plainTarget.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
      });

      expect(result.current.view.cropMode).toBeNull();
      expect(params.onUpdateItem).not.toHaveBeenCalled();
    } finally {
      input.remove();
      plainTarget.remove();
    }
  });

  // Escape cancels any drag (docs/reviews/progress/gestures.md): a running
  // drag takes Escape first, from a focused field too, and nothing after the
  // hook hears it; the held button's release then activates no control
  // (B37's swallow).
  it('takes Escape first while a drag runs, from a text field too, and swallows the click of its release', () => {
    const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
    const params = createHookParams({ document: createDocument([rect]), selectedNodeIds: [rect.id], stageRef: bigStage().ref });
    const { result } = renderHook(() => useHookOn(params));
    const input = window.document.body.appendChild(window.document.createElement('input'));
    const button = window.document.body.appendChild(window.document.createElement('button'));
    const heardByField = vi.fn();
    const heardByWindow = vi.fn();
    const onClick = vi.fn();
    input.addEventListener('keydown', heardByField);
    window.addEventListener('keydown', heardByWindow);
    button.addEventListener('click', onClick);
    try {
      act(() => countedPress(result.current.press, { kind: 'item', itemId: rect.id, nodeId: rect.id }, { x: 220, y: 140 }, leftDown()));
      act(() => pointerMove({ x: 260, y: 160 }, 1, NO_KEYS));
      expect(result.current.view.session?.kind).toBe('drag');

      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      act(() => {
        input.dispatchEvent(escape);
      });
      expect(escape.defaultPrevented).toBe(true);
      expect(heardByField).not.toHaveBeenCalled();
      expect(heardByWindow).not.toHaveBeenCalled();
      expect(result.current.view.session).toBeNull();

      act(() => pointerMove({ x: 300, y: 200 }, 1, NO_KEYS));
      act(() => pointerUp({ x: 300, y: 200 }, NO_KEYS));
      expect(button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(false);
      expect(onClick).not.toHaveBeenCalled();
      expect(params.onUpdateItem).not.toHaveBeenCalled();

      // With nothing running, the field keeps its Escape (as before).
      const later = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      act(() => {
        input.dispatchEvent(later);
      });
      expect(heardByField).toHaveBeenCalledTimes(1);
    } finally {
      input.remove();
      button.remove();
      window.removeEventListener('keydown', heardByWindow);
    }
  });

  // Modifiers take effect at once (docs/reviews/progress/gestures.md): a
  // modifier key's keydown or keyup during a gesture steps it again where the
  // pointer is, with the keys the key event carries; a keyup that never
  // arrives is put right by the next move, which carries its own.
  it('steps a drag again on a modifier key going down or up, from the key event\'s own flags', () => {
    const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
    const params = createHookParams({ document: createDocument([rect]), selectedNodeIds: [rect.id], stageRef: bigStage().ref });
    const { result } = renderHook(() => useHookOn(params));
    const previewY = () => (result.current.view.session as { previewItem: { y: number } } | null)?.previewItem.y;
    const key = (type: 'keydown' | 'keyup', shiftKey: boolean, repeat: boolean) =>
      act(() => {
        window.document.body.dispatchEvent(new KeyboardEvent(type, { key: 'Shift', shiftKey, repeat, bubbles: true }));
      });
    act(() => countedPress(result.current.press, { kind: 'item', itemId: rect.id, nodeId: rect.id }, { x: 220, y: 140 }, leftDown()));
    // 100 right and 15 down: off the axis.
    act(() => pointerMove({ x: 320, y: 155 }, 1, NO_KEYS));
    expect(previewY()).toBe(135);

    key('keydown', true, false);
    expect(previewY()).toBe(120);
    key('keyup', false, false);
    expect(previewY()).toBe(135);

    // A repeat of a held key steps nothing; the keyup never arrives, and the
    // next move, with no Shift, frees the drag.
    key('keydown', true, false);
    key('keydown', true, true);
    expect(previewY()).toBe(120);
    act(() => pointerMove({ x: 321, y: 156 }, 1, NO_KEYS));
    act(() => pointerUp({ x: 321, y: 156 }, NO_KEYS));
    expect(params.onUpdateItem).toHaveBeenCalledWith(rect.id, expect.objectContaining({ x: 301, y: 136 }));
  });

  describe('a gesture whose release is lost', () => {
    function startDrag() {
      const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
      const params = createHookParams({
        document: createDocument([rect]),
        selectedNodeIds: [rect.id],
        stageRef: bigStage().ref,
      });
      const { result } = renderHook(() => useHookOn(params));
      act(() => {
        result.current.press({ kind: 'item', itemId: rect.id, nodeId: rect.id }, leftDown(), { x: 220, y: 140 });
      });
      act(() => pointerMove({ x: 260, y: 160 }, 1, NO_KEYS));
      expect(result.current.view.session?.kind).toBe('drag');
      return { params, result };
    }

    function expectCancelled({ params, result }: ReturnType<typeof startDrag>) {
      expect(result.current.view.session).toBeNull();
      // Later buttonless moves and a fresh click commit nothing at the cursor.
      act(() => pointerMove({ x: 700, y: 600 }, 0, NO_KEYS));
      expect(result.current.view.session).toBeNull();
      act(() => {
        result.current.press({ kind: 'canvas', surface: true }, leftDown(), { x: 700, y: 600 });
      });
      act(() => pointerUp({ x: 700, y: 600 }, NO_KEYS));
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

    // Answer (a) of the planning session: a release the source never hears
    // (let go outside the window) ends the gesture at the next move whose
    // buttons no longer hold its button. With no button held it is a lost
    // release, dropped; with another button still held it is today's chord,
    // a release.
    it('is ended by the next move whose buttons no longer hold the gesture\'s button', () => {
      const dropped = startDrag();
      act(() => pointerMove({ x: 300, y: 180 }, 0, NO_KEYS));
      expectCancelled(dropped);

      const chorded = startDrag();
      act(() => pointerMove({ x: 280, y: 170 }, 3, NO_KEYS));
      expect(chorded.result.current.view.session?.kind).toBe('drag');
      act(() => pointerMove({ x: 300, y: 180 }, 2, NO_KEYS));
      expect(chorded.result.current.view.session).toBeNull();
      expect(chorded.params.onUpdateItem).toHaveBeenCalledTimes(1);
      expect(chorded.params.onUpdateItem).toHaveBeenCalledWith('rect', expect.objectContaining({ x: 280, y: 160 }));
    });

    it('is dropped when there is no canvas element to place the release on', () => {
      const stage = bigStage();
      const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
      const params = createHookParams({ document: createDocument([rect]), selectedNodeIds: [rect.id], stageRef: stage.ref });
      const { result } = renderHook(() => useHookOn(params));
      act(() => {
        result.current.press({ kind: 'item', itemId: rect.id, nodeId: rect.id }, leftDown(), { x: 220, y: 140 });
      });
      act(() => pointerMove({ x: 260, y: 160 }, 1, NO_KEYS));
      stage.dropCanvas();
      act(() => pointerUp({ x: 260, y: 160 }, NO_KEYS));
      expect(result.current.view.session).toBeNull();
      expect(params.onUpdateItem).not.toHaveBeenCalled();
    });
  });

  describe('a release at the window\'s pointerup', () => {
    it('ends a crop drag where its last move left it, at the pointer\'s fractions, and once', () => {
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
        stageRef: bigStage().ref,
      });
      const { result } = renderHook(() => useHookOn(params));
      doubleClickThroughHook(() => result.current.press, { kind: 'item', itemId: image.id, nodeId: image.id }, { x: 50, y: 50 });
      const before = result.current.view.cropMode?.previewItem;
      act(() => {
        countedPress(result.current.press, { kind: 'crop-image' }, { x: 200, y: 150 }, leftDown());
      });
      // A crop drag moves by under a pixel too (before the declared commit,
      // its points were floored, and these two moves drew the same).
      act(() => pointerMove({ x: 260, y: 170 }, 1, CTRL));
      const atWholePixels = result.current.view.cropMode?.previewItem;
      act(() => pointerMove({ x: 260.7, y: 170.4 }, 1, CTRL));
      const dragged = result.current.view.cropMode?.previewItem;
      expect(dragged).not.toEqual(before);
      expect(dragged).not.toEqual(atWholePixels);

      act(() => pointerUp({ x: 260.7, y: 170.4 }, CTRL));

      expect(result.current.view.cropDrag).toBeNull();
      expect(result.current.view.cropMode?.previewItem).toEqual(dragged);
      expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
      expect(params.onUpdateItem).toHaveBeenCalledWith(
        image.id,
        expect.objectContaining({ sourceTransform: dragged?.sourceTransform }),
      );

      act(() => pointerMove({ x: 700, y: 600 }, 0, NO_KEYS));
      act(() => pointerUp({ x: 400, y: 300 }, CTRL));
      expect(result.current.view.cropMode?.previewItem).toEqual(dragged);
      expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
    });

    // Call 11's measurement, kept: over a disabled control a crop drag moves
    // on through another button's press and release, and the pointerup ends
    // it. B9 gives this anywhere (another button's release is a move), so the
    // disabled-control exception of 3b went with B9.
    it('keeps a crop drag through a chord over a disabled control, and ends it at the pointerup', () => {
      const image = {
        ...createImageItem({ src: 'data:image/png;base64,AAA', mimeType: 'image/png', x: 100, y: 100, width: 200, height: 100, originalWidth: 200, originalHeight: 100 }),
        id: 'image',
      };
      const params = createHookParams({ document: createDocument([image]), selectedNodeIds: [image.id], stageRef: bigStage().ref });
      const { result } = renderHook(() => useHookOn(params));
      doubleClickThroughHook(() => result.current.press, { kind: 'item', itemId: image.id, nodeId: image.id }, { x: 50, y: 50 });
      act(() => {
        countedPress(result.current.press, { kind: 'crop-image' }, { x: 200, y: 150 }, leftDown());
      });
      act(() => pointerMove({ x: 260, y: 170 }, 1, NO_KEYS));
      const dragged = result.current.view.cropMode?.previewItem;
      const resetCrop = window.document.createElement('button');
      resetCrop.disabled = true;
      window.document.body.append(resetCrop);
      try {
        const overReset = (buttons: number, x: number) =>
          resetCrop.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x, clientY: 170, buttons }));
        act(() => {
          overReset(3, 300);
          overReset(1, 320);
        });
        expect(result.current.view.cropDrag).not.toBeNull();
        expect(result.current.view.cropMode?.previewItem).not.toEqual(dragged);
        expect(params.onUpdateItem).not.toHaveBeenCalled();
      } finally {
        resetCrop.remove();
      }
      act(() => pointerUp({ x: 320, y: 170 }, NO_KEYS));
      expect(result.current.view.cropDrag).toBeNull();
      expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
    });

    it('commits a drag released outside the stage at the pointer\'s fractions, once, and not at another pointer\'s release', () => {
      const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
      const params = createHookParams({
        document: createDocument([rect]),
        selectedNodeIds: [rect.id],
      });
      const { result } = renderHook(() => useHookOn(params));
      act(() => {
        result.current.press({ kind: 'item', itemId: rect.id, nodeId: rect.id }, leftDown(), { x: 220, y: 140 });
      });
      act(() => pointerMove({ x: 300, y: 180 }, 1, CTRL));

      // Another pointer's release (a second finger) does not end the drag.
      act(() => {
        window.dispatchEvent(new PointerEvent('pointerup', { clientX: 300, clientY: 180, buttons: 0, ctrlKey: true, isPrimary: false, pointerId: 2 }));
      });
      expect(result.current.view.session?.kind).toBe('drag');

      act(() => pointerUp({ x: 300.6, y: 180.5 }, CTRL));

      expect(result.current.view.session).toBeNull();
      expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
      expect(params.onUpdateItem).toHaveBeenCalledWith(rect.id, expect.objectContaining({ x: 280.6, y: 160.5 }));

      act(() => pointerUp({ x: 400, y: 300 }, NO_KEYS));
      expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
    });

    it('commits a drag released on the canvas at the pointer\'s fractions', () => {
      const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
      const params = createHookParams({
        document: createDocument([rect]),
        selectedNodeIds: [rect.id],
        stageRef: bigStage().ref,
      });
      const { result } = renderHook(() => useHookOn(params));
      act(() => {
        result.current.press({ kind: 'item', itemId: rect.id, nodeId: rect.id }, leftDown(), { x: 220, y: 140 });
      });
      act(() => pointerUp({ x: 260.5, y: 160.5 }, CTRL));
      expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
      expect(params.onUpdateItem).toHaveBeenCalledWith(rect.id, expect.objectContaining({ x: 240.5, y: 140.5 }));
    });
  });

  // B9 (Mike, 2026-12-04): a gesture belongs to the button that started it.
  // Another button's press and release reach the source as pointermoves
  // that add and let go a bit: moves, with their keys. Before B9 the right
  // button's release committed the drag here.
  it('runs a drag on through another button\'s press and release, and ends it at its own button\'s release (B9)', () => {
    const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
    const params = createHookParams({
      document: createDocument([rect]),
      selectedNodeIds: [rect.id],
      stageRef: bigStage().ref,
    });
    const { result } = renderHook(() => useHookOn(params));
    act(() => {
      result.current.press({ kind: 'item', itemId: rect.id, nodeId: rect.id }, leftDown(), { x: 220, y: 140 });
    });
    act(() => pointerMove({ x: 240.4, y: 145.2 }, 3, NO_KEYS));
    act(() => pointerMove({ x: 260.6, y: 150.7 }, 1, NO_KEYS));
    expect(result.current.view.session?.kind).toBe('drag');
    expect(params.onUpdateItem).not.toHaveBeenCalled();

    act(() => pointerUp({ x: 280, y: 160 }, NO_KEYS));
    expect(result.current.view.session).toBeNull();
    expect(params.onUpdateItem).toHaveBeenCalledTimes(1);
    expect(params.onUpdateItem).toHaveBeenCalledWith(rect.id, expect.objectContaining({ x: 260, y: 140 }));
  });

  it('keeps a pending press through another button\'s press and release, and runs it at its own button\'s release (B9)', () => {
    const params = createHookParams({ stageRef: bigStage().ref });
    const { result } = renderHook(() => useHookOn(params));
    act(() => {
      result.current.press({ kind: 'canvas', surface: true }, leftDown(), { x: 500, y: 500 });
    });
    act(() => pointerMove({ x: 500, y: 500 }, 3, NO_KEYS));
    act(() => pointerMove({ x: 500, y: 500 }, 1, NO_KEYS));
    expect(result.current.view.marqueeInProgress).toBe(true);

    act(() => pointerUp({ x: 500, y: 500 }, NO_KEYS));
    expect(result.current.view.marqueeInProgress).toBe(false);
  });

  // D-P: the hook records the pressing pointer (Pixi hands it the
  // pointerdown), and only that pointer's events reach step: a second
  // pointer's pointerup or pointercancel changes nothing.
  it('ends a drag only at the pressing pointer\'s release (D-P)', () => {
    const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
    const params = createHookParams({ document: createDocument([rect]), selectedNodeIds: [rect.id], stageRef: bigStage().ref });
    const { result } = renderHook(() => useHookOn(params));
    const pointerEvent = (type: string, pointerId: number, buttons: number, x: number) =>
      new PointerEvent(type, { clientX: x, clientY: 140, button: 0, buttons, pointerId, isPrimary: true });
    act(() => {
      result.current.press({ kind: 'item', itemId: rect.id, nodeId: rect.id }, pointerEvent('pointerdown', 7, 1, 220), { x: 220, y: 140 });
    });
    act(() => {
      window.dispatchEvent(pointerEvent('pointermove', 7, 1, 260));
      window.dispatchEvent(pointerEvent('pointerup', 8, 0, 300));
      window.dispatchEvent(pointerEvent('pointercancel', 8, 0, 300));
    });
    expect(result.current.view.session?.kind).toBe('drag');
    expect(params.onUpdateItem).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(pointerEvent('pointerup', 7, 0, 260));
    });
    expect(result.current.view.session).toBeNull();
    expect(params.onUpdateItem).toHaveBeenCalledWith(rect.id, expect.objectContaining({ x: 240, y: 120 }));
  });

  // Review item 2: a second pointer's press that step ignores (a touch on the
  // canvas during a mouse drag) does not take the drag over.
  it('keeps a drag the pressing pointer\'s through a second pointer\'s press (D-P)', () => {
    const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
    const params = createHookParams({ document: createDocument([rect]), selectedNodeIds: [rect.id], stageRef: bigStage().ref });
    const { result } = renderHook(() => useHookOn(params));
    const pointerEvent = (type: string, pointerId: number, buttons: number, x: number) =>
      new PointerEvent(type, { clientX: x, clientY: 140, button: 0, buttons, pointerId, isPrimary: pointerId === 7 });
    act(() => {
      result.current.press({ kind: 'item', itemId: rect.id, nodeId: rect.id }, pointerEvent('pointerdown', 7, 1, 220), { x: 220, y: 140 });
    });
    act(() => {
      window.dispatchEvent(pointerEvent('pointermove', 7, 1, 260));
    });
    act(() => {
      result.current.press({ kind: 'canvas', surface: true }, pointerEvent('pointerdown', 8, 1, 600), { x: 600, y: 140 });
    });
    expect(result.current.view.session?.kind).toBe('drag');

    act(() => {
      window.dispatchEvent(pointerEvent('pointerup', 7, 0, 260));
    });
    expect(result.current.view.session).toBeNull();
    expect(params.onUpdateItem).toHaveBeenCalledWith(rect.id, expect.objectContaining({ x: 240, y: 120 }));
  });

  // Review item 6: a move with nothing to follow neither measures the canvas
  // nor steps the machine, nor does one after a kept press can pair (400 ms).
  it('measures the canvas for no move while nothing follows the pointer', () => {
    vi.useFakeTimers({ now: 10_000 });
    try {
      const rect = createRectangleItem({ id: 'rect', x: 0, y: 0, width: 100, height: 100 });
      const stage = bigStage();
      const getCanvasElement = vi.spyOn(stage.ref.current!, 'getCanvasElement');
      const params = createHookParams({ document: createDocument([rect]), stageRef: stage.ref });
      const { result } = renderHook(() => useHookOn(params));
      act(() => pointerMove({ x: 50, y: 50 }, 0, NO_KEYS));
      expect(getCanvasElement).not.toHaveBeenCalled();

      act(() => countedPress(result.current.press, { kind: 'item', itemId: 'rect', nodeId: 'rect' }, { x: 40, y: 40 }, leftDown()));
      act(() => pointerUp({ x: 40, y: 40 }, NO_KEYS));
      getCanvasElement.mockClear();
      act(() => pointerMove({ x: 41, y: 40 }, 0, NO_KEYS));
      expect(getCanvasElement).toHaveBeenCalled();
      vi.setSystemTime(10_400);
      getCanvasElement.mockClear();
      act(() => pointerMove({ x: 42, y: 40 }, 0, NO_KEYS));
      expect(getCanvasElement).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  // B74: a press is timed by its own event (when the input was made), not by
  // the clock when the page gets to it. A page busy after a double-click's
  // first press hears the second one late; one busy before two slow clicks
  // hears both at once. (jsdom stamps an event with the clock at the moment
  // it is constructed, so each event below is made at one time and
  // dispatched at another.)
  describe('B74 times a press by its event, not by when the page gets to it', () => {
    const at = { x: 40, y: 40 };
    const releaseAt = () => new PointerEvent('pointerup', { clientX: at.x, clientY: at.y, button: 0, buttons: 0 });

    function hookOnImage() {
      const image = createImageItem({ src: 'data:image/png;base64,AAA', mimeType: 'image/png', originalWidth: 160, originalHeight: 90 });
      image.id = 'image';
      const stage = bigStage();
      const params = createHookParams({ document: createDocument([image]), stageRef: stage.ref });
      const { result } = renderHook(() => useHookOn(params));
      return { result, stage, target: { kind: 'item', itemId: image.id, nodeId: image.id } as const };
    }

    it('pairs two presses made 150 ms apart, though the page gets to the second 600 ms after the first', () => {
      vi.useFakeTimers({ now: 10_000 });
      try {
        const { result, target } = hookOnImage();
        act(() => countedPress(result.current.press, target, at, leftDown()));
        vi.setSystemTime(10_080);
        const release = releaseAt();
        vi.setSystemTime(10_150);
        const second = leftDown();
        // The page was busy since the first press.
        vi.setSystemTime(10_600);
        act(() => {
          window.dispatchEvent(release);
        });
        act(() => countedPress(result.current.press, target, at, second));
        expect(result.current.view.cropMode).not.toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not pair two presses made 450 ms apart, though the page gets to both at once', () => {
      vi.useFakeTimers({ now: 10_000 });
      try {
        const { result, target } = hookOnImage();
        const first = leftDown();
        vi.setSystemTime(10_080);
        const release = releaseAt();
        vi.setSystemTime(10_450);
        const second = leftDown();
        // The page was busy until now.
        vi.setSystemTime(10_500);
        act(() => countedPress(result.current.press, target, at, first));
        act(() => {
          window.dispatchEvent(release);
        });
        act(() => countedPress(result.current.press, target, at, second));
        expect(result.current.view.cropMode).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    // The window's moves and releases are on the same clock as the press
    // they may follow: one made while the kept press can still pair is heard,
    // however late the page gets to it.
    it('hears a move and a release made within 400 ms of a kept press, though handled after it', () => {
      vi.useFakeTimers({ now: 10_000 });
      try {
        const { result, stage, target } = hookOnImage();
        const getCanvasElement = vi.spyOn(stage.ref.current!, 'getCanvasElement');
        act(() => countedPress(result.current.press, target, at, leftDown()));
        act(() => pointerUp(at, NO_KEYS));
        vi.setSystemTime(10_100);
        const move = new PointerEvent('pointermove', { clientX: 41, clientY: 40, buttons: 0 });
        const release = releaseAt();
        vi.setSystemTime(10_500);
        getCanvasElement.mockClear();
        act(() => {
          window.dispatchEvent(move);
        });
        expect(getCanvasElement).toHaveBeenCalledTimes(1);
        act(() => {
          window.dispatchEvent(release);
        });
        expect(getCanvasElement).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // Review item 3a: a wheel sets the pan before the render that draws it. A
  // pan pressed in that frame starts from the pan the wheel set, as main's
  // viewport hook did, so its first move keeps the wheel's change.
  it('starts a pan pressed in the frame of a wheel from the pan the wheel set', () => {
    const params = createHookParams({ document: createDocument([]), stageRef: bigStage().ref });
    const setPan = vi.fn();
    const { result } = renderHook(() =>
      useCanvasInteraction({
        tool: 'select',
        document: params.document,
        documentId: params.documentId,
        selectedNodeIds: [],
        spaceHeld: false,
        altHeld: false,
        vertexSelection: null,
        viewport: PLAIN_VIEWPORT,
        readPan: () => ({ x: 50, y: 0 }),
        stageRef: params.stageRef,
        run: runThrough({ ...IGNORE_EFFECTS, onSetPan: setPan }),
      }),
    );
    act(() => countedPress(result.current.press, { kind: 'canvas', surface: true }, { x: 100, y: 100 }, mouseDown(1, { shiftKey: false, altKey: false })));
    act(() => pointerMove({ x: 110, y: 100 }, 4, NO_KEYS));
    expect(setPan).toHaveBeenLastCalledWith({ x: 60, y: 0 });
  });

  // B9's context menu: a right button pressed during a gesture opens no menu
  // on the canvas, whenever the browser sends it; with no gesture under way
  // the menu opens as always.
  it('holds back the context menu of a right button pressed during a gesture, and only then (B9)', () => {
    const rect = createRectangleItem({ id: 'rect', x: 200, y: 120, width: 80, height: 40 });
    const canvas = window.document.createElement('canvas');
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 1000, width: 1000, height: 1000, x: 0, y: 0, toJSON: () => ({}) });
    window.document.body.append(canvas);
    const stageRef: React.RefObject<StageHandle | null> = {
      current: { getSceneRoot: () => null, pickSceneNode: () => null, getCanvasElement: () => canvas, exportToCanvas: async () => document.createElement('canvas') },
    };
    const params = createHookParams({ document: createDocument([rect]), selectedNodeIds: [rect.id], stageRef });
    const { result } = renderHook(() => useHookOn(params));
    const menu = () => {
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
      canvas.dispatchEvent(event);
      return event.defaultPrevented;
    };
    try {
      expect(menu()).toBe(false);

      act(() => {
        result.current.press({ kind: 'item', itemId: rect.id, nodeId: rect.id }, leftDown(), { x: 220, y: 140 });
      });
      act(() => pointerMove({ x: 240, y: 150 }, 3, NO_KEYS));
      act(() => pointerMove({ x: 250, y: 150 }, 1, NO_KEYS));
      expect(menu()).toBe(true);

      act(() => pointerUp({ x: 250, y: 150 }, NO_KEYS));
      expect(menu()).toBe(false);
    } finally {
      canvas.remove();
    }
  });

  describe('pan and the zoom box', () => {
    function renderViewportGestures(tool: CanvasTool) {
      const effects = { onSetPan: vi.fn(), onZoomStep: vi.fn(), onZoomToBox: vi.fn() };
      const stage = makeStageRef();
      stage.setBounds({ right: 1280, bottom: 720, width: 1280, height: 720 });
      const params = createHookParams({ activeTool: tool, stageRef: stage.ref, viewport: { ...PLAIN_VIEWPORT, pan: { x: 10, y: 20 } } });
      const hook = renderHook(() => useHookOn({ ...params, ...effects }));
      return { ...hook, params, effects };
    }

    // B9 for pan: another button's press and release are moves; the middle
    // button's own release ends the pan, also while left is still held
    // (before B9 the pan ran on until the last button was up). The page
    // shows the grabbing hand while the view says panning (CanvasStage.test.tsx).
    it('pans through a press and release of another button, and ends at the middle button\'s release with left still held (B9)', () => {
      const { result, effects } = renderViewportGestures('select');
      act(() => {
        result.current.press({ kind: 'canvas', surface: true }, mouseDown(1, { shiftKey: false, altKey: false }), { x: 100, y: 100 });
      });
      expect(result.current.view.panning).toBe(true);

      act(() => pointerMove({ x: 110, y: 100 }, 5, NO_KEYS));
      act(() => pointerMove({ x: 120, y: 100 }, 4, NO_KEYS));
      expect(effects.onSetPan).toHaveBeenLastCalledWith({ x: 30, y: 20 });
      act(() => pointerMove({ x: 130, y: 100 }, 5, NO_KEYS));
      expect(result.current.view.panning).toBe(true);
      act(() => pointerMove({ x: 140.5, y: 100 }, 1, NO_KEYS));
      expect(effects.onSetPan).toHaveBeenLastCalledWith({ x: 50.5, y: 20 });
      expect(result.current.view.panning).toBe(false);

      act(() => pointerMove({ x: 160, y: 100 }, 1, NO_KEYS));
      act(() => pointerUp({ x: 160, y: 100 }, NO_KEYS));
      expect(effects.onSetPan).toHaveBeenCalledTimes(4);
    });

    // Every end of a pan, cancel included, takes the view out of panning,
    // which is what puts the cursor back (CanvasStage.test.tsx).
    it.each([
      ['the window loses focus', () => window.dispatchEvent(new Event('blur'))],
      ['a pointercancel arrives', () => window.dispatchEvent(new PointerEvent('pointercancel', { isPrimary: true }))],
      ['a move comes with no button held', () => pointerMove({ x: 20, y: 10 }, 0, NO_KEYS)],
    ])('ends a pan when %s', (_end, end) => {
      const { result } = renderViewportGestures('pan');
      act(() => {
        result.current.press({ kind: 'canvas', surface: true }, leftDown(), { x: 10, y: 10 });
      });
      expect(result.current.view.panning).toBe(true);
      act(() => {
        end();
      });
      expect(result.current.view.panning).toBe(false);
    });

    // The zoom box's chord rule, pinned the same way: another button's press
    // and release are moves; only the pointerup ends the box.
    it('keeps the zoom box through another button\'s press and release, and zooms to it at the pointerup', () => {
      const { result, params, effects } = renderViewportGestures('zoom');
      act(() => {
        result.current.press({ kind: 'canvas', surface: true }, leftDown(), { x: 600, y: 240 });
      });
      act(() => pointerMove({ x: 500, y: 200 }, 1, NO_KEYS));
      expect(result.current.view.zoomBox).toEqual({ left: 500, top: 200, width: 100, height: 40 });
      act(() => pointerMove({ x: 450, y: 170 }, 3, NO_KEYS));
      act(() => pointerMove({ x: 400, y: 140 }, 1, NO_KEYS));
      expect(result.current.view.zoomBox).toEqual({ left: 400, top: 140, width: 200, height: 100 });
      expect(effects.onZoomToBox).not.toHaveBeenCalled();

      act(() => pointerUp({ x: 400, y: 140 }, NO_KEYS));
      expect(result.current.view.zoomBox).toBeNull();
      expect(effects.onZoomToBox).toHaveBeenCalledWith({ left: 400, top: 140, width: 200, height: 100 });
      expect(params.onSetActiveTool).toHaveBeenCalledWith('select');
    });

    it('zooms one step at a zoom click, around where it started', () => {
      const { result, effects } = renderViewportGestures('zoom');
      act(() => {
        result.current.press({ kind: 'canvas', surface: true }, mouseDown(0, { shiftKey: false, altKey: true }), { x: 400, y: 300 });
      });
      act(() => pointerUp({ x: 402, y: 301 }, NO_KEYS));
      expect(effects.onZoomStep).toHaveBeenCalledWith({ x: 400, y: 300 }, true);
    });
  });
});
