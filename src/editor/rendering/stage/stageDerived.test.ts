import { describe, expect, it } from 'vitest';

import {
  createLineItem,
  createPolygonItem,
  createRectangleItem,
} from '../../document/documentDefaults';

import { getViewportHandleRect, hasTransformBox } from './overlays/overlayGeometry';
import { buildStageDerivedState } from './stageDerived';

describe('stageDerived', () => {
  const canvasBounds = { x: 0, y: 0, width: 1024, height: 1024 };

  it('derives viewport overlays for single selection and marquee sessions', () => {
    const rectangle = createRectangleItem({
      x: 20,
      y: 30,
      width: 80,
      height: 40,
    });

    const derived = buildStageDerivedState({
      canvasBounds,
      renderedGroupBounds: null,
      renderedSelectedItems: [rectangle],
      renderedSelectionFrame: null,
      selectedRenderedItem: rectangle,
      session: {
        kind: 'marquee',
        pointerStart: { x: 10, y: 15 },
        currentPointer: { x: 70, y: 65 },
      },
      zoom: 1,
      viewport: {
        toViewportPoint: (point) => point,
        toViewportRect: (rect) => ({
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
        }),
      },
    });

    expect(derived.selectedItemViewportRect).toEqual({
      left: rectangle.x,
      top: rectangle.y,
      width: rectangle.width,
      height: rectangle.height,
    });
    expect(derived.marqueeViewportRect).toEqual({
      left: 10,
      top: 15,
      width: 60,
      height: 50,
    });
    expect(derived.selectedShapeHandleRects).not.toBeNull();
    expect(derived.showGroupInteractionHooks).toBe(false);
  });

  it('derives group overlay geometry and line handle rects for grouped sessions', () => {
    const first = createRectangleItem({ id: 'first', x: 20, y: 30, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 140, y: 60, width: 60, height: 50 });
    const line = createLineItem({ id: 'line', vertices: [{ x: 10, y: 20 }, { x: 100, y: 50 }] });

    const grouped = buildStageDerivedState({
      activeTool: 'select',
      canvasBounds,
      renderedGroupBounds: { x: 20, y: 30, width: 180, height: 80 },
      renderedSelectedItems: [first, second],
      renderedSelectionFrame: { bounds: { x: 20, y: 30, width: 180, height: 80 }, rotation: 0 },
      selectedRenderedItem: first,
      session: {
        kind: 'group-drag',
        previewItems: [first, second],
        frameRotation: 15,
        bounds: { x: 20, y: 30, width: 180, height: 80 },
        pointerStart: { x: 110, y: 70 },
        currentPointer: { x: 150, y: 110 },
      },
      zoom: 1,
      viewport: {
        toViewportPoint: (point) => point,
        toViewportRect: (rect) => ({
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
        }),
      },
    });

    expect(grouped.groupOverlayFrame).not.toBeNull();
    expect(grouped.groupOverlayViewportRect).not.toBeNull();
    expect(grouped.groupHandleViewportPoints).not.toBeNull();
    expect(grouped.groupRotaterViewportPoint).not.toBeNull();
    expect(grouped.showGroupInteractionHooks).toBe(true);

    const lineDerived = buildStageDerivedState({
      canvasBounds,
      renderedGroupBounds: null,
      renderedSelectedItems: [line],
      renderedSelectionFrame: null,
      selectedRenderedItem: line,
      session: null,
      zoom: 1,
      viewport: {
        toViewportPoint: (point) => point,
        toViewportRect: (rect) => ({
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
        }),
      },
    });

    // A straight line: endpoint handles on its first and last vertex, no box.
    expect(lineDerived.selectedLineHandleRects).toEqual({
      start: getViewportHandleRect({ x: 10, y: 20 }),
      end: getViewportHandleRect({ x: 100, y: 50 }),
    });
    expect(lineDerived.selectedShapeHandleRects).toBeNull();

    // A bent line keeps the end handles (first and last vertex, whatever lies
    // between) and gains the transform box.
    const bent = createLineItem({
      id: 'bent',
      vertices: [{ x: 10, y: 20 }, { x: 60, y: 90 }, { x: 100, y: 50 }],
    });
    const bentDerived = buildStageDerivedState({
      canvasBounds,
      renderedGroupBounds: null,
      renderedSelectedItems: [bent],
      renderedSelectionFrame: null,
      selectedRenderedItem: bent,
      session: null,
      zoom: 1,
      viewport: {
        toViewportPoint: (point) => point,
        toViewportRect: (rect) => ({
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
        }),
      },
    });
    expect(bentDerived.selectedLineHandleRects).toEqual({
      start: getViewportHandleRect({ x: 10, y: 20 }),
      end: getViewportHandleRect({ x: 100, y: 50 }),
    });
    expect(bentDerived.selectedShapeHandleRects).not.toBeNull();
  });

  it('gives no line handle rects to a closed polygon', () => {
    const polygon = createPolygonItem();
    const derived = buildStageDerivedState({
      canvasBounds,
      renderedGroupBounds: null,
      renderedSelectedItems: [polygon],
      renderedSelectionFrame: null,
      selectedRenderedItem: polygon,
      session: null,
      zoom: 1,
      viewport: {
        toViewportPoint: (point) => point,
        toViewportRect: (rect) => ({
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
        }),
      },
    });
    expect(derived.selectedLineHandleRects).toBeNull();
  });

  it('gives the transform box to everything but a straight line', () => {
    const twoPoints = [{ x: 0, y: 0 }, { x: 100, y: 40 }];
    const threePoints = [...twoPoints, { x: 200, y: 0 }];
    expect(hasTransformBox(createLineItem({ vertices: twoPoints }))).toBe(false);
    expect(hasTransformBox(createLineItem({ vertices: threePoints }))).toBe(true);
    expect(hasTransformBox(createPolygonItem({ vertices: threePoints }))).toBe(true);
    expect(hasTransformBox(createRectangleItem())).toBe(true);
  });

  it('gives a selected polygon an outset resize box in addition to its vertex handles', () => {
    // AABB (100,100,200,200); its vertices sit on the corners.
    const polygon = createPolygonItem({
      vertices: [
        { x: 100, y: 100 },
        { x: 300, y: 100 },
        { x: 300, y: 300 },
        { x: 100, y: 300 },
      ],
    });

    const derived = buildStageDerivedState({
      canvasBounds,
      renderedGroupBounds: null,
      renderedSelectedItems: [polygon],
      renderedSelectionFrame: null,
      selectedRenderedItem: polygon,
      session: null,
      zoom: 1,
      viewport: {
        toViewportPoint: (point) => point,
        toViewportRect: (rect) => ({
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
        }),
      },
    });

    expect(derived.selectedShapeHandleRects).not.toBeNull();
    // The box is pushed 16px outward from the AABB so the corner handles clear
    // the vertex handles: top-left corner (100,100) → handle centered at (84,84).
    expect(derived.selectedShapeHandleRects?.['top-left']).toEqual({
      left: 84 - 8,
      top: 84 - 8,
      width: 16,
      height: 16,
    });
    expect(derived.selectedShapeHandleRects?.['bottom-right']).toEqual({
      left: 316 - 8,
      top: 316 - 8,
      width: 16,
      height: 16,
    });
  });

  it('derives marquee preview geometry from the full drag rect outside the canvas bounds', () => {
    const derived = buildStageDerivedState({
      canvasBounds,
      renderedGroupBounds: null,
      renderedSelectedItems: [],
      renderedSelectionFrame: null,
      selectedRenderedItem: null,
      session: {
        kind: 'marquee',
        pointerStart: { x: -160, y: 120 },
        currentPointer: { x: 120, y: 260 },
      },
      zoom: 1,
      viewport: {
        toViewportPoint: (point) => point,
        toViewportRect: (rect) => ({
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
        }),
      },
    });

    expect(derived.marqueeViewportRect).toEqual({
      left: -160,
      top: 120,
      width: 280,
      height: 140,
    });
  });

  it('hides group interaction hooks when activeTool is not select', () => {
    const first = createRectangleItem({ id: 'first', x: 20, y: 30, width: 80, height: 40 });
    const second = createRectangleItem({ id: 'second', x: 140, y: 60, width: 60, height: 50 });

    const derived = buildStageDerivedState({
      activeTool: 'pan',
      canvasBounds,
      renderedGroupBounds: { x: 20, y: 30, width: 180, height: 80 },
      renderedSelectedItems: [first, second],
      renderedSelectionFrame: { bounds: { x: 20, y: 30, width: 180, height: 80 }, rotation: 0 },
      selectedRenderedItem: first,
      session: null,
      zoom: 1,
      viewport: {
        toViewportPoint: (point) => point,
        toViewportRect: (rect) => ({
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
        }),
      },
    });

    expect(derived.showGroupInteractionHooks).toBe(false);
  });

  it('offers no transform handles for a locked selection', () => {
    const viewport = {
      toViewportPoint: (point: { x: number; y: number }) => point,
      toViewportRect: (rect: { x: number; y: number; width: number; height: number }) => ({
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
      }),
    };
    const lockedRectangle = createRectangleItem({ id: 'locked', x: 20, y: 30, width: 80, height: 40, locked: true });
    const lockedLine = createLineItem({ id: 'locked-line', x: 20, y: 30, locked: true });
    const second = createRectangleItem({ id: 'second', x: 140, y: 60, width: 60, height: 50 });
    const groupFrame = { bounds: { x: 20, y: 30, width: 180, height: 80 }, rotation: 0 };

    const single = buildStageDerivedState({
      activeTool: 'select',
      canvasBounds,
      renderedGroupBounds: null,
      renderedSelectedItems: [lockedRectangle],
      renderedSelectionFrame: null,
      selectedRenderedItem: lockedRectangle,
      hideTransformHandles: true,
      session: null,
      zoom: 1,
      viewport,
    });
    const line = buildStageDerivedState({
      activeTool: 'select',
      canvasBounds,
      renderedGroupBounds: null,
      renderedSelectedItems: [lockedLine],
      renderedSelectionFrame: null,
      selectedRenderedItem: lockedLine,
      hideTransformHandles: true,
      session: null,
      zoom: 1,
      viewport,
    });
    const multi = buildStageDerivedState({
      activeTool: 'select',
      canvasBounds,
      renderedGroupBounds: groupFrame.bounds,
      renderedSelectedItems: [lockedRectangle, second],
      renderedSelectionFrame: groupFrame,
      selectedRenderedItem: lockedRectangle,
      hideTransformHandles: true,
      session: null,
      zoom: 1,
      viewport,
    });

    // The selection itself is still shown.
    expect(single.selectedItemViewportRect).not.toBeNull();
    expect(single.selectedShapeHandleRects).toBeNull();
    expect(line.selectedLineHandleRects).toBeNull();
    expect(multi.groupOverlayViewportRect).not.toBeNull();
    expect(multi.groupHandleViewportPoints).toBeNull();
    expect(multi.groupRotaterViewportPoint).toBeNull();
  });

  it('keeps viewport hook handle sizes and rotater offset stable across zoom', () => {
    const rectangle = createRectangleItem({
      x: 20,
      y: 30,
      width: 80,
      height: 40,
      rotation: 0,
    });

    const derived = buildStageDerivedState({
      canvasBounds,
      renderedGroupBounds: null,
      renderedSelectedItems: [rectangle],
      renderedSelectionFrame: null,
      selectedRenderedItem: rectangle,
      session: null,
      zoom: 2,
      viewport: {
        toViewportPoint: (point) => ({ x: point.x * 2, y: point.y * 2 }),
        toViewportRect: (rect) => ({
          left: rect.x * 2,
          top: rect.y * 2,
          width: rect.width * 2,
          height: rect.height * 2,
        }),
      },
    });

    expect(derived.selectedShapeHandleRects?.['middle-right']).toEqual({
      left: 192,
      top: 92,
      width: 16,
      height: 16,
    });
    expect(derived.selectedShapeHandleRects?.rotater).toEqual({
      left: 112,
      top: 2,
      width: 16,
      height: 16,
    });
  });
});
