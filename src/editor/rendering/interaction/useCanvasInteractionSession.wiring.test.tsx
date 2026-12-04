import { act, renderHook } from '@testing-library/react';
import { StrictMode, useLayoutEffect, useState, type RefObject } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { leftDown, mouseDown } from '../../../test/scenePress';
import { toggleSelectionNode } from '../../core/selectionOps';
import { createDefaultProjectDocument, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasTool, ProjectDocument } from '../../document/documentTypes';
import { step } from './gesture';
import type { GestureEffect, GestureEvent } from './gestureTypes';
import type { StageHandle, StagePointerEvent } from './stageTypes';
import { useCanvasInteractionSession } from './useCanvasInteractionSession';

// Section 6's wiring tests that no hook test title held (E9): each event
// reaches step once, each effect calls its callback, a marquee selects once
// per change of what it touches, a press sees the selection made before it,
// and context-changed goes out from the layout effect, and only on a change.
// step is the real one, watched.

vi.mock(import('./gesture'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, step: vi.fn(actual.step) };
});
const stepped = vi.mocked(step);
const steppedOfType = (type: GestureEvent['type']) => stepped.mock.calls.filter(([, event]) => event.type === type).length;

afterEach(() => {
  stepped.mockClear();
});

const bounds = { left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, x: 0, y: 0, toJSON: () => ({}) };
const stageRef: RefObject<StageHandle | null> = {
  current: {
    getSceneRoot: () => null,
    pickSceneNode: () => null,
    getCanvasElement: () => ({ getBoundingClientRect: () => bounds }) as unknown as HTMLCanvasElement,
    exportToDataURL: async () => '',
  },
};

const a = createRectangleItem({ id: 'a', x: 100, y: 100, width: 100, height: 100 });
const b = createRectangleItem({ id: 'b', x: 400, y: 100, width: 100, height: 100 });
const document: ProjectDocument = { ...createDefaultProjectDocument(), nodes: [a, b] };

/** A stage event at a viewport point, which at zoom 1 and no pan is the canvas point and the client point. */
function stageEvent(x: number, y: number, buttons: number, isCanvasSurface: boolean): StagePointerEvent {
  const nativeEvent = new MouseEvent('mousemove', { button: 0, buttons, clientX: x, clientY: y });
  return { viewportPointer: { x, y }, nativeEvent, stopPropagation() {}, isCanvasSurface };
}

/**
 * The hook in an editor that keeps its selection as the store would: each
 * selection callback sets it, and the next render hands it back.
 */
function renderEditor(initialSelection: string[], tool: CanvasTool, wrapper: typeof StrictMode | undefined) {
  const calls = {
    onSelectNode: vi.fn<(nodeId?: string) => void>(),
    onSelectNodes: vi.fn<(nodeIds: string[]) => void>(),
    onToggleSelectNode: vi.fn<(nodeId: string) => void>(),
    onUpdateItem: vi.fn(),
  };
  let setSelection: (nodeIds: string[]) => void = () => {};
  const hook = renderHook(
    () => {
      const [selectedNodeIds, setSelectedNodeIds] = useState(initialSelection);
      setSelection = setSelectedNodeIds;
      return useCanvasInteractionSession({
        activeTool: tool,
        document,
        selectedNodeIds,
        onGuidesChange: () => {},
        onSelectNode: (nodeId) => {
          calls.onSelectNode(nodeId);
          setSelectedNodeIds(nodeId ? [nodeId] : []);
        },
        onSelectNodes: (nodeIds) => {
          calls.onSelectNodes(nodeIds);
          setSelectedNodeIds(nodeIds);
        },
        onToggleSelectNode: (nodeId) => {
          calls.onToggleSelectNode(nodeId);
          setSelectedNodeIds((current) => toggleSelectionNode(current, nodeId));
        },
        onUpdateItem: calls.onUpdateItem,
        onAddItem: () => {},
        onSetActiveTool: () => {},
        stageRef,
      });
    },
    { wrapper },
  );
  stepped.mockClear();
  return { ...hook, calls, select: (nodeIds: string[]) => act(() => setSelection(nodeIds)) };
}

