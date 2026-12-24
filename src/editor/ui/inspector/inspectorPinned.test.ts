/**
 * Pins what the selection inspector shows and what each of its writes commits,
 * as golden text files in src/test/fixtures/inspector/: one per single-item
 * fixture (the seven kinds of item and the nine generators) and one per
 * unordered pair of the eight kinds (the seven and one generator), and one
 * pair of two kinds of generator.
 *
 * A golden lists, in display order, each section and field with what it shows
 * (value, mixed, disabled, its parts and options) and its settings (limits,
 * step, tooltip), then what a commit of each sample value writes to each
 * selected item. A pair's golden is the selection in one order; when selecting
 * the items the other way round shows or writes anything different, that is
 * appended under its own heading, so the order-dependence is pinned too.
 *
 * The test reaches the model only through src/test/inspectorAdapter.ts. A
 * rewrite of the inspector's fields changes the adapter, not this file, and
 * must not change a golden: refuse any golden update that comes with one.
 *
 * Re-record the goldens, after a change to the inspector that is meant to
 * change them, with the RECORD_INSPECTOR_GOLDENS switch:
 *
 *   RECORD_INSPECTOR_GOLDENS=1 npx vitest run src/editor/ui/inspector/inspectorPinned.test.ts
 *   ($env:RECORD_INSPECTOR_GOLDENS='1'; npx vitest run src/editor/ui/inspector/inspectorPinned.test.ts)
 *
 * and review every changed line before committing.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { TEXT_STYLE_TOGGLES } from '../../core/textStyleToggle';
import {
  createEllipseItem,
  createGeneratorItem,
  createImageItem,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../../document/documentDefaults';
import type { CanvasItem } from '../../document/documentTypes';
import {
  INSPECTOR_FIELD_SETTINGS,
  inspectField,
  inspectSelection,
  type InspectorEnvironmentOptions,
  type InspectorFieldView,
} from '../../../test/inspectorAdapter';

const GOLDEN_DIR = resolve('src/test/fixtures/inspector');
const RECORD = process.env.RECORD_INSPECTOR_GOLDENS === '1';
const ENVIRONMENT: InspectorEnvironmentOptions = { canvasSize: { width: 1600, height: 900 } };

const SHADOW = { color: '#102030', blur: 6, offsetX: 4, offsetY: -3, opacity: 0.4 };

const GENERATOR_TYPES = [
  'bands', 'burst', 'zigzags', 'flatGrid', 'perspectiveGrid', 'scanlines', 'noise', 'vignette', 'shapes',
] as const;

/** Every fixture sets its own values, none of them a default, at scale 1 and rotation 0. */
function createFixtures(): Record<string, CanvasItem> {
  const text = createTextItem({
    id: 'text', x: 100, y: 80, width: 400, height: 120, text: 'Pinned\nsample', fontFamily: 'Georgia',
    fontSize: 48, fontWeight: 'bold', underline: true, align: 'center', verticalAlign: 'middle',
    fill: '#fafafa', secondaryFill: '#336699', gradientEnabled: true, gradientAngle: 45, stroke: '#aa0000ff',
    strokeWidth: 2, lineHeight: 1.25, letterSpacing: 1.5, padding: { top: 4, right: 6, bottom: 8, left: 10 },
    opacity: 0.9, blurRadius: 2, shadow: SHADOW,
  });
  const image = {
    ...createImageItem({
      src: 'data:image/png;base64,AAA', mimeType: 'image/png', x: 60, y: 40,
      width: 320, height: 180, originalWidth: 640, originalHeight: 360,
    }),
    id: 'image', opacity: 0.8, blurRadius: 3, shadow: SHADOW, preserveAspectRatio: false,
    adjustments: { brightness: 120, contrast: 40, tintColor: '#ff00aa', tintStrength: 25, saturation: 160 },
    // Panned inside its box, so Reset crop is available.
    sourceTransform: { x: -20, y: 0, width: 360, height: 180, rotation: 0 },
  };
  const shape = { x: 200, y: 150, opacity: 0.7, blurRadius: 1, shadow: SHADOW };
  const rectangle = createRectangleItem({
    ...shape, id: 'rectangle', width: 300, height: 200, fill: '#112233', secondaryFill: '#445566',
    gradientAngle: 30, stroke: '#778899ff', strokeWidth: 3, cornerRadius: 12,
  });
  const ellipse = createEllipseItem({
    ...shape, id: 'ellipse', width: 180, height: 120, fill: '#223344', secondaryFill: '#556677',
    gradientEnabled: true, gradientAngle: -60, stroke: '#8899aaff', strokeWidth: 4, lockAspectRatio: true,
  });
  const ngon = createNgonItem({
    ...shape, id: 'ngon', width: 160, height: 160, fill: '#334455', stroke: '#99aabbff', strokeWidth: 5, sides: 7,
  });
  const polygon = createPolygonItem({
    ...shape, id: 'polygon', fill: '#445566', gradientAngle: 90, stroke: '#aabbccff', strokeWidth: 2,
    curveRadius: 8, vertices: [{ x: 20, y: 10 }, { x: 220, y: 60 }, { x: 120, y: 210 }],
  });
  const line = createLineItem({
    ...shape, id: 'line', stroke: '#ccddeeff', strokeWidth: 7, curveRadius: 5,
    vertices: [{ x: 10, y: 20 }, { x: 160, y: 90 }, { x: 310, y: 40 }],
  });
  const generators = Object.fromEntries(
    GENERATOR_TYPES.map((type) => [
      `generator-${type}`,
      { ...createGeneratorItem(type, 1600, 900), id: `generator-${type}`, seed: 7, blurRadius: 4 },
    ]),
  );
  return { text, image, rectangle, ellipse, ngon, polygon, line, ...generators };
}

