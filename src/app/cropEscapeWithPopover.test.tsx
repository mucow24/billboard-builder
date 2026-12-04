import { act, renderHook } from '@testing-library/react';
import { useCallback, useRef, type RefObject } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetEditorStore } from '../test/editorStore';
import { createDefaultProjectDocument, createImageItem, createRectangleItem } from '../editor/document/documentDefaults';
import type { CanvasItem, ImageCanvasItem } from '../editor/document/documentTypes';
import type { StageHandle } from '../editor/rendering/interaction/stageTypes';
import { useCanvasInteractionSession } from '../editor/rendering/interaction/useCanvasInteractionSession';
import { useEditorStore } from '../editor/state/store';
import { useEscapeStack } from '../editor/ui/popover/useEscapeStack';

// Escape in crop mode while a popover is open: crop mode's own Escape
// listener and the popovers' Escape stack are both capture-phase keydown
// listeners on the document, so the one added first hears Escape first.
// Before E8b crop mode's was added on entering crop mode and again after
// every document change, behind an open popover's; since E8b it is added
// once, for the interaction hook's life (call 2 of PR 13b's step-list check).

const stageRef: RefObject<StageHandle | null> = { current: null };
// Stable callbacks, as the app's are: crop's listener is added again whenever one changes.
const ignore = () => {};

/** The interaction hook on the real store, and one popover on the Escape stack while `popoverOpen`. */
function useCropAndPopover(popoverOpen: boolean, closePopover: () => void) {
  const document = useEditorStore((state) => state.editor.document);
  const selectedNodeIds = useEditorStore((state) => state.editor.session.selectedNodeIds);
  const dispatch = useEditorStore((state) => state.dispatch);
  const anchorRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  useEscapeStack(popoverOpen, { parts: { anchorRef, panelRef }, triggerRef: anchorRef, close: closePopover });
  const onUpdateItem = useCallback(
    (itemId: string, changes: Partial<CanvasItem>) => dispatch({ type: 'update_node', itemId, changes }),
    [dispatch],
  );
  return useCanvasInteractionSession({
    activeTool: 'select',
    document,
    selectedNodeIds,
    onGuidesChange: ignore,
    onSelectNode: ignore,
    onSelectNodes: ignore,
    onToggleSelectNode: ignore,
    onUpdateItem,
    onAddItem: ignore,
    onSetActiveTool: ignore,
    stageRef,
  });
}

function pressEscape() {
  act(() => {
    window.document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
}

describe('Escape in crop mode with a popover open', () => {
  beforeEach(() => {
    const picture = {
      ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300 }),
      id: 'picture',
    };
    const other = createRectangleItem({ id: 'other', x: 600, y: 600, width: 40, height: 40 });
    resetEditorStore({
      document: { ...createDefaultProjectDocument(), nodes: [picture, other] },
      session: { selectedNodeIds: ['picture'] },
    });
  });

  function enterCropThenOpenPopover() {
    const closePopover = vi.fn();
    const hook = renderHook(({ open }) => useCropAndPopover(open, closePopover), { initialProps: { open: false } });
    act(() => {
      hook.result.current.handleItemDoubleClick(useEditorStore.getState().editor.document.nodes[0] as ImageCanvasItem);
    });
    expect(hook.result.current.cropMode?.itemId).toBe('picture');
    hook.rerender({ open: true });
    return { ...hook, closePopover };
  }

  it('straight after entering crop mode: crop mode ends and the popover stays open', () => {
    const { result, closePopover } = enterCropThenOpenPopover();

    pressEscape();

    expect(result.current.cropMode).toBeNull();
    expect(closePopover).not.toHaveBeenCalled();
  });

  // Declared difference of E8b: before it, the popover closed and crop mode ended too.
  it('after a document change too: crop mode ends and the popover stays open', () => {
    const { result, closePopover } = enterCropThenOpenPopover();
    // A document change (a crop drag writes one) moved crop's listener behind the popover's before E8b.
    act(() => {
      useEditorStore.getState().dispatch({ type: 'update_node', itemId: 'other', changes: { x: 610 } });
    });

    pressEscape();

    expect(result.current.cropMode).toBeNull();
    expect(closePopover).not.toHaveBeenCalled();
  });

  // Declared difference of E8b: before it, an Escape in the task that entered
  // crop mode found no listener yet (PR 10's C5 row).
  it('hears an Escape in the same task as the event that entered crop mode', () => {
    const { result } = renderHook(() => useCropAndPopover(false, ignore));
    act(() => {
      result.current.handleItemDoubleClick(useEditorStore.getState().editor.document.nodes[0] as ImageCanvasItem);
      window.document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(result.current.cropMode).toBeNull();
  });
});