describe('the hook and step', () => {
  it('steps each event it dispatches once, under StrictMode too, and runs its effects once', () => {
    const { result, calls } = renderEditor([], 'select', StrictMode);

    // A press on the unselected item: a pickup, which selects it.
    act(() => {
      result.current.press({ kind: 'item', itemId: 'a', nodeId: 'a' }, leftDown(), { x: 150, y: 150 });
    });
    expect(steppedOfType('press')).toBe(1);
    expect(calls.onSelectNode.mock.calls).toEqual([['a']]);

    // A move inside the stage: the stage hands it in, and the window's copy of it is not dispatched.
    act(() => {
      result.current.handleStagePointerMove(stageEvent(250, 180, 1, false));
      window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 250, clientY: 180 }));
    });
    expect(steppedOfType('move')).toBe(1);

    act(() => {
      result.current.handleStageMouseUp(stageEvent(250, 180, 0, false));
    });
    expect(steppedOfType('release')).toBe(1);
    expect(calls.onUpdateItem.mock.calls).toEqual([['a', expect.objectContaining({ x: 200, y: 130 })]]);
    expect(result.current.session).toBeNull();
  });

  it('calls each effect\'s callback, in the effects\' order, after the new state\'s guides', () => {
    const effects: GestureEffect[] = [
      { kind: 'select', nodeId: 'a' },
      { kind: 'select', nodeId: null },
      { kind: 'select-exactly', nodeIds: ['a', 'b'] },
      { kind: 'toggle-select', nodeId: 'b' },
      { kind: 'select-vertex', selection: { itemId: 'a', vertexIndex: 1 } },
      { kind: 'update-item', itemId: 'a', changes: { x: 5 } },
      { kind: 'update-items', updates: [{ itemId: 'a', changes: { x: 6 } }, { itemId: 'b', changes: { x: 7 } }] },
      { kind: 'add-item', item: b },
      { kind: 'set-tool', tool: 'select' },
    ];
    const runWith = (withUpdateItems: boolean) => {
      const log: unknown[][] = [];
      const record = (name: string) => (...args: unknown[]) => {
        log.push([name, ...args]);
      };
      const { result } = renderHook(() =>
        useCanvasInteractionSession({
          activeTool: 'select',
          document,
          selectedNodeIds: [],
          onGuidesChange: record('guides'),
          onSelectNode: record('onSelectNode'),
          onSelectNodes: record('onSelectNodes'),
          onToggleSelectNode: record('onToggleSelectNode'),
          onSelectPolygonVertex: record('onSelectPolygonVertex'),
          onUpdateItem: record('onUpdateItem'),
          onUpdateItems: withUpdateItems ? record('onUpdateItems') : undefined,
          onAddItem: record('onAddItem'),
          onSetActiveTool: record('onSetActiveTool'),
          stageRef,
        }),
      );
      // The next step returns a new state with every kind of effect.
      stepped.mockImplementationOnce((state) => ({ state: { ...state }, effects, consumed: false }));
      act(() => {
        result.current.press({ kind: 'item', itemId: 'a', nodeId: 'a' }, leftDown(), { x: 150, y: 150 });
      });
      return log;
    };
    const head = [
      ['guides', []],
      ['onSelectNode', 'a'],
      ['onSelectNode', undefined],
      ['onSelectNodes', ['a', 'b']],
      ['onToggleSelectNode', 'b'],
      ['onSelectPolygonVertex', { itemId: 'a', vertexIndex: 1 }],
      ['onUpdateItem', 'a', { x: 5 }],
    ];
    const tail = [['onAddItem', b], ['onSetActiveTool', 'select']];
    expect(runWith(true)).toEqual([...head, ['onUpdateItems', [{ itemId: 'a', changes: { x: 6 } }, { itemId: 'b', changes: { x: 7 } }]], ...tail]);
    // Without onUpdateItems, each update goes to onUpdateItem.
    expect(runWith(false)).toEqual([...head, ['onUpdateItem', 'a', { x: 6 }], ['onUpdateItem', 'b', { x: 7 }], ...tail]);
  });

  it('calls onSelectNodes once per change of what a marquee touches, across consecutive moves', () => {
    const { result, calls } = renderEditor([], 'select', undefined);
    act(() => {
      result.current.press({ kind: 'canvas', surface: true }, leftDown(), { x: 50, y: 50 });
    });
    expect(result.current.marqueeInProgress).toBe(true);
    // Touches a; still a; a and b; still a and b.
    for (const [x, y] of [[250, 250], [260, 260], [550, 250], [560, 260]]) {
      act(() => {
        result.current.handleStagePointerMove(stageEvent(x, y, 1, true));
      });
    }
    expect(calls.onSelectNodes.mock.calls).toEqual([[['a']], [['a', 'b']]]);
  });

  it('hands a press the selection made before it', () => {
    const { result, calls, select } = renderEditor([], 'select', undefined);
    // Selected elsewhere (the layers panel, say), then a Shift press on it:
    // a toggle that waits for the release, as on any selected item. Read
    // with the old selection, it would add the item to the selection at once.
    select(['a']);
    act(() => {
      result.current.press({ kind: 'item', itemId: 'a', nodeId: 'a' }, mouseDown(0, { shiftKey: true, altKey: false }), { x: 150, y: 150 });
    });
    expect(calls.onToggleSelectNode).not.toHaveBeenCalled();
    act(() => {
      result.current.handleStageMouseUp(stageEvent(150, 150, 0, false));
    });
    expect(calls.onToggleSelectNode.mock.calls).toEqual([['a']]);
  });
});

describe('context-changed', () => {
  it('goes out from the layout effect when the editor changes, and not at all on a rerender that changes nothing', () => {
    const contextChanges = () => steppedOfType('context-changed');
    let seenAtLayout = -1;
    const callbacks = {
      onGuidesChange: () => {},
      onSelectNode: () => {},
      onSelectNodes: () => {},
      onToggleSelectNode: () => {},
      onUpdateItem: () => {},
      onAddItem: () => {},
      onSetActiveTool: () => {},
    };
    const nothingSelected: string[] = [];
    const onlyA = ['a'];
    const { rerender } = renderHook(
      ({ selectedNodeIds, zoom }: { selectedNodeIds: string[]; zoom: number }) => {
        const hook = useCanvasInteractionSession({
          activeTool: 'select',
          document,
          selectedNodeIds,
          viewport: { zoom, panX: 0, panY: 0 },
          ...callbacks,
          stageRef,
        });
        // Declared after the hook's, so it runs after the hook's layout effects of this render.
        useLayoutEffect(() => {
          seenAtLayout = contextChanges();
        });
        return hook;
      },
      { initialProps: { selectedNodeIds: nothingSelected, zoom: 1 } },
    );
    stepped.mockClear();

    rerender({ selectedNodeIds: nothingSelected, zoom: 1 });
    expect(stepped).not.toHaveBeenCalled();

    rerender({ selectedNodeIds: onlyA, zoom: 1 });
    expect(contextChanges()).toBe(1);
    // Already out when a layout effect after the hook's runs: not left to a passive effect.
    expect(seenAtLayout).toBe(1);

    rerender({ selectedNodeIds: onlyA, zoom: 2 });
    expect(contextChanges()).toBe(2);
    expect(seenAtLayout).toBe(2);
  });
});
