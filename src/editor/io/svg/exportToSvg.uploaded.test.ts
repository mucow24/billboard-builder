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
