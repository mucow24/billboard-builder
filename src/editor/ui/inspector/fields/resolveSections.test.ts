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

import { inspectSelection } from '../../../../test/inspectorAdapter';
import type { FontOption } from '../../fontMenuModel';
import { resolveSections } from './resolveSections';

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
      expect(sectionKeys(selection)).toEqual(['opacity', 'blur']);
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

describe('Opacity of any selection', () => {
  const kinds: [string, CanvasItem][] = [
    ['text', createTextItem({ opacity: 0.5 })],
    ['rectangle', createRectangleItem({ opacity: 0.5 })],
    ['ellipse', createEllipseItem({ opacity: 0.5 })],
    ['n-gon', createNgonItem({ opacity: 0.5 })],
    ['polygon', createPolygonItem({ opacity: 0.5 })],
    ['line', createLineItem({ opacity: 0.5 })],
    ['generator', { ...createGeneratorItem('bands', 1024, 1024), opacity: 0.5 }],
    [
      'image',
      {
        ...createImageItem({ src: 'data:image/png;base64,AAA', mimeType: 'image/png', originalWidth: 16, originalHeight: 9 }),
        opacity: 0.5,
      },
    ],
  ];
  const opacityOf = (items: CanvasItem[]) => {
    const sections = inspectSelection(items);
    const keys = sections.map((section) => section.key);
    const opacityAt = keys.indexOf('opacity');
    return {
      // The whole-item sections: Opacity, then Blur, then Shadow where the kind has them.
      after: keys.slice(opacityAt + 1),
      field: sections[opacityAt]?.fields[0],
      label: sections[opacityAt]?.label,
    };
  };

  it.each(kinds)('is the Opacity section of a %s alone, just above Blur', (_kind, item) => {
    const { after, field, label } = opacityOf([item]);
    expect(label).toBe('Opacity');
    expect(after[0]).toBe('blur');
    expect(after.slice(1).every((key) => key === 'shadow')).toBe(true);
    expect(field).toMatchObject({ key: 'opacity', label: 'Opacity', value: 0.5, mixed: false, min: 0, max: 1, step: 0.01, digits: 2 });
  });

  it('is shared by every kind at once, reads Mixed, and sets each item', () => {
    const items = kinds.map(([, item], index) => ({ ...item, opacity: index === 0 ? 1 : 0.5 }) as CanvasItem);
    for (const order of [items, [...items].reverse()]) {
      const { after, field } = opacityOf(order);
      expect(after[0]).toBe('blur');
      expect(field?.mixed).toBe(true);
      for (const item of order) expect(field?.commit(item, 0.3)).toEqual({ opacity: 0.3 });
    }
  });
});

describe('The fonts of a font menu', () => {
  // The picker works its rows out again when it is given another list, so the
  // list must be the inspector's own from render to render, not a copy.
  it('are the very list the inspector was given, and no other field has any', () => {
    const fontOptions: FontOption[] = [{ family: 'Barlow', kind: 'bundled', sourceName: 'Barlow-Regular.ttf' }];
    const fields = resolveSections([createTextItem()], { fontOptions }).flatMap((section) => section.fields);

    const fontField = fields.find((field) => field.field.widget === 'fontFamily');
    expect(fontField?.fonts).toBe(fontOptions);
    expect(fields.filter((field) => field.fonts.length > 0)).toEqual([fontField]);
  });
});

describe('A commit', () => {
  it('writes through the field of its own widget, and nothing through another', () => {
    const text = createTextItem({ fontSize: 40 });
    const fields = resolveSections([text], { fontOptions: [] }).flatMap((section) => section.fields);
    const fontSize = fields.find((field) => field.field.key === 'fontSize');

    expect(fontSize?.commit(text, { widget: 'number', value: 64 })).toMatchObject({ fontSize: 64 });
    expect(fontSize?.commit(text, { widget: 'text', value: '64' })).toEqual({});
  });
});
