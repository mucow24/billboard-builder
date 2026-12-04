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
import { getAllGenerators } from '../../../generators';
import type { Field, NumberField } from './fieldTypes';
import { sectionsFor } from './index';
import { sharedField } from './sharedField';

const CANVAS = { height: 900, width: 1600 };

function everyKind(): CanvasItem[] {
  return [
    createTextItem(),
    createImageItem({
      height: 1, mimeType: 'image/png', originalHeight: 1, originalWidth: 1, src: 'data:image/png;base64,AAA', width: 1,
    }),
    createRectangleItem(),
    createEllipseItem(),
    createNgonItem(),
    createPolygonItem(),
    createLineItem(),
    ...getAllGenerators().map((generator) => createGeneratorItem(generator.type, CANVAS.width, CANVAS.height)),
  ];
}

const number = (settings: Partial<NumberField>): NumberField => ({
  get: () => 0,
  key: 'width',
  label: 'Width',
  set: () => ({}),
  widget: 'number',
  ...settings,
});

describe('sharedField', () => {
  it('returns the one field of a single item as it is', () => {
    const field = number({ max: 5, min: 1 });
    expect(sharedField([field])).toBe(field);
  });

  it('takes the intersection of the limits and the finest step, in either order', () => {
    const outline = number({ digits: 1, max: 50, min: 0, slider: true, step: 1, textMax: Infinity });
    const line = number({ digits: 2, max: 40, min: 1, slider: true, step: 0.5, textMin: 0.1 });

    for (const fields of [[outline, line], [line, outline]]) {
      expect(sharedField(fields)).toMatchObject({
        digits: 2, max: 40, min: 1, slider: true, step: 0.5, textMax: 40, textMin: 0.1,
      });
    }
  });

  it('shows the shared label and tooltip, and the generic where they differ, in either order', () => {
    const generic = { tooltip: 'Thickness of either.' };
    const outline = number({ generic, tooltip: 'Thickness of the outline.' });
    const line = number({ generic, tooltip: 'Thickness of the line.' });

    for (const fields of [[outline, line], [line, outline]]) {
      expect(sharedField(fields)).toMatchObject({ label: 'Width', tooltip: 'Thickness of either.' });
    }
  });

  it('has a generic for every label and tooltip two kinds of item describe differently', () => {
    const byId = new Map<string, Field[]>();
    for (const item of everyKind()) {
      for (const section of sectionsFor(item, CANVAS)) {
        for (const field of section.fields) {
          // As resolveSections.ts matches them: a scoped field only within its scope.
          const id = `${section.key}:${field.key}:${field.widget}:${field.scope ?? ''}`;
          byId.set(id, [...(byId.get(id) ?? []), field]);
        }
      }
    }
    const missing = [...byId].flatMap(([id, fields]) =>
      (['label', 'tooltip'] as const)
        .filter((name) => new Set(fields.map((field) => field[name])).size > 1)
        .filter((name) => fields.some((field) => field.generic?.[name] === undefined))
        .map((name) => `${id} ${name}`),
    );
    expect(missing).toEqual([]);
  });
});
