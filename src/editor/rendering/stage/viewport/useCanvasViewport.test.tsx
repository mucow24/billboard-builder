import { act, render, renderHook } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useCanvasViewport } from './useCanvasViewport';

function domRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

describe('useCanvasViewport', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      value: 1,
    });

    class TestResizeObserver {
      private readonly callback: ResizeObserverCallback;

      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }

      observe(target: Element) {
        this.callback(
          [
            {
              target,
              contentRect: {
                width: 1280,
                height: 720,
                x: 0,
                y: 0,
                top: 0,
                left: 0,
                bottom: 720,
                right: 1280,
                toJSON: () => ({}),
              },
            } as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver,
        );
      }

      disconnect() {}
      takeRecords() {
        return [];
      }
      unobserve() {}
    }

    vi.stubGlobal('ResizeObserver', TestResizeObserver);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fits the canvas to the viewport and zooms around the viewport center from the HUD', () => {
    const { result } = renderHook(() =>
      useCanvasViewport({
        activeTool: 'select',
        canvasHeight: 1024,
        canvasWidth: 1024,
      }),
    );

    const viewportElement = document.createElement('div');
    viewportElement.getBoundingClientRect = () =>
      ({
        width: 1280,
        height: 720,
        left: 0,
        top: 0,
        right: 1280,
        bottom: 720,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    act(() => {
      result.current.viewportRef.current = viewportElement;
    });

    act(() => {
      result.current.fitCanvasToViewport();
    });

    expect(result.current.zoom).toBeCloseTo(0.625, 6);
    expect(result.current.pan.x).toBeCloseTo(320, 6);
    expect(result.current.pan.y).toBeCloseTo(40, 6);

    act(() => {
      result.current.setZoomFromHud(1);
    });

    expect(result.current.zoom).toBeCloseTo(1, 6);
  });

  it('derives cursor mode and zooms around a given point', () => {
    const initialProps: {
      activeTool: 'zoom' | 'pan';
      canvasHeight: number;
      canvasWidth: number;
    } = {
      activeTool: 'zoom',
      canvasHeight: 1024,
      canvasWidth: 1024,
    };
    const { result, rerender } = renderHook(
      (props: { activeTool: 'zoom' | 'pan'; canvasHeight: number; canvasWidth: number }) =>
        useCanvasViewport(props),
      {
        initialProps,
      },
    );

    expect(result.current.getStageCursor(false)).toBe('zoom-in');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' }));
    });
    expect(result.current.getStageCursor(false)).toBe('zoom-out');

    act(() => {
      result.current.zoomAround({ x: 400, y: 300 }, 2);
    });
    expect(result.current.zoom).toBe(2);

    rerender({
      activeTool: 'pan',
      canvasHeight: 1024,
      canvasWidth: 1024,
    });
    expect(result.current.getStageCursor(false)).toBe('grab');
  });

  it('fits the canvas clear of the toolbar, the tool palette and the panel while it is shown', () => {
    const element = (rect: () => DOMRect) => {
      const node = document.createElement('div');
      node.getBoundingClientRect = rect;
      return { current: node };
    };
    const viewportElement = document.createElement('div');
    viewportElement.getBoundingClientRect = () => domRect(0, 0, 1280, 720);
    let panelShown = true;
    const fitObstructionRefs = {
      top: element(() => domRect(0, 0, 1280, 50)),
      left: element(() => domRect(7, 50, 40, 400)),
      // A display: none panel measures as an empty rect at the origin.
      right: element(() => (panelShown ? domRect(956, 50, 317, 662) : domRect(0, 0, 0, 0))),
    };

    const { result } = renderHook(() =>
      useCanvasViewport({
        activeTool: 'select',
        canvasHeight: 1024,
        canvasWidth: 1024,
        fitObstructionRefs,
      }),
    );

    act(() => {
      result.current.viewportRef.current = viewportElement;
    });
    act(() => {
      result.current.fitCanvasToViewport();
    });

    // Fitted into x 47..956, y 50..720: 0.9 * 670 / 1024 floors to 0.578125,
    // so the canvas is 592px square.
    expect(result.current.zoom).toBeCloseTo(0.578125, 6);
    expect(result.current.pan).toEqual({ x: Math.round(47 + (909 - 592) / 2), y: 50 + (670 - 592) / 2 });

    panelShown = false;
    act(() => {
      result.current.fitCanvasToViewport();
    });

    expect(result.current.zoom).toBeCloseTo(0.578125, 6);
    expect(result.current.pan).toEqual({ x: Math.round(47 + (1233 - 592) / 2), y: 50 + (670 - 592) / 2 });
  });

  it('fits on startup into the measured viewport, clear of the toolbar, tool palette and panel', () => {
    // A ResizeObserver that reports nothing, as before the first paint.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      switch (this.dataset.testid) {
        case 'toolbar':
          return domRect(0, 0, 1000, 60);
        case 'palette':
          return domRect(8, 60, 40, 400);
        case 'panel':
          return domRect(680, 60, 317, 732);
        default:
          return domRect(0, 0, 1000, 800);
      }
    });

    let latest: ReturnType<typeof useCanvasViewport> | null = null;
    function Harness() {
      const toolbarRef = useRef<HTMLDivElement | null>(null);
      const paletteRef = useRef<HTMLDivElement | null>(null);
      const panelRef = useRef<HTMLDivElement | null>(null);
      const viewport = useCanvasViewport({
        activeTool: 'select',
        canvasHeight: 1024,
        canvasWidth: 1024,
        fitObstructionRefs: { top: toolbarRef, left: paletteRef, right: panelRef },
      });
      latest = viewport;
      // These come after the stage, as in the app, so their refs are attached
      // only after the stage's first layout effects.
      return (
        <>
          <div ref={viewport.viewportRef} />
          <div ref={toolbarRef} data-testid="toolbar" />
          <div ref={paletteRef} data-testid="palette" />
          <div ref={panelRef} data-testid="panel" />
        </>
      );
    }

    render(<Harness />);

    // 1000x800, not the 1280x720 default, and only x 48..680, y 60..800:
    // 0.9 * 632 / 1024 floors to 0.546875, so the canvas is 560px square.
    expect(latest!.viewportSize).toEqual({ width: 1000, height: 800 });
    expect(latest!.zoom).toBeCloseTo(0.546875, 6);
    expect(latest!.pan).toEqual({ x: 48 + (632 - 560) / 2, y: 60 + (740 - 560) / 2 });
  });

  it('aligns fitted and zoomed pan values to device pixels', () => {
    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      value: 2,
    });

    const { result } = renderHook(() =>
      useCanvasViewport({
        activeTool: 'select',
        canvasHeight: 1000,
        canvasWidth: 999,
      }),
    );

    expect(result.current.zoom).toBeCloseTo(0.640625, 6);
    expect(result.current.pan).toEqual({ x: 320, y: 39.5 });

    act(() => {
      result.current.zoomAround({ x: 400, y: 300 }, 1.333);
    });

    expect(result.current.zoom).toBeCloseTo(1.3359375, 6);
    expect(result.current.pan.x * 2).toBeCloseTo(Math.round(result.current.pan.x * 2), 6);
    expect(result.current.pan.y * 2).toBeCloseTo(Math.round(result.current.pan.y * 2), 6);
  });

  it('updates pan from window pointermove while a button is held', () => {
    const { result } = renderHook(() =>
      useCanvasViewport({
        activeTool: 'select',
        canvasHeight: 1024,
        canvasWidth: 1024,
      }),
    );

    const viewportElement = document.createElement('div');
    viewportElement.getBoundingClientRect = () =>
      ({
        width: 1280,
        height: 720,
        left: 0,
        top: 0,
        right: 1280,
        bottom: 720,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    act(() => {
      result.current.viewportRef.current = viewportElement;
    });

    act(() => {
      result.current.startPanDrag({ x: 100, y: 100 });
    });
    act(() => {
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          clientX: 140,
          clientY: 160,
          buttons: 4,
        }),
      );
    });

    expect(result.current.pan).toEqual({ x: 360, y: 100 });
  });

  it('stops pan dragging on window pointerup even when the release stays inside the viewport', () => {
    const { result } = renderHook(() =>
      useCanvasViewport({
        activeTool: 'select',
        canvasHeight: 1024,
        canvasWidth: 1024,
      }),
    );

    const viewportElement = document.createElement('div');
    viewportElement.getBoundingClientRect = () =>
      ({
        width: 1280,
        height: 720,
        left: 0,
        top: 0,
        right: 1280,
        bottom: 720,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    act(() => {
      result.current.viewportRef.current = viewportElement;
    });

    act(() => {
      result.current.startPanDrag({ x: 100, y: 100 });
    });
    act(() => {
      window.dispatchEvent(
        new PointerEvent('pointerup', {
          clientX: 140,
          clientY: 160,
        }),
      );
    });

    expect(result.current.handleStagePointerUp()).toBe(false);
  });

  // Today's chord rule for pan (pinned before 4.5, D5 as call 10 revised it):
  // a left press and release during a middle-button pan, and the middle
  // button's own mouseup while left is held, are moves; only the pointerup,
  // the last button up, ends it.
  it('pans on through a press and release of another button, until the pointerup', () => {
    const { result } = renderHook(() =>
      useCanvasViewport({
        activeTool: 'select',
        canvasHeight: 1024,
        canvasWidth: 1024,
      }),
    );
    const viewportElement = document.createElement('div');
    viewportElement.getBoundingClientRect = () => domRect(0, 0, 1280, 720);
    act(() => {
      result.current.viewportRef.current = viewportElement;
    });
    const start = result.current.pan;

    act(() => {
      result.current.startPanDrag({ x: 100, y: 100 });
    });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 110, clientY: 100, buttons: 5 }));
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 110, clientY: 100, button: 0, buttons: 4 }));
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 120, clientY: 100, buttons: 4 }));
    });
    expect(result.current.pan).toEqual({ x: start.x + 20, y: start.y });

    // The middle button comes up first, the left still held.
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 130, clientY: 100, buttons: 5 }));
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 130, clientY: 100, button: 1, buttons: 1 }));
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 140, clientY: 100, buttons: 1 }));
    });
    expect(result.current.pan).toEqual({ x: start.x + 40, y: start.y });

    act(() => {
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: 140, clientY: 100, buttons: 0 }));
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 160, clientY: 100, buttons: 1 }));
    });
    expect(result.current.pan).toEqual({ x: start.x + 40, y: start.y });
  });

  describe('zoom tool', () => {
    function element(rect: DOMRect) {
      const node = document.createElement('div');
      node.getBoundingClientRect = () => rect;
      return { current: node };
    }

    // Starts at the mount fit of a 1024px canvas in 1280x720: zoom 0.625,
    // pan (320, 40). Fit and the box keep clear of x 47..956, y 50..720.
    function renderZoomTool() {
      const onZoomToolGestureEnd = vi.fn();
      const rendered = renderHook(
        ({ activeTool }: { activeTool: 'zoom' | 'select' }) =>
          useCanvasViewport({
            activeTool,
            canvasHeight: 1024,
            canvasWidth: 1024,
            fitObstructionRefs: {
              top: element(domRect(0, 0, 1280, 50)),
              left: element(domRect(7, 50, 40, 400)),
              right: element(domRect(956, 50, 317, 662)),
            },
            onZoomToolGestureEnd,
          }),
        { initialProps: { activeTool: 'zoom' } },
      );
      const viewportElement = document.createElement('div');
      viewportElement.getBoundingClientRect = () => domRect(0, 0, 1280, 720);
      act(() => {
        rendered.result.current.viewportRef.current = viewportElement;
      });
      expect(rendered.result.current.zoom).toBe(0.625);
      expect(rendered.result.current.pan).toEqual({ x: 320, y: 40 });
      return { ...rendered, onZoomToolGestureEnd };
    }

    function pointer(type: 'pointermove' | 'pointerup' | 'pointercancel', x: number, y: number) {
      act(() => {
        window.dispatchEvent(
          new PointerEvent(type, { clientX: x, clientY: y, buttons: type === 'pointermove' ? 1 : 0 }),
        );
      });
    }

    it('zooms in two wheel steps around the point a click starts at', () => {
      const { result, onZoomToolGestureEnd } = renderZoomTool();

      act(() => {
        result.current.startZoomToolGesture({ x: 400, y: 300 }, false);
      });
      // A release a few pixels away is still a click.
      pointer('pointermove', 403, 302);
      expect(result.current.zoomBox).toBeNull();
      pointer('pointerup', 403, 302);

      // 0.625 * 1.2^2 = 0.9, snapped to 0.90625; canvas (128, 416) stays put.
      expect(result.current.zoom).toBe(0.90625);
      expect(result.current.toCanvasPointer({ x: 400, y: 300 })).toEqual({ x: 128, y: 416 });
      expect(onZoomToolGestureEnd).toHaveBeenCalledTimes(1);
    });

    it('zooms out two wheel steps on an Alt-click', () => {
      const { result } = renderZoomTool();

      act(() => {
        result.current.startZoomToolGesture({ x: 400, y: 300 }, true);
      });
      pointer('pointerup', 400, 300);

      // 0.625 / 1.2^2 = 0.434, snapped to 0.4375.
      expect(result.current.zoom).toBe(0.4375);
    });

    it('shows the dragged box and zooms to fit it clear of the toolbar, tool palette and panel', () => {
      const { result, onZoomToolGestureEnd } = renderZoomTool();

      act(() => {
        result.current.startZoomToolGesture({ x: 600, y: 240 }, false);
      });
      pointer('pointermove', 500, 200);
      expect(result.current.zoomBox).toEqual({ left: 500, top: 200, width: 100, height: 40 });
      pointer('pointermove', 400, 140);
      expect(result.current.zoomBox).toEqual({ left: 400, top: 140, width: 200, height: 100 });
      expect(onZoomToolGestureEnd).not.toHaveBeenCalled();
      pointer('pointerup', 400, 140);

      // The box is canvas (128, 160) 320x160. The room is 909x670, so its
      // width limits the zoom: 909 / 320 = 2.84, floored to 2.828125.
      expect(result.current.zoomBox).toBeNull();
      expect(result.current.zoom).toBe(2.828125);
      const topLeft = result.current.toViewportPoint({ x: 128, y: 160 });
      const bottomRight = result.current.toViewportPoint({ x: 448, y: 320 });
      expect(topLeft.x).toBeGreaterThanOrEqual(47);
      expect(bottomRight.x).toBeLessThanOrEqual(956);
      expect((topLeft.x + bottomRight.x) / 2).toBeCloseTo(47 + 909 / 2, 0);
      expect((topLeft.y + bottomRight.y) / 2).toBeCloseTo(50 + 670 / 2, 0);
      expect(onZoomToolGestureEnd).toHaveBeenCalledTimes(1);
    });

    it('keeps a drag a box once it is one, and drops a box dragged back to almost nothing', () => {
      const { result, onZoomToolGestureEnd } = renderZoomTool();

      act(() => {
        result.current.startZoomToolGesture({ x: 400, y: 300 }, false);
      });
      pointer('pointermove', 500, 350);
      pointer('pointermove', 402, 301);
      expect(result.current.zoomBox).toEqual({ left: 400, top: 300, width: 2, height: 1 });
      pointer('pointerup', 402, 301);

      expect(result.current.zoomBox).toBeNull();
      expect(result.current.zoom).toBe(0.625);
      expect(result.current.pan).toEqual({ x: 320, y: 40 });
      expect(onZoomToolGestureEnd).not.toHaveBeenCalled();
    });

    it('treats a release far from the start as a box even with no move in between', () => {
      const { result } = renderZoomTool();

      act(() => {
        result.current.startZoomToolGesture({ x: 600, y: 240 }, false);
      });
      pointer('pointerup', 400, 140);

      expect(result.current.zoom).toBe(2.828125);
    });

    it('shows the zoom-in cursor while an Alt-drag draws a box', () => {
      const { result } = renderZoomTool();

      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' }));
      });
      act(() => {
        result.current.startZoomToolGesture({ x: 400, y: 300 }, true);
      });
      expect(result.current.getStageCursor(false)).toBe('zoom-out');

      pointer('pointermove', 500, 350);
      expect(result.current.getStageCursor(false)).toBe('zoom-in');

      pointer('pointerup', 500, 350);
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' }));
      });
    });

    it('keeps the box inside the viewport when the pointer leaves it', () => {
      const { result } = renderZoomTool();

      act(() => {
        result.current.startZoomToolGesture({ x: 1000, y: 500 }, false);
      });
      pointer('pointermove', 1500, 900);

      expect(result.current.zoomBox).toEqual({ left: 1000, top: 500, width: 280, height: 220 });
    });

    it('swallows the stage pointerup and leaves the finish to the window listener', () => {
      const { result } = renderZoomTool();

      act(() => {
        result.current.startZoomToolGesture({ x: 400, y: 300 }, false);
      });
      expect(result.current.handleStagePointerUp()).toBe(true);
      expect(result.current.zoom).toBe(0.625);

      pointer('pointerup', 400, 300);
      expect(result.current.zoom).toBe(0.90625);
      expect(result.current.handleStagePointerUp()).toBe(false);
    });

    it('drops the box without zooming on pointercancel, a lost release or a tool switch', () => {
      const { result, rerender, onZoomToolGestureEnd } = renderZoomTool();

      act(() => {
        result.current.startZoomToolGesture({ x: 400, y: 140 }, false);
      });
      pointer('pointermove', 600, 240);
      pointer('pointercancel', 600, 240);
      expect(result.current.zoomBox).toBeNull();
      pointer('pointerup', 600, 240);

      act(() => {
        result.current.startZoomToolGesture({ x: 400, y: 140 }, false);
      });
      pointer('pointermove', 600, 240);
      act(() => {
        window.dispatchEvent(new PointerEvent('pointermove', { clientX: 620, clientY: 250, buttons: 0 }));
      });
      expect(result.current.zoomBox).toBeNull();
      pointer('pointerup', 620, 250);

      act(() => {
        result.current.startZoomToolGesture({ x: 400, y: 140 }, false);
      });
      pointer('pointermove', 600, 240);
      rerender({ activeTool: 'select' });
      expect(result.current.zoomBox).toBeNull();
      pointer('pointerup', 600, 240);

      expect(result.current.zoom).toBe(0.625);
      expect(result.current.pan).toEqual({ x: 320, y: 40 });
      expect(onZoomToolGestureEnd).not.toHaveBeenCalled();
    });

    // Today's chord rule for the zoom box (pinned before 4.5, D5 as call 10
    // revised it): another button's press and release are moves; only the
    // pointerup, the last button up, ends the box.
    it('keeps the box through the mouseup of another button, and ends it on the pointerup', () => {
      const { result, onZoomToolGestureEnd } = renderZoomTool();

      act(() => {
        result.current.startZoomToolGesture({ x: 600, y: 240 }, false);
      });
      pointer('pointermove', 500, 200);
      act(() => {
        window.dispatchEvent(new PointerEvent('pointermove', { clientX: 450, clientY: 170, buttons: 3 }));
        window.dispatchEvent(new MouseEvent('mouseup', { clientX: 450, clientY: 170, button: 2, buttons: 1 }));
        window.dispatchEvent(new PointerEvent('pointermove', { clientX: 400, clientY: 140, buttons: 1 }));
      });
      expect(result.current.zoomBox).toEqual({ left: 400, top: 140, width: 200, height: 100 });
      expect(onZoomToolGestureEnd).not.toHaveBeenCalled();

      pointer('pointerup', 400, 140);
      expect(result.current.zoomBox).toBeNull();
      expect(result.current.zoom).toBe(2.828125);
      expect(onZoomToolGestureEnd).toHaveBeenCalledTimes(1);
    });
  });

  it('recovers a stuck pan when a window pointermove arrives with no buttons held', () => {
    const { result } = renderHook(() =>
      useCanvasViewport({
        activeTool: 'select',
        canvasHeight: 1024,
        canvasWidth: 1024,
      }),
    );

    const viewportElement = document.createElement('div');
    viewportElement.getBoundingClientRect = () =>
      ({
        width: 1280,
        height: 720,
        left: 0,
        top: 0,
        right: 1280,
        bottom: 720,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    act(() => {
      result.current.viewportRef.current = viewportElement;
    });

    act(() => {
      result.current.startPanDrag({ x: 100, y: 100 });
    });
    act(() => {
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          clientX: 200,
          clientY: 200,
          buttons: 0,
        }),
      );
    });

    expect(result.current.handleStagePointerUp()).toBe(false);
  });
  describe('low zoom', () => {
    function renderAt(zoom: number) {
      const rendered = renderHook(() =>
        useCanvasViewport({ activeTool: 'select', canvasHeight: 2048, canvasWidth: 2048 }),
      );
      act(() => {
        rendered.result.current.setZoomFromHud(zoom);
      });
      return rendered;
    }

    // Zoom snaps to steps of 1/64 at DPR 1, so a 1.2x step from 1/64 or
    // 2/64 rounds back to where it started.
    it.each([0.001, 1 / 64, 2 / 64])('zooms in with the wheel from %d', (start) => {
      const { result } = renderAt(start);
      const before = result.current.zoom;
      act(() => {
        result.current.zoomInFromWheel({ x: 400, y: 300 }, -100);
      });
      expect(result.current.zoom).toBeGreaterThan(before);
    });

    it.each([3 / 64, 2 / 64])('zooms out with the wheel from %d', (start) => {
      const { result } = renderAt(start);
      act(() => {
        result.current.zoomInFromWheel({ x: 400, y: 300 }, 100);
      });
      expect(result.current.zoom).toBeLessThan(start);
    });

    it('zooms in with a zoom tool click from 1/64', () => {
      const { result } = renderAt(1 / 64);
      const viewportElement = document.createElement('div');
      viewportElement.getBoundingClientRect = () => domRect(0, 0, 1280, 720);
      act(() => {
        result.current.viewportRef.current = viewportElement;
        result.current.startZoomToolGesture({ x: 400, y: 300 }, false);
      });
      act(() => {
        window.dispatchEvent(new PointerEvent('pointerup', { clientX: 400, clientY: 300 }));
      });
      expect(result.current.zoom).toBeGreaterThan(1 / 64);
    });

    it('steps the HUD zoom out from 10% to a smaller zoom, not to the floor', () => {
      const { result } = renderAt(0.1);
      expect(result.current.zoom).toBe(0.09375);
      act(() => {
        result.current.stepZoomFromHud('out');
      });
      // 0.09375 / 1.2 = 0.078125, which is 5/64.
      expect(result.current.zoom).toBe(5 / 64);
    });

    it('snaps a typed zoom to the nearest step, even where that is the current one', () => {
      const { result } = renderAt(0.3);
      expect(result.current.zoom).toBe(0.296875);
      act(() => {
        result.current.setZoomFromHud(0.3);
      });
      expect(result.current.zoom).toBe(0.296875);
    });
  });

  it('zooms one step per wheel event, about the pointer, when two arrive before a render', () => {
    const { result } = renderHook(() =>
      useCanvasViewport({ activeTool: 'select', canvasHeight: 1024, canvasWidth: 1024 }),
    );
    // Fitted: zoom 0.625, pan (320, 40).
    const pointer = { x: 900, y: 500 };
    const before = result.current.toCanvasPointer(pointer);

    act(() => {
      result.current.zoomInFromWheel(pointer, -100);
      result.current.zoomInFromWheel(pointer, -100);
    });

    // 0.625 * 1.2 = 0.75; 0.75 * 1.2 = 0.9, snapped to 0.90625.
    expect(result.current.zoom).toBe(0.90625);
    const after = result.current.toCanvasPointer(pointer);
    expect(Math.abs(after.x - before.x)).toBeLessThan(1);
    expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  });

  it('puts the cursor back when the window loses focus during a pan drag', () => {
    const { result } = renderHook(() =>
      useCanvasViewport({ activeTool: 'pan', canvasHeight: 1024, canvasWidth: 1024 }),
    );
    act(() => {
      result.current.startPanDrag({ x: 10, y: 10 });
    });
    expect(document.body.style.cursor).toBe('grabbing');

    act(() => {
      window.dispatchEvent(new Event('blur'));
    });

    expect(document.body.style.cursor).toBe('');
    expect(result.current.getStageCursor(false)).toBe('grab');
  });
});
