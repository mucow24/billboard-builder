import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useListReorder } from './useListReorder';

function createListRef(itemCount: number) {
  const el = document.createElement('div');
  for (let i = 0; i < itemCount; i++) {
    el.appendChild(document.createElement('div'));
  }
  return { current: el };
}

describe('useListReorder', () => {
  it('initializes with null drag and drop state', () => {
    const listRef = createListRef(3);
    const { result } = renderHook(() => useListReorder(listRef, 3, vi.fn()));

    expect(result.current.dragIndex).toBeNull();
    expect(result.current.dropTargetIndex).toBeNull();
  });

  it('keyboard Alt+ArrowDown moves item down', () => {
    const onReorder = vi.fn();
    const listRef = createListRef(3);
    const { result } = renderHook(() => useListReorder(listRef, 3, onReorder));

    const props = result.current.getDragHandleProps(1);
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true });
    Object.defineProperty(event, 'preventDefault', { value: vi.fn() });
    props.onKeyDown(event as unknown as React.KeyboardEvent);

    expect(onReorder).toHaveBeenCalledWith(1, 3, null);
  });

  it('keyboard Alt+ArrowUp moves item up', () => {
    const onReorder = vi.fn();
    const listRef = createListRef(3);
    const { result } = renderHook(() => useListReorder(listRef, 3, onReorder));

    const props = result.current.getDragHandleProps(1);
    const event = new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true });
    Object.defineProperty(event, 'preventDefault', { value: vi.fn() });
    props.onKeyDown(event as unknown as React.KeyboardEvent);

    expect(onReorder).toHaveBeenCalledWith(1, 0, null);
  });

  it('keyboard Alt+ArrowUp is a no-op at index 0', () => {
    const onReorder = vi.fn();
    const listRef = createListRef(3);
    const { result } = renderHook(() => useListReorder(listRef, 3, onReorder));

    const props = result.current.getDragHandleProps(0);
    const event = new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true });
    Object.defineProperty(event, 'preventDefault', { value: vi.fn() });
    props.onKeyDown(event as unknown as React.KeyboardEvent);

    expect(onReorder).not.toHaveBeenCalled();
  });

  it('keyboard Alt+ArrowDown is a no-op at last index', () => {
    const onReorder = vi.fn();
    const listRef = createListRef(3);
    const { result } = renderHook(() => useListReorder(listRef, 3, onReorder));

    const props = result.current.getDragHandleProps(2);
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true });
    Object.defineProperty(event, 'preventDefault', { value: vi.fn() });
    props.onKeyDown(event as unknown as React.KeyboardEvent);

    expect(onReorder).not.toHaveBeenCalled();
  });

  it('keeps Alt+Arrow from the canvas, also at either end where it moves nothing (#44)', () => {
    const listRef = createListRef(3);
    const { result } = renderHook(() => useListReorder(listRef, 3, vi.fn()));

    for (const [index, key] of [[1, 'ArrowUp'], [0, 'ArrowUp'], [2, 'ArrowDown']] as const) {
      const event = new KeyboardEvent('keydown', { key, altKey: true, cancelable: true });
      const stopPropagation = vi.fn();
      Object.defineProperty(event, 'stopPropagation', { value: stopPropagation });
      result.current.getDragHandleProps(index).onKeyDown(event as unknown as React.KeyboardEvent);
      expect(stopPropagation).toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(true);
    }
  });

  it('leaves plain arrows and other Alt keys alone', () => {
    const listRef = createListRef(3);
    const { result } = renderHook(() => useListReorder(listRef, 3, vi.fn()));

    for (const init of [{ key: 'ArrowUp' }, { key: 'ArrowLeft', altKey: true }]) {
      const event = new KeyboardEvent('keydown', { ...init, cancelable: true });
      result.current.getDragHandleProps(1).onKeyDown(event as unknown as React.KeyboardEvent);
      expect(event.defaultPrevented).toBe(false);
    }
  });
});
