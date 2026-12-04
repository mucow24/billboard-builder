import { describe, expect, it } from 'vitest';

import { createTextItem } from '../../../document/documentDefaults';
import type { TextCanvasItem } from '../../../document/documentTypes';
import { registerTestFont } from '../../../../test/registerTestFont';
import { textRasterKey } from './textRasterKey';

const item = createTextItem({ text: 'Hello', fontFamily: 'Keyed Sans' });
const keyWith = (overrides: Partial<TextCanvasItem>) => textRasterKey({ ...item, ...overrides });

/**
 * Every field of a text item, in the key or left out of it. A field added to
 * `TextCanvasItem` fails the type-check here until it is classified, and the
 * tests below then fail until they change it.
 */
const FIELDS = {
  id: 'left out',
  kind: 'left out',
  name: 'left out',
  x: 'left out',
  y: 'left out',
  width: 'in the key',
  height: 'in the key',
  rotation: 'left out',
  scaleX: 'in the key',
  scaleY: 'in the key',
  locked: 'left out',
  lockAspectRatio: 'left out',
  hidden: 'left out',
  opacity: 'left out',
  shadow: 'in the key',
  blurRadius: 'left out',
  fill: 'in the key',
  secondaryFill: 'in the key',
  gradientEnabled: 'in the key',
  gradientAngle: 'in the key',
  text: 'in the key',
  fontFamily: 'in the key',
  fontSize: 'in the key',
  fontStyle: 'in the key',
  fontWeight: 'in the key',
  underline: 'in the key',
  strikethrough: 'in the key',
  align: 'in the key',
  verticalAlign: 'in the key',
  lineHeight: 'in the key',
  letterSpacing: 'in the key',
  padding: 'in the key',
  stroke: 'in the key',
  strokeWidth: 'in the key',
} as const satisfies Record<keyof TextCanvasItem, 'in the key' | 'left out'>;

/** The fields of `FIELDS` classified as `kind`, but `kind` itself, which a text item cannot change. */
const fieldsThatAre = (kind: 'in the key' | 'left out') =>
  Object.entries(FIELDS).flatMap(([field, classed]) => (classed === kind && field !== 'kind' ? [field] : [])).sort();
const fieldsOf = (overrides: Partial<TextCanvasItem>[]) => [...new Set(overrides.flatMap((o) => Object.keys(o)))].sort();

describe('textRasterKey', () => {
  it('stays the same for whatever moves, turns, fades, blurs, hides or names the item', () => {
    const key = textRasterKey(item);
    const changes = [
      { id: 'other' },
      { name: 'Renamed' },
      { x: 50, y: -20 },
      { rotation: 30 },
      { zIndex: 9 },
      { locked: true },
      { lockAspectRatio: true },
      { hidden: true },
      { opacity: 0.4 },
      { blurRadius: 6 },
    ] as Partial<TextCanvasItem>[];
    expect(fieldsOf(changes).filter((field) => field in FIELDS)).toEqual(fieldsThatAre('left out'));
    for (const overrides of changes) {
      expect(keyWith(overrides)).toBe(key);
    }
  });

  it('changes for whatever lays out, paints, outlines or shadows the text', () => {
    const key = textRasterKey(item);
    const changes = [
      { text: 'Hullo' },
      { fontFamily: 'Other' },
      { fontSize: 43 },
      { fontStyle: 'italic' },
      { fontWeight: 'bold' },
      { underline: true },
      { strikethrough: true },
      { align: 'center' },
      { verticalAlign: 'middle' },
      { lineHeight: 1.3 },
      { letterSpacing: 1 },
      { padding: { ...item.padding, left: item.padding.left + 1 } },
      { width: item.width + 1 },
      { height: item.height + 1 },
      { scaleX: 2 },
      { scaleY: 2 },
      { fill: '#000001' },
      { secondaryFill: '#000001' },
      { gradientEnabled: true },
      { gradientAngle: 45 },
      { stroke: '#000001' },
      { strokeWidth: 3 },
      { shadow: { ...item.shadow, color: '#000001' } },
      { shadow: { ...item.shadow, opacity: 0.25 } },
      { shadow: { ...item.shadow, blur: 7 } },
      { shadow: { ...item.shadow, offsetX: 7 } },
      { shadow: { ...item.shadow, offsetY: 7 } },
    ] as Partial<TextCanvasItem>[];
    expect(fieldsOf(changes)).toEqual(fieldsThatAre('in the key'));
    for (const overrides of changes) {
      expect(keyWith(overrides), JSON.stringify(overrides)).not.toBe(key);
    }
  });

  it("changes when a file of the item's typeface is registered, and not for another family", () => {
    const key = textRasterKey(item);
    registerTestFont('Unrelated');
    expect(textRasterKey(item)).toBe(key);
    registerTestFont('Keyed Sans');
    expect(textRasterKey(item)).not.toBe(key);
  });
});
