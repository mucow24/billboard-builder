import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { useKeyHeld } from '../../../input/useKeyHeld';
import type { CanvasTool } from '../../../document/documentTypes';
import type { Point } from '../../../geometry/transform2d';
import { useModifierKeys } from '../../../input/useModifierKeys';

import {
  alignViewportPanToDevicePixels,
  clampZoom,
  fitCanvasToArea,
  fitRectToArea,
  getDevicePixelRatio,
  getFitArea,
  snapZoomStepToSeamFriendlyStep,
  snapZoomToSeamFriendlyStep,
  stepZoomFromHud as stepHudZoom,
  toCanvasPointer,
  toViewportPoint,
  toViewportRect,
  type FitObstructions,
  type ViewportArea,
} from './viewportMath';

const WHEEL_ZOOM_STEP = 1.2;
// A click with the zoom tool goes two wheel steps.
const ZOOM_TOOL_CLICK_STEP = WHEEL_ZOOM_STEP ** 2;
const HUD_ZOOM_STEP = 0.1;

interface UseCanvasViewportParams {
  activeTool: CanvasTool;
  canvasHeight: number;
  canvasWidth: number;
  /** The document in the editor: another one is fitted afresh, as a change of the canvas size is. */
  documentId: string;
  // What floats over the viewport's edges, which Fit and the zoom tool's box
  // keep the canvas clear of.
  fitObstructionRefs?: FitObstructionRefs;
}

/** What a pan or a zoom box under way shows: the cursor reads it (the gesture machine runs both). */
export interface ViewportGestureShown {
  panning: boolean;
  zoomBox: ViewportArea | null;
}

// The elements floating over the viewport's top edge (the toolbar), left edge
// (the tool palette) and right edge (the inspector panel).
export interface FitObstructionRefs {
  top?: RefObject<HTMLElement | null>;
  left?: RefObject<HTMLElement | null>;
  right?: RefObject<HTMLElement | null>;
}

type PanUpdate = Point | ((currentPan: Point) => Point);

