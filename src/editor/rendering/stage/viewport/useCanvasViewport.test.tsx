import { act, render, renderHook } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useCanvasViewport } from './useCanvasViewport';
import { toCanvasPointer } from './viewportMath';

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

/** No pan and no zoom box under way. */
const NOTHING_SHOWN = { panning: false, zoomBox: null };

/** The canvas point under `pointer` in the view as the hook last rendered it. */
const canvasPointer = (view: { zoom: number; pan: { x: number; y: number } }, pointer: { x: number; y: number }) =>
  toCanvasPointer(pointer, view.zoom, view.pan);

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
        documentId: 'doc',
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

  it('fits again when the canvas changes size or another document comes in, and not otherwise (B76)', () => {
    const viewportElement = document.createElement('div');
    viewportElement.getBoundingClientRect = () => domRect(0, 0, 1280, 720);
    const { result, rerender } = renderHook(
      (props: { canvasHeight: number; canvasWidth: number; documentId: string }) =>
        useCanvasViewport({ activeTool: 'select', ...props }),
      { initialProps: { canvasHeight: 1024, canvasWidth: 1024, documentId: 'first' } },
    );
    act(() => {
      result.current.viewportRef.current = viewportElement;
      result.current.fitCanvasToViewport();
    });
    act(() => {
      result.current.setZoomFromHud(3);
    });
    expect(result.current.zoom).toBe(3);

    // Nothing that matters to the fit changed: the view stays.
    rerender({ canvasHeight: 1024, canvasWidth: 1024, documentId: 'first' });
    expect(result.current.zoom).toBe(3);

    rerender({ canvasHeight: 2048, canvasWidth: 2048, documentId: 'first' });
    expect(result.current.zoom).toBeCloseTo(0.3125, 6);
    expect(result.current.pan.x).toBeCloseTo(320, 6);

    act(() => {
      result.current.setZoomFromHud(3);
    });
    rerender({ canvasHeight: 2048, canvasWidth: 2048, documentId: 'second' });
    expect(result.current.zoom).toBeCloseTo(0.3125, 6);
  });

  it('derives cursor mode and zooms to a zoom set from the HUD', () => {
    const initialProps: {
      activeTool: 'zoom' | 'pan';
      canvasHeight: number;
      canvasWidth: number;
      documentId: string;
    } = {
      activeTool: 'zoom',
      canvasHeight: 1024,
      canvasWidth: 1024,
      documentId: 'doc',
    };
    const { result, rerender } = renderHook(
      (props: { activeTool: 'zoom' | 'pan'; canvasHeight: number; canvasWidth: number; documentId: string }) =>
        useCanvasViewport(props),
      {
        initialProps,
      },
    );

    expect(result.current.getStageCursor(false, NOTHING_SHOWN)).toBe('zoom-in');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' }));
    });
    expect(result.current.getStageCursor(false, NOTHING_SHOWN)).toBe('zoom-out');

    act(() => {
      result.current.setZoomFromHud(2);
    });
    expect(result.current.zoom).toBe(2);

    rerender({
      activeTool: 'pan',
      canvasHeight: 1024,
      canvasWidth: 1024,
      documentId: 'doc',
    });
    expect(result.current.getStageCursor(false, NOTHING_SHOWN)).toBe('grab');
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
        documentId: 'doc',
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
        documentId: 'doc',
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
        documentId: 'doc',
      }),
    );

    expect(result.current.zoom).toBeCloseTo(0.640625, 6);
    expect(result.current.pan).toEqual({ x: 320, y: 39.5 });

    act(() => {
      result.current.setZoomFromHud(1.333);
    });

    expect(result.current.zoom).toBeCloseTo(1.3359375, 6);
    expect(result.current.pan.x * 2).toBeCloseTo(Math.round(result.current.pan.x * 2), 6);
    expect(result.current.pan.y * 2).toBeCloseTo(Math.round(result.current.pan.y * 2), 6);
  });

  // Pan and the zoom box run in the gesture machine (4.5, 3b): its rows are
  // in gesture.viewport.test.ts, its listeners in the interaction hook's
  // sources test. What stays here is the arithmetic of their effects.
  describe('zoom tool effects', () => {
    function element(rect: DOMRect) {
      const node = document.createElement('div');
      node.getBoundingClientRect = () => rect;
      return { current: node };
    }

    // Starts at the mount fit of a 1024px canvas in 1280x720: zoom 0.625,
    // pan (320, 40). Fit and the box keep clear of x 47..956, y 50..720.
    function renderZoomTool() {
      const rendered = renderHook(() =>
        useCanvasViewport({
          activeTool: 'zoom',
          canvasHeight: 1024,
          canvasWidth: 1024,
          documentId: 'doc',
          fitObstructionRefs: {
            top: element(domRect(0, 0, 1280, 50)),
            left: element(domRect(7, 50, 40, 400)),
            right: element(domRect(956, 50, 317, 662)),
          },
        }),
      );
      const viewportElement = document.createElement('div');
      viewportElement.getBoundingClientRect = () => domRect(0, 0, 1280, 720);
      act(() => {
        rendered.result.current.viewportRef.current = viewportElement;
      });
      expect(rendered.result.current.zoom).toBe(0.625);
      expect(rendered.result.current.pan).toEqual({ x: 320, y: 40 });
      return rendered;
    }

    it('zooms in two wheel steps around the point a click starts at', () => {
      const { result } = renderZoomTool();
      act(() => {
        result.current.zoomStepAround({ x: 400, y: 300 }, false);
      });
      // 0.625 * 1.2^2 = 0.9, snapped to 0.90625; canvas (128, 416) stays put.
      expect(result.current.zoom).toBe(0.90625);
      expect(canvasPointer(result.current, { x: 400, y: 300 })).toEqual({ x: 128, y: 416 });
    });

    it('zooms out two wheel steps on an Alt-click', () => {
      const { result } = renderZoomTool();
      act(() => {
        result.current.zoomStepAround({ x: 400, y: 300 }, true);
      });
      // 0.625 / 1.2^2 = 0.434, snapped to 0.4375.
      expect(result.current.zoom).toBe(0.4375);
    });

    it('zooms to fit a box clear of the toolbar, tool palette and panel', () => {
      const { result } = renderZoomTool();
      act(() => {
        result.current.zoomToViewportBox({ left: 400, top: 140, width: 200, height: 100 });
      });
      // The box is canvas (128, 160) 320x160. The room is 909x670, so its
      // width limits the zoom: 909 / 320 = 2.84, floored to 2.828125.
      expect(result.current.zoom).toBe(2.828125);
      const topLeft = result.current.toViewportPoint({ x: 128, y: 160 });
      const bottomRight = result.current.toViewportPoint({ x: 448, y: 320 });
      expect(topLeft.x).toBeGreaterThanOrEqual(47);
      expect(bottomRight.x).toBeLessThanOrEqual(956);
      expect((topLeft.x + bottomRight.x) / 2).toBeCloseTo(47 + 909 / 2, 0);
      expect((topLeft.y + bottomRight.y) / 2).toBeCloseTo(50 + 670 / 2, 0);
    });

    it('shows the zoom-in cursor while an Alt-drag draws a box', () => {
      const { result } = renderZoomTool();
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' }));
      });
      expect(result.current.getStageCursor(false, NOTHING_SHOWN)).toBe('zoom-out');
      expect(result.current.getStageCursor(false, { panning: false, zoomBox: { left: 400, top: 300, width: 100, height: 50 } })).toBe('zoom-in');
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' }));
      });
    });

    it('moves the pan to where a pan drag puts it, on device pixels', () => {
      const { result } = renderZoomTool();
      act(() => {
        result.current.setPan({ x: 360, y: 100 });
      });
      expect(result.current.pan).toEqual({ x: 360, y: 100 });
      expect(result.current.getStageCursor(false, { panning: true, zoomBox: null })).toBe('grabbing');
    });
  });
  describe('low zoom', () => {
    function renderAt(zoom: number) {
      const rendered = renderHook(() =>
        useCanvasViewport({ activeTool: 'select', canvasHeight: 2048, canvasWidth: 2048, documentId: 'doc' }),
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
      });
      act(() => {
        result.current.zoomStepAround({ x: 400, y: 300 }, false);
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
      useCanvasViewport({ activeTool: 'select', canvasHeight: 1024, canvasWidth: 1024, documentId: 'doc' }),
    );
    // Fitted: zoom 0.625, pan (320, 40).
    const pointer = { x: 900, y: 500 };
    const before = canvasPointer(result.current, pointer);

    act(() => {
      result.current.zoomInFromWheel(pointer, -100);
      result.current.zoomInFromWheel(pointer, -100);
    });

    // 0.625 * 1.2 = 0.75; 0.75 * 1.2 = 0.9, snapped to 0.90625.
    expect(result.current.zoom).toBe(0.90625);
    const after = canvasPointer(result.current, pointer);
    expect(Math.abs(after.x - before.x)).toBeLessThan(1);
    expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  });
});
