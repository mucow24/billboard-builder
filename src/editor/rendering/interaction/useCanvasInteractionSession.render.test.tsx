import { act, renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createRectangleItem } from '../../document/documentDefaults';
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
