import { act, renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { describe, expect, it } from 'vitest';

import { countedPress, doubleClickThroughHook, leftDown } from '../../../test/scenePress';
import { createDefaultProjectDocument, createImageItem } from '../../document/documentDefaults';
import type { StagePointerEvent, StageHandle } from './stageTypes';
import { useCanvasInteractionSession } from './useCanvasInteractionSession';

// A crop drag is moved and ended by the window's listeners only, at their
// whole-pixel points: the stage's own move and release leave it alone
// (call 1 of PR 13b's step-list check, recorded before E8b moves crop
// drags into the gesture machine).

const bounds = { left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, x: 0, y: 0, toJSON: () => ({}) };
const stageRef: RefObject<StageHandle | null> = {
  current: {
    getSceneRoot: () => null,
    pickSceneNode: () => null,
    getCanvasElement: () => ({ getBoundingClientRect: () => bounds }) as unknown as HTMLCanvasElement,
    exportToDataURL: async () => '',
  },
};
const ignore = () => {};

const picture = {
  ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300, x: 200, y: 150, width: 400, height: 300 }),
  id: 'picture',
};

// One document for every render: the hook follows a new one each time.
const document = { ...createDefaultProjectDocument(), nodes: [picture] };
const selectedNodeIds = ['picture'];

function stageEvent(x: number, y: number, buttons: number): StagePointerEvent {
  return {
    viewportPointer: { x, y },
    nativeEvent: new MouseEvent('mousemove', { buttons, clientX: x, clientY: y }),
    stopPropagation: ignore,
    isCanvasSurface: false,
  };
}

function renderInCropDrag() {
  const hook = renderHook(() =>
    useCanvasInteractionSession({
      activeTool: 'select',
      document,
      selectedNodeIds,
      onGuidesChange: ignore,
      onSelectNode: ignore,
      onSelectNodes: ignore,
      onToggleSelectNode: ignore,
      onUpdateItem: ignore,
      onAddItem: ignore,
      onSetActiveTool: ignore,
      stageRef,
    }),
  );
  doubleClickThroughHook(() => hook.result.current.press, { kind: 'item', itemId: 'picture', nodeId: 'picture' }, { x: 300, y: 200 });
  act(() => {
    countedPress(hook.result.current.press, { kind: 'crop-image' }, { x: 400, y: 300 }, leftDown());
  });
  expect(hook.result.current.cropDrag?.kind).toBe('crop-pan');
  return hook;
}

describe('the stage leaves a crop drag to the window', () => {
  it('a held stage move during a crop drag changes nothing', () => {
    const { result } = renderInCropDrag();
    const before = result.current.cropMode;

    act(() => {
      result.current.handleStagePointerMove(stageEvent(450.5, 330.25, 1));
    });

    expect(result.current.cropMode).toBe(before);
    expect(result.current.cropDrag?.kind).toBe('crop-pan');
  });

  it('a stage mouseup does not end a crop drag', () => {
    const { result } = renderInCropDrag();
    const before = result.current.cropMode;

    act(() => {
      result.current.handleStageMouseUp(stageEvent(450.5, 330.25, 0));
    });

    expect(result.current.cropDrag?.kind).toBe('crop-pan');
    expect(result.current.cropMode).toBe(before);
  });
});
