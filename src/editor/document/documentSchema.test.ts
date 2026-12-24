import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createDefaultProjectDocument,
  createLineItem,
  createGeneratorItem,
  createImageItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from './documentDefaults';
import { normalizeProjectDocument } from './documentNormalizer';
import { createGroupNode } from './sceneGraph';
import { parseCanvasNodes, parseProjectDocument, serializeProjectDocument } from './documentSchema';
import { getAllGenerators } from '../generators';

// Passes through to the real normalizer; a test can skip it once to see what
// the schema alone makes of a file.
vi.mock(import('./documentNormalizer'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, normalizeProjectDocument: vi.fn(actual.normalizeProjectDocument) };
});

describe('document schema', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('round-trips a valid recursive project document and preserves node order', () => {
    const document = createDefaultProjectDocument();
    const firstItem = createRectangleItem();
    const secondItem = createRectangleItem();

    document.nodes = [createGroupNode([firstItem, secondItem])];

    const parsed = parseProjectDocument(JSON.parse(serializeProjectDocument(document)));

    expect(parsed.nodes[0]?.kind).toBe('group');
    if (parsed.nodes[0]?.kind !== 'group') {
      throw new Error('Expected group node.');
    }
    expect(parsed.nodes[0].children.map((node) => node.id)).toEqual([firstItem.id, secondItem.id]);
  });

  it('rejects unsupported document versions', () => {
    expect(() =>
      parseProjectDocument({
        version: 3,
      })
    ).toThrow();
  });

  it('rejects malformed recursive payloads that do not satisfy the file DTO schema', () => {
    expect(() =>
      parseProjectDocument({
        version: 2,
        canvas: { width: 1024, height: 1024 },
        background: '#ffffff00',
        fonts: [],
        nodes: [
          {
            kind: 'group',
            id: 'outer',
            name: 'Outer',
            opacity: 1,
            children: [{ kind: 'group', id: 'inner', name: 'Inner', opacity: 'half', children: [] }],
          },
        ],
      })
    ).toThrow();
  });

  it('opens a group saved with an empty id and name with new ones, and says so', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const parsed = parseProjectDocument({
      version: 2,
      canvas: { width: 1024, height: 1024 },
      background: '#ffffff00',
      fonts: [],
      nodes: [{ kind: 'group', id: '', name: '', opacity: 1, children: [] }],
    });

    expect(parsed.nodes[0]).toMatchObject({ kind: 'group', id: expect.stringMatching(/.+/), name: 'Group' });
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toContain('group "" id; group "" name');
  });

  it('parses and preserves explicit text vertical alignment values', () => {
    const document = createDefaultProjectDocument();
    document.nodes = [createTextItem({ verticalAlign: 'bottom' })];

    const parsed = parseProjectDocument(JSON.parse(serializeProjectDocument(document)));

    expect(parsed.nodes[0]).toMatchObject({
      kind: 'text',
      verticalAlign: 'bottom',
    });
  });

  it('serializes and parses image adjustments in saved project files', () => {
    const document = createDefaultProjectDocument();
    document.nodes = [
      createImageItem({
        src: 'data:image/png;base64,AAA',
        mimeType: 'image/png',
        originalWidth: 40,
        originalHeight: 20,
      }),
    ];
    if (document.nodes[0]?.kind !== 'image') {
      throw new Error('Expected image item');
    }
    document.nodes[0].adjustments = {
      brightness: 120,
      contrast: 30,
      tintColor: '#336699',
      tintStrength: 80,
      saturation: 175,
    };
    document.nodes[0].mirrorHorizontal = true;
    document.nodes[0].crop = {
      x: 4,
      y: 2,
      width: 30,
      height: 12,
    };

    const parsed = parseProjectDocument(JSON.parse(serializeProjectDocument(document)));

    expect(parsed.nodes[0]).toMatchObject({
      kind: 'image',
      mirrorHorizontal: true,
      crop: {
        x: 4,
        y: 2,
        width: 30,
        height: 12,
      },
      adjustments: {
        brightness: 120,
        contrast: 30,
        tintColor: '#336699',
        tintStrength: 80,
        saturation: 175,
      },
    });
  });

  it('opens an image saved before Saturation existed at 100', () => {
    const image = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 40,
      originalHeight: 20,
    });
    const file = JSON.parse(serializeProjectDocument({ ...createDefaultProjectDocument(), nodes: [image] }));
    delete file.nodes[0].adjustments.saturation;

    const parsed = parseProjectDocument(file);

    expect(parsed.nodes[0]).toMatchObject({ kind: 'image', adjustments: { saturation: 100 } });
  });

  // B42: a tint a file gives in 3 digits loaded as black. The editor writes
  // only the long form, so the tint is saved again as #ffffff, never #fff.
  it('loads a tint a file gives as #fff as white, and saves it as #ffffff', () => {
    const image = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 40,
      originalHeight: 20,
    });
    const file = JSON.parse(serializeProjectDocument({ ...createDefaultProjectDocument(), nodes: [image] }));
    file.nodes[0].adjustments.tintColor = '#fff';

    const saved = JSON.parse(serializeProjectDocument(parseProjectDocument(file)));

    expect(saved.nodes[0].adjustments.tintColor).toBe('#ffffff');
  });

  it('serializes and parses text padding in saved project files', () => {
    const document = createDefaultProjectDocument();
    document.nodes = [
      createTextItem({
        padding: { top: 12, right: 18, bottom: 24, left: 30 },
        gradientEnabled: true,
        secondaryFill: '#336699ff',
      }),
    ];

    const parsed = parseProjectDocument(JSON.parse(serializeProjectDocument(document)));

    expect(parsed.nodes[0]).toMatchObject({
      kind: 'text',
      padding: {
        top: 12,
        right: 18,
        bottom: 24,
        left: 30,
      },
      gradientEnabled: true,
      secondaryFill: '#336699ff',
    });
  });

  it('defaults missing text padding when loading older saved files', () => {
    const legacyTextItem = createTextItem();
    const {
      padding: ignoredPadding,
      secondaryFill: ignoredSecondaryFill,
      gradientEnabled: ignoredGradientEnabled,
      gradientAngle: ignoredGradientAngle,
      ...legacyPayload
    } = legacyTextItem;
    void ignoredPadding;
    void ignoredSecondaryFill;
    void ignoredGradientEnabled;
    void ignoredGradientAngle;

    const parsed = parseProjectDocument({
      version: 2,
      canvas: { width: 1024, height: 1024 },
      background: '#ffffff00',
      fonts: [],
      nodes: [legacyPayload],
    });

    expect(parsed.nodes[0]).toMatchObject({
      kind: 'text',
      padding: {
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
      },
      gradientEnabled: false,
      secondaryFill: legacyTextItem.fill,
    });
  });

  it('opens text saved without a vertical alignment aligned to the top', () => {
    const { verticalAlign: ignoredVerticalAlign, ...legacyPayload } = createTextItem();
    void ignoredVerticalAlign;

    const parsed = parseProjectDocument({
      version: 2,
      canvas: { width: 1024, height: 1024 },
      background: '#ffffff00',
      fonts: [],
      nodes: [legacyPayload],
    });

    expect(parsed.nodes[0]).toHaveProperty('verticalAlign', 'top');
  });

  it('does not serialize selection into saved project files', () => {
    const document = createDefaultProjectDocument();
    document.nodes = [createRectangleItem({ id: 'selected-item' })];

    const serialized = JSON.parse(serializeProjectDocument(document));

    expect(serialized.selectedNodeIds).toBeUndefined();
  });

  it('defaults missing image crop data when loading older saved files', () => {
    const imageItem = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 40,
      originalHeight: 20,
    });
    const { crop: ignoredCrop, ...legacyPayload } = imageItem;
    void ignoredCrop;

    const parsed = parseProjectDocument({
      version: 2,
      canvas: { width: 1024, height: 1024 },
      background: '#ffffff00',
      fonts: [],
      nodes: [legacyPayload],
    });

    expect(parsed.nodes[0]).toMatchObject({
      kind: 'image',
      crop: {
        x: 0,
        y: 0,
        width: 40,
        height: 20,
      },
    });
  });

  it('defaults missing image mirror data when loading older saved files', () => {
    const imageItem = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 40,
      originalHeight: 20,
    });
    const { mirrorHorizontal: ignoredMirrorHorizontal, ...legacyPayload } = imageItem;
    void ignoredMirrorHorizontal;

    const parsed = parseProjectDocument({
      version: 2,
      canvas: { width: 1024, height: 1024 },
      background: '#ffffff00',
      fonts: [],
      nodes: [legacyPayload],
    });

    expect(parsed.nodes[0]).toMatchObject({
      kind: 'image',
      mirrorHorizontal: false,
    });
  });

  it('round-trips blurRadius through serialization and defaults missing blurRadius for legacy files', () => {
    const document = createDefaultProjectDocument();
    document.nodes = [createRectangleItem({ blurRadius: 15 })];

    const parsed = parseProjectDocument(JSON.parse(serializeProjectDocument(document)));
    expect(parsed.nodes[0]).toMatchObject({ blurRadius: 15 });

    // Legacy file without blurRadius should normalize to 0
    const legacy = createRectangleItem({ id: 'legacy-no-blur' });
    const { blurRadius: _, ...legacyPayload } = legacy;
    void _;
    const parsedLegacy = parseProjectDocument({
      version: 2,
      canvas: { width: 1024, height: 1024 },
      background: '#ffffff00',
      fonts: [],
      nodes: [legacyPayload],
    });
    expect(parsedLegacy.nodes[0]).toMatchObject({ blurRadius: 0 });
  });

  it('round-trips an ngon item and preserves the sides property', () => {
    const document = createDefaultProjectDocument();
    document.nodes = [createNgonItem({ sides: 5 })];

    const parsed = parseProjectDocument(JSON.parse(serializeProjectDocument(document)));

    expect(parsed.nodes[0]).toMatchObject({
      kind: 'ngon',
      sides: 5,
      gradientEnabled: false,
    });
  });

  it('opens an ngon saved with fewer than 3 sides, or a part of one, with whole sides from 3', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const parsed = parseProjectDocument(fileWith(createNgonItem({ sides: 2 }), createNgonItem({ sides: 5.5 })));

    expect(parsed.nodes.map((node) => (node.kind === 'ngon' ? node.sides : null))).toEqual([3, 5]);
  });

  it('round-trips a polygon item and preserves vertices, closed, and curveRadius', () => {
    const document = createDefaultProjectDocument();
    const vertices = [
      { x: 10, y: 10 },
      { x: 210, y: 10 },
      { x: 110, y: 190 },
    ];
    document.nodes = [createPolygonItem({ vertices, closed: false, curveRadius: 12 })];

    const parsed = parseProjectDocument(JSON.parse(serializeProjectDocument(document)));

    expect(parsed.nodes[0]).toMatchObject({
      kind: 'polygon',
      vertices,
      closed: false,
      curveRadius: 12,
    });
  });

  it('opens a file whose line was saved with start and end points as an open two-vertex polygon', () => {
    const { vertices, closed, curveRadius, fill, secondaryFill, gradientEnabled, gradientAngle, ...base } =
      createLineItem({ id: 'old-line', name: 'My line', stroke: '#112233ff', strokeWidth: 4 });
    void [vertices, closed, curveRadius, fill, secondaryFill, gradientEnabled, gradientAngle];
    const legacyLine = { ...base, kind: 'line', startX: 40, startY: 50, endX: 20, endY: 10 };

    const parsed = parseProjectDocument({
      version: 2,
      canvas: { width: 1024, height: 1024 },
      background: '#ffffff00',
      fonts: [],
      nodes: [legacyLine],
    });

    expect(parsed.nodes[0]).toMatchObject({
      id: 'old-line',
      kind: 'polygon',
      name: 'My line',
      closed: false,
      curveRadius: 0,
      stroke: '#112233ff',
      strokeWidth: 4,
      vertices: [
        { x: 40, y: 50 },
        { x: 20, y: 10 },
      ],
      x: 20,
      y: 10,
      width: 20,
      height: 40,
    });
    // It saves in the new shape and reopens unchanged.
    const reopened = parseProjectDocument(JSON.parse(serializeProjectDocument(parsed)));
    expect(reopened.nodes[0]).toEqual(parsed.nodes[0]);
    expect(serializeProjectDocument(parsed)).not.toContain('startX');
  });

  it('accepts a line with two vertices and rebuilds a closed polygon that arrives with two', () => {
    const document = createDefaultProjectDocument();
    const twoPoints = [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ];
    const closedPolygon = createPolygonItem();
    closedPolygon.vertices = twoPoints;
    document.nodes = [createLineItem({ vertices: twoPoints }), closedPolygon];

    const parsed = parseProjectDocument(JSON.parse(serializeProjectDocument(document)));

    expect(parsed.nodes[0]).toMatchObject({ kind: 'polygon', closed: false, vertices: twoPoints });
    expect(parsed.nodes[1]).toMatchObject({ kind: 'polygon', closed: true });
    expect((parsed.nodes[1] as typeof closedPolygon).vertices).toHaveLength(4);
  });

  it('opens a polygon saved with fewer than 2 vertices rebuilt from its box', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const polygon = createPolygonItem({ x: 10, y: 20, width: 30, height: 40 });
    polygon.vertices = [{ x: 0, y: 0 }];

    const parsed = parseProjectDocument(fileWith(polygon));

    expect(parsed.nodes[0]).toMatchObject({
      kind: 'polygon',
      vertices: [
        { x: 10, y: 20 },
        { x: 40, y: 20 },
        { x: 40, y: 60 },
        { x: 10, y: 60 },
      ],
    });
  });

  it('defaults missing gradient fields for legacy rectangle payloads', () => {
    const rectangle = createRectangleItem({ fill: '#123456ff' });
    const {
      secondaryFill: ignoredSecondaryFill,
      gradientEnabled: ignoredGradientEnabled,
      gradientAngle: ignoredGradientAngle,
      ...legacyPayload
    } = rectangle;
    void ignoredSecondaryFill;
    void ignoredGradientEnabled;
    void ignoredGradientAngle;

    const parsed = parseProjectDocument({
      version: 2,
      canvas: { width: 1024, height: 1024 },
      background: '#ffffff00',
      fonts: [],
      nodes: [legacyPayload],
    });

    expect(parsed.nodes[0]).toMatchObject({
      kind: 'rectangle',
      fill: '#123456ff',
      gradientEnabled: false,
      gradientAngle: 0,
      secondaryFill: '#123456ff',
    });
  });

  it('round-trips gradientAngle through serialization', () => {
    const document = createDefaultProjectDocument();
    document.nodes = [createRectangleItem({ gradientAngle: 45, gradientEnabled: true })];

    const parsed = parseProjectDocument(JSON.parse(serializeProjectDocument(document)));

    expect(parsed.nodes[0]).toMatchObject({
      kind: 'rectangle',
      gradientAngle: 45,
      gradientEnabled: true,
    });
  });

  it('round-trips the canvas name and defaults missing names to "Untitled canvas"', () => {
    const document = createDefaultProjectDocument();
    document.name = 'My Banner';

    const parsed = parseProjectDocument(JSON.parse(serializeProjectDocument(document)));
    expect(parsed.name).toBe('My Banner');

    const legacy = parseProjectDocument({
      version: 2,
      canvas: { width: 1024, height: 1024 },
      background: '#ffffff00',
      fonts: [],
      nodes: [],
    });
    expect(legacy.name).toBe('Untitled canvas');
  });

  it('opens a file whose scanlines layer was saved before opacity had its own setting', () => {
    const document = createDefaultProjectDocument();
    document.nodes = [createGeneratorItem('scanlines', 1024, 1024)];
    const file = JSON.parse(serializeProjectDocument(document));
    file.nodes[0].generatorParams = {
      generatorType: 'scanlines',
      scanlineColor: '#00000017',
      scanlineHeight: 1,
      scanlineSpacing: 4,
    };

    const parsed = parseProjectDocument(file);
    const node = parsed.nodes[0];
    if (node?.kind !== 'generator') {
      throw new Error('Expected generator node.');
    }

    expect(node.generatorParams).toMatchObject({
      generatorType: 'scanlines',
      scanlineColor: '#000000',
      opacity: 23 / 255,
    });
  });

  it('opens a file whose diagonal bands were saved before they were centered, on their old layout', () => {
    const document = createDefaultProjectDocument();
    document.nodes = [createGeneratorItem('bands', 1024, 1024)];
    const file = JSON.parse(serializeProjectDocument(document));
    delete file.nodes[0].generatorParams.stripeCentered;
    file.nodes[0].generatorParams.stripeOffset = -0.4;

    const parsed = parseProjectDocument(file);
    const node = parsed.nodes[0];
    if (node?.kind !== 'generator') {
      throw new Error('Expected generator node.');
    }

    expect(node.generatorParams).toMatchObject({
      generatorType: 'bands',
      stripeOffset: -0.4,
      stripeCentered: false,
    });
  });

  it('round-trips centered diagonal bands', () => {
    const document = createDefaultProjectDocument();
    document.nodes = [createGeneratorItem('bands', 1024, 1024)];

    const parsed = parseProjectDocument(JSON.parse(serializeProjectDocument(document)));
    const node = parsed.nodes[0];
    if (node?.kind !== 'generator') {
      throw new Error('Expected generator node.');
    }

    expect(node.generatorParams).toMatchObject({ generatorType: 'bands', stripeCentered: true });
  });

  // A decimal typed into a count box used to be saved as typed.
  it.each([
    ['bands', 'stripeCount'],
    ['burst', 'burstRays'],
    ['zigzags', 'count'],
    ['perspectiveGrid', 'perspectiveDepth'],
    ['perspectiveGrid', 'perspectiveRows'],
    ['scanlines', 'scanlineHeight'],
    ['scanlines', 'scanlineSpacing'],
    ['shapes', 'count'],
  ])('opens a file whose %s layer was saved with a decimal %s, rounded', (generatorType, key) => {
    const document = createDefaultProjectDocument();
    document.nodes = [createGeneratorItem(generatorType, 1024, 1024)];
    const file = JSON.parse(serializeProjectDocument(document));
    file.nodes[0].generatorParams[key] = 5.5;

    const parsed = parseProjectDocument(file);
    const node = parsed.nodes[0];
    if (node?.kind !== 'generator') {
      throw new Error('Expected generator node.');
    }

    expect(node.generatorParams).toMatchObject({ generatorType, [key]: 6 });
  });

  // A Shape Types toggle on two selected Shapes layers used to save only the
  // type it turned on as the whole set.
  it('opens a file whose Shapes layer was saved with only some Shape Types, the rest off', () => {
    const document = createDefaultProjectDocument();
    document.nodes = [createGeneratorItem('shapes', 1024, 1024)];
    const file = JSON.parse(serializeProjectDocument(document));
    file.nodes[0].generatorParams.shapeTypes = { circle: true };

    const parsed = parseProjectDocument(file);
    const node = parsed.nodes[0];
    if (node?.kind !== 'generator') {
      throw new Error('Expected generator node.');
    }

    expect(node.generatorParams).toMatchObject({
      generatorType: 'shapes',
      shapeTypes: { rect: false, diamond: false, triangle: false, circle: true, bar: false },
    });
  });

  // The schema validates and the normalizer fills defaults (docs/document-model.md).
  it('accepts only some Shape Types as saved, leaving the rest to the normalizer', () => {
    const layer = createGeneratorItem('shapes', 1024, 1024);
    const saved = JSON.parse(
      JSON.stringify([{ ...layer, generatorParams: { ...layer.generatorParams, shapeTypes: { circle: true } } }]),
    );
    vi.mocked(normalizeProjectDocument).mockImplementationOnce((document) => document as never);

    const [validated] = parseCanvasNodes(saved);

    expect(validated).toMatchObject({ generatorParams: { shapeTypes: { circle: true } } });
    expect(validated?.kind === 'generator' && validated.generatorParams).not.toHaveProperty('shapeTypes.rect');
  });

  it('pastes a generator layer that was copied with a decimal count, rounded', () => {
    const layer = createGeneratorItem('bands', 1024, 1024);
    const copied = JSON.parse(
      JSON.stringify([{ ...layer, generatorParams: { ...layer.generatorParams, stripeCount: 5.5 } }]),
    );

    const [pasted] = parseCanvasNodes(copied);
    if (pasted?.kind !== 'generator') {
      throw new Error('Expected generator node.');
    }

    expect(pasted.generatorParams).toMatchObject({ stripeCount: 6 });
  });

  it('keeps the locked and hidden state of a group through a saved file', () => {
    const document = createDefaultProjectDocument();
    document.nodes = [
      { ...createGroupNode([createRectangleItem()]), locked: true, hidden: true, opacity: 0.5 },
    ];

    const parsed = parseProjectDocument(JSON.parse(serializeProjectDocument(document)));

    expect(parsed.nodes[0]).toMatchObject({ kind: 'group', locked: true, hidden: true, opacity: 0.5 });
  });

  it('opens a group saved without a locked or hidden state as unlocked and visible', () => {
    const document = createDefaultProjectDocument();
    document.nodes = [createGroupNode([createRectangleItem()])];
    const file = JSON.parse(serializeProjectDocument(document));
    delete file.nodes[0].locked;
    delete file.nodes[0].hidden;

    const parsed = parseProjectDocument(file);

    expect(parsed.nodes[0]).toMatchObject({ kind: 'group', locked: false, hidden: false });
  });

  it('keeps the locked and hidden state of a pasted group, nested ones included', () => {
    const inner = { ...createGroupNode([createRectangleItem()]), hidden: true };
    const outer = { ...createGroupNode([inner, createRectangleItem()]), locked: true };

    const [pasted] = parseCanvasNodes(JSON.parse(JSON.stringify([outer])));
    if (pasted?.kind !== 'group') {
      throw new Error('Expected group node.');
    }

    expect(pasted).toMatchObject({ locked: true, hidden: false });
    expect(pasted.children[0]).toMatchObject({ kind: 'group', locked: false, hidden: true });
  });
});

