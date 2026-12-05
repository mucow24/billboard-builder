// @vitest-environment node
import * as opentype from 'opentype.js';
import { describe, expect, it } from 'vitest';

import { loadBundledFontBytes } from '../../test/bundledFonts';
import { sfntToWoff } from '../../test/woffFixture';
import { isWoff, woffToSfnt } from './woff';

/** Each table of an sfnt by tag, as bytes. */
function tablesOf(sfnt: ArrayBuffer): Map<number, number[]> {
  const view = new DataView(sfnt);
  const tables = new Map<number, number[]>();
  for (let index = 0; index < view.getUint16(4); index += 1) {
    const entry = 12 + index * 16;
    tables.set(view.getUint32(entry), [...new Uint8Array(sfnt, view.getUint32(entry + 8), view.getUint32(entry + 12))]);
  }
  return tables;
}

describe('woffToSfnt', () => {
  it.each(['Barlow-Regular.ttf', 'Albertus MT Std Regular.otf'])('gives back every table of %s', async (file) => {
    const sfnt = loadBundledFontBytes(file);
    const woff = sfntToWoff(sfnt);
    expect(isWoff(woff)).toBe(true);
    expect(isWoff(sfnt)).toBe(false);

    const unwrapped = await woffToSfnt(woff);
    expect(new DataView(unwrapped).getUint32(0)).toBe(new DataView(sfnt).getUint32(0));
    expect(tablesOf(unwrapped)).toEqual(tablesOf(sfnt));
    expect(opentype.parse(unwrapped).numGlyphs).toBe(opentype.parse(sfnt).numGlyphs);
  });

  it('rejects a file that is not WOFF, and a damaged one', async () => {
    await expect(woffToSfnt(loadBundledFontBytes('Barlow-Regular.ttf'))).rejects.toThrow('Not a WOFF file');
    const damaged = sfntToWoff(loadBundledFontBytes('Barlow-Regular.ttf')).slice(0, 200);
    await expect(woffToSfnt(damaged)).rejects.toThrow();
  });

  /** A WOFF header of `numTables` tables in a file of `length` bytes, flavor TrueType. */
  function woffHeader(numTables: number, length: number): DataView {
    const view = new DataView(new ArrayBuffer(length));
    view.setUint32(0, 0x774f4646);
    view.setUint32(4, 0x00010000);
    view.setUint16(12, numTables);
    return view;
  }

  it('unwraps a WOFF of no tables to an sfnt of no tables, its search fields 0', async () => {
    const sfnt = new DataView(await woffToSfnt(woffHeader(0, 44).buffer as ArrayBuffer));
    expect(sfnt.byteLength).toBe(12);
    expect([sfnt.getUint32(0), sfnt.getUint16(4), sfnt.getUint16(6), sfnt.getUint16(8), sfnt.getUint16(10)]).toEqual([
      0x00010000, 0, 0, 0, 0,
    ]);
  });

  it('rejects a table stored longer than its length, which inflates to nothing', async () => {
    // One table at byte 64: 8 bytes stored for a table of 4.
    const woff = woffHeader(1, 72);
    woff.setUint32(44 + 4, 64);
    woff.setUint32(44 + 8, 8);
    woff.setUint32(44 + 12, 4);
    await expect(woffToSfnt(woff.buffer as ArrayBuffer)).rejects.toThrow('does not inflate to its length');
  });
});
