import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { everyItemKindDocument } from '../../test/everyItemKind';
import { getAllGenerators } from '../generators';
import { normalizeProjectDocument } from './documentNormalizer';
import { parseProjectDocument, ProjectFileSchema, serializeProjectDocument } from './documentSchema';

// B42: after loading, every colour field of a document is a long hex,
// `#rrggbb` or `#rrggbbaa` in lower case. A hex colour in any form, or a CSS
// colour name, is kept as its long hex; anything else is read as missing:
// the field's default, noted as of the wrong type.
//
// The colour fields are found from the schema (`ColorSchema`'s mark) and from
// each generator's field list, not listed here, so a colour field added
// without the normalizer's step fails this test.

type JsonSchema = {
  type?: string | string[];
  colour?: boolean;
  const?: unknown;
  enum?: unknown[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
};

interface StringField {
  /** The `kind` of the node that holds it, or 'document'. */
  owner: string;
  path: string[];
  colour: boolean;
}

const root = z.toJSONSchema(ProjectFileSchema, { unrepresentable: 'any', io: 'input' }) as JsonSchema;

function resolve(schema: JsonSchema): JsonSchema {
  if (!schema.$ref) return schema;
  if (schema.$ref === '#') return root;
  const name = schema.$ref.replace('#/$defs/', '');
  return root.$defs![name];
}

/** Every string field of the schema, with the node kind that holds it. */
function stringFields(): StringField[] {
  const found = new Map<string, StringField>();
  const seen = new Set<JsonSchema>();
  const walk = (raw: JsonSchema, owner: string, path: string[]) => {
    const schema = resolve(raw);
    if (seen.has(schema) && path.length === 0) return;
    if (path.length === 0) seen.add(schema);
    for (const option of [...(schema.anyOf ?? []), ...(schema.oneOf ?? []), ...(schema.allOf ?? [])]) {
      walk(option, owner, path);
    }
    if (schema.items) walk(schema.items, owner, []);
    if (schema.type === 'string' && schema.const === undefined && schema.enum === undefined) {
      found.set(`${owner} ${path.join('.')}`, { owner, path, colour: schema.colour === true });
    }
    const kind = schema.properties?.kind?.const;
    const nodeOwner = typeof kind === 'string' ? kind : owner;
    for (const [key, property] of Object.entries(schema.properties ?? {})) {
      if (key === 'kind') continue;
      walk(property, nodeOwner, typeof kind === 'string' ? [key] : [...path, key]);
    }
  };
  walk(root, 'document', []);
  return [...found.values()];
}

const fields = stringFields();
const colourFields = fields.filter((field) => field.colour);

// The string fields that are not colours. A new string field fails the guard
// below until it is either a `ColorSchema` or named here.
const NOT_COLOURS = new Set([
  'document name',
  'document canvas.presetId',
  'document family',
  'document sourceName',
  'group id',
  'group name',
  'text text',
  'text fontFamily',
  'image src',
  'image mimeType',
]);

function isLongHex(value: unknown): boolean {
  return typeof value === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(value);
}

/** A file of the every-item-kind fixture, with a line in its old saved shape added to the group. */
function fixtureFile(): Record<string, unknown> {
  const file = JSON.parse(serializeProjectDocument(normalizeProjectDocument(everyItemKindDocument())));
  file.nodes[0].children.push({
    id: 'old-line',
    kind: 'line',
    name: 'Old line',
    x: 10,
    y: 20,
    width: 30,
    height: 40,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    locked: false,
    hidden: false,
    opacity: 1,
    shadow: { color: '#11223344', blur: 2, offsetX: 3, offsetY: 4, opacity: 0.5 },
    stroke: '#ff0000ff',
    strokeWidth: 4,
  });
  return file;
}

type Node = Record<string, unknown> & { id: string; kind: string; children?: Node[] };

function nodesOf(holder: { nodes: unknown }): Node[] {
  const all: Node[] = [];
  const visit = (node: Node) => {
    all.push(node);
    node.children?.forEach(visit);
  };
  (holder.nodes as Node[]).forEach(visit);
  return all;
}

function getAt(target: Record<string, unknown>, path: string[]): unknown {
  return path.reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], target);
}

function setAt(target: Record<string, unknown>, path: string[], value: unknown) {
  const holder = getAt(target, path.slice(0, -1)) as Record<string, unknown>;
  holder[path.at(-1)!] = value;
}

/** Opens `file` with `path` of the first `owner` node (or of the document) set to `value`; the value it opens as, and the console's warnings. */
function openWith(owner: string, path: string[], value: string, pick?: (node: Node) => boolean) {
  const file = fixtureFile();
  const target = owner === 'document' ? file : nodesOf(file as { nodes: unknown }).find((node) => node.kind === owner && (pick?.(node) ?? true));
  expect(target, `a ${owner} in the fixture`).toBeDefined();
  setAt(target as Record<string, unknown>, path, value);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const document = parseProjectDocument(file);
  const warnings = warn.mock.calls.map((call) => String(call[0]));
  warn.mockRestore();
  const opened =
    owner === 'document'
      ? document
      : nodesOf(document).find((node) => node.id === (target as Node).id);
  return { value: getAt(opened as Record<string, unknown>, path), warnings };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the colour fields of a document', () => {
  it('are found from the schema', () => {
    expect(colourFields.map(({ owner, path }) => `${owner} ${path.join('.')}`)).toEqual(
      expect.arrayContaining(['document background', 'text fill', 'text shadow.color', 'image adjustments.tintColor', 'line stroke']),
    );
  });

  it('are every string field the schema has that is not named as something else', () => {
    const unclassified = fields
      .filter((field) => !field.colour)
      .map(({ owner, path }) => `${owner} ${path.join('.')}`)
      .filter((name) => !NOT_COLOURS.has(name) && !name.endsWith(' id') && !name.endsWith(' name'));
    expect(unclassified).toEqual([]);
  });

  it('are all a long hex after loading the every-item-kind fixture', () => {
    const document = parseProjectDocument(fixtureFile());
    for (const { owner, path } of colourFields) {
      const holders = owner === 'document' ? [document] : nodesOf(document).filter((node) => node.kind === owner);
      for (const holder of holders) {
        expect(getAt(holder as Record<string, unknown>, path), `${owner} ${path.join('.')}`).toSatisfy(isLongHex);
      }
    }
  });
});

