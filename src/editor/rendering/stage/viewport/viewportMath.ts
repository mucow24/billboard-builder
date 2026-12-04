import type { Point } from '../../../geometry/transform2d';

export const MIN_ZOOM = 0.001;
export const MAX_ZOOM = 16;
const SEAM_ZOOM_ALIGNMENT_GRID = 64;

export function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

// Reads what the user typed into the HUD zoom readout as a percentage ("150",
// "150%", " 37.5 % "). Returns the zoom factor, or null when the text is not a
// positive number. Clamping and snapping happen when the zoom is applied.
export function parseZoomPercentInput(text: string): number | null {
  const match = /^\s*(\d+(?:\.\d*)?|\.\d+)\s*%?\s*$/.exec(text);
  if (!match) {
    return null;
  }
  const percent = Number(match[1]);
  if (!Number.isFinite(percent) || percent <= 0) {
    return null;
  }
  return percent / 100;
}

export function alignToDevicePixels(value: number, devicePixelRatio: number): number {
  const safeDevicePixelRatio =
    Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;

  return Math.round(value * safeDevicePixelRatio) / safeDevicePixelRatio;
}

export function alignViewportPanToDevicePixels(
  pan: Point,
  devicePixelRatio: number,
): Point {
  return {
    x: alignToDevicePixels(pan.x, devicePixelRatio),
    y: alignToDevicePixels(pan.y, devicePixelRatio),
  };
}

export function getDevicePixelRatio(): number {
  if (typeof window === 'undefined') {
    return 1;
  }

  const devicePixelRatio = window.devicePixelRatio;
  return Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
    ? devicePixelRatio
    : 1;
}

function getSeamZoomScale(devicePixelRatio: number): number {
  const safeDevicePixelRatio =
    Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;

  return SEAM_ZOOM_ALIGNMENT_GRID * safeDevicePixelRatio;
}

// Quantize live zoom so common power-of-two scene coordinates land on cleaner
// device-pixel boundaries without changing the requested zoom dramatically.
export function snapZoomToSeamFriendlyStep(
  zoom: number,
  devicePixelRatio: number,
): number {
  const scale = getSeamZoomScale(devicePixelRatio);
  return clampZoom(Math.round(zoom * scale) / scale);
}

// Snaps a zoom step from `currentZoom` toward `requestedZoom`, moving at least
// one grid step the way asked. Rounding to the nearest step alone would undo a
// small step at a low zoom (1/64 * 1.2 rounds back to 1/64 at DPR 1), and the
// wheel and the zoom tool could then no longer zoom in or out from there.
export function snapZoomStepToSeamFriendlyStep(
  currentZoom: number,
  requestedZoom: number,
  devicePixelRatio: number,
): number {
  const snapped = snapZoomToSeamFriendlyStep(requestedZoom, devicePixelRatio);
  const zoomingIn = requestedZoom > currentZoom && snapped <= currentZoom;
  const zoomingOut = requestedZoom < currentZoom && snapped >= currentZoom;
  if (!zoomingIn && !zoomingOut) {
    return snapped;
  }
  const scale = getSeamZoomScale(devicePixelRatio);
  // The current zoom in grid steps; it is off the grid only at the floor, or
  // after a typed or fitted zoom at another device pixel ratio.
  const steps = currentZoom * scale;
  const nearestStep = Math.round(steps);
  const onGrid = Math.abs(steps - nearestStep) < 1e-6;
  const nextStep = zoomingIn
    ? onGrid ? nearestStep + 1 : Math.ceil(steps)
    : onGrid ? nearestStep - 1 : Math.floor(steps);
  return clampZoom(nextStep / scale);
}

// The HUD's "+" and "-" step the zoom by a fixed amount, but by no more than
// one wheel step's ratio, so that they stay in proportion at low zoom: a fixed
// 10 points from 9.4% would land below zero and clamp to the floor.
const HUD_ZOOM_MAX_STEP_RATIO = 1.2;

export function stepZoomFromHud(zoom: number, step: number, direction: 'in' | 'out'): number {
  return direction === 'in'
    ? Math.min(zoom + step, zoom * HUD_ZOOM_MAX_STEP_RATIO)
    : Math.max(zoom - step, zoom / HUD_ZOOM_MAX_STEP_RATIO);
}

// Fit-to-viewport must remain conservative, so snap down instead of to nearest.
export function floorZoomToSeamFriendlyStep(
  zoom: number,
  devicePixelRatio: number,
): number {
  const scale = getSeamZoomScale(devicePixelRatio);
  return clampZoom(Math.floor(zoom * scale) / scale);
}

export interface ViewportArea {
  left: number;
  top: number;
  width: number;
  height: number;
}

// Room smaller than this is too little to fit the canvas into: Fit then
// ignores the right panel, and if that is not enough, everything over the
// viewport.
export const MIN_FIT_AREA_WIDTH = 320;
export const MIN_FIT_AREA_HEIGHT = 240;

