import { describe, expect, expectTypeOf, it } from 'vitest';

import { DEFAULT_IMAGE_PARAMS, everyItemKindDocument } from '../../test/everyItemKind';
import { getAllGenerators } from '../generators';
import {
  createDefaultProjectDocument,
  createEllipseItem,
  createGeneratorItem,
  createImageItem,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from './documentDefaults';
import { createGroupNode } from './sceneGraph';
import { normalizeProjectDocument } from './documentNormalizer';
import {
  parseProjectDocument,
  serializeProjectDocument,
  type FileDocument,
  type FileEllipseItem,
  type FileGeneratorItem,
  type FileGroupNode,
  type FileImageItem,
  type FileNgonItem,
  type FilePolygonItem,
  type FileRectangleItem,
  type FileTextItem,
} from './documentSchema';
import type {
  CanvasItem,
  EllipseCanvasItem,
  GeneratorCanvasItem,
  GroupNode,
  ImageCanvasItem,
  NgonCanvasItem,
  PolygonCanvasItem,
  ProjectDocument,
  RectangleCanvasItem,
  TextCanvasItem,
} from './documentTypes';
import { isLineItem } from './polygonVertices';

// Save and load must keep every field of every item kind. The schema strips a
// key it does not know, so a field added to the types, the factory and the
// normalizer but not to the schema is lost on every save, and with default
// values the normalizer would put the default back and hide the loss. The
// fixture (src/test/everyItemKind.ts) gives every field a value that is not
// its default, so the round trip below catches it; the guard first proves the
// fixture really does.

/** Every leaf of a value, by its dotted path. An array is one leaf. */
function leaves(value: unknown, path = ''): Map<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return new Map([[path, value]]);
  }
  return new Map(
    Object.entries(value).flatMap(([key, child]) => [...leaves(child, path ? `${path}.${key}` : key)]),
  );
}

/**
 * The leaves that may keep the default value, each with why. Anything else
 * that equals its default fails the guard.
 */
const SAME_AS_DEFAULT = {
  item: {
    kind: 'what the item is',
  },
  polygon: {
    x: 'the bounds of the vertices',
    y: 'the bounds of the vertices',
    width: 'the bounds of the vertices',
    height: 'the bounds of the vertices',
    rotation: 'pinned at 0: turning a polygon rewrites its vertices',
    scaleX: 'pinned at 1: the vertices are the shape',
    scaleY: 'pinned at 1: the vertices are the shape',
    closed: 'what makes it a polygon or a line',
  },
  generator: {
    x: 'pinned at 0: a generator covers the canvas from the origin',
    y: 'pinned at 0: a generator covers the canvas from the origin',
    rotation: 'pinned at 0: a generator covers the canvas unturned',
    width: "a generator's box is the canvas",
    height: "a generator's box is the canvas",
    scaleX: 'pinned at 1: a generator covers the canvas',
    scaleY: 'pinned at 1: a generator covers the canvas',
    'generatorParams.generatorType': 'what the layer is',
  },
  group: { kind: 'what the node is', children: 'the items, checked one by one' },
  document: { version: 'always 2', nodes: 'checked item by item' },
} satisfies Record<string, Record<string, string>>;

function defaultFor(item: CanvasItem): CanvasItem {
  switch (item.kind) {
    case 'text':
      return createTextItem();
    case 'rectangle':
      return createRectangleItem();
    case 'ellipse':
      return createEllipseItem();
    case 'ngon':
      return createNgonItem();
    case 'polygon':
      return isLineItem(item) ? createLineItem() : createPolygonItem();
    case 'image':
      return createImageItem(DEFAULT_IMAGE_PARAMS);
    case 'generator':
      return createGeneratorItem(item.generatorParams.generatorType, 2048, 2048);
  }
}

function allowedDefaults(item: CanvasItem): Record<string, string> {
  return {
    ...SAME_AS_DEFAULT.item,
    ...(item.kind === 'polygon' ? SAME_AS_DEFAULT.polygon : {}),
    ...(item.kind === 'generator' ? SAME_AS_DEFAULT.generator : {}),
  };
}