// A file with a number out of range used to be
// refused. It now opens with the value moved into range, and one console line
// lists what moved.
describe('a file with a value out of range', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens with an opacity of 3 as 1, and says so in one console line', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const parsed = parseProjectDocument(fileWith(createRectangleItem({ name: 'Logo', opacity: 3 })));

    expect(parsed.nodes[0]).toMatchObject({ kind: 'rectangle', opacity: 1 });
    expect(warn.mock.calls).toEqual([
      ['Opened with 1 value out of range, each moved into range: rectangle "Logo" opacity.'],
    ]);
  });

  it('names every value that moved in the same one line', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const shapes = createGeneratorItem('shapes', 1024, 1024);

    parseProjectDocument(
      fileWith(
        createRectangleItem({ name: 'Logo', opacity: -1, strokeWidth: -4 }),
        { ...shapes, name: 'Confetti', generatorParams: { ...shapes.generatorParams, opacity: 3, count: -2 } },
      ),
    );

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toBe(
      'Opened with 4 values out of range, each moved into range: rectangle "Logo" opacity; ' +
        'rectangle "Logo" strokeWidth; generator "Confetti" generatorParams.count; ' +
        'generator "Confetti" generatorParams.opacity.',
    );
  });

  it('opens a Shapes layer with a count of 0 as saved, drawing nothing, without a word', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const shapes = createGeneratorItem('shapes', 1024, 1024);

    const parsed = parseProjectDocument(
      fileWith({ ...shapes, generatorParams: { ...shapes.generatorParams, count: 0 } }),
    );

    // 0 was always a count a file could hold; only less was refused.
    expect(parsed.nodes[0]).toMatchObject({ generatorParams: { generatorType: 'shapes', count: 0 } });
    expect(warn).not.toHaveBeenCalled();
  });

  it('opens a Shapes layer with a count below 0 as 0', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const shapes = createGeneratorItem('shapes', 1024, 1024);

    const parsed = parseProjectDocument(
      fileWith({ ...shapes, name: 'Confetti', generatorParams: { ...shapes.generatorParams, count: -3 } }),
    );

    expect(parsed.nodes[0]).toMatchObject({ generatorParams: { generatorType: 'shapes', count: 0 } });
    expect(warn.mock.calls).toEqual([
      ['Opened with 1 value out of range, each moved into range: generator "Confetti" generatorParams.count.'],
    ]);
  });

  it('pastes a copied layer with a value out of range the same way', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const [pasted] = parseCanvasNodes(JSON.parse(JSON.stringify([createTextItem({ name: 'Title', fontSize: -12 })])));

    expect(pasted).toMatchObject({ kind: 'text', fontSize: 1 });
    expect(warn).toHaveBeenCalledOnce();
  });

  it('says nothing when every value is in range', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const document = createDefaultProjectDocument();
    document.nodes = [createRectangleItem(), createGeneratorItem('shapes', 2048, 2048)];

    parseProjectDocument(JSON.parse(serializeProjectDocument(document)));

    expect(warn).not.toHaveBeenCalled();
  });
});