const FIXTURES = createFixtures();
const SINGLES = Object.keys(FIXTURES);
const PAIR_KINDS = ['text', 'image', 'rectangle', 'ellipse', 'ngon', 'polygon', 'line', 'generator-bands'];
const PAIRS = PAIR_KINDS.flatMap((first, index) => PAIR_KINDS.slice(index + 1).map((second) => [first, second]));
/**
 * Two kinds of generator that use the same keys (rotation, offsets, accent
 * color) with different meanings and ranges: they share no generator setting.
 */
const GENERATOR_PAIRS = [['generator-burst', 'generator-flatGrid']];

/** Numbers to 12 significant digits, keys sorted, and what JSON cannot hold spelled out. */
function canonical(value: unknown): unknown {
  if (value === undefined) return '(undefined)';
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'NaN';
    if (!Number.isFinite(value)) return value > 0 ? 'Infinity' : '-Infinity';
    return Number(value.toPrecision(12));
  }
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonical(record[key])]));
  }
  return value;
}

const json = (value: unknown) => JSON.stringify(canonical(value));

/** The actions a custom field's widget commits, by field key. */
const CUSTOM_SAMPLES: Record<string, unknown[]> = {
  gradientFill: [
    { kind: 'primaryColor', value: '#123456' },
    { kind: 'secondaryColor', value: '#654321' },
    { kind: 'swap' },
    { kind: 'toggleGradient', value: true },
    { kind: 'toggleGradient', value: false },
  ],
  dimensions: [
    { kind: 'absWidth', value: 300 },
    { kind: 'absHeight', value: 150 },
    { kind: 'pctWidth', value: 50 },
    { kind: 'pctHeight', value: 200 },
    { kind: 'setLock', value: true },
    { kind: 'setLock', value: false },
    { kind: 'resetOriginal' },
  ],
  fontFamily: ['Verdana', 'Pinned Sans'],
  formatting: [...TEXT_STYLE_TOGGLES.map((style) => ({ style, value: true })), { style: 'bold', value: false }],
  align: ['left', 'right'],
  verticalAlign: ['top', 'bottom'],
  gen_vignetteShape: ['edges', 'rounded', 'circle'],
  gen_scanlineColor: [
    { kind: 'primaryColor', value: '#123456' },
    { kind: 'secondaryColor', value: '#654321' },
    { kind: 'swap' },
    { kind: 'toggleGradient', value: true },
    { kind: 'toggleGradient', value: false },
  ],
  mirror: [true],
  mirrorHorizontal: [true, false],
  resetCrop: [true],
};

function numberSamples(field: InspectorFieldView): number[] {
  const { integer, max, min, textMax } = field;
  if (min === undefined || max === undefined || !Number.isFinite(min) || !Number.isFinite(max)) {
    return [0, 37.5, 250];
  }
  const middle = integer ? Math.round((min + max) / 2) : (min + max) / 2;
  const samples = [min, middle, max];
  // A value typed past the slider, which the box keeps.
  if (textMax !== undefined && textMax > max) samples.push(Math.min(textMax, max === 0 ? 10 : max * 2));
  return [...new Set(samples)];
}

function samplesFor(field: InspectorFieldView): unknown[] {
  switch (field.control) {
    case 'number':
      return numberSamples(field);
    case 'boolean':
      return [true, false];
    case 'color':
      return ['#123456', '#abcdef80'];
    case 'text':
      return ['Pinned', 'Two\nlines'];
    case 'select':
      return field.options.slice(0, 3).map((option) => option.value);
    default: {
      const samples = CUSTOM_SAMPLES[field.key];
      if (samples) return samples;
      // A generator's toggle group commits one option and what it turns to:
      // its first option, flipped from what the first item shows.
      const [first] = Object.keys(field.parts);
      if (field.key.startsWith('gen_') && first !== undefined) {
        return [{ key: first, value: field.parts[first].value !== true }];
      }
      throw new Error(`No sample values for the custom field ${field.key}: add some to CUSTOM_SAMPLES.`);
    }
  }
}

