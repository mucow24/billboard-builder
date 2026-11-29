import { describe, expect, it } from 'vitest';

import {
  alignToDevicePixels,
  alignViewportPanToDevicePixels,
  clampZoom,
  fitCanvasToArea,
  fitRectToArea,
  floorZoomToSeamFriendlyStep,
  getFitArea,
  MIN_FIT_AREA_HEIGHT,
  MIN_FIT_AREA_WIDTH,
  rectFromCorners,
  snapZoomStepToSeamFriendlyStep,
  snapZoomToSeamFriendlyStep,
  stepZoomFromHud,
  toCanvasPointer,
  toOverlayStyle,
  toViewportPoint,
  toViewportRect,
} from './viewportMath';

describe('viewportMath', () => {
  it('clamps zoom within the supported range', () => {
    expect(clampZoom(0.0001)).toBe(0.001);
    expect(clampZoom(2)).toBe(2);
    expect(clampZoom(20)).toBe(16);
  });

  it('aligns viewport pan values to device pixels', () => {
    expect(alignToDevicePixels(-708.1090534979423, 1)).toBe(-708);
    expect(alignToDevicePixels(316.324, 2)).toBe(316.5);
    expect(alignViewportPanToDevicePixels({ x: 316.324, y: -389.7633744855966 }, 2)).toEqual({
      x: 316.5,
      y: -390,
    });
  });

  it('snaps zoom levels to seam-friendlier steps', () => {
    expect(snapZoomToSeamFriendlyStep(0.8, 1)).toBe(0.796875);
    expect(snapZoomToSeamFriendlyStep(0.33, 1)).toBe(0.328125);
    expect(floorZoomToSeamFriendlyStep(0.6328125, 1)).toBe(0.625);
  });

  const toolbar = { left: 0, top: 0, width: 1280, height: 50 };
  const toolPalette = { left: 7, top: 50, width: 40, height: 400 };
  const panel = { left: 956, top: 50, width: 317, height: 662 };

  it('fits below the toolbar, right of the tool palette and left of the panel', () => {
    const viewportSize = { width: 1280, height: 720 };

    expect(getFitArea(viewportSize, {})).toEqual({ left: 0, top: 0, width: 1280, height: 720 });
    expect(getFitArea(viewportSize, { top: toolbar, left: toolPalette, right: panel })).toEqual({
      left: 47,
      top: 50,
      width: 909,
      height: 670,
    });
    expect(getFitArea(viewportSize, { right: panel })).toEqual({ left: 0, top: 0, width: 956, height: 720 });
  });

  it('ignores what is hidden or outside the viewport', () => {
    const viewportSize = { width: 1280, height: 720 };
    // An element with display: none measures as an empty rect at the origin.
    const hidden = { left: 0, top: 0, width: 0, height: 0 };

    expect(getFitArea(viewportSize, { top: toolbar, left: toolPalette, right: hidden })).toEqual({
      left: 47,
      top: 50,
      width: 1233,
      height: 670,
    });
    expect(getFitArea(viewportSize, { top: hidden, left: hidden, right: hidden })).toEqual({
      left: 0,
      top: 0,
      width: 1280,
      height: 720,
    });
    expect(getFitArea(viewportSize, { right: { ...panel, left: 1300 } })).toEqual({
      left: 0,
      top: 0,
      width: 1280,
      height: 720,
    });
  });

  it('ignores the panel when it leaves too little room, and then everything', () => {
    const narrow = { width: 640, height: 720 };
    const obstructions = { top: toolbar, left: toolPalette };

    expect(
      getFitArea(narrow, { ...obstructions, right: { ...panel, left: 47 + MIN_FIT_AREA_WIDTH } }),
    ).toEqual({ left: 47, top: 50, width: MIN_FIT_AREA_WIDTH, height: 670 });
    expect(
      getFitArea(narrow, { ...obstructions, right: { ...panel, left: 47 + MIN_FIT_AREA_WIDTH - 1 } }),
    ).toEqual({ left: 47, top: 50, width: 593, height: 670 });

    const short = { width: 640, height: 50 + MIN_FIT_AREA_HEIGHT - 1 };
    expect(getFitArea(short, { ...obstructions, right: panel })).toEqual({
      left: 0,
      top: 0,
      width: 640,
      height: 50 + MIN_FIT_AREA_HEIGHT - 1,
    });
  });

  it('centers the fitted canvas in the area with a margin', () => {
    expect(fitCanvasToArea({ width: 1024, height: 1024 }, { left: 0, top: 0, width: 1280, height: 720 }, 1)).toEqual({
      zoom: 0.625,
      pan: { x: 320, y: 40 },
    });

    // A wide canvas beside a panel: the area's width limits the zoom.
    const fit = fitCanvasToArea({ width: 2000, height: 500 }, { left: 0, top: 0, width: 956, height: 720 }, 1);
    expect(fit.zoom).toBe(0.421875);
    expect(fit.pan.x).toBeCloseTo((956 - 2000 * 0.421875) / 2, 6);
    expect(fit.pan.x + 2000 * fit.zoom).toBeLessThan(956);
    expect(fit.pan.y).toBeCloseTo((720 - 500 * 0.421875) / 2, 6);
  });

  it('shows a canvas rect as large as it fits in the area, centered and without a margin', () => {
    const area = { left: 47, top: 50, width: 909, height: 670 };

    // 200x100: the area's width allows 4.545 and its height 6.7, so the width
    // limits the zoom, which floors to 4.53125.
    const wide = fitRectToArea({ x: 100, y: 300, width: 200, height: 100 }, area, 1);
    expect(wide.zoom).toBe(4.53125);
    expect(wide.pan.x + 100 * wide.zoom).toBeGreaterThanOrEqual(47);
    expect(wide.pan.x + 300 * wide.zoom).toBeLessThanOrEqual(956);
    expect(wide.pan.x + 200 * wide.zoom).toBeCloseTo(47 + 909 / 2, 6);
    expect(wide.pan.y + 350 * wide.zoom).toBeCloseTo(50 + 670 / 2, 6);

    // 100x200: now the height limits it, to 670 / 200 = 3.35, floored.
    const tall = fitRectToArea({ x: 0, y: 0, width: 100, height: 200 }, area, 1);
    expect(tall.zoom).toBe(3.34375);
    expect(tall.pan.y + 200 * tall.zoom).toBeLessThanOrEqual(720);

    // A rect larger than the area zooms out to fit it.
    expect(fitRectToArea({ x: 0, y: 0, width: 1818, height: 100 }, area, 1).zoom).toBe(0.5);
  });

  it('zooms no further than the maximum, and a zero-length side does not limit the zoom', () => {
    const area = { left: 0, top: 0, width: 1000, height: 600 };

    const tiny = fitRectToArea({ x: 10, y: 20, width: 2, height: 2 }, area, 1);
    expect(tiny.zoom).toBe(16);
    expect(tiny.pan).toEqual({ x: 500 - 11 * 16, y: 300 - 21 * 16 });

    expect(fitRectToArea({ x: 0, y: 0, width: 100, height: 0 }, area, 1).zoom).toBe(10);
    expect(fitRectToArea({ x: 0, y: 0, width: 0, height: 0 }, area, 1).zoom).toBe(16);
  });

  it('spans a rect between two corners in any order', () => {
    expect(rectFromCorners({ x: 300, y: 50 }, { x: 100, y: 250 })).toEqual({
      left: 100,
      top: 50,
      width: 200,
      height: 200,
    });
  });

  it('converts points between viewport and canvas spaces', () => {
    const pan = { x: 100, y: 200 };

    expect(toCanvasPointer({ x: 220, y: 320 }, 2, pan)).toEqual({
      x: 60,
      y: 60,
    });
    expect(toViewportPoint({ x: 60, y: 60 }, 2, pan)).toEqual({
      x: 220,
      y: 320,
    });
  });

  it('converts rects to viewport space and overlay styles', () => {
    const rect = toViewportRect(
      { x: 10, y: 20, width: 30, height: 40 },
      2,
      { x: 100, y: 200 },
    );

    expect(rect).toEqual({
      left: 120,
      top: 240,
      width: 60,
      height: 80,
    });
    expect(toOverlayStyle(rect)).toEqual({
      left: '120px',
      top: '240px',
      width: '60px',
      height: '80px',
    });
  });
});