export function useCanvasViewport({
  activeTool,
  canvasHeight,
  canvasWidth,
  documentId,
  fitObstructionRefs,
}: UseCanvasViewportParams) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 1280, height: 720 });
  const [zoom, setZoomState] = useState(1);
  const [pan, setPanState] = useState<Point>({ x: 0, y: 0 });
  // The zoom and pan as of the last change, which the state shows from the
  // next render on. Every change goes through setZoom and setAlignedPan,
  // which update these at once: events that arrive before React renders
  // (several wheel events in one frame) then build on each other instead of
  // all starting from the last render.
  const panRef = useRef(pan);
  const zoomRef = useRef(zoom);
  const setZoom = useCallback((nextZoom: number) => {
    zoomRef.current = nextZoom;
    setZoomState(nextZoom);
  }, []);

  const spacebarHeld = useKeyHeld(' ');
  const { modifierKeys } = useModifierKeys();

  const centerPoint = useMemo(
    () => ({ x: viewportSize.width / 2, y: viewportSize.height / 2 }),
    [viewportSize.height, viewportSize.width],
  );

  const setAlignedPan = useCallback((nextPan: PanUpdate) => {
    const resolvedPan = typeof nextPan === 'function' ? nextPan(panRef.current) : nextPan;
    const alignedPan = alignViewportPanToDevicePixels(resolvedPan, getDevicePixelRatio());
    panRef.current = alignedPan;
    setPanState(alignedPan);
  }, []);

  // Read when Fit runs, so a caller may pass a fresh object every render.
  const fitObstructionRefsRef = useRef(fitObstructionRefs);
  fitObstructionRefsRef.current = fitObstructionRefs;

  // Measures what floats over the viewport's edges, in viewport coordinates.
  const measureFitObstructions = useCallback((): FitObstructions => {
    const viewportBounds = viewportRef.current?.getBoundingClientRect();
    const refs = fitObstructionRefsRef.current;
    if (!viewportBounds || !refs) {
      return {};
    }
    const measure = (ref: RefObject<HTMLElement | null> | undefined): ViewportArea | null => {
      const bounds = ref?.current?.getBoundingClientRect();
      return bounds
        ? {
            left: bounds.left - viewportBounds.left,
            top: bounds.top - viewportBounds.top,
            width: bounds.width,
            height: bounds.height,
          }
        : null;
    };
    return { top: measure(refs.top), left: measure(refs.left), right: measure(refs.right) };
  }, []);

  const fitCanvasToViewport = useCallback(() => {
    if (viewportSize.width <= 0 || viewportSize.height <= 0) {
      return;
    }

    const fit = fitCanvasToArea(
      { width: canvasWidth, height: canvasHeight },
      getFitArea(viewportSize, measureFitObstructions()),
      getDevicePixelRatio(),
    );

    setZoom(fit.zoom);
    setAlignedPan(fit.pan);
  }, [canvasHeight, canvasWidth, measureFitObstructions, setAlignedPan, setZoom, viewportSize]);

  const [viewportMeasured, setViewportMeasured] = useState(false);
  useLayoutEffect(() => {
    const node = viewportRef.current;
    if (!node) {
      return;
    }

    const applySize = (width: number, height: number) => {
      setViewportSize({
        width: Math.max(320, Math.round(width)),
        height: Math.max(320, Math.round(height)),
      });
      setViewportMeasured(true);
    };

    // Measure before the first paint: the ResizeObserver reports only after
    // it, and the first fit would otherwise use the default size.
    const bounds = node.getBoundingClientRect();
    if (bounds.width > 0 && bounds.height > 0) {
      applySize(bounds.width, bounds.height);
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      applySize(entry.contentRect.width, entry.contentRect.height);
    });

    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Fit once on mount, and once more when the first measurement replaces the
  // default viewport size. The second fit also sees the toolbar, tool palette
  // and inspector panel, which come later in the app and so get their refs
  // attached only after this component's first layout effects.
  const initialFitRef = useRef<'none' | 'default-size' | 'measured'>('none');
  useLayoutEffect(() => {
    const target = viewportMeasured ? 'measured' : 'default-size';
    if (initialFitRef.current === 'measured' || initialFitRef.current === target) {
      return;
    }
    fitCanvasToViewport();
    initialFitRef.current = target;
  }, [fitCanvasToViewport, viewportMeasured]);

  // Fit again when another document comes in (Canvas > New, opening one) or
  // the canvas changes size, so the new canvas is shown whole, clear of the
  // panels; the view of the one before has nothing to do with it.
  const fittedRef = useRef({ documentId, canvasWidth, canvasHeight });
  useLayoutEffect(() => {
    const fitted = fittedRef.current;
    if (
      fitted.documentId === documentId &&
      fitted.canvasWidth === canvasWidth &&
      fitted.canvasHeight === canvasHeight
    ) {
      return;
    }
    fittedRef.current = { documentId, canvasWidth, canvasHeight };
    fitCanvasToViewport();
  }, [canvasHeight, canvasWidth, documentId, fitCanvasToViewport]);

  /** A pan's move (the gesture machine's `set-pan`). */
  const setPan = useCallback((nextPan: Point) => setAlignedPan(nextPan), [setAlignedPan]);

  const viewport = useMemo(
    () => ({ zoom, panX: pan.x, panY: pan.y }),
    [pan.x, pan.y, zoom],
  );

  // Zooms to `nextZoom` about `point`, which stays where it is on screen. A
  // step (wheel, zoom tool click, HUD +/-) moves the zoom at least one snap
  // step the way it asks; any other zoom snaps to the nearest step.
  const applyZoomAround = useCallback((point: Point, nextZoom: number, isStep: boolean) => {
    const currentZoom = zoomRef.current;
    const clampedZoom = clampZoom(nextZoom);
    const snappedZoom = isStep
      ? snapZoomStepToSeamFriendlyStep(currentZoom, clampedZoom, getDevicePixelRatio())
      : snapZoomToSeamFriendlyStep(clampedZoom, getDevicePixelRatio());
    setAlignedPan((currentPan) => ({
      x: point.x - ((point.x - currentPan.x) / currentZoom) * snappedZoom,
      y: point.y - ((point.y - currentPan.y) / currentZoom) * snappedZoom,
    }));
    setZoom(snappedZoom);
  }, [setAlignedPan, setZoom]);

  const zoomAround = useCallback(
    (point: Point, nextZoom: number) => applyZoomAround(point, nextZoom, false),
    [applyZoomAround],
  );

  const stepZoomAround = useCallback(
    (point: Point, nextZoom: number) => applyZoomAround(point, nextZoom, true),
    [applyZoomAround],
  );

  const setZoomFromHud = useCallback(
    (nextZoom: number) => {
      zoomAround(centerPoint, nextZoom);
    },
    [centerPoint, zoomAround],
  );

  // The HUD's "+" and "-".
  const stepZoomFromHud = useCallback(
    (direction: 'in' | 'out') => {
      stepZoomAround(centerPoint, stepHudZoom(zoomRef.current, HUD_ZOOM_STEP, direction));
    },
    [centerPoint, stepZoomAround],
  );

  // The zoom tool's click (the gesture machine's `zoom-step`): two wheel
  // steps about the point it started at, out with Alt.
  const applyZoomToolClick = useCallback(
    (point: Point, zoomOut: boolean) => {
      stepZoomAround(
        point,
        zoomRef.current * (zoomOut ? 1 / ZOOM_TOOL_CLICK_STEP : ZOOM_TOOL_CLICK_STEP),
      );
    },
    [stepZoomAround],
  );

  // Shows what is under `box`, a rect in viewport coordinates, as large as it
  // fits clear of the toolbar, the tool palette and the inspector panel.
  const zoomToViewportBox = useCallback(
    (box: ViewportArea) => {
      const corner = toCanvasPointer({ x: box.left, y: box.top }, zoomRef.current, panRef.current);
      const fit = fitRectToArea(
        {
          ...corner,
          width: box.width / zoomRef.current,
          height: box.height / zoomRef.current,
        },
        getFitArea(viewportSize, measureFitObstructions()),
        getDevicePixelRatio(),
      );
      setZoom(fit.zoom);
      setAlignedPan(fit.pan);
    },
    [measureFitObstructions, setAlignedPan, setZoom, viewportSize],
  );

  const getStageCursor = useCallback(
    (hasActiveSession: boolean, { panning, zoomBox }: ViewportGestureShown) =>
      panning
        ? 'grabbing'
        : activeTool === 'pan' || (spacebarHeld && !hasActiveSession)
          ? 'grab'
          : activeTool === 'zoom'
            ? // A box always zooms in, Alt or not.
              modifierKeys.altKey && !zoomBox
              ? 'zoom-out'
              : 'zoom-in'
            : activeTool === 'select'
              ? 'default'
              : 'crosshair',
    [activeTool, modifierKeys.altKey, spacebarHeld],
  );

  const stableToCanvasPointer = useCallback(
    (pointer: Point) => toCanvasPointer(pointer, zoomRef.current, panRef.current),
    [],
  );

  /** The pan as set, a wheel's included, before the render that draws it. */
  const getPan = useCallback(() => panRef.current, []);

  const stableToViewportPoint = useCallback(
    (point: Point) => toViewportPoint(point, zoomRef.current, panRef.current),
    [],
  );

  const stableToViewportRect = useCallback(
    (rect: { x: number; y: number; width: number; height: number }) =>
      toViewportRect(rect, zoomRef.current, panRef.current),
    [],
  );

  const stableZoomInFromWheel = useCallback(
    (point: Point, deltaY: number) => {
      const direction = deltaY > 0 ? 1 / WHEEL_ZOOM_STEP : WHEEL_ZOOM_STEP;
      stepZoomAround(point, zoomRef.current * direction);
    },
    [stepZoomAround],
  );

  return {
    altHeld: modifierKeys.altKey,
    centerPoint,
    fitCanvasToViewport,
    getPan,
    pan,
    setPan,
    setZoomFromHud,
    stepZoomFromHud,
    getStageCursor,
    spacebarHeld,
    toCanvasPointer: stableToCanvasPointer,
    toViewportPoint: stableToViewportPoint,
    toViewportRect: stableToViewportRect,
    viewport,
    viewportRef,
    viewportSize,
    zoom,
    zoomAround,
    zoomStepAround: applyZoomToolClick,
    zoomToViewportBox,
    zoomInFromWheel: stableZoomInFromWheel,
  };
}
