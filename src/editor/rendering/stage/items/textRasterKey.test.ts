import { describe, expect, it } from 'vitest';

import { createTextItem } from '../../../document/documentDefaults';
import type { TextCanvasItem } from '../../../document/documentTypes';
import { registerTestFont } from '../../../../test/registerTestFont';
import { textRasterKey } from './textRasterKey';

const item = createTextItem({ text: 'Hello', fontFamily: 'Keyed Sans' });
const keyWith = (overrides: Partial<TextCanvasItem>) => textRasterKey({ ...item, ...overrides });

describe('textRasterKey', () => {
  it('stays the same for whatever moves, turns, fades, blurs, hides or names the item', () => {
    const key = textRasterKey(item);
    for (const overrides of [
      { id: 'other' },
      { name: 'Renamed' },
      { x: 50, y: -20 },
      { rotation: 30 },
      { zIndex: 9 },
      { locked: true },
      { hidden: true },
      { opacity: 0.4 },
      { blurRadius: 6 },
    ] as Partial<TextCanvasItem>[]) {
      expect(keyWith(overrides)).toBe(key);
    }
  });

  it('changes for whatever lays out, paints, outlines or shadows the text', () => {
    const key = textRasterKey(item);
    for (const overrides of [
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
    ] as Partial<TextCanvasItem>[]) {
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
