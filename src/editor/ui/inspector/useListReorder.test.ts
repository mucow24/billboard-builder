import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

  it('removes the document keydown listener of a drag under way when the list unmounts', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const { result, unmount } = renderHook(() => useListReorder(createListRef(3), 3, vi.fn()));
    const handle = document.createElement('div');
    Object.assign(handle, { setPointerCapture: () => {} });

    act(() => {
      result.current.getDragHandleProps(0).onPointerDown({
        button: 0,
        currentTarget: handle,
        pointerId: 1,
        clientY: 10,
      } as unknown as React.PointerEvent);
    });
    const keydown = add.mock.calls.find(([type]) => type === 'keydown')?.[1];
    expect(keydown).toBeDefined();
    expect(remove.mock.calls.some(([type, listener]) => type === 'keydown' && listener === keydown)).toBe(false);

    unmount();

    expect(remove.mock.calls.some(([type, listener]) => type === 'keydown' && listener === keydown)).toBe(true);
    add.mockRestore();
    remove.mockRestore();
  });

  describe('autoscroll with a still pointer', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    function rect(top: number, height: number): DOMRect {
      return {
        top,
        bottom: top + height,
        left: 0,
        right: 100,
        height,
        width: 100,
        x: 0,
        y: top,
        toJSON() {},
      };
    }

    it('drops at the gap under the pointer once the list has scrolled', () => {
      const frames: FrameRequestCallback[] = [];
      vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        frames.push(callback);
        return frames.length;
      });
      vi.stubGlobal('cancelAnimationFrame', () => {});

      const container = document.createElement('div');
      const list = document.createElement('div');
      container.appendChild(list);
      let scrollTop = 0;
      Object.defineProperty(container, 'scrollTop', {
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = value;
        },
      });
      container.getBoundingClientRect = () => rect(0, 200);
      for (let index = 0; index < 40; index++) {
        const row = document.createElement('div');
        row.getBoundingClientRect = () => rect(index * 20 - scrollTop, 20);
        list.appendChild(row);
      }

      const onReorder = vi.fn();
      const { result } = renderHook(() =>
        useListReorder({ current: list }, 40, onReorder, {
          scrollContainerRef: { current: container },
        }),
      );

      const handle = document.createElement('div');
      Object.assign(handle, { setPointerCapture: () => {} });
      document.body.appendChild(handle);
      const pointer = (type: string, clientY: number) =>
        new MouseEvent(type, { clientX: 10, clientY, bubbles: true });

      act(() => {
        result.current.getDragHandleProps(0).onPointerDown({
          button: 0,
          currentTarget: handle,
          pointerId: 1,
          clientY: 100,
        } as unknown as React.PointerEvent);
      });
      act(() => {
        handle.dispatchEvent(pointer('pointermove', 195));
      });
      const gapBeforeScroll = result.current.dropTargetIndex;

      for (let frame = 0; frame < 60; frame++) {
        const callback = frames.shift();
        if (callback) act(() => callback(0));
      }
      expect(scrollTop).toBeGreaterThan(0);
      // Row i is under y = 195 once its midpoint passes it.
      const gapUnderPointer = Math.ceil((195 + scrollTop - 10) / 20);
      expect(gapUnderPointer).not.toBe(gapBeforeScroll);
      expect(result.current.dropTargetIndex).toBe(gapUnderPointer);

      act(() => {
        handle.dispatchEvent(pointer('pointerup', 195));
      });
      expect(onReorder).toHaveBeenCalledWith(0, gapUnderPointer, 10);
    });
  });
});
