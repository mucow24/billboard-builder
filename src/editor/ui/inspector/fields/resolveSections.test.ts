import { describe, expect, it } from 'vitest';

import {
  createEllipseItem,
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