// The schema asks a generator layer's settings only for a known type; each
// setting is then built from its field in the generator's field list.
describe('a generator layer opened from its field list', () => {
  const fields = getAllGenerators().flatMap((spec) =>
    spec.fields.map((field) => ({ type: spec.type, key: field.key, field, defaults: spec.createDefaultParams() })),
  );
  const savedSettings = (type: string, settings: Record<string, unknown>) => {
    const layer = createGeneratorItem(type, 1024, 1024);
    return fileWith({ ...layer, generatorParams: { ...layer.generatorParams, ...settings } });
  };
  const openedSettings = (file: unknown): Record<string, unknown> => {
    const [node] = parseProjectDocument(file).nodes;
    if (node?.kind !== 'generator') throw new Error('Expected a generator layer.');
    return { ...node.generatorParams };
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(getAllGenerators().map((spec) => ({ type: spec.type, defaults: spec.createDefaultParams() })))(
    'opens a $type layer with its default settings as they are',
    ({ type, defaults }) => {
      expect(openedSettings(savedSettings(type, {}))).toEqual(defaults);
    },
  );

  // An on/off set is the exception: an option it lacks is off (see below).
  const settingFields = fields.filter(({ field }) => field.type !== 'toggleGroup');
  // A saved setting that is missing or of the wrong type reads as the default
  // it was drawn with, where a new layer's default has changed since (B85).
  const savedLayerDefaults: Record<string, Record<string, unknown>> = {
    // A grid saved before Back height existed takes it from the Horizon it was drawn with, by default 0.62.
    perspectiveGrid: { perspectiveNear: 0, perspectiveBackHeight: -0.24 },
  };
  const openedDefaults = (type: string, key: string, defaults: Record<string, unknown>) =>
    key in (savedLayerDefaults[type] ?? {}) ? { ...defaults, [key]: savedLayerDefaults[type]![key] } : defaults;

  it.each(settingFields)('opens a $type layer saved without $key with its default', ({ type, key, defaults }) => {
    const layer = createGeneratorItem(type, 1024, 1024);
    const settings: Record<string, unknown> = { ...layer.generatorParams };
    delete settings[key];

    expect(openedSettings(fileWith({ ...layer, generatorParams: settings }))).toEqual(openedDefaults(type, key, defaults));
  });

  it.each(settingFields)(
    'opens a $type layer whose $key is not of its type with its default, and says so',
    ({ type, key, defaults, field }) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      // An on/off setting takes true; any other is of the wrong type with it.
      const wrong = field.type === 'checkbox' ? 'true' : true;

      expect(openedSettings(savedSettings(type, { [key]: wrong }))).toEqual(openedDefaults(type, key, defaults));
      expect(warn).toHaveBeenCalledOnce();
      expect(warn.mock.calls[0]?.[0]).toMatch(
        new RegExp(`^Opened with 1 setting of the wrong type, each read as missing: generator ".+" generatorParams\\.${key}\\.$`),
      );
    },
  );

  it('opens a Vignette whose Shape is no shape it has as a Circle, and says so', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const vignette = createGeneratorItem('vignette', 1024, 1024);

    const opened = openedSettings(
      fileWith({ ...vignette, name: 'Dark', generatorParams: { ...vignette.generatorParams, vignetteShape: 'oval' } }),
    );

    expect(opened).toMatchObject({ vignetteShape: 'circle' });
    expect(warn.mock.calls.map(([message]) => message)).toEqual([
      'Opened with 1 setting of the wrong type, each read as missing: generator "Dark" generatorParams.vignetteShape.',
    ]);
  });

  it('names a wrong-typed setting in a line of its own, beside the values moved into range', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const shapes = createGeneratorItem('shapes', 1024, 1024);
    const defaults: Record<string, unknown> = { ...shapes.generatorParams };

    const opened = openedSettings(
      fileWith({ ...shapes, name: 'Confetti', generatorParams: { ...shapes.generatorParams, count: '7', opacity: 3 } }),
    );

    expect(opened).toMatchObject({ count: defaults.count, opacity: 1 });
    expect(warn.mock.calls).toEqual([
      ['Opened with 1 value out of range, each moved into range: generator "Confetti" generatorParams.opacity.'],
      ['Opened with 1 setting of the wrong type, each read as missing: generator "Confetti" generatorParams.count.'],
    ]);
  });

  it('names a Shape Types set that is not one, or an option in it that is not on or off, but not a missing option', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const layer = createGeneratorItem('shapes', 1024, 1024);
    const named = (shapeTypes: unknown) =>
      fileWith({ ...layer, name: 'Confetti', generatorParams: { ...layer.generatorParams, shapeTypes } });

    openedSettings(named('circle'));
    openedSettings(named({ rect: true, diamond: 'yes', triangle: false, circle: 1, bar: false }));
    openedSettings(named({ circle: true }));

    expect(warn.mock.calls).toEqual([
      ['Opened with 1 setting of the wrong type, each read as missing: generator "Confetti" generatorParams.shapeTypes.'],
      [
        'Opened with 2 settings of the wrong type, each read as missing: generator "Confetti" ' +
          'generatorParams.shapeTypes.diamond; generator "Confetti" generatorParams.shapeTypes.circle.',
      ],
    ]);
  });

  it('names a wrong-typed setting an older file lacks, which opens as a file without it does', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bands = createGeneratorItem('bands', 1024, 1024);
    const scanlines = createGeneratorItem('scanlines', 1024, 1024);

    const [openedBands, openedScanlines] = parseProjectDocument(
      fileWith(
        { ...bands, name: 'Stripes', generatorParams: { ...bands.generatorParams, stripeCentered: 'yes' } },
        {
          ...scanlines,
          name: 'Lines',
          generatorParams: { ...scanlines.generatorParams, scanlineColor: '#00000080', opacity: '0.5' },
        },
      ),
    ).nodes;

    expect(openedBands).toMatchObject({ generatorParams: { stripeCentered: false } });
    expect(openedScanlines).toMatchObject({ generatorParams: { scanlineColor: '#000000' } });
    expect(warn.mock.calls).toEqual([
      [
        'Opened with 2 settings of the wrong type, each read as missing: generator "Stripes" ' +
          'generatorParams.stripeCentered; generator "Lines" generatorParams.opacity.',
      ],
    ]);
  });

  it('says nothing of a setting an older file lacks', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bands = createGeneratorItem('bands', 1024, 1024);
    const { stripeCentered: ignoredStripeCentered, ...withoutCentered } = { ...bands.generatorParams, stripeCentered: true };
    void ignoredStripeCentered;

    parseProjectDocument(fileWith({ ...bands, generatorParams: withoutCentered }));

    expect(warn).not.toHaveBeenCalled();
  });

  it.each(fields.filter(({ field }) => field.fileMin !== undefined))(
    'opens a $type layer whose $key is below its range at the bottom of it, and says so',
    ({ type, key, field }) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      expect(openedSettings(savedSettings(type, { [key]: (field.fileMin ?? 0) - 1 }))).toMatchObject({
        [key]: field.fileMin,
      });
      expect(warn.mock.calls[0]?.[0]).toContain(`generatorParams.${key}`);
    },
  );

  it.each(fields.filter(({ field }) => field.fileMax !== undefined))(
    'opens a $type layer whose $key is above its range at the top of it, and says so',
    ({ type, key, field }) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      expect(openedSettings(savedSettings(type, { [key]: (field.fileMax ?? 0) + 1 }))).toMatchObject({
        [key]: field.fileMax,
      });
      expect(warn.mock.calls[0]?.[0]).toContain(`generatorParams.${key}`);
    },
  );

  it('drops a setting no field declares', () => {
    expect(openedSettings(savedSettings('noise', { sparkle: 3 }))).toEqual(
      createGeneratorItem('noise', 1024, 1024).generatorParams,
    );
  });

  it('drops a Shape Type no option declares, and turns off every Shape Type of a set that is missing or not one', () => {
    const allOff = { rect: false, diamond: false, triangle: false, circle: false, bar: false };
    const layer = createGeneratorItem('shapes', 1024, 1024);
    const { shapeTypes: ignoredShapeTypes, ...withoutShapeTypes } = { ...layer.generatorParams, shapeTypes: {} };
    void ignoredShapeTypes;
    expect(openedSettings(fileWith({ ...layer, generatorParams: withoutShapeTypes })).shapeTypes).toEqual(allOff);

    expect(
      openedSettings(savedSettings('shapes', { shapeTypes: { circle: true, hexagon: true } })).shapeTypes,
    ).toEqual({ rect: false, diamond: false, triangle: false, circle: true, bar: false });
    expect(openedSettings(savedSettings('shapes', { shapeTypes: 'circle' })).shapeTypes).toEqual(allOff);
  });

  it('keeps a seed override of null or a number', () => {
    expect(openedSettings(savedSettings('noise', { seedOverride: null })).seedOverride).toBeNull();
    expect(openedSettings(savedSettings('noise', { seedOverride: 42 })).seedOverride).toBe(42);
  });

  // B86: the inspector shows 0 as no override and writes none for it, so a
  // file's 0 or negative number, which only a hand-edited or foreign file
  // holds, is none too, in place of a pattern drawn from seed 0.
  it.each(['noise', 'shapes', 'bands', 'zigzags'] as const)(
    'reads a %s seed override of 0 or below as none',
    (generatorType) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(openedSettings(savedSettings(generatorType, { seedOverride: 0 })).seedOverride).toBeNull();
      // It is said on opening, among the values that moved.
      expect(warn.mock.calls).toEqual([[expect.stringMatching(/^Opened with 1 value out of range.*generatorParams\.seedOverride\.$/)]]);
      expect(openedSettings(savedSettings(generatorType, { seedOverride: -3 })).seedOverride).toBeNull();
      expect(openedSettings(savedSettings(generatorType, { seedOverride: 0.5 })).seedOverride).toBe(0.5);
      warn.mockRestore();
    },
  );

  it('refuses a layer of a generator that does not exist', () => {
    expect(() => parseProjectDocument(savedSettings('noise', { generatorType: 'sparkles' }))).toThrow();
  });
});

// Items once carried a zIndex, numbered from the order of the document. No
// build wrote it to a file, but a file may hold one.
describe('a file whose items hold a zIndex', () => {
  it('opens in the order of the document, without one, and saves without one', () => {
    const front = { ...createTextItem({ id: 'front' }), zIndex: 0 };
    const file = fileWith(
      { ...createRectangleItem({ id: 'back' }), zIndex: 7 },
      { ...createGroupNode([front]), id: 'group' },
    );

    const opened = parseProjectDocument(file);

    expect(opened.nodes.map((node) => node.id)).toEqual(['back', 'group']);
    expect(JSON.stringify(opened)).not.toContain('zIndex');
    expect(serializeProjectDocument(opened)).not.toContain('zIndex');
  });
});

/** A project file holding `nodes`, as JSON would give it. */
function fileWith(...nodes: object[]): unknown {
  return JSON.parse(
    JSON.stringify({ version: 2, canvas: { width: 1024, height: 1024 }, background: '#ffffff00', fonts: [], nodes }),
  );
}
