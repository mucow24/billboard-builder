import { act, renderHook } from '@testing-library/react';
import { useCallback, useRef, useState, type RefObject } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetEditorStore } from '../test/editorStore';
import { countedPress, doubleClickThroughHook, IGNORE_EFFECTS, leftDown, NO_KEYS, PLAIN_VIEWPORT, pointerUp, runThrough, readPlainPan } from '../test/scenePress';
import type { PressTarget } from '../editor/rendering/interaction/gestureTypes';
import { createDefaultProjectDocument, createImageItem, createRectangleItem } from '../editor/document/documentDefaults';
import type { CanvasItem, ImageCanvasItem } from '../editor/document/documentTypes';
import type { StageHandle } from '../editor/rendering/interaction/stageTypes';
import { useCanvasInteraction } from '../editor/rendering/interaction/useCanvasInteraction';
import { useEditorStore } from '../editor/state/store';
import { useEscapeStack } from '../editor/ui/popover/useEscapeStack';

// Escape in crop mode while a popover is open, with the real Escape stack.
// Crop mode's Escape listener and the stack's are both capture-phase keydown
// listeners on the document, so the one added first hears Escape first.
// Crop mode's is added once, when the interaction hook mounts; the stack's
// when its first popover opens. Either way the popover takes the first Escape
// and crop mode stays; the second Escape leaves crop mode (decided by Mike,
// 2026-12-04). Before that decision, straight after entering crop mode, the
// first Escape ended crop mode and left the popover open; before the gesture machine took crop mode, after a
// document change, it closed the popover and ended crop mode too.

const stageRef: RefObject<StageHandle | null> = { current: null };

/** The interaction hook on the real store, and one popover on the Escape stack while it is open. */
function useCropAndPopover(openAtMount: boolean) {
  const document = useEditorStore((state) => state.editor.document);
  const selectedNodeIds = useEditorStore((state) => state.editor.session.selectedNodeIds);
  const dispatch = useEditorStore((state) => state.dispatch);
  const [popoverOpen, setPopoverOpen] = useState(openAtMount);
  const anchorRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const closePopover = useCallback(() => setPopoverOpen(false), []);
  useEscapeStack(popoverOpen, { parts: { anchorRef, panelRef }, triggerRef: anchorRef, close: closePopover });
  const onUpdateItem = useCallback(
    (itemId: string, changes: Partial<CanvasItem>) => dispatch({ type: 'update_node', itemId, changes }),
    [dispatch],
  );
  const interaction = useCanvasInteraction({
    tool: 'select',
    document,
    documentId: 'document',
    selectedNodeIds,
    spaceHeld: false,
    vertexSelection: null,
    viewport: PLAIN_VIEWPORT,
    readPan: readPlainPan,
    stageRef,
    run: runThrough({ ...IGNORE_EFFECTS, onUpdateItem }),
  });
  return { interaction, popoverOpen, openPopover: () => setPopoverOpen(true) };
}

const escapeEvent = () => new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });

function pressEscape() {
  act(() => {
    window.document.body.dispatchEvent(escapeEvent());
  });
}

const picture = () => useEditorStore.getState().editor.document.nodes[0] as ImageCanvasItem;
const onPicture = (): PressTarget => ({ kind: 'item', itemId: picture().id, nodeId: picture().id });

/** The capture-phase keydown listeners added to the document, in order. */
function keydownCaptureListeners(spy: { mock: { calls: unknown[][] } }) {
  return spy.mock.calls
    .filter(([type, , options]) => type === 'keydown' && (options === true || (typeof options === 'object' && options !== null && 'capture' in options && options.capture === true)))
    .map(([, listener]) => listener);
}

describe('Escape in crop mode with a popover open', () => {
  let added: ReturnType<typeof vi.spyOn>;
  let removed: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    const image = {
      ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300 }),
      id: 'picture',
    };
    const other = createRectangleItem({ id: 'other', x: 600, y: 600, width: 40, height: 40 });
    resetEditorStore({
      document: { ...createDefaultProjectDocument(), nodes: [image, other] },
      session: { selectedNodeIds: ['picture'] },
    });
    added = vi.spyOn(window.document, 'addEventListener');
    removed = vi.spyOn(window.document, 'removeEventListener');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Where the stack's listener ran among the two: 0 before crop mode's, 1 after. Known once the popover has closed and the stack took its listener away. */
  function stackListenerPlace() {
    const [stackListener] = keydownCaptureListeners(removed);
    return keydownCaptureListeners(added).indexOf(stackListener);
  }

  function enterCrop(hook: { result: { current: ReturnType<typeof useCropAndPopover> } }) {
    doubleClickThroughHook(() => hook.result.current.interaction.press, onPicture(), { x: 50, y: 50 });
    expect(hook.result.current.interaction.view.cropMode?.itemId).toBe('picture');
  }

  function expectPopoverFirstThenCrop(hook: { result: { current: ReturnType<typeof useCropAndPopover> } }) {
    pressEscape();
    expect(hook.result.current.popoverOpen).toBe(false);
    expect(hook.result.current.interaction.view.cropMode?.itemId).toBe('picture');

    pressEscape();
    expect(hook.result.current.interaction.view.cropMode).toBeNull();
  }

  it('opened before crop mode was entered, its listener first: the popover closes, then crop mode ends', () => {
    const hook = renderHook(() => useCropAndPopover(true));
    enterCrop(hook);

    expectPopoverFirstThenCrop(hook);
    expect(stackListenerPlace()).toBe(0);
  });

  it('opened after crop mode was entered, crop mode\'s listener first: the popover closes, then crop mode ends', () => {
    const hook = renderHook(() => useCropAndPopover(false));
    enterCrop(hook);
    act(() => {
      hook.result.current.openPopover();
    });

    expectPopoverFirstThenCrop(hook);
    expect(stackListenerPlace()).toBe(1);
  });

  it('after a document change too: the popover closes, then crop mode ends', () => {
    const hook = renderHook(() => useCropAndPopover(false));
    enterCrop(hook);
    act(() => {
      hook.result.current.openPopover();
    });
    // A document change (a crop drag writes one) moved crop's listener behind
    // the popover's before the gesture machine took crop mode.
    act(() => {
      useEditorStore.getState().dispatch({ type: 'update_node', itemId: 'other', changes: { x: 610 } });
    });

    expectPopoverFirstThenCrop(hook);
    expect(stackListenerPlace()).toBe(1);
  });

  it('crop mode leaves an Escape a handler before it has taken alone, whatever the stack holds', () => {
    const hook = renderHook(() => useCropAndPopover(false));
    enterCrop(hook);
    // A capture listener on the window runs before every listener on the document.
    const takeIt = (event: Event) => event.preventDefault();
    window.addEventListener('keydown', takeIt, true);
    pressEscape();
    window.removeEventListener('keydown', takeIt, true);
    expect(hook.result.current.interaction.view.cropMode?.itemId).toBe('picture');
  });

  // Since the gesture machine took crop mode: before, an Escape in the task
  // that entered crop mode found no listener yet.
  it('with nothing open, hears an Escape in the same task as the event that entered crop mode', () => {
    const { result } = renderHook(() => useCropAndPopover(false));
    const point = { x: 50, y: 50 };
    act(() => countedPress(result.current.interaction.press, onPicture(), point, leftDown()));
    act(() => pointerUp(point, NO_KEYS));
    act(() => {
      countedPress(result.current.interaction.press, onPicture(), point, leftDown());
      window.document.body.dispatchEvent(escapeEvent());
    });
    expect(result.current.interaction.view.cropMode).toBeNull();
  });
});
