import { describe, expect, it } from 'vitest';

import {
  createEllipseItem,
  createGeneratorItem,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../../../document/documentDefaults';
import type { CanvasItem } from '../../../document/documentTypes';

import { inspectSelection } from '../../../../test/inspectorAdapter';

function strokeStates(selectedItems: CanvasItem[]) {
  const section = inspectSelection(selectedItems).find((candidate) => candidate.key === 'stroke');
  return Object.fromEntries(
    (section?.fields ?? []).map((field) => [field.key, { mixed: field.mixed, value: field.value }])
  );
}

describe('Stroke of a mixed selection', () => {
  const stroke = { stroke: '#123456', strokeWidth: 4 };
  const shapes: [string, CanvasItem][] = [
    ['rectangle', createRectangleItem(stroke)],
    ['ellipse', createEllipseItem(stroke)],
    ['n-gon', createNgonItem(stroke)],
    ['polygon', createPolygonItem(stroke)],
    ['line', createLineItem(stroke)],
  ];

  it.each(shapes)('reads one colour and width for a text and a %s of the same stroke, in either order', (_kind, shape) => {
    const text = createTextItem(stroke);

    for (const selection of [[text, shape], [shape, text]]) {
      const states = strokeStates(selection);
      expect(states.stroke).toMatchObject({ mixed: false, value: '#123456' });
      expect(states.strokeWidth).toMatchObject({ mixed: false, value: 4 });
    }
  });

  it('shows the stroke width limits all of a text and a line take, and the generic tooltip, in either order', () => {
    const text = createTextItem(stroke);
    const line = createLineItem(stroke);

    for (const selection of [[text, line], [line, text]]) {
      const width = inspectSelection(selection)
        .find((section) => section.key === 'stroke')
        ?.fields.find((field) => field.key === 'strokeWidth');
      expect(width).toMatchObject({
        label: 'Width',
        max: 50,
        min: 1,
        textMin: 0.1,
        tooltip: 'Thickness of the outline, or of the line itself, in pixels.',
      });
    }
  });

  it('reads Mixed for a text and a rectangle of different strokes, in either order', () => {
    const text = createTextItem(stroke);
    const rectangle = createRectangleItem({ stroke: '#abcdef', strokeWidth: 2 });

    for (const selection of [[text, rectangle], [rectangle, text]]) {
      const states = strokeStates(selection);
      expect(states.stroke).toMatchObject({ mixed: true, value: null });
      expect(states.strokeWidth).toMatchObject({ mixed: true, value: null });
    }
  });
});

describe('Generator settings of a mixed selection', () => {
  const sectionKeys = (items: CanvasItem[]) => inspectSelection(items).map((section) => section.key);
  const generatorSection = (items: CanvasItem[]) =>
    inspectSelection(items).find((section) => section.key === 'generator');

  // Burst and Flat Grid both have rotation and offsetX, in different units and ranges,
  // and Shapes' rotation is a fraction of a turn: no field may write one number to both.
  it.each([
    ['burst', 'flatGrid'],
    ['burst', 'shapes'],
    ['zigzags', 'shapes'],
  ] as const)('shows no generator setting for a %s and a %s, in either order', (first, second) => {
    const one = createGeneratorItem(first, 1024, 1024);
    const other = createGeneratorItem(second, 1024, 1024);

    for (const selection of [[one, other], [other, one]]) {
      expect(generatorSection(selection)).toBeUndefined();
      expect(sectionKeys(selection)).toEqual(['blur']);
    }
  });

  it('shares every setting between two generators of one kind', () => {
    const one = createGeneratorItem('burst', 1024, 1024);
    const other = createGeneratorItem('burst', 1024, 1024);

    expect(generatorSection([one, other])?.fields.map((field) => field.key)).toEqual(
      generatorSection([one])?.fields.map((field) => field.key),
    );
    expect(generatorSection([one, other])?.label).toBe(generatorSection([one])?.label);
  });
});