const tint = (path: string[]) => path.at(-1) === 'tintColor';
const isStroke = (path: string[]) => path.length === 1 && path[0] === 'stroke';

// An empty stroke has always meant "no stroke": the canvas, the SVG export and
// the text outline skip one (`shapeDrawing.ts`, `documentToSvg.ts`,
// `svgPrimitives.ts`, `textStroke.ts`). It loads as fully transparent, as
// `transparent` does, so a file holding one draws no stroke, as before.
describe.each(colourFields.filter(({ path }) => isStroke(path)).map(({ owner }) => ({ owner })))(
  '$owner stroke',
  ({ owner }) => {
    it('opens "" as transparent, unnoted', () => {
      const { value, warnings } = openWith(owner, ['stroke'], '');
      expect(value).toBe('#00000000');
      expect(warnings.join('\n')).not.toContain('wrong type');
    });
  },
);

describe('the stroke fields', () => {
  it('are found from the schema, one for each kind that has a stroke', () => {
    expect(colourFields.filter(({ path }) => isStroke(path)).map(({ owner }) => owner).sort()).toEqual(
      ['ellipse', 'line', 'ngon', 'polygon', 'rectangle', 'text'],
    );
  });
});

describe.each(colourFields.map((field) => ({ name: `${field.owner} ${field.path.join('.')}`, ...field })))(
  '$name',
  ({ owner, path }) => {
    it.each([
      ['#ABC', '#aabbcc'],
      ['#abcd', '#aabbccdd'],
      ['#AbCdEf', '#abcdef'],
      ['#AbCdEf80', '#abcdef80'],
      ['Red', '#ff0000'],
      ['rebeccapurple', '#663399'],
      ['transparent', '#00000000'],
    ])('opens %j as its long hex', (given, expected) => {
      const { value, warnings } = openWith(owner, path, given);
      // An image's tint keeps no alpha.
      expect(value).toBe(tint(path) ? expected.slice(0, 7) : expected);
      expect(warnings.join('\n')).not.toContain('wrong type');
    });

    it.each(['rgb(1, 2, 3)', 'hsl(0, 0%, 50%)', 'nonsense', ...(isStroke(path) ? [] : ['']), '#ff'])(
      'opens %j as the field default, noted as of the wrong type',
      (given) => {
        const { value, warnings } = openWith(owner, path, given);
        expect(value).toSatisfy(isLongHex);
        expect(value).toBe(openWith(owner, path, 'not a colour either').value);
        expect(warnings.join('\n')).toContain('wrong type');
        expect(warnings.join('\n')).toContain(path.join('.'));
      },
    );
  },
);

const generatorColourFields = getAllGenerators().flatMap((spec) =>
  spec.fields.filter((field) => field.type === 'color').map((field) => ({ name: `${spec.type} ${field.key}`, type: spec.type, key: field.key })),
);

// Scanlines saved before Opacity carried their transparency in the colour's
// alpha digits; the migration splits it out before the colour setting is
// read (`withLegacySettings`). A CSS name there is its colour, as anywhere.
// Anything else still loads as white, unnoted: the golden corpus pins that
// (`legacy-scanlines.json`'s "not-a-colour").
describe('the colour of scanlines saved without Opacity', () => {
  function openOldScanlines(scanlineColor: string) {
    const file = fixtureFile();
    const layer = nodesOf(file as { nodes: unknown }).find(
      (node) => (node.generatorParams as { generatorType?: string } | undefined)?.generatorType === 'scanlines',
    )!;
    const params = layer.generatorParams as Record<string, unknown>;
    delete params.opacity;
    params.scanlineColor = scanlineColor;
    const document = parseProjectDocument(file);
    const opened = nodesOf(document).find((node) => node.id === layer.id)!;
    return opened.generatorParams as { scanlineColor: string; opacity: number };
  }

  it.each([
    ['Red', '#ff0000', 1],
    ['transparent', '#000000', 0],
    ['#F008', '#ff0000', 0x88 / 255],
  ])('opens %j as %j at opacity %s', (given, color, opacity) => {
    expect(openOldScanlines(given)).toMatchObject({ scanlineColor: color, opacity });
  });

  it('opens anything else as white, as the golden corpus pins', () => {
    expect(openOldScanlines('rgb(1, 2, 3)')).toMatchObject({ scanlineColor: '#ffffff', opacity: 1 });
  });
});

describe('the colour settings of every generator', () => {
  it('are found from the generators', () => {
    expect(generatorColourFields.length).toBeGreaterThan(0);
  });

  it.each(generatorColourFields)('$name opens a name as its long hex, and anything else as its default', ({ type, key }) => {
    const path = ['generatorParams', key];
    const isType = (node: Node) => (node.generatorParams as { generatorType: string }).generatorType === type;
    expect(openWith('generator', path, '#ABC', isType).value).toBe('#aabbcc');
    expect(openWith('generator', path, 'Red', isType).value).toBe('#ff0000');
    const wrong = openWith('generator', path, 'rgb(1, 2, 3)', isType);
    expect(wrong.value).toSatisfy(isLongHex);
    expect(wrong.warnings.join('\n')).toContain(`generatorParams.${key}`);
  });
});
