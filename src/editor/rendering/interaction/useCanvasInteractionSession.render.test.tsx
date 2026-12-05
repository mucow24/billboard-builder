import { act, renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { leftDown, NO_KEYS, pointerMove, pointerUp } from '../../../test/scenePress';
import { createDefaultProjectDocument, createRectangleItem } from '../../document/documentDefaults';
import type { StageHandle } from './stageTypes';
import { NO_GUIDES } from './gesture';
import { useCanvasInteractionSession } from './useCanvasInteractionSession';

// When the hook draws the gesture machine's state (E8a): a gesture's start
// and every change of gesture kind at once, a move within one session on the
// next animation frame. Frames are held back here, as a browser holds them
// until its next paint.

const bounds = { left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, x: 0, y: 0, toJSON: () => ({}) };
const stageRef: RefObject<StageHandle | null> = {
  current: {
    getSceneRoot: () => null,
    pickSceneNode: () => null,
    getCanvasElement: () => ({ getBoundingClientRect: () => bounds }) as unknown as HTMLCanvasElement,
    exportToDataURL: async () => '',
  },
};

const item = createRectangleItem({ id: 'item', x: 200, y: 120, width: 240, height: 120 });

function renderOnHeldFrames() {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const hook = renderHook(() =>
    useCanvasInteractionSession({
      activeTool: 'select',
      document: { ...createDefaultProjectDocument(), nodes: [item] },
      selectedNodeIds: ['item'],
      documentId: 'document',
      onSelectNode: () => {},
      onSelectNodes: () => {},
      onToggleSelectNode: () => {},
      onUpdateItem: () => {},
      onAddItem: () => {},
      onSetActiveTool: () => {},
      stageRef,
    }),
  );
  const runFrames = () => act(() => frames.splice(0).forEach((frame) => frame(0)));
  return { ...hook, runFrames };
}

describe('the hook draws the machine state', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('draws a press that starts a session before the next frame (declared difference 2)', () => {
    const { result } = renderOnHeldFrames();

    act(() => {
      result.current.press({ kind: 'item', itemId: item.id, nodeId: item.id }, leftDown(), { x: 300, y: 180 });
    });

    expect(result.current.view.session?.kind).toBe('drag');
  });

  it('draws a move within the session on the next frame', () => {
    const { result, runFrames } = renderOnHeldFrames();
    act(() => {
      result.current.press({ kind: 'item', itemId: item.id, nodeId: item.id }, leftDown(), { x: 300, y: 180 });
    });

    act(() => pointerMove({ x: 1100, y: 180 }, 1, NO_KEYS));
    expect(result.current.view.session?.kind === 'drag' && result.current.view.session.previewItem.x).toBe(200);

    runFrames();
    expect(result.current.view.session?.kind === 'drag' && result.current.view.session.previewItem.x).toBe(1000);
  });
});

// Guides show while a drag snaps and are gone after every way a gesture ends:
// a release on the canvas or off it, and a lost one (blur, pointercancel, a
// move with no button).
describe('guides after a gesture ends', () => {
  // A sibling whose left edge, x = 500, the item's right edge (440) can snap to.
  const sibling = createRectangleItem({ id: 'sibling', x: 500, y: 400, width: 80, height: 80 });

  const snappingDocument = { ...createDefaultProjectDocument(), nodes: [item, sibling] };

  function renderSnappingDrag() {
    const hook = renderHook(
      ({ documentId }: { documentId: string }) =>
        useCanvasInteractionSession({
          activeTool: 'select',
          document: snappingDocument,
          selectedNodeIds: ['item'],
          documentId,
          onSelectNode: () => {},
          onSelectNodes: () => {},
          onToggleSelectNode: () => {},
          onUpdateItem: () => {},
          onAddItem: () => {},
          onSetActiveTool: () => {},
          stageRef,
        }),
      { initialProps: { documentId: 'document' } },
    );
    act(() => {
      hook.result.current.press({ kind: 'item', itemId: item.id, nodeId: item.id }, leftDown(), { x: 300, y: 180 });
    });
    // 57 to the right: the right edge lands 3 short of the sibling's left edge.
    act(() => pointerMove({ x: 357, y: 180 }, 1, NO_KEYS));
    expect(hook.result.current.view.guides).toEqual(expect.arrayContaining([{ orientation: 'vertical', position: 500 }]));
    return hook;
  }

  it('clears them on a release on the canvas', () => {
    const { result } = renderSnappingDrag();
    act(() => pointerUp({ x: 357, y: 180 }, NO_KEYS));
    expect(result.current.view.guides).toBe(NO_GUIDES);
    expect(result.current.view.session).toBeNull();
  });

  it('clears them on a release off the canvas', () => {
    const { result } = renderSnappingDrag();
    act(() => pointerUp({ x: 1100, y: 180 }, NO_KEYS));
    expect(result.current.view.guides).toBe(NO_GUIDES);
    expect(result.current.view.session).toBeNull();
  });

  it('clears them on a lost release: blur, pointercancel, or a move with no button', () => {
    for (const lose of [
      () => { window.dispatchEvent(new Event('blur')); },
      () => { window.dispatchEvent(new Event('pointercancel')); },
      () => { pointerMove({ x: 1100, y: 180 }, 0, NO_KEYS); },
    ]) {
      const { result, unmount } = renderSnappingDrag();
      act(() => {
        lose();
      });
      expect(result.current.view.guides).toBe(NO_GUIDES);
      expect(result.current.view.session).toBeNull();
      unmount();
    }
  });

  // App's guides state reset them on a document switch; the switch is now a
  // context-changed rule, which drops the gesture with its guides.
  it('clears them, and drops the drag, when the editor switches to another document', () => {
    const { result, rerender } = renderSnappingDrag();
    rerender({ documentId: 'other document' });
    expect(result.current.view.guides).toBe(NO_GUIDES);
    expect(result.current.view.session).toBeNull();
  });
});

// A session that snaps to nothing shows the one empty list, NO_GUIDES, from
// its start to its release: the scene's guide layer is handed one array and
// draws nothing new.
describe('the empty guides of a session', () => {
  it("are NO_GUIDES, across a session's start, its moves and its release", () => {
    const { result } = renderHook(() =>
      useCanvasInteractionSession({
        activeTool: 'select',
        document: { ...createDefaultProjectDocument(), nodes: [item] },
        selectedNodeIds: ['item'],
        documentId: 'document',
        onSelectNode: () => {},
        onSelectNodes: () => {},
        onToggleSelectNode: () => {},
        onUpdateItem: () => {},
        onAddItem: () => {},
        onSetActiveTool: () => {},
        stageRef,
      }),
    );
    expect(result.current.view.guides).toBe(NO_GUIDES);

    act(() => {
      result.current.press({ kind: 'item', itemId: item.id, nodeId: item.id }, leftDown(), { x: 300, y: 180 });
    });
    expect(result.current.view.session?.kind).toBe('drag');
    expect(result.current.view.guides).toBe(NO_GUIDES);

    act(() => pointerMove({ x: 310, y: 180 }, 1, NO_KEYS));
    expect(result.current.view.guides).toBe(NO_GUIDES);

    act(() => pointerUp({ x: 310, y: 180 }, NO_KEYS));
    expect(result.current.view.session).toBeNull();
    expect(result.current.view.guides).toBe(NO_GUIDES);
  });
});
