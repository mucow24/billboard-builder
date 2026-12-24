import { describe, expect, it } from 'vitest';

import {
  CANVAS_PRESETS,
  DEFAULT_FONT_FAMILY,
  createDefaultProjectDocument,
  createEllipseItem,
  createGeneratorItem,
  createImageItem,
  createLineItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from './documentDefaults';
import { cloneCanvasNode, createGroupNode, DUPLICATE_ITEM_OFFSET } from './sceneGraph';

describe('document defaults', () => {
  it('creates an empty default project document', () => {
    const document = createDefaultProjectDocument();

    expect(document).toMatchObject({
      version: 2,
      name: 'Untitled canvas',
      background: '#ffffff00',
      nodes: [],
      fonts: [],
    });
    expect(document.canvas).toEqual({
      width: 2048,
      height: 2048,
      presetId: 'square-lg',
    });
  });

  it('builds the expected default text and shape items', () => {
    const textItem = createTextItem({ x: 12, y: 34 });
    const rectangleItem = createRectangleItem();
    const ellipseItem = createEllipseItem();
    const lineItem = createLineItem();

    expect(textItem.kind).toBe('text');
    expect(textItem.x).toBe(12);
    expect(textItem.y).toBe(34);
    expect(textItem.letterSpacing).toBe(0);
    expect(textItem.verticalAlign).toBe('top');
    expect(textItem.fontWeight).toBe('normal');
    expect(textItem.fill).toBe('#ffffff');
    expect(textItem.secondaryFill).toBe('#0840e9');
    expect(textItem.gradientEnabled).toBe(false);
    expect(textItem.padding).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(rectangleItem.cornerRadius).toBe(0);
    expect(rectangleItem.secondaryFill).toBe('#0840e9');
    expect(rectangleItem.gradientEnabled).toBe(false);
    expect(ellipseItem.kind).toBe('ellipse');
    expect(ellipseItem.secondaryFill).toBe('#0840e9');
    expect(ellipseItem.gradientEnabled).toBe(false);
    expect(lineItem.strokeWidth).toBeGreaterThan(0);
    // A line is an open polygon that starts with two vertices.
    expect(lineItem).toMatchObject({ kind: 'polygon', name: 'Line', closed: false, strokeWidth: 6, curveRadius: 0 });
    expect(lineItem.vertices).toHaveLength(2);
    expect(lineItem.vertices[1].x).toBeGreaterThan(lineItem.vertices[0].x);
    expect(lineItem).toMatchObject({ x: lineItem.vertices[0].x, y: lineItem.vertices[0].y, width: 240, height: 24 });
  });

  it('starts a polygon placed by its position as a closed square ring', () => {
    const polygon = createPolygonItem({ x: 50, y: 60 });

    expect(polygon).toMatchObject({ kind: 'polygon', x: 50, y: 60, closed: true });
    expect(polygon.vertices).toHaveLength(4);
  });

  // A system font such as Arial cannot be exported to SVG. That Barlow is a
  // bundled family is checked with the startup that loads it (editorStartup.test.ts).
  it('sets new text in Barlow Regular, a bundled font', () => {
    const textItem = createTextItem();

    expect(textItem.fontFamily).toBe(DEFAULT_FONT_FAMILY);
    expect(DEFAULT_FONT_FAMILY).toBe('Barlow');
    expect(textItem).toMatchObject({ fontWeight: 'normal', fontStyle: 'normal' });
  });

  it('defaults blurRadius to zero for all item types', () => {
    expect(createTextItem().blurRadius).toBe(0);
    expect(createRectangleItem().blurRadius).toBe(0);
    expect(createEllipseItem().blurRadius).toBe(0);
    expect(createLineItem().blurRadius).toBe(0);
    expect(
      createImageItem({
        src: 'data:image/png;base64,AAA',
        mimeType: 'image/png',
        originalWidth: 40,
        originalHeight: 20,
      }).blurRadius
    ).toBe(0);
  });

  it('derives image size from the source aspect ratio', () => {
    const imageItem = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 400,
      originalHeight: 200,
    });

    expect(imageItem.width).toBe(400);
    expect(imageItem.height).toBe(200);
    expect(imageItem.preserveAspectRatio).toBe(true);
    expect(imageItem.crop).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 200,
    });
    expect(imageItem.adjustments).toEqual({
      brightness: 100,
      contrast: 50,
      tintColor: '#ffffff',
      tintStrength: 0,
      saturation: 100,
    });
  });

  it('clones regular and line items with a new id and visible offset', () => {
    const rectangleItem = createRectangleItem({ x: 40, y: 60 });
    const clonedRectangle = cloneCanvasNode(rectangleItem) as typeof rectangleItem;
    const lineItem = createLineItem({
      x: 10,
      y: 20,
      vertices: [{ x: 10, y: 20 }, { x: 110, y: 120 }],
    });
    const clonedLine = cloneCanvasNode(lineItem) as typeof lineItem;

    expect(clonedRectangle.id).not.toBe(rectangleItem.id);
    expect(clonedRectangle.x).toBe(rectangleItem.x + DUPLICATE_ITEM_OFFSET);
    expect(clonedRectangle.y).toBe(rectangleItem.y + DUPLICATE_ITEM_OFFSET);

    expect(clonedLine.id).not.toBe(lineItem.id);
    expect(clonedLine.x).toBe(lineItem.x + DUPLICATE_ITEM_OFFSET);
    expect(clonedLine.y).toBe(lineItem.y + DUPLICATE_ITEM_OFFSET);
    expect(clonedLine.vertices).toEqual(
      lineItem.vertices.map((vertex) => ({
        x: vertex.x + DUPLICATE_ITEM_OFFSET,
        y: vertex.y + DUPLICATE_ITEM_OFFSET,
      })),
    );
  });

  it('creates a default group node shell', () => {
    expect(createGroupNode()).toMatchObject({
      kind: 'group',
      name: 'Group',
      opacity: 1,
      children: [],
    });
  });

  it('defines the expected preset sizes', () => {
    expect(CANVAS_PRESETS.map(({ width, height }) => [width, height])).toEqual([
      [2048, 2048],
      [2048, 1024],
      [1024, 2048],
      [1024, 1024],
    ]);
  });

  it('creates scanlines generators with the expected default params', () => {
    const scanlines = createGeneratorItem('scanlines', 1024, 1024);

    expect(scanlines.generatorParams).toEqual({
      generatorType: 'scanlines',
      scanlineColor: '#000000',
      scanlineSecondaryColor: '#30f2ff',
      scanlineGradient: false,
      scanlineGradientAngle: 0,
      scanlineGradientPerLine: false,
      opacity: 1,
      scanlineHeight: 5,
      scanlineSpacing: 5,
    });
  });
});
