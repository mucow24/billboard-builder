import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { IGNORE_EFFECTS, leftDown, mouseDown, NO_KEYS, PLAIN_VIEWPORT, pointerMove, runThrough, readPlainPan } from '../../../test/scenePress';
import { createDefaultProjectDocument, createRectangleItem } from '../../document/documentDefaults';
import type { ProjectDocument } from '../../document/documentTypes';
import type { PressTarget } from './gestureTypes';
import type { StageHandle } from './stageTypes';
import * as machineModule from './gestureMachine';
import * as hookModule from './useCanvasInteraction';
import { useCanvasInteraction } from './useCanvasInteraction';

// How the hook feeds the gesture machine (E8c): only dispatch writes the
// machine's state, and an event raised while effects run waits for them.

const bounds = { left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, x: 0, y: 0, toJSON: () => ({}) };
const withCanvas: RefObject<StageHandle | null> = {
  current: {
    getSceneRoot: () => null,
    pickSceneNode: () => null,
    getCanvasElement: () => ({ getBoundingClientRect: () => bounds }) as unknown as HTMLCanvasElement,
    exportToCanvas: async () => globalThis.document.createElement('canvas'),
  },
};
const blankCanvas: PressTarget = { kind: 'canvas', surface: true };

const bottom = createRectangleItem({ id: 'bottom', x: 0, y: 0, width: 300, height: 300 });
const top = createRectangleItem({ id: 'top', x: 100, y: 100, width: 100, height: 100 });
const document: ProjectDocument = { ...createDefaultProjectDocument(), nodes: [bottom, top] };
const noSelection: string[] = [];

function renderWith(stageRef: RefObject<StageHandle | null>, onSelectNode: (nodeId: string | undefined) => void, onSelectPolygonVertex: () => void) {
  return renderHook(() =>
    useCanvasInteraction({
      tool: 'select',
      document,
      documentId: 'document',
      selectedNodeIds: noSelection,
      spaceHeld: false,
      altHeld: false,
      vertexSelection: null,
      viewport: PLAIN_VIEWPORT,
      readPan: readPlainPan,
      stageRef,
      run: runThrough({ ...IGNORE_EFFECTS, onSelectNode, onSelectPolygonVertex }),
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
    expect(result.current.view.marqueeInProgress).toBe(true);
  });

  it('hands the platform to the keys: Meta is Cmd on macOS, and nothing elsewhere (B1)', () => {
    const commandOf = (platform: string) => {
      const platformRead = vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
      try {
        const { result } = renderWith(withCanvas, () => {}, () => {});
        act(() => {
          result.current.press({ kind: 'item', itemId: top.id, nodeId: 'top' }, leftDown(), { x: 150, y: 150 });
        });
        act(() => pointerMove({ x: 190, y: 150 }, 1, { ...NO_KEYS, metaKey: true }));
        return result.current.view.session?.modifiers.command;
      } finally {
        platformRead.mockRestore();
      }
    };
    expect(commandOf('MacIntel')).toBe(true);
    expect(commandOf('Win32')).toBe(false);
  });
});

describe('only dispatch writes the gesture machine', () => {
  const read = (file: string) => readFileSync(resolve(process.cwd(), 'src/editor/rendering/interaction', file), 'utf8');
  const source = read('gestureMachine.ts');

  it('keeps the state, its setter and the last returned state inside useGestureMachine', () => {
    expect(read('useCanvasInteraction.ts')).not.toMatch(/\b(machineStateRef|setMachineState|lastReturnedRef)\b/);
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

  it('exports no setter: each module exports its hook alone, and the hook returns no setter', () => {
    expect(Object.keys(machineModule)).toEqual(['useGestureMachine']);
    expect(Object.keys(hookModule)).toEqual(['useCanvasInteraction']);
    const { result } = renderWith(withCanvas, () => {}, () => {});
    expect(Object.keys(result.current).filter((key) => /^(set|write)/.test(key))).toEqual([]);
  });
});