describe('snapZoomStepToSeamFriendlyStep', () => {
  it('snaps to the nearest step when that moves the zoom the way asked', () => {
    expect(snapZoomStepToSeamFriendlyStep(0.625, 0.75, 1)).toBe(0.75);
    expect(snapZoomStepToSeamFriendlyStep(0.75, 0.9, 1)).toBe(0.90625);
    expect(snapZoomStepToSeamFriendlyStep(0.75, 0.625, 1)).toBe(0.625);
  });

  it('moves at least one step the way asked where rounding would not move it', () => {
    // 1/64 * 1.2 rounds back to 1/64 at DPR 1.
    expect(snapZoomStepToSeamFriendlyStep(1 / 64, 1.2 / 64, 1)).toBe(2 / 64);
    expect(snapZoomStepToSeamFriendlyStep(3 / 64, 2.5 / 64, 1)).toBe(2 / 64);
    // From the floor, which is off the grid.
    expect(snapZoomStepToSeamFriendlyStep(0.001, 0.0012, 1)).toBe(1 / 64);
    expect(snapZoomStepToSeamFriendlyStep(1 / 64, 1 / 76.8, 1)).toBe(0.001);
    // The grid is finer at DPR 2.
    expect(snapZoomStepToSeamFriendlyStep(1 / 128, 1.2 / 128, 2)).toBe(2 / 128);
  });

  it('stays inside the zoom limits', () => {
    expect(snapZoomStepToSeamFriendlyStep(16, 19.2, 1)).toBe(16);
    expect(snapZoomStepToSeamFriendlyStep(0.001, 0.0008, 1)).toBe(0.001);
  });

  it('snaps a request for the current zoom, or one with no direction, to the nearest step', () => {
    expect(snapZoomStepToSeamFriendlyStep(0.5, 0.5, 1)).toBe(0.5);
    expect(snapZoomStepToSeamFriendlyStep(0.3, 0.3, 1)).toBe(0.296875);
  });
});

describe('stepZoomFromHud', () => {
  it('steps 10 points either way from 50% up', () => {
    expect(stepZoomFromHud(1, 0.1, 'out')).toBeCloseTo(0.9, 10);
    expect(stepZoomFromHud(1, 0.1, 'in')).toBeCloseTo(1.1, 10);
    expect(stepZoomFromHud(0.6, 0.1, 'out')).toBeCloseTo(0.5, 10);
  });

  // A fixed 10 points would take 9.4% below zero, which clamps to 0.1%.
  it('steps by at most a wheel step at low zoom', () => {
    expect(stepZoomFromHud(0.09375, 0.1, 'out')).toBeCloseTo(0.09375 / 1.2, 10);
    expect(stepZoomFromHud(0.09375, 0.1, 'in')).toBeCloseTo(0.09375 * 1.2, 10);
  });
});
