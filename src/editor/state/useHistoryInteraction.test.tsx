import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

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

describe('useHistoryInteraction', () => {
  beforeEach(() => {
    useEditorStore.setState({ editor: createDefaultEditorState() });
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

  it('stops listening once the interaction has ended', () => {
    const first = renderHook(() => useHistoryInteraction());
    const second = renderHook(() => useHistoryInteraction());

    act(() => first.result.current.start());
    act(() => first.result.current.end());
    expect(isInteractionOpen()).toBe(false);

    // Another control's interaction is not closed by the first hook's stale
    // listener: only its own release ends it.
    act(() => second.result.current.start());
    first.unmount();
    expect(isInteractionOpen()).toBe(true);
    act(() => {
      window.dispatchEvent(new Event('pointerup'));
    });
    expect(isInteractionOpen()).toBe(false);
  });

  it('commits and stops listening when unmounted mid-drag', () => {
    const { result, unmount } = renderHook(() => useHistoryInteraction());

    act(() => result.current.start());
    changeDocument();
    unmount();

    expect(isInteractionOpen()).toBe(false);
    expect(pastLength()).toBe(1);
  });
});
