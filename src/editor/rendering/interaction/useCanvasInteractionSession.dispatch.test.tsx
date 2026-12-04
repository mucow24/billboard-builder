import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { leftDown, mouseDown } from '../../../test/scenePress';
import { createDefaultProjectDocument, createRectangleItem } from '../../document/documentDefaults';
import type { ProjectDocument } from '../../document/documentTypes';
import type { PressTarget } from './gestureTypes';
import type { StageHandle, StagePointerEvent } from './stageTypes';
import * as hookModule from './useCanvasInteractionSession';
import { useCanvasInteractionSession } from './useCanvasInteractionSession';

// How the hook feeds the gesture machine (E8c): only dispatch writes the
// machine's state, and an event raised while effects run waits for them.

const bounds = { left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, x: 0, y: 0, toJSON: () => ({}) };
const withCanvas: RefObject<StageHandle | null> = {
  current: {
    getSceneRoot: () => null,
    pickSceneNode: () => null,
    getCanvasElement: () => ({ getBoundingClientRect: () => bounds }) as unknown as HTMLCanvasElement,
    exportToDataURL: async () => '',
  },
};
const blankCanvas: PressTarget = { kind: 'canvas', surface: true };

const bottom = createRectangleItem({ id: 'bottom', x: 0, y: 0, width: 300, height: 300 });
const top = createRectangleItem({ id: 'top', x: 100, y: 100, width: 100, height: 100 });
const document: ProjectDocument = { ...createDefaultProjectDocument(), nodes: [bottom, top] };
const noSelection: string[] = [];

function stagePress(viewportPointer: { x: number; y: number } | null, altKey: boolean): StagePointerEvent {
  const nativeEvent = { button: 0, buttons: 1, clientX: 600, clientY: 600, shiftKey: false, ctrlKey: false, altKey, metaKey: false, timeStamp: 1 };
  return { viewportPointer, nativeEvent: nativeEvent as MouseEvent, stopPropagation() {}, isCanvasSurface: true };
}

function renderWith(stageRef: RefObject<StageHandle | null>, onSelectNode: (nodeId?: string) => void, onSelectPolygonVertex: () => void) {
  return renderHook(() =>
    useCanvasInteractionSession({
      activeTool: 'select',
      document,
      selectedNodeIds: noSelection,
      onGuidesChange: () => {},
      onSelectNode,
      onSelectNodes: () => {},
      onToggleSelectNode: () => {},
      onUpdateItem: () => {},
      onAddItem: () => {},
      onSetActiveTool: () => {},
      onSelectPolygonVertex,
      stageRef,
    }),
  );
}

describe('the hook dispatches to the gesture machine', () => {
  it('steps an event raised while effects run after them, so the effects keep their order', () => {
    const selected: Array<string | undefined> = [];
    let pressFromEffect = () => {};
    // The Alt-cycle's first effect, the vertex sub-selection, raises a press on blank canvas.
    const { result } = renderWith(withCanvas, (nodeId) => selected.push(nodeId), () => pressFromEffect());
    pressFromEffect = () => {
      pressFromEffect = () => {};
      result.current.press(blankCanvas, leftDown(), { x: 600, y: 600 });
    };

    act(() => {
      result.current.press(blankCanvas, mouseDown(0, { shiftKey: false, altKey: true }), { x: 150, y: 150 });
    });

    // The cycle selects the top item; the blank press, queued behind it, clears the selection and starts a marquee.
    expect(selected).toEqual(['top', undefined]);
    expect(result.current.marqueeInProgress).toBe(true);
  });

  it('hands the platform to the keys: Meta is Cmd on macOS, and nothing elsewhere (B1)', () => {
    const commandOf = (platform: string) => {
      const platformRead = vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
      try {
        const { result } = renderWith(withCanvas, () => {}, () => {});
        act(() => {
          result.current.press({ kind: 'item', itemId: top.id, nodeId: 'top' }, leftDown(), { x: 150, y: 150 });
        });
        const metaMove = { ...stagePress({ x: 190, y: 150 }, false).nativeEvent, metaKey: true } as MouseEvent;
        act(() => {
          result.current.handleStagePointerMove({ ...stagePress({ x: 190, y: 150 }, false), nativeEvent: metaMove });
        });
        return result.current.session?.modifiers.command;
      } finally {
        platformRead.mockRestore();
      }
    };
    expect(commandOf('MacIntel')).toBe(true);
    expect(commandOf('Win32')).toBe(false);
  });
});

describe('only dispatch writes the gesture machine', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/editor/rendering/interaction/useCanvasInteractionSession.ts'), 'utf8');

  it('keeps the state, its setter and the last returned state inside useGestureMachine', () => {
    const start = source.indexOf('function useGestureMachine(');
    expect(start).toBeGreaterThan(-1);
    const end = start + source.slice(start).search(/\n\}\r?\n/);
    expect(end).toBeGreaterThan(start);
    const uses = [...source.matchAll(/\b(machineStateRef|setMachineState|lastReturnedRef)\b/g)];
    expect(uses.length).toBeGreaterThan(0);
    expect(uses.filter((use) => use.index < start || use.index > end).map((use) => use[0])).toEqual([]);
    // What it hands the hook: no setter.
    expect(source.slice(start, end)).toContain('return { state: drawnState, read, dispatch };');
  });

  it('exports no setter: the module exports the hook alone, and the hook returns no setter', () => {
    expect(Object.keys(hookModule)).toEqual(['useCanvasInteractionSession']);
    const { result } = renderWith(withCanvas, () => {}, () => {});
    expect(Object.keys(result.current).filter((key) => /^(set|write)/.test(key))).toEqual([]);
  });
});