/** The leaves of `actual` that are missing or equal their value in `defaults`, except `allowed`. */
function leavesAtDefault(actual: unknown, defaults: unknown, allowed: Record<string, string>): string[] {
  const actualLeaves = leaves(actual);
  return [...leaves(defaults)]
    .filter(([path]) => !(path in allowed))
    .filter(([path, value]) => {
      const actualValue = actualLeaves.get(path);
      return actualValue === undefined || JSON.stringify(actualValue) === JSON.stringify(value);
    })
    .map(([path]) => path);
}

const document = normalizeProjectDocument(everyItemKindDocument());
const group = document.nodes[0] as GroupNode;
const items = group.children as CanvasItem[];

describe('the every-item-kind fixture', () => {
  it('holds one item of each kind, a line, and one layer per generator', () => {
    const kinds = items.map((item) =>
      item.kind === 'generator' ? item.generatorParams.generatorType : isLineItem(item) ? 'line' : item.kind,
    );

    expect(kinds).toEqual([
      'text',
      'rectangle',
      'ellipse',
      'ngon',
      'polygon',
      'line',
      'image',
      ...getAllGenerators().map((spec) => spec.type),
    ]);
  });

  it.each(items.map((item) => ({ id: item.id, item })))(
    'sets every field of $id to a value that is not its default',
    ({ item }) => {
      expect(leavesAtDefault(item, defaultFor(item), allowedDefaults(item))).toEqual([]);
    },
  );

  it('sets every field of the group and the document to a value that is not its default', () => {
    expect(leavesAtDefault(group, createGroupNode(), SAME_AS_DEFAULT.group)).toEqual([]);
    expect(leavesAtDefault(document, createDefaultProjectDocument(), SAME_AS_DEFAULT.document)).toEqual([]);
  });

  it('is already normalized: loading it changes nothing', () => {
    expect(document).toEqual(everyItemKindDocument());
  });
});

/** The keys of `T` that a file of type `F` does not hold. */
type KeysNotInFile<T, F> = Exclude<keyof T, keyof F>;

describe('save and load', () => {
  it('keeps every field of every item kind', () => {
    expect(parseProjectDocument(JSON.parse(serializeProjectDocument(document)))).toEqual(document);
  });

  // A document is saved as it is (see serializeProjectDocument). A key it held
  // that a file does not, as zIndex was, would be written to every file and
  // dropped again by every load. The types say there is none; the file says
  // the same of the fixture, which sets every field.
  it('saves no key a file does not hold', () => {
    expectTypeOf<KeysNotInFile<ProjectDocument, FileDocument>>().toEqualTypeOf<never>();
    expectTypeOf<KeysNotInFile<ProjectDocument['canvas'], FileDocument['canvas']>>().toEqualTypeOf<never>();
    expectTypeOf<KeysNotInFile<GroupNode, FileGroupNode>>().toEqualTypeOf<never>();
    expectTypeOf<KeysNotInFile<TextCanvasItem, FileTextItem>>().toEqualTypeOf<never>();
    expectTypeOf<KeysNotInFile<ImageCanvasItem, FileImageItem>>().toEqualTypeOf<never>();
    expectTypeOf<KeysNotInFile<RectangleCanvasItem, FileRectangleItem>>().toEqualTypeOf<never>();
    expectTypeOf<KeysNotInFile<EllipseCanvasItem, FileEllipseItem>>().toEqualTypeOf<never>();
    expectTypeOf<KeysNotInFile<NgonCanvasItem, FileNgonItem>>().toEqualTypeOf<never>();
    expectTypeOf<KeysNotInFile<PolygonCanvasItem, FilePolygonItem>>().toEqualTypeOf<never>();
    expectTypeOf<KeysNotInFile<GeneratorCanvasItem, FileGeneratorItem>>().toEqualTypeOf<never>();

    const saved = serializeProjectDocument(document);
    expect(serializeProjectDocument(parseProjectDocument(JSON.parse(saved)))).toBe(saved);
  });

  it('normalizing a normalized document changes nothing', () => {
    expect(normalizeProjectDocument(document)).toEqual(document);
  });
});
