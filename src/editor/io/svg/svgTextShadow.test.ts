import { describe, expect, it } from 'vitest';

import type { TextCanvasItem } from '../../document/documentTypes';
import { exportTextSvg } from '../../../test/exportTextSvg';

/**
 * The drop shadow of a text as `svgText` writes it. The canvas casts a text's
 * shadow from its ink painted opaque, so a see-through fill, outline or
 * gradient leaves the shadow as strong as under opaque ink (B7). That the SVG
 * then looks like the canvas is proven in a real browser
 * (`e2e/editor.export-svg-filter.spec.ts`); these tests pin what is written.
 */

const SHADOW = { color: '#0000ff', blur: 8, offsetX: 25, offsetY: 40, opacity: 1 };

function exportText(overrides: Partial<TextCanvasItem>): string {
  return exportTextSvg({ id: 'layer', text: 'AB', fontSize: 64, shadow: SHADOW, ...overrides });
}

const filters = (svg: string): string[] => svg.match(/<filter [^>]*>.*?<\/filter>/gs) ?? [];
const pathTags = (svg: string): string[] => svg.match(/<path [^>]*>/g) ?? [];
const pathData = (tag: string) => tag.match(/ d="([^"]+)"/)?.[1];
/** What the group filtered by the filter `id` holds. */
const filteredBy = (svg: string, id: string) =>
  svg.match(new RegExp(`<g filter="url\\(#${id}\\)">(.*?)</g>`, 's'))?.[1] ?? '';
const idOf = (filter: string) => filter.match(/ id="([^"]+)"/)?.[1] ?? '';
const regionOf = (filter: string) => {
  const attr = (name: string) => Number(filter.match(new RegExp(` ${name}="([-\\d.]+)"`))?.[1]);
  return { x: attr('x'), y: attr('y'), right: attr('x') + attr('width'), bottom: attr('y') + attr('height') };
};

describe('the drop shadow of text', () => {
  it('is one drop shadow of the text where its ink is opaque', () => {
    const svg = exportText({ fill: '#ff0000', secondaryFill: '#ff0000' });
    expect(filters(svg)).toHaveLength(1);
    expect(filters(svg)[0]).toContain('<feDropShadow in="SourceGraphic"');
    expect(svg).not.toContain('SourceAlpha');
  });

  it.each([
    { what: 'a see-through fill', item: { fill: '#ff000080', secondaryFill: '#ff000080' } },
    { what: 'a gradient to clear', item: { fill: '#ff0000', secondaryFill: '#ff000000', gradientEnabled: true } },
    { what: 'a see-through outline', item: { stroke: '#00ff0080', strokeWidth: 6 } },
    { what: 'a see-through run', item: { text: 'A<color=#00ff0080>B</color>' } },
  ])('is cast from the ink painted opaque where it has $what', ({ item }) => {
    const svg = exportText(item);
    const [shadow] = filters(svg);
    expect(shadow).toContain('<feGaussianBlur in="SourceAlpha" stdDeviation="4"');
    expect(shadow).toContain('dx="25" dy="40"');
    expect(shadow).toContain('flood-color="#0000ff" flood-opacity="1"');
    expect(shadow).not.toContain('feDropShadow');

    // An opaque copy of the glyphs, outline included, under the text itself.
    const caster = filteredBy(svg, idOf(shadow));
    const casterPaths = pathTags(caster);
    expect(casterPaths.length).toBeGreaterThan(0);
    casterPaths.forEach((tag) => expect(tag).toMatch(/(fill|stroke)="#000000"/));
    expect(caster).not.toMatch(/opacity|url\(/);
    const drawn = pathTags(svg.slice(svg.indexOf(caster) + caster.length)).map(pathData);
    expect(casterPaths.map(pathData).sort()).toEqual(drawn.sort());
  });

  it('reaches as far as the shadow falls, from all of the ink', () => {
    const svg = exportText({ fill: '#ff000080', secondaryFill: '#ff000080', stroke: '#00ff00', strokeWidth: 30 });
    const [shadow] = filters(svg);
    const region = regionOf(shadow);
    const ink = regionOf(filters(exportText({ stroke: '#00ff00', strokeWidth: 30 }))[0]);
    // The same region as the drop shadow of the opaque text.
    expect(region.x).toBeCloseTo(ink.x, 5);
    expect(region.y).toBeCloseTo(ink.y, 5);
    expect(region.right).toBeCloseTo(ink.right, 5);
    expect(region.bottom).toBeCloseTo(ink.bottom, 5);
  });

  it('is blurred with the text by the layer blur, from around both', () => {
    const svg = exportText({ fill: '#ff000080', secondaryFill: '#ff000080', blurRadius: 8 });
    const [shadow, blur] = filters(svg);
    expect(blur).toContain('<feGaussianBlur in="SourceGraphic" stdDeviation="10.84"');
    expect(blur).not.toMatch(/SourceAlpha|feDropShadow|feFlood/);
    // The whole item, shadow and all, sits in the group the blur filters.
    expect(svg).toMatch(new RegExp(`<g transform="[^"]*" filter="url\\(#${idOf(blur)}\\)"><g filter="url\\(#${idOf(shadow)}\\)">`));
    // Three standard deviations of the blur past the shadow's own region.
    const outer = regionOf(blur);
    const inner = regionOf(shadow);
    expect(inner.x - outer.x).toBeCloseTo(32.52, 2);
    expect(outer.bottom - inner.bottom).toBeCloseTo(32.52, 2);
  });

  it('is left out where the text casts none', () => {
    const svg = exportText({ fill: '#ff000080', secondaryFill: '#ff000080', shadow: { ...SHADOW, opacity: 0 } });
    expect(filters(svg)).toEqual([]);
    expect(svg).not.toContain('#000000');
  });

  it('is left out where the shadow colour is fully transparent (B93)', () => {
    const svg = exportText({ fill: '#ff000080', secondaryFill: '#ff000080', shadow: { ...SHADOW, color: '#00000000' } });
    expect(filters(svg)).toEqual([]);
  });
});
