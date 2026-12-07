import { act, renderHook } from '@testing-library/react';
import { StrictMode, useLayoutEffect, useState, type RefObject } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { IGNORE_EFFECTS, leftDown, mouseDown, NO_KEYS, PLAIN_VIEWPORT, pointerMove, pointerUp, runThrough, readPlainPan } from '../../../test/scenePress';
import { toggleSelectionNode } from '../../core/selectionOps';
import { createDefaultProjectDocument, createRectangleItem } from '../../document/documentDefaults';
import type { CanvasTool, ProjectDocument } from '../../document/documentTypes';
import { step } from './gesture';
import type { GestureEffect, GestureEvent } from './gestureTypes';
import type { StageHandle } from './stageTypes';
import { useCanvasInteraction } from './useCanvasInteraction';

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
    exportToCanvas: async () => globalThis.document.createElement('canvas'),
  },
};

const a = createRectangleItem({ id: 'a', x: 100, y: 100, width: 100, height: 100 });
const b = createRectangleItem({ id: 'b', x: 400, y: 100, width: 100, height: 100 });
const document: ProjectDocument = { ...createDefaultProjectDocument(), nodes: [a, b] };

/**
 * The hook in an editor that keeps its selection as the store would: each
 * selection callback sets it, and the next render hands it back.
 */
function renderEditor(initialSelection: string[], tool: CanvasTool, wrapper: typeof StrictMode | undefined) {
  const calls = {
    onSelectNode: vi.fn<(nodeId: string | undefined) => void>(),
    onSelectNodes: vi.fn<(nodeIds: string[]) => void>(),
    onToggleSelectNode: vi.fn<(nodeId: string) => void>(),
    onUpdateItem: vi.fn(),
  };
  let setSelection: (nodeIds: string[]) => void = () => {};
  const hook = renderHook(
    () => {
      const [selectedNodeIds, setSelectedNodeIds] = useState(initialSelection);
      setSelection = setSelectedNodeIds;
      return useCanvasInteraction({
        tool,
        document,
        documentId: 'document',
        selectedNodeIds,
        spaceHeld: false,
        altHeld: false,
        vertexSelection: null,
        viewport: PLAIN_VIEWPORT,
        readPan: readPlainPan,
        stageRef,
        run: runThrough({
          ...IGNORE_EFFECTS,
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
        }),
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

    // A move: the window's pointermove; its mouse event is no source.
    act(() => {
      pointerMove({ x: 250, y: 180 }, 1, NO_KEYS);
      window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: 250, clientY: 180 }));
    });
    expect(steppedOfType('move')).toBe(1);

    act(() => {
      pointerUp({ x: 250, y: 180 }, NO_KEYS);
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 250, clientY: 180 }));
    });
    expect(steppedOfType('release')).toBe(1);
    expect(calls.onUpdateItem.mock.calls).toEqual([['a', expect.objectContaining({ x: 200, y: 130 })]]);
    expect(result.current.view.session).toBeNull();
  });

  // What each effect does is CanvasStage's `run` (CanvasStage.test.tsx).
  it('hands run each effect, in the effects\' order, the newest run of the last render', () => {
    const effects: GestureEffect[] = [
      { kind: 'select', nodeId: 'a' },
      { kind: 'select-exactly', nodeIds: ['a', 'b'] },
      { kind: 'update-items', updates: [{ itemId: 'a', changes: { x: 6 } }] },
      { kind: 'set-tool', tool: 'select' },
    ];
    const firstRun = vi.fn<(effect: GestureEffect) => void>();
    const newestRun = vi.fn<(effect: GestureEffect) => void>();
    const { result, rerender } = renderHook(({ run }: { run: (effect: GestureEffect) => void }) =>
      useCanvasInteraction({
        tool: 'select',
        document,
        documentId: 'document',
        selectedNodeIds: [],
        spaceHeld: false,
        altHeld: false,
        vertexSelection: null,
        viewport: PLAIN_VIEWPORT,
        readPan: readPlainPan,
        stageRef,
        run,
      }),
      { initialProps: { run: firstRun } },
    );
    rerender({ run: newestRun });
    // The next step returns a new state with these effects.
    stepped.mockImplementationOnce((state) => ({ state: { ...state }, effects, consumed: false }));
    act(() => {
      result.current.press({ kind: 'item', itemId: 'a', nodeId: 'a' }, leftDown(), { x: 150, y: 150 });
    });
    expect(firstRun).not.toHaveBeenCalled();
    expect(newestRun.mock.calls).toEqual(effects.map((effect) => [effect]));
  });

  it('calls onSelectNodes once per change of what a marquee touches, across consecutive moves', () => {
    const { result, calls } = renderEditor([], 'select', undefined);
    act(() => {
      result.current.press({ kind: 'canvas', surface: true }, leftDown(), { x: 50, y: 50 });
    });
    expect(result.current.view.marqueeInProgress).toBe(true);
    // Touches a; still a; a and b; still a and b.
    for (const [x, y] of [[250, 250], [260, 260], [550, 250], [560, 260]]) {
      act(() => pointerMove({ x, y }, 1, NO_KEYS));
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
    act(() => pointerUp({ x: 150, y: 150 }, NO_KEYS));
    expect(calls.onToggleSelectNode.mock.calls).toEqual([['a']]);
  });
});

describe('context-changed', () => {
  it('goes out from the layout effect when the editor changes, and not at all on a rerender that changes nothing', () => {
    const contextChanges = () => steppedOfType('context-changed');
    let seenAtLayout = -1;
    const run = runThrough(IGNORE_EFFECTS);
    const nothingSelected: string[] = [];
    const onlyA = ['a'];
    const { rerender } = renderHook(
      ({ selectedNodeIds, zoom }: { selectedNodeIds: string[]; zoom: number }) => {
        const hook = useCanvasInteraction({
          tool: 'select',
          document,
          documentId: 'document',
          selectedNodeIds,
          spaceHeld: false,
          altHeld: false,
          vertexSelection: null,
          viewport: { ...PLAIN_VIEWPORT, zoom },
          readPan: readPlainPan,
          stageRef,
          run,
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
