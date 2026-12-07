import { describe, expect, it } from 'vitest';

import {
  createEllipseItem,
  createGeneratorItem,
  createImageItem,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../../../document/documentDefaults';
import type { CanvasItem } from '../../../document/documentTypes';
import { fadesAsOne } from './itemFade';

const SHADOW = { color: '#000000', blur: 0, offsetX: 4, offsetY: 4, opacity: 1 };
const STROKE = { stroke: '#0000ff', strokeWidth: 8 };
const image = createImageItem({ src: 'data:image/png;base64,AAA', mimeType: 'image/png', originalWidth: 16, originalHeight: 9 });
const generator = createGeneratorItem('bands', 1024, 1024);

const half = <T extends CanvasItem>(item: T, changes: Partial<T> = {}): T => ({ ...item, opacity: 0.5, ...changes });

describe('fadesAsOne', () => {
  it.each<[string, CanvasItem]>([
    ['a rectangle with fill and stroke', createRectangleItem(STROKE)],
    ['a text with an outline', createTextItem(STROKE)],
    ['an image with a shadow', { ...image, shadow: SHADOW }],
  ])('is false for %s at full opacity', (_name, item) => {
    expect(fadesAsOne(item)).toBe(false);
  });

  it.each<[string, CanvasItem]>([
    ['a rectangle', createRectangleItem()],
    ['an ellipse', createEllipseItem()],
    ['an n-gon', createNgonItem()],
    ['a polygon', createPolygonItem()],
    ['a plain text', createTextItem({ text: 'Plain' })],
    ['an image', image],
    ['a generator', generator],
  ])('is false for %s of one layer: plain alpha fades it the same', (_name, item) => {
    expect(fadesAsOne(half(item))).toBe(false);
  });

  it.each<[string, CanvasItem]>([
    ['a rectangle with a stroke', createRectangleItem(STROKE)],
    ['an ellipse with a stroke', createEllipseItem(STROKE)],
    ['an n-gon with a stroke', createNgonItem(STROKE)],
    ['a polygon with a stroke', createPolygonItem(STROKE)],
    ['a line, whose stroke overlaps itself at its joins', createLineItem(STROKE)],
    ['a rectangle with a shadow', createRectangleItem({ shadow: SHADOW })],
    ['an image with a shadow', { ...image, shadow: SHADOW }],
    ['a generator with a shadow', { ...generator, shadow: SHADOW }],
    ['a text with an outline', createTextItem(STROKE)],
    ['a text with a shadow', createTextItem({ shadow: SHADOW })],
    ['an underlined text', createTextItem({ underline: true })],
    ['a text with tags', createTextItem({ text: 'Some <b>bold</b>' })],
  ])('is true for %s', (_name, item) => {
    expect(fadesAsOne(half(item))).toBe(true);
  });

  it('is false at Opacity 0, where plain alpha lets Pixi skip the item', () => {
    expect(fadesAsOne({ ...createRectangleItem({ ...STROKE, shadow: SHADOW }), opacity: 0 })).toBe(false);
  });

  it('is false for a shadow or a stroke that shows nothing', () => {
    expect(fadesAsOne(half(createRectangleItem({ stroke: 'transparent', strokeWidth: 8 })))).toBe(false);
    expect(fadesAsOne(half(createRectangleItem({ shadow: { ...SHADOW, opacity: 0 } })))).toBe(false);
  });
});
