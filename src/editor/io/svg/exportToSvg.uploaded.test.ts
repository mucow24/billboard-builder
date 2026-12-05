import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultProjectDocument, createTextItem } from '../../document/documentDefaults';
import type { UploadedFont } from '../../document/documentTypes';
import { addRegisteredFont } from '../../fonts/fontRegistry';
import type { PersistedUploadedFont } from '../../fonts/fontModel';
import { loadBundledFontBytes } from '../../../test/bundledFonts';
import { fakeMeasurer, fakeRasterizer } from '../../../test/svgExportFakes';
import { sfntToWoff } from '../../../test/woffFixture';

// Registering an uploaded file goes through the browser's FontFace, which jsdom
// lacks; the import registers the bytes with the registry as the loader does
// once the face has loaded.
vi.mock(import('../../fonts/browserFontLoader'), async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../fonts/browserFontLoader')>()),
  registerUploadedFontBytes: async (record: PersistedUploadedFont) => {
    const font: UploadedFont = {
      family: record.family,
      sourceName: record.sourceName,
      weight: record.weight,
      style: record.style,
      kind: 'uploaded',
    };
    addRegisteredFont(font, { bytes: record.bytes });
    return font;
  },
}));
vi.mock(import('../../fonts/googleFonts/googleFontsApi'), async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../fonts/googleFonts/googleFontsApi')>()),
  fetchGoogleFontFiles: async () => new Map([['regular', 'https://fonts.gstatic.com/s/righteous/v1/regular.ttf']]),
}));

import { _resetFontOutlines } from '../../text/fontOutlines';
import { downloadGoogleFontVariants } from '../../fonts/googleFonts/googleFontImport';
import { parseGoogleFontVariant } from '../../fonts/googleFonts/googleFontVariants';
import { exportToSvg } from './exportToSvg';

const deps = { measurer: fakeMeasurer, rasterizer: fakeRasterizer };
const paths = (svg: string) => [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);

function registerUploaded(family: string, sourceName: string, bytes: ArrayBuffer): void {
  addRegisteredFont({ family, sourceName, weight: '400', style: 'normal', kind: 'uploaded' }, { bytes });
}

/**
 * A copy of the TrueType file `ttf` whose glyph `glyph`, one past the hmtx
 * table's full metrics, has a left side bearing `by` font units larger.
 */
function withTrailingBearing(ttf: ArrayBuffer, glyph: number, by: number): ArrayBuffer {
  const copy = ttf.slice(0);
  const view = new DataView(copy);
  const tableAt = (tag: string) => {
    const code = [...tag].reduce((sum, ch) => sum * 256 + ch.charCodeAt(0), 0);
    for (let index = 0; index < view.getUint16(4); index += 1) {
      const record = 12 + index * 16;
      if (view.getUint32(record) === code) return view.getUint32(record + 8);
    }
    throw new Error(`No ${tag} table.`);
  };
  const metrics = view.getUint16(tableAt('hhea') + 34);
  if (glyph < metrics) throw new Error(`Glyph ${glyph} has a full metric.`);
  const at = tableAt('hmtx') + metrics * 4 + (glyph - metrics) * 2;
  view.setInt16(at, view.getInt16(at) + by);
  return copy;
}

async function exportText(family: string, text = 'office waffle') {
  const layer = createTextItem({ text, fontFamily: family, fontSize: 80 });
  return exportToSvg({ ...createDefaultProjectDocument(), nodes: [layer] }, deps);
}

beforeEach(() => {
  _resetFontOutlines();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// Condition I of decision 12: an export completes with the shaper for every
// kind of file a font can come in.
describe('SVG export of text in an uploaded font', () => {
  it('outlines an uploaded TrueType file', async () => {
    registerUploaded('Up TTF', 'Barlow-Regular.ttf', loadBundledFontBytes('Barlow-Regular.ttf'));
    const { svg, warnings } = await exportText('Up TTF');
    expect(warnings).toEqual([]);
    expect(paths(svg)).toHaveLength(1);
  });

  it('outlines an uploaded OpenType (CFF) file', async () => {
    registerUploaded('Up OTF', 'Albertus MT Std Regular.otf', loadBundledFontBytes('Albertus MT Std Regular.otf'));
    const { svg, warnings } = await exportText('Up OTF');
    expect(warnings).toEqual([]);
    expect(paths(svg)).toHaveLength(1);
  });

  it('outlines an uploaded WOFF file as its TrueType file', async () => {
    registerUploaded('Up TTF', 'Barlow-Regular.ttf', loadBundledFontBytes('Barlow-Regular.ttf'));
    registerUploaded('Up WOFF', 'Barlow-Regular.woff', sfntToWoff(loadBundledFontBytes('Barlow-Regular.ttf')));
    const ttf = await exportText('Up TTF');
    const woff = await exportText('Up WOFF');
    expect(woff.warnings).toEqual([]);
    expect(paths(woff.svg)).toEqual(paths(ttf.svg));
  });

  // B28: a glyph past the hmtx table's full metrics is placed by its own bearing
  // in a WOFF file too, read from the file the WOFF wraps. In no bundled font does
  // the bearing of such a glyph differ from its xMin, so a copy of Ryomen gets
  // one: its "4" (glyph 8, past its 7 full metrics) 100 units further right.
  it('places a glyph past the full metrics of a WOFF file as in its TrueType file', async () => {
    const original = loadBundledFontBytes('Ryomen.ttf');
    const moved = withTrailingBearing(original, 8, 100);
    registerUploaded('Up Ryomen', 'Ryomen.ttf', original);
    registerUploaded('Up Moved TTF', 'Ryomen-moved.ttf', moved);
    registerUploaded('Up Moved WOFF', 'Ryomen-moved.woff', sfntToWoff(moved));
    const plain = await exportText('Up Ryomen', '4');
    const ttf = await exportText('Up Moved TTF', '4');
    const woff = await exportText('Up Moved WOFF', '4');
    expect(woff.warnings).toEqual([]);
    expect(paths(ttf.svg)).not.toEqual(paths(plain.svg));
    expect(paths(woff.svg)).toEqual(paths(ttf.svg));
  });

  it('outlines a font imported from Google Fonts', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(loadBundledFontBytes('Righteous-Regular.ttf'))),
    );
    const { downloaded, failed } = await downloadGoogleFontVariants({
      apiKey: 'test-key',
      family: 'Righteous',
      variants: [parseGoogleFontVariant('regular')!],
    });
    expect(failed).toEqual([]);
    const { svg, warnings } = await exportText(downloaded[0].font.family);
    expect(warnings).toEqual([]);
    expect(paths(svg)).toHaveLength(1);
  });
});
