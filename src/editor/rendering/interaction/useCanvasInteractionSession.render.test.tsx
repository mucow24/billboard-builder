import { act, renderHook } from '@testing-library/react';
import { useState, type RefObject } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createRectangleItem } from '../../document/documentDefaults';
import type { GuideLine } from '../../document/documentTypes';
import type { StageHandle } from './stageTypes';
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
      onGuidesChange: () => {},
      onSelectNode: () => {},
      onSelectNodes: () => {},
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
      result.current.beginDrag(item, { x: 300, y: 180 });
    });

    expect(result.current.session?.kind).toBe('drag');
  });

  it('draws a move within the session on the next frame', () => {
    const { result, runFrames } = renderOnHeldFrames();
    act(() => {
      result.current.beginDrag(item, { x: 300, y: 180 });
    });

    act(() => {
      window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 1100, clientY: 180 }));
    });
    expect(result.current.session?.kind === 'drag' && result.current.session.previewItem.x).toBe(200);

    runFrames();
    expect(result.current.session?.kind === 'drag' && result.current.session.previewItem.x).toBe(1000);
  });
});

// Guides show while a drag snaps and are gone after every way a gesture ends:
// the stage's own release, a release only the window hears (off the
// canvas), and a lost one (blur, pointercancel, a move with no button).
describe('guides after a gesture ends', () => {
  // A sibling whose left edge, x = 500, the item's right edge (440) can snap to.
  const sibling = createRectangleItem({ id: 'sibling', x: 500, y: 400, width: 80, height: 80 });

  function renderSnappingDrag() {
    const onGuidesChange = vi.fn();
    const hook = renderHook(() =>
      useCanvasInteractionSession({
        activeTool: 'select',
        document: { ...createDefaultProjectDocument(), nodes: [item, sibling] },
        selectedNodeIds: ['item'],
        onGuidesChange,
        onSelectNode: () => {},
        onSelectNodes: () => {},
        onUpdateItem: () => {},
        onAddItem: () => {},
        onSetActiveTool: () => {},
        stageRef,
      }),
    );
    const stageEvent = (x: number, y: number, buttons: number) => ({
      viewportPointer: { x, y },
      nativeEvent: new MouseEvent('mousemove', { buttons, clientX: x, clientY: y }),
      stopPropagation: () => {},
      isCanvasSurface: false,
    });
    act(() => {
      hook.result.current.beginDrag(item, { x: 300, y: 180 });
    });
    // 57 to the right: the right edge lands 3 short of the sibling's left edge.
    act(() => {
      hook.result.current.handleStagePointerMove(stageEvent(357, 180, 1));
    });
    expect(onGuidesChange).toHaveBeenLastCalledWith(expect.arrayContaining([{ orientation: 'vertical', position: 500 }]));
    return { ...hook, onGuidesChange, stageEvent };
  }

  it('clears them on the stage release', () => {
    const { result, onGuidesChange, stageEvent } = renderSnappingDrag();
    act(() => {
      result.current.handleStageMouseUp(stageEvent(357, 180, 0));
    });
    expect(onGuidesChange).toHaveBeenLastCalledWith([]);
    expect(result.current.session).toBeNull();
  });

  it('clears them on a release only the window hears', () => {
    const { result, onGuidesChange } = renderSnappingDrag();
    act(() => {
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 1100, clientY: 180 }));
    });
    expect(onGuidesChange).toHaveBeenLastCalledWith([]);
    expect(result.current.session).toBeNull();
  });

  it('clears them on a lost release: blur, pointercancel, or a move with no button', () => {
    for (const lose of [
      () => { window.dispatchEvent(new Event('blur')); },
      () => { window.dispatchEvent(new Event('pointercancel')); },
      () => { window.dispatchEvent(new MouseEvent('mousemove', { buttons: 0, clientX: 1100, clientY: 180 })); },
    ]) {
      const { result, onGuidesChange, unmount } = renderSnappingDrag();
      act(() => {
        lose();
      });
      expect(onGuidesChange).toHaveBeenLastCalledWith([]);
      expect(result.current.session).toBeNull();
      unmount();
    }
  });
});
// A session's start reports its guides, empty, though none were showing
// (E8a's guides rule). The app keeps guides as React state, so this measures
// whether that report makes the state's owner render again.
describe('the empty guides a session start reports', () => {
  it('cost the owner of the guides state no render of its own', () => {
    let ownerRenders = 0;
    let shownGuides: GuideLine[] = [];
    const { result } = renderHook(() => {
      const [guides, setGuides] = useState<GuideLine[]>([]);
      ownerRenders += 1;
      shownGuides = guides;
      return useCanvasInteractionSession({
        activeTool: 'select',
        document: { ...createDefaultProjectDocument(), nodes: [item] },
        selectedNodeIds: ['item'],
        onGuidesChange: setGuides,
        onSelectNode: () => {},
        onSelectNodes: () => {},
        onUpdateItem: () => {},
        onAddItem: () => {},
        onSetActiveTool: () => {},
        stageRef,
      });
    });
    const guidesBefore = shownGuides;
    const rendersBefore = ownerRenders;

    act(() => {
      result.current.beginDrag(item, { x: 300, y: 180 });
    });

    // The report lands in the render that draws the session: no render more.
    expect(ownerRenders - rendersBefore).toBe(1);
    expect(shownGuides).toEqual([]);
    // Measured, not wanted: the state now holds another empty array, so
    // whatever reads it sees a new value in that render.
    expect(shownGuides).not.toBe(guidesBefore);
  });
});