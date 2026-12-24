import { describe, expect, it } from 'vitest';

import {
  createEllipseItem,
  createGeneratorItem,
  createImageItem,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
  MAX_CANVAS_DIMENSION,
  MIN_LINE_STROKE_WIDTH,
} from './documentDefaults';
import { createGroupNode } from './sceneGraph';
import {
  normalizeProjectDocument,
} from './documentNormalizer';
import type { GeneratorCanvasItem, ImageCanvasItem } from './documentTypes';
import { getAllGenerators } from '../generators';
import type { BandsGeneratorParams } from '../generators/bandsGenerator';
import { horizonShare } from '../generators/perspectiveGridGenerator';
import { rgba } from '../color/colorUtils';

describe('document normalizer', () => {
  describe('item scale', () => {
    const legacyLine = {
      ...createLineItem(),
      kind: 'line',
      startX: 10,
      startY: 20,
      endX: 110,
      endY: 60,
    };
    const itemsOfEveryKind: [string, unknown][] = [
      ['text', createTextItem()],
      [
        'image',
        createImageItem({
          src: 'data:image/png;base64,AAA',
          mimeType: 'image/png',
          originalWidth: 400,
          originalHeight: 200,
        }),
      ],
      ['rectangle', createRectangleItem()],
      ['ellipse', createEllipseItem()],
      ['n-gon', createNgonItem()],
      ['polygon', createPolygonItem()],
      ['line', createLineItem()],
      ['line in the old format', legacyLine],
      ['generator', createGeneratorItem('scanlines', 1024, 1024)],
    ];
    const normalizeWithScale = (item: unknown, scaleX: number, scaleY: number) =>
      normalizeProjectDocument({
        version: 2,
        nodes: [{ ...(item as object), scaleX, scaleY } as never],
        fonts: [],
      }).nodes[0] as { scaleX: number; scaleY: number };

    it.each(itemsOfEveryKind)('never leaves a %s with a negative or zero scale', (_kind, item) => {
      for (const [scaleX, scaleY] of [
        [-1, 1],
        [1, -1],
        [-0.5, -2],
        [0, 1],
        [1, 0],
        [-0, 0],
      ]) {
        const normalized = normalizeWithScale(item, scaleX, scaleY);
        expect(normalized.scaleX).toBeGreaterThan(0);
        expect(normalized.scaleY).toBeGreaterThan(0);
      }
    });

    it('keeps the size a negative scale gives and drops its sign', () => {
      const rectangle = createRectangleItem({ x: 300, y: 100, width: 200, height: 50 });

      expect(normalizeWithScale(rectangle, -1, 1)).toMatchObject({
        x: 300,
        y: 100,
        width: 200,
        height: 50,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
      });
      expect(normalizeWithScale(rectangle, -0.5, -2)).toMatchObject({ scaleX: 0.5, scaleY: 2 });
    });

    it('reads a scale of 0 as 1, like a scale that is not a number', () => {
      const rectangle = createRectangleItem();

      expect(normalizeWithScale(rectangle, 0, -0)).toMatchObject({ scaleX: 1, scaleY: 1 });
      expect(normalizeWithScale(rectangle, Number.NaN, Number.NEGATIVE_INFINITY)).toMatchObject({
        scaleX: 1,
        scaleY: 1,
      });
    });

    it('keeps a positive scale as it is', () => {
      expect(normalizeWithScale(createRectangleItem(), 0.01, 2.5)).toMatchObject({
        scaleX: 0.01,
        scaleY: 2.5,
      });
    });
  });

  it('pins the scale of a polygon or line at 1: its vertices are its size', () => {
    const vertices = [
      { x: 100, y: 100 },
      { x: 300, y: 100 },
      { x: 300, y: 200 },
      { x: 100, y: 200 },
    ];
    const polygon = { ...createPolygonItem(), vertices, scaleX: 0.5, scaleY: 2 };
    const line = { ...createLineItem(), vertices: [vertices[0], vertices[2]], scaleX: 0.5 };
    const [normalizedPolygon, normalizedLine] = normalizeProjectDocument({
      nodes: [polygon, line],
    }).nodes;

    const box = { x: 100, y: 100, width: 200, height: 100, scaleX: 1, scaleY: 1 };
    expect(normalizedPolygon).toMatchObject({ vertices, ...box });
    expect(normalizedLine).toMatchObject(box);
  });

  it('pins the scale of a generator at 1: it covers the canvas whatever its box says', () => {
    const generator = { ...createGeneratorItem('scanlines', 800, 600), scaleX: 2, scaleY: 0.5 };
    const [normalized] = normalizeProjectDocument({
      canvas: { width: 800, height: 600 },
      nodes: [generator],
    }).nodes;

    expect(normalized).toMatchObject({ width: 800, height: 600, scaleX: 1, scaleY: 1 });
  });

  it('sizes a generator to the canvas, whatever size its box was saved at', () => {
    const generator = createGeneratorItem('scanlines', 1024, 512);
    const [normalized] = normalizeProjectDocument({
      canvas: { width: 2048, height: 2048 },
      nodes: [generator],
    }).nodes;

    expect(normalized).toMatchObject({ width: 2048, height: 2048 });
  });

  it('derives a canonical image source transform from legacy crop data', () => {
    const imageItem = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 160,
      originalHeight: 90,
      width: 80,
      height: 45,
    });
    imageItem.crop = {
      x: 20,
      y: 10,
      width: 80,
      height: 45,
    };
    const legacyImageItem = {
      ...imageItem,
      sourceTransform: undefined,
    } as unknown as ImageCanvasItem;

    const normalized = normalizeProjectDocument({
      version: 2,
      nodes: [legacyImageItem],
      fonts: [],
    });

    expect(normalized.nodes[0]).toMatchObject({
      kind: 'image',
      crop: {
        x: 20,
        y: 10,
        width: 80,
        height: 45,
      },
      sourceTransform: {
        x: -20,
        y: -10,
        width: 160,
        height: 90,
        rotation: 0,
      },
    });
  });

  it('derives a mirrored canonical image source transform from legacy crop data', () => {
    const imageItem = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 160,
      originalHeight: 90,
      width: 80,
      height: 45,
    });
    imageItem.crop = {
      x: 20,
      y: 10,
      width: 80,
      height: 45,
    };
    imageItem.mirrorHorizontal = true;
    const legacyImageItem = {
      ...imageItem,
      sourceTransform: undefined,
    } as unknown as ImageCanvasItem;

    const normalized = normalizeProjectDocument({
      version: 2,
      nodes: [legacyImageItem],
      fonts: [],
    });

    expect(normalized.nodes[0]).toMatchObject({
      kind: 'image',
      mirrorHorizontal: true,
      sourceTransform: {
        x: -60,
        y: -10,
        width: 160,
        height: 90,
        rotation: 0,
      },
    });
  });

  it('reads an image saved without Saturation as 100, and keeps Saturation within 0 to 200', () => {
    const imageWith = (saturation: unknown) => {
      const image = createImageItem({ src: 'data:image/png;base64,AAA', mimeType: 'image/png', originalWidth: 40, originalHeight: 20 });
      const adjustments: Record<string, unknown> = { brightness: 100, contrast: 50, tintColor: '#ffffff', tintStrength: 0 };
      if (saturation !== undefined) adjustments.saturation = saturation;
      return { ...image, adjustments } as unknown as ImageCanvasItem;
    };
    const saturationOf = (saturation: unknown) => {
      const notes: string[] = [];
      const [node] = normalizeProjectDocument({ version: 2, nodes: [imageWith(saturation)] }, (field) => notes.push(field)).nodes;
      return { saturation: node?.kind === 'image' ? node.adjustments.saturation : null, notes };
    };

    expect(saturationOf(undefined)).toEqual({ saturation: 100, notes: [] });
    expect(saturationOf(0)).toEqual({ saturation: 0, notes: [] });
    expect(saturationOf(165)).toEqual({ saturation: 165, notes: [] });
    expect(saturationOf(250)).toEqual({ saturation: 200, notes: ['image "Image" adjustments.saturation'] });
    expect(saturationOf(-5)).toEqual({ saturation: 0, notes: ['image "Image" adjustments.saturation'] });
    expect(saturationOf(Number.NaN).saturation).toBe(100);
    expect(saturationOf('150').saturation).toBe(100);
  });

  it('normalizes recursive node ordering, shadows, image adjustments, and font entries', () => {
    const imageItem = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 40,
      originalHeight: 20,
    });
    imageItem.adjustments = {
      brightness: 250,
      contrast: -10,
      tintColor: '',
      tintStrength: 999,
      saturation: 250,
    };
    imageItem.crop = {
      x: -5,
      y: 10,
      width: 100,
      height: 0,
    };
    imageItem.mirrorHorizontal = true;

    const textItem = createTextItem({
      fontFamily: 'System Sans',
    });
    textItem.padding = { top: -4, right: Number.POSITIVE_INFINITY, bottom: 12, left: -2 };

    const group = createGroupNode([
      textItem,
      createLineItem(),
    ]);
    group.opacity = 3;

    const normalized = normalizeProjectDocument({
      version: 2,
      nodes: [
        {
          ...createRectangleItem(),
          shadow: { color: '#000000ff' } as never,
        },
        imageItem,
        group,
      ],
      fonts: [
        { family: 'System Sans', sourceName: 'system', kind: 'system' },
        { family: 123 as unknown as string, sourceName: 'broken', kind: 'uploaded' },
      ],
    });

    expect(normalized.nodes[0]).toMatchObject({
      kind: 'rectangle',
      shadow: {
        color: '#000000ff',
        blur: 0,
        offsetX: 0,
        offsetY: 0,
        opacity: 0,
      },
    });
    expect(normalized.nodes[1]).toMatchObject({
      kind: 'image',
      crop: {
        x: 0,
        y: 10,
        width: 40,
        height: 1,
      },
      adjustments: {
        brightness: 200,
        contrast: 0,
        tintColor: '#ffffff',
        tintStrength: 100,
        saturation: 200,
      },
      mirrorHorizontal: true,
    });
    expect(normalized.nodes[2]).toMatchObject({
      kind: 'group',
      opacity: 1,
    });
    if (normalized.nodes[2]?.kind !== 'group') {
      throw new Error('Expected normalized group node.');
    }
    expect(normalized.nodes[2].children[0]).toMatchObject({
      kind: 'text',
      padding: { top: -4, right: 0, bottom: 12, left: -2 },
    });
    expect(normalized.nodes[2].children[1]).toMatchObject({
      kind: 'polygon',
      closed: false,
    });
    expect(normalized.fonts).toEqual([
      { family: 'System Sans', sourceName: 'system', kind: 'system' },
    ]);
  });

  it('keeps only font references that are still used by text nodes', () => {
    const posterText = createTextItem({
      id: 'poster-text',
      fontFamily: 'Poster Sans',
    });
    const systemText = createTextItem({
      id: 'system-text',
      fontFamily: 'Arial',
      x: 360,
    });

    const normalized = normalizeProjectDocument({
      version: 2,
      nodes: [posterText, systemText],
      fonts: [
        { family: 'Poster Sans', sourceName: 'PosterSans-Regular.ttf', kind: 'uploaded' },
        { family: 'Ghost Font', sourceName: 'GhostFont-Regular.ttf', kind: 'bundled' },
        { family: 'Arial', sourceName: 'Arial', kind: 'system' },
      ],
    });

    expect(normalized.fonts).toEqual([
      { family: 'Poster Sans', sourceName: 'PosterSans-Regular.ttf', kind: 'uploaded' },
      { family: 'Arial', sourceName: 'Arial', kind: 'system' },
    ]);
  });

  it('keeps or drops all the font references of a family together', () => {
    const posterFiles = [
      { family: 'Poster Sans', sourceName: 'PosterSans-Bold.ttf', kind: 'uploaded' as const },
      { family: 'Poster Sans', sourceName: 'PosterSans-Regular.ttf', kind: 'uploaded' as const },
    ];
    const ghostFiles = [
      { family: 'Ghost Font', sourceName: 'GhostFont-Bold.ttf', kind: 'uploaded' as const },
      { family: 'Ghost Font', sourceName: 'GhostFont-Regular.ttf', kind: 'uploaded' as const },
    ];

    const normalized = normalizeProjectDocument({
      version: 2,
      nodes: [createTextItem({ id: 'poster-text', fontFamily: 'Poster Sans' })],
      fonts: [posterFiles[0], ghostFiles[0], posterFiles[1], ghostFiles[1]],
    });

    expect(normalized.fonts).toEqual(posterFiles);
  });

  it('keeps the references of the heavier weights of a typeface while text in it is bold', () => {
    const light = { family: 'Poster Sans Light', sourceName: 'PosterSans-Light.ttf', kind: 'uploaded' as const };
    const semiBold = { family: 'Poster Sans SemiBold', sourceName: 'PosterSans-SemiBold.ttf', kind: 'uploaded' as const };
    const thin = { family: 'Poster Sans Thin', sourceName: 'PosterSans-Thin.ttf', kind: 'uploaded' as const };
    const fontsOf = (text: Parameters<typeof createTextItem>[0]) =>
      normalizeProjectDocument({
        version: 2,
        nodes: [createTextItem({ id: 'poster-text', fontFamily: 'Poster Sans Light', ...text })],
        fonts: [light, semiBold, thin],
      }).fonts;

    expect(fontsOf({ fontWeight: 'bold' })).toEqual([light, semiBold]);
    expect(fontsOf({ text: 'Grand <b>opening</b>' })).toEqual([light, semiBold]);
    expect(fontsOf({})).toEqual([light]);
  });

  // B54: with nothing heavier than Bold in the typeface, bold Medium text is drawn in the base family's Bold face.
  it("keeps the base family's reference while text in a weight below Bold is bold", () => {
    const medium = { family: 'Poster Sans Medium', sourceName: 'PosterSans-Medium.ttf', kind: 'uploaded' as const };
    const boldFace = { family: 'Poster Sans', sourceName: 'PosterSans-Bold.ttf', kind: 'uploaded' as const };
    const fontsOf = (text: Parameters<typeof createTextItem>[0]) =>
      normalizeProjectDocument({
        version: 2,
        nodes: [createTextItem({ id: 'poster-text', fontFamily: 'Poster Sans Medium', ...text })],
        fonts: [medium, boldFace],
      }).fonts;

    expect(fontsOf({ fontWeight: 'bold' })).toEqual([medium, boldFace]);
    expect(fontsOf({ text: 'Grand <b>opening</b>' })).toEqual([medium, boldFace]);
    expect(fontsOf({})).toEqual([medium]);
  });

  it('opens an ellipse saved before arcs whole and closed, and keeps its arc length between 0.1 and 360', () => {
    const older: Partial<ReturnType<typeof createEllipseItem>> = createEllipseItem();
    delete older.arcLength;
    delete older.arcClosed;
    const nodesOf = (...nodes: unknown[]) =>
      normalizeProjectDocument({ version: 2, nodes: nodes as never[], fonts: [] }).nodes;

    expect(nodesOf(older)[0]).toMatchObject({ arcLength: 360, arcClosed: true });
    expect(
      nodesOf(
        createEllipseItem({ arcLength: 0, arcClosed: false }),
        createEllipseItem({ arcLength: 400 }),
        createEllipseItem({ arcLength: 90 }),
      ),
    ).toEqual([
      expect.objectContaining({ arcLength: 0.1, arcClosed: false }),
      expect.objectContaining({ arcLength: 360 }),
      expect.objectContaining({ arcLength: 90 }),
    ]);
  });

  it("keeps an open ellipse's stroke above 0, as a line's, and lets a closed one drop it", () => {
    const nodesOf = (...nodes: unknown[]) =>
      normalizeProjectDocument({ version: 2, nodes: nodes as never[], fonts: [] }).nodes;
    expect(
      nodesOf(
        createEllipseItem({ arcLength: 90, arcClosed: false, strokeWidth: 0 }),
        createEllipseItem({ arcLength: 90, arcClosed: false, strokeWidth: 0.5 }),
        createEllipseItem({ arcLength: 90, strokeWidth: 0 }),
      ),
    ).toEqual([
      expect.objectContaining({ strokeWidth: MIN_LINE_STROKE_WIDTH }),
      expect.objectContaining({ strokeWidth: 0.5 }),
      expect.objectContaining({ strokeWidth: 0 }),
    ]);
  });

  it('defaults missing blurRadius to zero and preserves valid values', () => {
    const rectangle = createRectangleItem();
    const withBlur = { ...rectangle, blurRadius: 10 };
    const withoutBlur = { ...rectangle } as Record<string, unknown>;
    delete withoutBlur.blurRadius;

    const normalizedWithBlur = normalizeProjectDocument({
      version: 2,
      nodes: [withBlur],
      fonts: [],
    });
    expect(normalizedWithBlur.nodes[0]).toMatchObject({ blurRadius: 10 });

    const normalizedWithout = normalizeProjectDocument({
      version: 2,
      nodes: [withoutBlur as never],
      fonts: [],
    });
    expect(normalizedWithout.nodes[0]).toMatchObject({ blurRadius: 0 });
  });

  it('gives text saved before it had underline and strikethrough neither, and keeps them where set', () => {
    const text = createTextItem();
    const saved = { ...text } as Record<string, unknown>;
    delete saved.underline;
    delete saved.strikethrough;

    const normalize = (node: unknown) =>
      normalizeProjectDocument({ version: 2, nodes: [node as never], fonts: [] }).nodes[0];

    expect(normalize(saved)).toMatchObject({ underline: false, strikethrough: false });
    expect(normalize({ ...text, underline: true })).toMatchObject({ underline: true, strikethrough: false });
    expect(normalize({ ...text, strikethrough: true })).toMatchObject({ underline: false, strikethrough: true });
  });

  it('gives text saved before it had an outline none, and keeps a valid one', () => {
    const text = createTextItem();
    const saved = { ...text } as Record<string, unknown>;
    delete saved.stroke;
    delete saved.strokeWidth;

    const normalize = (node: unknown) =>
      normalizeProjectDocument({ version: 2, nodes: [node as never], fonts: [] }).nodes[0];

    expect(normalize(saved)).toMatchObject({ stroke: '#000000ff', strokeWidth: 0 });
    expect(normalize({ ...text, stroke: '#ff8800cc', strokeWidth: 7.5 })).toMatchObject({
      stroke: '#ff8800cc',
      strokeWidth: 7.5,
    });
    expect(normalize({ ...text, strokeWidth: -4 })).toMatchObject({ strokeWidth: 0 });
    expect(normalize({ ...text, strokeWidth: Number.NaN })).toMatchObject({ strokeWidth: 0 });
  });

  it('keeps any finite line height, zero and negative included', () => {
    const text = createTextItem();
    const normalize = (node: unknown) =>
      normalizeProjectDocument({ version: 2, nodes: [node as never], fonts: [] }).nodes[0];

    expect(normalize({ ...text, lineHeight: 0 })).toMatchObject({ lineHeight: 0 });
    expect(normalize({ ...text, lineHeight: -1.5 })).toMatchObject({ lineHeight: -1.5 });
    expect(normalize({ ...text, lineHeight: 12 })).toMatchObject({ lineHeight: 12 });
    expect(normalize({ ...text, lineHeight: Number.NaN })).toMatchObject({ lineHeight: 1 });
  });

  it('lets a line be thinner than 1 but never 0, and a closed polygon drop its outline', () => {
    const normalize = (node: unknown) =>
      normalizeProjectDocument({ version: 2, nodes: [node as never], fonts: [] }).nodes[0];

    expect(normalize(createLineItem({ strokeWidth: 0.5 }))).toMatchObject({ strokeWidth: 0.5 });
    expect(normalize(createLineItem({ strokeWidth: 0 }))).toMatchObject({
      strokeWidth: MIN_LINE_STROKE_WIDTH,
    });
    expect(normalize(createLineItem({ strokeWidth: -3 }))).toMatchObject({
      strokeWidth: MIN_LINE_STROKE_WIDTH,
    });
    expect(normalize(createPolygonItem({ strokeWidth: 0 }))).toMatchObject({ strokeWidth: 0 });
  });

  it('re-derives the polygon AABB from its vertices and defaults closed/curveRadius', () => {
    const polygon = createPolygonItem({
      vertices: [
        { x: 50, y: 30 },
        { x: 250, y: 30 },
        { x: 150, y: 210 },
      ],
    });
    // Simulate a legacy payload missing the newer fields and carrying a stale box.
    const legacy = {
      ...polygon,
      x: 0,
      y: 0,
      width: 5,
      height: 5,
      closed: undefined,
      curveRadius: undefined,
    };

    const normalized = normalizeProjectDocument({
      version: 2,
      nodes: [legacy as never],
      fonts: [],
    });

    expect(normalized.nodes[0]).toMatchObject({
      x: 50,
      y: 30,
      width: 200,
      height: 180,
      closed: true,
      curveRadius: 0,
      rotation: 0,
    });
  });

  it('rebuilds a rectangle ring when polygon vertices degenerate below the floor', () => {
    const polygon = createPolygonItem();
    const broken = { ...polygon, vertices: [{ x: 1, y: 2 }] };

    const normalized = normalizeProjectDocument({
      version: 2,
      nodes: [broken as never],
      fonts: [],
    });

    const item = normalized.nodes[0] as typeof polygon;
    expect(item.vertices).toHaveLength(4);
    expect(item.vertices[0]).toEqual({ x: item.x, y: item.y });
  });

  it('rebuilds an open polygon from the diagonal of its box when its vertices degenerate below two', () => {
    const line = createLineItem();
    const broken = { ...line, x: 30, y: 40, width: 120, height: 60, vertices: [{ x: 1, y: 2 }] };

    const normalized = normalizeProjectDocument({ version: 2, nodes: [broken as never], fonts: [] });

    expect(normalized.nodes[0]).toMatchObject({
      kind: 'polygon',
      closed: false,
      vertices: [
        { x: 30, y: 40 },
        { x: 150, y: 100 },
      ],
      x: 30,
      y: 40,
      width: 120,
      height: 60,
    });
  });

  it('keeps a two-vertex line as it is, and only an explicit closed: false makes one', () => {
    const twoPoints = [
      { x: 5, y: 5 },
      { x: 50, y: 80 },
    ];
    const line = createLineItem({ vertices: twoPoints, curveRadius: 9 });
    const { closed: ignoredClosed, ...withoutClosed } = createPolygonItem();
    void ignoredClosed;

    const normalized = normalizeProjectDocument({
      version: 2,
      nodes: [line, withoutClosed as never],
      fonts: [],
    });

    expect(normalized.nodes[0]).toMatchObject({ closed: false, vertices: twoPoints, curveRadius: 9, rotation: 0 });
    expect(normalized.nodes[1]).toMatchObject({ closed: true });
  });

  it('turns a line saved with start and end points into an open two-vertex polygon', () => {
    const legacyLine = {
      id: 'old-line',
      kind: 'line',
      name: 'Divider',
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      locked: true,
      lockAspectRatio: false,
      hidden: false,
      opacity: 0.5,
      shadow: { color: '#000000', blur: 0, offsetX: 0, offsetY: 0, opacity: 0 },
      blurRadius: 3,
      stroke: '#abcdefff',
      strokeWidth: 0,
      startX: 400,
      startY: 200,
      endX: 100,
      endY: 200,
    };

    const normalized = normalizeProjectDocument({ version: 2, nodes: [legacyLine as never], fonts: [] });
    const item = normalized.nodes[0];

    expect(item).toMatchObject({
      id: 'old-line',
      kind: 'polygon',
      name: 'Divider',
      closed: false,
      curveRadius: 0,
      vertices: [
        { x: 400, y: 200 },
        { x: 100, y: 200 },
      ],
      // The box is derived from the vertices; a flat line is 1 high.
      x: 100,
      y: 200,
      width: 300,
      height: 1,
      rotation: 0,
      locked: true,
      opacity: 0.5,
      blurRadius: 3,
      stroke: '#abcdefff',
      // An old line was never thinner than 1.
      strokeWidth: 1,
      gradientEnabled: false,
    });
    for (const key of ['startX', 'startY', 'endX', 'endY']) {
      expect(item).not.toHaveProperty(key);
    }
    // Normalizing the result again changes nothing.
    expect(normalizeProjectDocument({ version: 2, nodes: [item], fonts: [] }).nodes[0]).toEqual(item);
  });

  // What happens today, recorded for PR 11's ledger and not yet changed: an
  // old line opens at least 1 wide (its stroke goes through clampDimension),
  // where a line saved as an open polygon keeps any width down to
  // MIN_LINE_STROKE_WIDTH. The corpus file legacy-line.json records the same.
  it('opens an old line thinner than 1 at 1, where a line saved as a polygon keeps its width', () => {
    const oldLine = {
      ...createRectangleItem({ id: 'thin-old-line', x: 10, y: 20, width: 90, height: 30 }),
      kind: 'line',
      stroke: '#ffffffff',
      strokeWidth: 0.5,
    };
    const newLine = createLineItem({ id: 'thin-new-line', stroke: '#ffffffff', strokeWidth: 0.5 });

    const [openedOld, openedNew] = normalizeProjectDocument({
      version: 2,
      nodes: [oldLine as never, newLine],
      fonts: [],
    }).nodes;

    expect(openedOld).toMatchObject({ kind: 'polygon', closed: false, strokeWidth: 1 });
    expect(openedNew).toMatchObject({ kind: 'polygon', closed: false, strokeWidth: 0.5 });
    expect(MIN_LINE_STROKE_WIDTH).toBeLessThan(0.5);
  });

  it('falls back to the box of an old line that has no start and end points', () => {
    const legacyLine = {
      ...createRectangleItem({ id: 'boxed-line', x: 10, y: 20, width: 90, height: 30 }),
      kind: 'line',
      stroke: '#ffffffff',
      strokeWidth: 6,
    };

    const normalized = normalizeProjectDocument({ version: 2, nodes: [legacyLine as never], fonts: [] });

    expect(normalized.nodes[0]).toMatchObject({
      kind: 'polygon',
      closed: false,
      vertices: [
        { x: 10, y: 20 },
        { x: 100, y: 50 },
      ],
    });
  });

  it('rounds the canvas size to whole pixels and keeps it between 1 and MAX_CANVAS_DIMENSION', () => {
    const sizeOf = (width: number, height: number) =>
      normalizeProjectDocument({ version: 2, canvas: { width, height }, nodes: [], fonts: [] }).canvas;

    expect(MAX_CANVAS_DIMENSION).toBe(16384);
    expect(sizeOf(640.5, 480.4)).toMatchObject({ width: 641, height: 480 });
    expect(sizeOf(0.4, 1.49)).toMatchObject({ width: 1, height: 1 });
    expect(sizeOf(1e6, 20000)).toMatchObject({ width: MAX_CANVAS_DIMENSION, height: MAX_CANVAS_DIMENSION });
    expect(sizeOf(Number.POSITIVE_INFINITY, 16384.4)).toMatchObject({
      width: MAX_CANVAS_DIMENSION,
      height: MAX_CANVAS_DIMENSION,
    });
    expect(sizeOf(2048, 1024)).toMatchObject({ width: 2048, height: 1024 });
  });

  it('coerces missing or whitespace canvas names to "Untitled canvas"', () => {
    const fromMissing = normalizeProjectDocument({ version: 2, nodes: [], fonts: [] });
    expect(fromMissing.name).toBe('Untitled canvas');

    const fromWhitespace = normalizeProjectDocument({
      version: 2,
      name: '   ',
      nodes: [],
      fonts: [],
    });
    expect(fromWhitespace.name).toBe('Untitled canvas');

    const fromCustom = normalizeProjectDocument({
      version: 2,
      name: '  My Canvas  ',
      nodes: [],
      fonts: [],
    });
    expect(fromCustom.name).toBe('My Canvas');
  });

  it('moves the alpha of an older scanlines color into its own opacity setting', () => {
    const scanlines = createGeneratorItem('scanlines', 1024, 1024);
    const legacyScanlines = {
      ...scanlines,
      generatorParams: {
        generatorType: 'scanlines',
        scanlineColor: '#11223380',
        scanlineHeight: 2,
        scanlineSpacing: 3,
      },
    } as unknown as GeneratorCanvasItem;

    const normalized = normalizeProjectDocument({
      version: 2,
      nodes: [legacyScanlines],
      fonts: [],
    });

    expect((normalized.nodes[0] as GeneratorCanvasItem).generatorParams).toEqual({
      generatorType: 'scanlines',
      scanlineColor: '#112233',
      scanlineSecondaryColor: '#30f2ff',
      scanlineGradient: false,
      scanlineGradientAngle: 0,
      scanlineGradientPerLine: false,
      opacity: 128 / 255,
      scanlineHeight: 2,
      scanlineSpacing: 3,
    });
  });

  it('draws an older scanlines layer exactly as before once its opacity is split out', () => {
    const legacyColor = '#00000017';
    const scanlines = createGeneratorItem('scanlines', 1024, 1024);
    const normalized = normalizeProjectDocument({
      version: 2,
      nodes: [
        {
          ...scanlines,
          generatorParams: {
            generatorType: 'scanlines',
            scanlineColor: legacyColor,
            scanlineHeight: 1,
            scanlineSpacing: 4,
          },
        } as unknown as GeneratorCanvasItem,
      ],
      fonts: [],
    });
    const params = (normalized.nodes[0] as GeneratorCanvasItem).generatorParams;
    if (params.generatorType !== 'scanlines') {
      throw new Error('Expected scanlines params.');
    }

    expect(rgba(params.scanlineColor, params.opacity)).toBe(rgba(legacyColor, 1));
  });

  it('leaves a scanlines layer that already has an opacity as it is', () => {
    const scanlines = createGeneratorItem('scanlines', 1024, 1024);
    scanlines.generatorParams = {
      generatorType: 'scanlines',
      scanlineColor: '#11223380',
      scanlineSecondaryColor: '#30f2ff',
      scanlineGradient: false,
      scanlineGradientAngle: 0,
      scanlineGradientPerLine: false,
      opacity: 0.4,
      scanlineHeight: 2,
      scanlineSpacing: 3,
    };

    const normalized = normalizeProjectDocument({ version: 2, nodes: [scanlines], fonts: [] });

    // The same object, so the layer is not drawn again after every edit.
    expect((normalized.nodes[0] as GeneratorCanvasItem).generatorParams).toBe(scanlines.generatorParams);
  });

  it('pins a generator layer to the origin, unturned: it covers the canvas', () => {
    // Duplicate and favourite inserts used to give a layer an offset, and a
    // file may hold a position or a turn; the canvas never drew either.
    const layer = { ...createGeneratorItem('noise', 1024, 1024), x: 24, y: -24, rotation: 10 };

    const normalized = normalizeProjectDocument({ version: 2, nodes: [layer], fonts: [] });

    expect(normalized.nodes[0]).toMatchObject({ x: 0, y: 0, rotation: 0 });
  });

  it('brings a scanlines opacity above 1 down to 1', () => {
    const scanlines = createGeneratorItem('scanlines', 1024, 1024);
    scanlines.generatorParams = { ...scanlines.generatorParams, opacity: 1.5 } as typeof scanlines.generatorParams;

    const normalized = normalizeProjectDocument({ version: 2, nodes: [scanlines], fonts: [] });

    expect((normalized.nodes[0] as GeneratorCanvasItem).generatorParams).toMatchObject({ opacity: 1 });
  });

  // The reducer normalizes the document on every edit, and a layer is drawn
  // again whenever its settings are a new object.
  it.each(getAllGenerators().map((spec) => ({ type: spec.type })))(
    'keeps the settings object of a $type layer with its default settings',
    ({ type }) => {
      const layer = createGeneratorItem(type, 1024, 1024);

      const normalized = normalizeProjectDocument({ version: 2, nodes: [layer], fonts: [] });

      expect((normalized.nodes[0] as GeneratorCanvasItem).generatorParams).toBe(layer.generatorParams);
    },
  );

  it('keeps diagonal bands saved before they were centered on their old layout', () => {
    const bands = createGeneratorItem('bands', 1024, 1024);
    const { stripeCentered: ignoredStripeCentered, ...savedParams } = {
      ...bands.generatorParams,
      stripeOffset: -0.4,
    } as BandsGeneratorParams;
    void ignoredStripeCentered;

    const normalized = normalizeProjectDocument({
      version: 2,
      nodes: [{ ...bands, generatorParams: savedParams } as unknown as GeneratorCanvasItem],
      fonts: [],
    });

    expect((normalized.nodes[0] as GeneratorCanvasItem).generatorParams).toEqual({
      ...savedParams,
      stripeCentered: false,
    });
  });

  it('leaves the params of centered diagonal bands untouched', () => {
    const bands = createGeneratorItem('bands', 1024, 1024);

    const normalized = normalizeProjectDocument({ version: 2, nodes: [bands], fonts: [] });

    // The same object, so the layer is not drawn again after every edit.
    expect((normalized.nodes[0] as GeneratorCanvasItem).generatorParams).toBe(bands.generatorParams);
  });

  it('turns off the Shape Types a Shapes layer lacks, and leaves a full set untouched', () => {
    const shapes = createGeneratorItem('shapes', 1024, 1024);
    const partial = {
      ...shapes,
      generatorParams: { ...shapes.generatorParams, shapeTypes: { circle: true } },
    } as unknown as GeneratorCanvasItem;

    const normalized = normalizeProjectDocument({ version: 2, nodes: [partial, shapes], fonts: [] });

    expect((normalized.nodes[0] as GeneratorCanvasItem).generatorParams).toMatchObject({
      shapeTypes: { rect: false, diamond: false, triangle: false, circle: true, bar: false },
    });
    expect((normalized.nodes[1] as GeneratorCanvasItem).generatorParams).toBe(shapes.generatorParams);
  });

  // Every number setting of every generator, set to a decimal its box accepts:
  // the ones the inspector marks as whole numbers come back rounded, the
  // others untouched.
  const numberFields = getAllGenerators().flatMap((spec) =>
    spec.fields
      .filter((field) => field.type === 'range')
      .map((field) => ({
        generatorType: spec.type,
        key: field.key,
        integer: Boolean(field.integer),
        decimal: Math.max(field.textMin ?? 0, 0) + 0.25,
      })),
  );

  it.each(numberFields.filter((field) => field.integer))(
    'rounds the whole-number setting $key of a $generatorType layer',
    ({ generatorType, key }) => {
      const layer = createGeneratorItem(generatorType, 1024, 1024);
      const decimalParams = { ...layer.generatorParams, [key]: 5.5 };

      const normalized = normalizeProjectDocument({
        version: 2,
        nodes: [{ ...layer, generatorParams: decimalParams } as GeneratorCanvasItem],
        fonts: [],
      });

      expect((normalized.nodes[0] as GeneratorCanvasItem).generatorParams).toMatchObject({
        ...decimalParams,
        [key]: 6,
      });
    },
  );

  it.each(numberFields.filter((field) => !field.integer))(
    'leaves a decimal in the setting $key of a $generatorType layer',
    ({ generatorType, key, decimal }) => {
      const layer = createGeneratorItem(generatorType, 1024, 1024);
      const decimalParams = { ...layer.generatorParams, [key]: decimal };

      const normalized = normalizeProjectDocument({
        version: 2,
        nodes: [{ ...layer, generatorParams: decimalParams } as GeneratorCanvasItem],
        fonts: [],
      });

      expect((normalized.nodes[0] as GeneratorCanvasItem).generatorParams).toMatchObject({ [key]: decimal });
    },
  );

  // A huge typed count froze the tab while drawing, and a canvas saved with
  // one froze it again on every reload.
  const cappedWholeNumberFields = getAllGenerators().flatMap((spec) =>
    spec.fields
      .filter((field) => field.integer && Number.isFinite(field.textMax))
      .map((field) => ({ generatorType: spec.type, key: field.key, textMax: field.textMax as number })),
  );

  it.each(cappedWholeNumberFields)(
    'loads a saved $key of a $generatorType layer above what its box accepts as $textMax',
    ({ generatorType, key, textMax }) => {
      const layer = createGeneratorItem(generatorType, 1024, 1024);
      const hugeParams = { ...layer.generatorParams, [key]: 1e8 };

      const normalized = normalizeProjectDocument({
        version: 2,
        nodes: [{ ...layer, generatorParams: hugeParams } as GeneratorCanvasItem],
        fonts: [],
      });

      expect((normalized.nodes[0] as GeneratorCanvasItem).generatorParams).toMatchObject({
        ...hugeParams,
        [key]: textMax,
      });
    },
  );

  // Typing a count far past the slider is how the generators are used.
  it.each(cappedWholeNumberFields)(
    'keeps a saved $key of a $generatorType layer far past its slider, such as 100000',
    ({ generatorType, key }) => {
      const layer = createGeneratorItem(generatorType, 1024, 1024);
      const largeParams = { ...layer.generatorParams, [key]: 100000 };

      const normalized = normalizeProjectDocument({
        version: 2,
        nodes: [{ ...layer, generatorParams: largeParams } as GeneratorCanvasItem],
        fonts: [],
      });

      expect((normalized.nodes[0] as GeneratorCanvasItem).generatorParams).toMatchObject({ [key]: 100000 });
    },
  );

  it('caps the generator counts', () => {
    expect(cappedWholeNumberFields.map((field) => `${field.generatorType}.${field.key}`).sort()).toEqual([
      'bands.stripeCount',
      'burst.burstRays',
      'perspectiveGrid.perspectiveDepth',
      'perspectiveGrid.perspectiveRows',
      'shapes.count',
      'zigzags.count',
    ]);
  });

  it('marks the count and pixel settings of the generators as whole numbers', () => {
    expect(
      numberFields.filter((field) => field.integer).map((field) => `${field.generatorType}.${field.key}`).sort(),
    ).toEqual([
      'bands.stripeCount',
      'burst.burstRays',
      'noise.noisePixelSize',
      'perspectiveGrid.perspectiveDepth',
      'perspectiveGrid.perspectiveRows',
      'scanlines.scanlineHeight',
      'scanlines.scanlineSpacing',
      'shapes.count',
      'zigzags.count',
    ]);
  });

  // The normalizer builds a layer's settings from the keys of its defaults,
  // each from its field: a field whose key the defaults lack would be dropped,
  // and a default with no field is kept only by type.
  it.each(getAllGenerators().map((spec) => ({ spec, type: spec.type })))(
    'has a field for every setting of a $type layer, and only those',
    ({ spec }) => {
      const defaultKeys = Object.keys(spec.createDefaultParams());
      const fieldKeys = spec.fields.map((field) => field.key);

      expect(fieldKeys.filter((key) => !defaultKeys.includes(key))).toEqual([]);
      expect(defaultKeys.filter((key) => !fieldKeys.includes(key))).toEqual(
        spec.type === 'bands' ? ['generatorType', 'stripeCentered'] : ['generatorType'],
      );
    },
  );

  const rangeFields = getAllGenerators().flatMap((spec) =>
    spec.fields
      .filter((field) => field.type === 'range')
      .map((field) => ({ generatorType: spec.type, key: field.key })),
  );

  it.each(rangeFields.flatMap((field) => [NaN, Infinity].map((value) => ({ ...field, value }))))(
    'gives the setting $key of a $generatorType layer its default for $value',
    ({ generatorType, key, value }) => {
      const layer = createGeneratorItem(generatorType, 1024, 1024);
      const params = { ...layer.generatorParams, [key]: value };

      const normalized = normalizeProjectDocument({
        version: 2,
        nodes: [{ ...layer, generatorParams: params } as GeneratorCanvasItem],
        fonts: [],
      });

      // A Perspective Grid's Near Point reads as 0, the default it was drawn with before new layers started at -1 (B85),
      // and its Back height as the one its old default Horizon of 0.62 gave.
      const legacy: Record<string, number> = { perspectiveNear: 0, perspectiveBackHeight: -0.24 };
      const expected =
        generatorType === 'perspectiveGrid' && key in legacy
          ? { ...layer.generatorParams, [key]: legacy[key] }
          : layer.generatorParams;
      expect((normalized.nodes[0] as GeneratorCanvasItem).generatorParams).toEqual(expected);
    },
  );

  it('opens a Perspective Grid saved without a Near Point at 0, where it was drawn, though a new one starts at -1 (B85)', () => {
    const layer = createGeneratorItem('perspectiveGrid', 1024, 1024);
    expect(layer.generatorParams).toMatchObject({ perspectiveNear: -1 });
    const { perspectiveNear: ignored, ...saved } = layer.generatorParams as Record<string, unknown>;
    void ignored;

    const normalized = normalizeProjectDocument({
      version: 2,
      nodes: [{ ...layer, generatorParams: saved } as unknown as GeneratorCanvasItem],
      fonts: [],
    });

    expect((normalized.nodes[0] as GeneratorCanvasItem).generatorParams).toMatchObject({ perspectiveNear: 0 });
  });

  it.each([
    { horizon: 0.62, backHeight: -0.24 },
    { horizon: 0, backHeight: 1 },
    { horizon: 1, backHeight: -1 },
    { horizon: 0.5, backHeight: 0 },
    { horizon: 0.1, backHeight: 0.8 },
    { horizon: 1.3, backHeight: -1.6 },
    { horizon: -0.25, backHeight: 1.5 },
  ])('opens a Perspective Grid saved with a Horizon of $horizon at a Back height of $backHeight', ({ horizon, backHeight }) => {
    const layer = createGeneratorItem('perspectiveGrid', 1024, 1024);
    const { perspectiveBackHeight: ignored, ...rest } = layer.generatorParams as Record<string, unknown>;
    void ignored;

    const normalized = normalizeProjectDocument({
      version: 2,
      nodes: [{ ...layer, generatorParams: { ...rest, perspectiveHorizon: horizon } } as unknown as GeneratorCanvasItem],
      fonts: [],
    });

    const params = (normalized.nodes[0] as GeneratorCanvasItem).generatorParams as Record<string, unknown>;
    expect(params.perspectiveBackHeight).toBe(backHeight);
    expect(params).not.toHaveProperty('perspectiveHorizon');
  });

  it('keeps the horizon of every Horizon a slider could set, to a billionth of a pixel on a 100,000 px canvas', () => {
    for (let hundredths = -300; hundredths <= 300; hundredths++) {
      const horizon = hundredths / 100;
      const layer = createGeneratorItem('perspectiveGrid', 1024, 1024);
      const { perspectiveBackHeight: ignored, ...rest } = layer.generatorParams as Record<string, unknown>;
      void ignored;
      const normalized = normalizeProjectDocument({
        version: 2,
        nodes: [{ ...layer, generatorParams: { ...rest, perspectiveHorizon: horizon } } as unknown as GeneratorCanvasItem],
        fonts: [],
      });
      const params = (normalized.nodes[0] as GeneratorCanvasItem).generatorParams as { perspectiveBackHeight: number };
      expect(Math.abs(horizonShare(params.perspectiveBackHeight) - horizon) * 100_000).toBeLessThan(1e-9);
    }
  });

  it('keeps the Back height of a grid that has one, and the Horizon it no longer reads is dropped', () => {
    const layer = createGeneratorItem('perspectiveGrid', 1024, 1024);
    const saved = { ...layer.generatorParams, perspectiveBackHeight: 0.3, perspectiveHorizon: 0.9 };

    const normalized = normalizeProjectDocument({
      version: 2,
      nodes: [{ ...layer, generatorParams: saved } as unknown as GeneratorCanvasItem],
      fonts: [],
    });

    expect((normalized.nodes[0] as GeneratorCanvasItem).generatorParams).toEqual({ ...layer.generatorParams, perspectiveBackHeight: 0.3 });
  });

  it('keeps the locked and hidden state of a group', () => {
    const group = { ...createGroupNode([createRectangleItem()]), locked: true, hidden: true };

    const normalized = normalizeProjectDocument({ version: 2, nodes: [group], fonts: [] });

    expect(normalized.nodes[0]).toMatchObject({ kind: 'group', locked: true, hidden: true });
  });
});
