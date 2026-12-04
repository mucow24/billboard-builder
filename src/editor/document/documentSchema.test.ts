import { describe, expect, it, vi } from 'vitest';

import {
  createDefaultProjectDocument,
  createLineItem,
  createGeneratorItem,
  createGroupNode,
  createImageItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from './documentDefaults';
import { normalizeProjectDocument } from './documentNormalizer';
import { parseCanvasNodes, parseProjectDocument, serializeProjectDocument } from './documentSchema';

// Passes through to the real normalizer; a test can skip it once to see what
// the schema alone makes of a file.
vi.mock('./documentNormalizer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./documentNormalizer')>();
  return { ...actual, normalizeProjectDocument: vi.fn(actual.normalizeProjectDocument) };
});

describe('document schema', () => {
  it('round-trips a valid recursive project document and preserves node order', () => {
    const document = createDefaultProjectDocument();
    const firstItem = createRectangleItem({ zIndex: 4 });
    const secondItem = createRectangleItem({ zIndex: 2 });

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
            id: '',
            name: '',
            opacity: 1,
            children: [],
          },
        ],
      })
    ).toThrow();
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
      },
    });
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

  it('rejects ngon items with fewer than 3 sides', () => {
    const ngon = createNgonItem({ sides: 2 });

    expect(() =>
      parseProjectDocument({
        version: 2,
        canvas: { width: 1024, height: 1024 },
        background: '#ffffff00',
        fonts: [],
        nodes: [ngon],
      })
    ).toThrow();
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

  it('rejects polygon items with fewer than 2 vertices', () => {
    const polygon = createPolygonItem();
    polygon.vertices = [{ x: 0, y: 0 }];

    expect(() =>
      parseProjectDocument({
        version: 2,
        canvas: { width: 1024, height: 1024 },
        background: '#ffffff00',
        fonts: [],
        nodes: [polygon],
      })
    ).toThrow();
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

  // The schema validates and the normalizer fills defaults (ARCHITECTURE.md).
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