// What floats over the viewport's edges, in viewport coordinates: a bar along
// the top (the toolbar), a strip down the left (the tool palette) and a panel
// down the right (the inspector). A missing or empty rect (as an element with
// display: none measures) covers nothing.
export interface FitObstructions {
  top?: ViewportArea | null;
  left?: ViewportArea | null;
  right?: ViewportArea | null;
}

function coversViewport(
  rect: ViewportArea | null | undefined,
  viewportSize: { width: number; height: number },
): rect is ViewportArea {
  return (
    !!rect &&
    rect.width > 0 &&
    rect.height > 0 &&
    rect.left < viewportSize.width &&
    rect.left + rect.width > 0 &&
    rect.top < viewportSize.height &&
    rect.top + rect.height > 0
  );
}

function clipViewport(
  viewportSize: { width: number; height: number },
  { top, left, right }: FitObstructions,
): ViewportArea {
  let areaTop = 0;
  let areaLeft = 0;
  let areaRight = viewportSize.width;
  if (coversViewport(top, viewportSize)) {
    areaTop = Math.max(areaTop, top.top + top.height);
  }
  if (coversViewport(left, viewportSize)) {
    areaLeft = Math.max(areaLeft, left.left + left.width);
  }
  if (coversViewport(right, viewportSize)) {
    areaRight = Math.min(areaRight, right.left);
  }

  return {
    left: areaLeft,
    top: areaTop,
    width: areaRight - areaLeft,
    height: viewportSize.height - areaTop,
  };
}

function isRoomy(area: ViewportArea): boolean {
  return area.width >= MIN_FIT_AREA_WIDTH && area.height >= MIN_FIT_AREA_HEIGHT;
}

// The part of the viewport that Fit shows the canvas in: below the toolbar,
// right of the tool palette and left of the inspector panel.
export function getFitArea(
  viewportSize: { width: number; height: number },
  obstructions: FitObstructions,
): ViewportArea {
  const clear = clipViewport(viewportSize, obstructions);
  if (isRoomy(clear)) {
    return clear;
  }

  const underPanel = clipViewport(viewportSize, { ...obstructions, right: null });
  if (isRoomy(underPanel)) {
    return underPanel;
  }

  return { left: 0, top: 0, width: viewportSize.width, height: viewportSize.height };
}

// The zoom and pan that show the whole canvas centered in `area`, with a
// margin of 5% of the area on each side.
export function fitCanvasToArea(
  canvasSize: { width: number; height: number },
  area: ViewportArea,
  devicePixelRatio: number,
): { zoom: number; pan: Point } {
  return fitRectToArea(
    {
      x: 0,
      y: 0,
      width: Math.max(canvasSize.width, 1),
      height: Math.max(canvasSize.height, 1),
    },
    area,
    devicePixelRatio,
    0.9,
  );
}

// The zoom and pan that show `rect`, in canvas coordinates, centered in
// `area` and as large as fits there, times `scale` (below 1 for a margin): a
// box dragged with the zoom tool fills the area. A side of zero length puts
// no limit on the zoom.
export function fitRectToArea(
  rect: { x: number; y: number; width: number; height: number },
  area: ViewportArea,
  devicePixelRatio: number,
  scale = 1,
): { zoom: number; pan: Point } {
  const zoomForSide = (room: number, length: number) =>
    length > 0 ? room / length : Number.POSITIVE_INFINITY;
  const requestedZoom = clampZoom(
    Math.min(zoomForSide(area.width, rect.width), zoomForSide(area.height, rect.height)) * scale,
  );
  const zoom = floorZoomToSeamFriendlyStep(requestedZoom, devicePixelRatio);

  return {
    zoom,
    pan: {
      x: area.left + area.width / 2 - (rect.x + rect.width / 2) * zoom,
      y: area.top + area.height / 2 - (rect.y + rect.height / 2) * zoom,
    },
  };
}

// The rectangle spanned by two corners, in any order.
export function rectFromCorners(a: Point, b: Point): ViewportArea {
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

export function toCanvasPointer(pointer: Point, zoom: number, pan: Point): Point {
  return {
    x: (pointer.x - pan.x) / zoom,
    y: (pointer.y - pan.y) / zoom,
  };
}

export function toViewportPoint(point: Point, zoom: number, pan: Point): Point {
  return {
    x: pan.x + point.x * zoom,
    y: pan.y + point.y * zoom,
  };
}

export function toViewportRect(
  rect: { x: number; y: number; width: number; height: number },
  zoom: number,
  pan: Point,
) {
  return {
    left: pan.x + rect.x * zoom,
    top: pan.y + rect.y * zoom,
    width: rect.width * zoom,
    height: rect.height * zoom,
  };
}

export function toOverlayStyle(rect: {
  left: number;
  top: number;
  width: number;
  height: number;
}) {
  return {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${Math.max(1, rect.width)}px`,
    height: `${Math.max(1, rect.height)}px`,
  };
}