function describeField(
  field: InspectorFieldView,
  selection: [string, CanvasItem][],
  withFirstValue: boolean,
): string[] {
  const shows: Record<string, unknown> = { disabled: field.disabled, mixed: field.mixed, value: field.value };
  if (field.mixed && withFirstValue) shows.firstValue = field.firstValue;
  if (Object.keys(field.parts).length > 0) shows.parts = field.parts;
  if (field.options.length > 0) shows.options = field.options;
  const settings = Object.fromEntries(
    INSPECTOR_FIELD_SETTINGS.filter((name) => field[name] !== undefined).map((name) => [name, field[name]]),
  );
  const lines = [
    `  ${field.key} ${JSON.stringify(field.label)} ${field.control}`,
    `    shows ${json(shows)}`,
    `    settings ${json(settings)}`,
  ];
  // Commits are listed by item name, so that the order of selection shows only
  // where it changes what is written.
  const byName = [...selection].sort(([left], [right]) => left.localeCompare(right));
  for (const sample of samplesFor(field)) {
    for (const [name, item] of byName) {
      lines.push(`    commit ${json(sample)} to ${name}: ${json(field.commit(item, sample))}`);
    }
  }
  return lines;
}

function describeSelection(names: string[], withFirstValue = true): string[] {
  const selection = names.map((name): [string, CanvasItem] => [name, FIXTURES[name]]);
  const sections = inspectSelection(selection.map(([, item]) => item), ENVIRONMENT);
  if (sections.length === 0) return ['(no shared fields)'];
  return sections.flatMap((section) => [
    `[${section.key}] ${JSON.stringify(section.label)}`,
    ...section.fields.flatMap((field) => describeField(field, selection, withFirstValue)),
  ]);
}

/**
 * A mixed field's first value is the first selected item's by definition (the
 * order-dependence test below checks that), so the two orders are compared
 * without it.
 */
function goldenText(names: string[]): string {
  const lines = [`# Selection: ${names.join(', ')}`, ...describeSelection(names)];
  if (names.length > 1) {
    const reversedNames = [...names].reverse();
    if (describeSelection(reversedNames, false).join('\n') !== describeSelection(names, false).join('\n')) {
      lines.push('', `# Selected the other way round: ${reversedNames.join(', ')}`, ...describeSelection(reversedNames));
    }
  }
  return `${lines.join('\n')}\n`;
}

const GOLDENS: [string, string[]][] = [
  ...SINGLES.map((name): [string, string[]] => [`single-${name}`, [name]]),
  ...[...PAIRS, ...GENERATOR_PAIRS].map((pair): [string, string[]] => [`pair-${pair.join('-')}`, pair]),
];

describe('inspector goldens', () => {
  if (RECORD) mkdirSync(GOLDEN_DIR, { recursive: true });

  it.each(GOLDENS)('%s shows and writes what its golden records', (fileName, names) => {
    const path = resolve(GOLDEN_DIR, `${fileName}.txt`);
    const actual = goldenText(names);
    if (RECORD) {
      writeFileSync(path, actual);
      return;
    }
    if (!existsSync(path)) {
      throw new Error(`${path} is missing: record it with RECORD_INSPECTOR_GOLDENS=1 (see the top of this file).`);
    }
    expect(actual).toBe(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'));
  });

  it('keeps no golden that no fixture records', () => {
    const expected = new Set(GOLDENS.map(([fileName]) => `${fileName}.txt`));
    const stale = existsSync(GOLDEN_DIR) ? readdirSync(GOLDEN_DIR).filter((file) => !expected.has(file)) : [];
    if (RECORD) {
      for (const file of stale) rmSync(resolve(GOLDEN_DIR, file));
      return;
    }
    expect(stale).toEqual([]);
  });

  it('covers the 16 single items and the 28 unordered pairs of kinds', () => {
    expect(SINGLES).toHaveLength(16);
    expect(PAIRS).toHaveLength(28);
  });

  it.each([...PAIRS, ...GENERATOR_PAIRS].flatMap(([first, second]) => [[first, second], [second, first]]))(
    'a mixed field of %s and %s shows the first item\'s value as its first value',
    (first, second) => {
      for (const field of inspectSelection([FIXTURES[first], FIXTURES[second]], ENVIRONMENT).flatMap(
        (section) => section.fields,
      )) {
        const alone = inspectField([FIXTURES[first]], field.key, { ...ENVIRONMENT, section: field.section });
        expect(field.firstValue).toEqual(alone?.value);
      }
    },
  );
});

describe('inspector round trip', () => {
  // A value field shows what its commit wrote. Custom fields are actions or
  // compound widgets and have no single value to read back.
  const valueFields = SINGLES.flatMap((name) =>
    inspectSelection([FIXTURES[name]], ENVIRONMENT)
      .flatMap((section) => section.fields)
      .filter((field) => field.control !== 'custom')
      .map((field): [string, string, string, InspectorFieldView] => [name, field.section, field.key, field]),
  );

  it.each(valueFields)('%s: %s %s reads back each value it commits', (name, section, key, field) => {
    const item = FIXTURES[name];
    for (const sample of samplesFor(field)) {
      const after = { ...item, ...field.commit(item, sample) } as CanvasItem;
      const shown = inspectField([after], key, { ...ENVIRONMENT, section })?.value;
      if (typeof sample === 'number' && typeof shown === 'number') {
        expect(shown).toBeCloseTo(sample, 9);
      } else {
        expect(shown).toEqual(sample);
      }
    }
  });
});
