import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultEditorState } from '../core/editorState';
import { createRectangleItem } from '../document/documentDefaults';
import { useEditorStore } from './store';
import { useHistoryInteraction } from './useHistoryInteraction';

function isInteractionOpen() {
  return useEditorStore.getState().editor.interactionSnapshot !== null;
}

function pastLength() {
  return useEditorStore.getState().editor.history.past.length;
}

function changeDocument() {
  act(() => {
    useEditorStore.getState().addImageItem(createRectangleItem({ x: 10, y: 10, width: 20, height: 20 }));
  });
}

/** A pointer event with an id; this jsdom's own events may carry none. */
function pointerEvent(type: 'pointerup' | 'pointercancel', pointerId: number) {
  return Object.assign(new Event(type, { bubbles: true }), { pointerId });
}

/** What identifies a listener registration: type, function and capture flag. */
function listenerCall(call: unknown[]) {
  return { type: call[0], listener: call[1], capture: call[2] === true };
}

describe('useHistoryInteraction', () => {
  beforeEach(() => {
    useEditorStore.setState({ editor: createDefaultEditorState() });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('brackets the changes between start and end as one undo step', () => {
    const { result } = renderHook(() => useHistoryInteraction());

    act(() => result.current.start());
    expect(isInteractionOpen()).toBe(true);
    changeDocument();
    changeDocument();
    expect(pastLength()).toBe(0);

    act(() => result.current.end());
    expect(isInteractionOpen()).toBe(false);
    expect(pastLength()).toBe(1);
  });

  it.each(['pointerup', 'pointercancel'] as const)(
    'ends the interaction on a %s anywhere in the window, not only on the control',
    (type) => {
      const { result } = renderHook(() => useHistoryInteraction());
      const elsewhere = document.createElement('div');
      document.body.appendChild(elsewhere);

      act(() => result.current.start());
      changeDocument();
      act(() => {
        elsewhere.dispatchEvent(new Event(type, { bubbles: true }));
      });

      expect(isInteractionOpen()).toBe(false);
      expect(pastLength()).toBe(1);

      // Later changes are ordinary undo steps again.
      changeDocument();
      expect(pastLength()).toBe(2);
      elsewhere.remove();
    },
  );

  it('ends the interaction on a release that a handler elsewhere stops from bubbling', () => {
    const { result } = renderHook(() => useHistoryInteraction());
    const elsewhere = document.createElement('div');
    elsewhere.addEventListener('pointerup', (event) => event.stopPropagation());
    document.body.appendChild(elsewhere);

    act(() => result.current.start());
    act(() => {
      elsewhere.dispatchEvent(new Event('pointerup', { bubbles: true }));
    });

    expect(isInteractionOpen()).toBe(false);
    elsewhere.remove();
  });

  it('ends the interaction when the window loses focus mid-drag', () => {
    const { result } = renderHook(() => useHistoryInteraction());

    act(() => result.current.start());
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });

    expect(isInteractionOpen()).toBe(false);
  });

  it('stays open when only an element loses focus', () => {
    function Probe() {
      const { start } = useHistoryInteraction();
      return <input aria-label="probe" onPointerDown={start} />;
    }
    render(<Probe />);
    const input = screen.getByLabelText('probe');
    input.focus();

    fireEvent.pointerDown(input);
    act(() => input.blur());

    expect(isInteractionOpen()).toBe(true);
    fireEvent.pointerUp(document.body);
    expect(isInteractionOpen()).toBe(false);
  });

  it('stays open on the release of another pointer and ends on its own', () => {
    const { result } = renderHook(() => useHistoryInteraction());

    act(() => result.current.start({ pointerId: 7 }));
    changeDocument();
    // A second finger taps elsewhere while the first is still dragging.
    act(() => {
      window.dispatchEvent(pointerEvent('pointerup', 8));
    });
    act(() => {
      window.dispatchEvent(pointerEvent('pointercancel', 8));
    });
    expect(isInteractionOpen()).toBe(true);
    changeDocument();
    expect(pastLength()).toBe(0);

    act(() => {
      window.dispatchEvent(pointerEvent('pointerup', 7));
    });
    expect(isInteractionOpen()).toBe(false);
    expect(pastLength()).toBe(1);
  });

  it('ends on window blur whichever pointer started it', () => {
    const { result } = renderHook(() => useHistoryInteraction());

    act(() => result.current.start({ pointerId: 7 }));
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });

    expect(isInteractionOpen()).toBe(false);
  });

  it('removes on end every window listener it added on start', () => {
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    const { result } = renderHook(() => useHistoryInteraction());
    added.mockClear();
    removed.mockClear();

    act(() => result.current.start());
    const addedCalls = added.mock.calls.map(listenerCall);
    expect(addedCalls.map((call) => call.type).sort()).toEqual(['blur', 'pointercancel', 'pointerup']);
    expect(removed).not.toHaveBeenCalled();

    act(() => result.current.end());
    expect(removed.mock.calls.map(listenerCall)).toEqual(addedCalls);
  });

  it('commits and removes its window listeners when unmounted mid-drag', () => {
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    const { result, unmount } = renderHook(() => useHistoryInteraction());
    added.mockClear();
    removed.mockClear();

    act(() => result.current.start());
    const addedCalls = added.mock.calls.map(listenerCall);
    changeDocument();
    unmount();

    expect(isInteractionOpen()).toBe(false);
    expect(pastLength()).toBe(1);
    expect(removed.mock.calls.map(listenerCall)).toEqual(expect.arrayContaining(addedCalls));
  });
});
