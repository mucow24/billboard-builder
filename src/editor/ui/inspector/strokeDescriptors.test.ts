import { describe, expect, it } from 'vitest';

import {
  createEllipseItem,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../../document/documentDefaults';
import type { CanvasItem } from '../../document/documentTypes';

import { buildInspectorEnvironment, buildSelectionInspectorSections } from './selectionInspectorModel';

function strokeStates(selectedItems: CanvasItem[]) {
  const section = buildSelectionInspectorSections(selectedItems, buildInspectorEnvironment([], []))
    .find((candidate) => candidate.key === 'stroke');
  return Object.fromEntries(
    (section?.fields ?? []).map((field) => [field.descriptor.propertyKey, field.state])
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
      expect(states.stroke).toMatchObject({ isMixed: false, value: '#123456' });
      expect(states.strokeWidth).toMatchObject({ isMixed: false, value: 4 });
    }
  });

  it('reads Mixed for a text and a rectangle of different strokes, in either order', () => {
    const text = createTextItem(stroke);
    const rectangle = createRectangleItem({ stroke: '#abcdef', strokeWidth: 2 });

    for (const selection of [[text, rectangle], [rectangle, text]]) {
      const states = strokeStates(selection);
      expect(states.stroke).toMatchObject({ isMixed: true, value: null });
      expect(states.strokeWidth).toMatchObject({ isMixed: true, value: null });
    }
  });
});
