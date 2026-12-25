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
} from '../editor/document/documentDefaults';
import { createGroupNode } from '../editor/document/sceneGraph';
import type {
  CanvasItem,
  CanvasShadow,
  GeneratorCanvasItem,
  GroupNode,
  ProjectDocument,
} from '../editor/document/documentTypes';
import { getAllGenerators, type GeneratorParams } from '../editor/generators';

/**
 * A document that sets every field of every item kind, of a group and of the
 * document itself to a valid value that differs from the one a new item (or
 * group, or document) gets. A field the schema does not know is stripped on
 * load, and with default values the normalizer would quietly put it back; with
 * these it cannot, so `documentRoundTrip.test.ts` catches the loss.
 *
 * Each item starts from its factory and overrides every field, so a field
 * added to a factory and not here keeps its default and the guard in that test
 * names it. Not for rendering: the group is hidden and locked.
 */

const CANVAS = { width: 1536, height: 768 } as const;

/** What `createImageItem` is given for the image the guard compares with. */
export const DEFAULT_IMAGE_PARAMS = {
  src: 'data:image/png;base64,AAAA',
  mimeType: 'image/png',
  originalWidth: 100,
  originalHeight: 100,
} as const;

const SHADOW: CanvasShadow = { color: '#123456', blur: 7, offsetX: 3, offsetY: -5, opacity: 0.4 };

/** Fields every item has (see `BaseCanvasItem`), except id and kind. */
function baseFields(name: string) {
  return {
    name,
    x: 31,
    y: 47,
    width: 211,
    height: 97,
    rotation: 17,
    scaleX: 1.5,
    scaleY: 0.75,
    locked: true,
    lockAspectRatio: true,
    hidden: true,
    opacity: 0.6,
    shadow: { ...SHADOW },
    blurRadius: 3,
  };
}

const GRADIENT_FILL = {
  fill: '#abcdef',
  secondaryFill: '#fedcba',
  gradientEnabled: true,
  gradientAngle: 33,
};

/** Every generator's settings, each different from its default. */
const GENERATOR_PARAMS: { [K in GeneratorParams['generatorType']]: Extract<GeneratorParams, { generatorType: K }> } = {
  bands: {
    generatorType: 'bands',
    bandColorA: '#010203',
    bandColorB: '#040506',
    shadowColor: '#070809',
    stripeCount: 7,
    stripeAngle: 12,
    stripeThickness: 30,
    stripeSpacingJitter: 0.5,
    stripeOffset: 0.25,
    stripeSkew: 0.5,
    stripeContrast: 0.5,
    stripeGlow: 0.5,
    offsetX: 17,
    offsetY: -9,
    seedOverride: 7,
    stripeCentered: false,
  },
  burst: {
    generatorType: 'burst',
    accentColor: '#111111',
    bandColorB: '#222222',
    burstRays: 9,
    burstScale: 1.25,
    opacity: 0.5,
    offsetX: 13,
    offsetY: -21,
    rotation: 45,
  },
  zigzags: {
    generatorType: 'zigzags',
    accentColor: '#333333',
    bandColorA: '#444444',
    count: 4,
    zigzagAmplitude: 20,
    thickness: 3,
    opacity: 0.5,
    seedOverride: 11,
  },
  flatGrid: {
    generatorType: 'flatGrid',
    accentColor: '#555555',
    gridSpacingX: 30,
    gridSpacingY: 50,
    thickness: 4,
    offsetX: 5,
    offsetY: 6,
    rotation: 15,
  },
  perspectiveGrid: {
    generatorType: 'perspectiveGrid',
    bandColorB: '#666666',
    perspectiveBackHeight: 0.2,
    perspectiveDepth: 8,
    perspectiveNear: 0.5,
    perspectiveExtent: 0.75,
    thickness: 3,
    perspectiveThicknessFalloff: 1,
    perspectiveRows: 6,
    perspectiveWidth: 1.5,
    offsetX: 7,
    offsetY: -3,
    rotation: 30,
  },
  scanlines: {
    generatorType: 'scanlines',
    scanlineColor: '#777777',
    scanlineSecondaryColor: '#787878',
    scanlineGradient: true,
    scanlineGradientAngle: 45,
    scanlineGradientPerLine: true,
    opacity: 0.5,
    scanlineHeight: 2,
    scanlineSpacing: 3,
  },
  noise: { generatorType: 'noise', intensity: 0.5, noisePixelSize: 3, noiseColor: true, seedOverride: 13 },
  vignette: { generatorType: 'vignette', intensity: 0.5, vignetteShape: 'rounded', vignetteSize: 0.2 },
  shapes: {
    generatorType: 'shapes',
    accentColor: '#888888',
    bandColorA: '#999999',
    bandColorB: '#aaaaaa',
    shapeTypes: { rect: false, diamond: false, triangle: false, circle: false, bar: false },
    count: 5,
    shapeMinSize: 10,
    shapeMaxSize: 90,
    rotation: 0.25,
    opacity: 0.5,
    shapeOutline: 2,
    shapeMix: 0.25,
    seedOverride: 17,
  },
};

/** A generator layer of `generatorType` with every field set. */
function generatorItem(generatorType: GeneratorParams['generatorType'], index: number): GeneratorCanvasItem {
  return {
    ...createGeneratorItem(generatorType, CANVAS.width, CANVAS.height),
    ...baseFields(`Layer ${generatorType}`),
    id: `generator-${generatorType}`,
    // A generator covers the canvas: its box is the canvas's, from the
    // origin, unturned and unscaled (see the normalizer).
    x: 0,
    y: 0,
    rotation: 0,
    width: CANVAS.width,
    height: CANVAS.height,
    scaleX: 1,
    scaleY: 1,
    seed: 1000 + index,
    generatorParams: GENERATOR_PARAMS[generatorType],
  };
}

/** The items of the fixture, one of each kind and one per generator. */
export function everyItemKindItems(): CanvasItem[] {
  return [
    {
      ...createTextItem(),
      ...baseFields('Every text'),
      ...GRADIENT_FILL,
      id: 'text',
      text: 'Plain <b>bold</b> <i>italic</i> <u>under</u> <s>struck</s> <color=#ff0000>red</color> <gradient start=#f00 end=#00f angle=90>grad</gradient>',
      fontFamily: 'Georgia',
      fontSize: 36,
      fontStyle: 'italic',
      fontWeight: 'bold',
      underline: true,
      strikethrough: true,
      align: 'right',
      verticalAlign: 'bottom',
      lineHeight: 1.4,
      letterSpacing: 2,
      padding: { top: 1, right: 2, bottom: 3, left: 4 },
      stroke: '#00ff00ff',
      strokeWidth: 2,
    },
    {
      ...createRectangleItem(),
      ...baseFields('Every rectangle'),
      ...GRADIENT_FILL,
      id: 'rectangle',
      stroke: '#112233ff',
      strokeWidth: 4,
      cornerRadius: 9,
    },
    {
      ...createEllipseItem(),
      ...baseFields('Every ellipse'),
      ...GRADIENT_FILL,
      id: 'ellipse',
      stroke: '#223344ff',
      strokeWidth: 5,
      arcLength: 270,
      arcClosed: false,
    },
    {
      ...createNgonItem(),
      ...baseFields('Every n-gon'),
      ...GRADIENT_FILL,
      id: 'ngon',
      stroke: '#334455ff',
      strokeWidth: 6,
      sides: 8,
    },
    createPolygonItem({
      ...baseFields('Every polygon'),
      ...GRADIENT_FILL,
      id: 'polygon',
      // A polygon is never turned or scaled: its vertices are the shape.
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      stroke: '#445566ff',
      strokeWidth: 3,
      vertices: [
        { x: 10, y: 20 },
        { x: 110, y: 25 },
        { x: 90, y: 140 },
        { x: 5, y: 100 },
      ],
      closed: true,
      curveRadius: 8,
    }),
    createLineItem({
      ...baseFields('Every line'),
      ...GRADIENT_FILL,
      id: 'line',
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      stroke: '#556677ff',
      strokeWidth: 9,
      vertices: [
        { x: 300, y: 310 },
        { x: 420, y: 280 },
        { x: 500, y: 360 },
      ],
      curveRadius: 12,
    }),
    {
      ...createImageItem(DEFAULT_IMAGE_PARAMS),
      ...baseFields('Every image'),
      id: 'image',
      src: 'data:image/png;base64,BBBB',
      mimeType: 'image/jpeg',
      originalWidth: 800,
      originalHeight: 600,
      crop: { x: 100, y: 50, width: 400, height: 300 },
      sourceTransform: { x: -52, y: -16, width: 422, height: 194, rotation: 3 },
      mirrorHorizontal: true,
      preserveAspectRatio: false,
      adjustments: { brightness: 120, contrast: 70, tintColor: '#ff00ff', tintStrength: 25, saturation: 160 },
    },
    ...getAllGenerators().map((spec, index) => generatorItem(spec.type, index)),
  ];
}

/** The group around the fixture's items, with every group field set. */
function everyFieldGroup(children: CanvasItem[]): GroupNode {
  return {
    ...createGroupNode(children),
    id: 'group',
    name: 'Every group',
    locked: true,
    hidden: true,
    opacity: 0.8,
  };
}

/** The whole fixture: see the comment at the top of this file. */
export function everyItemKindDocument(): ProjectDocument {
  return {
    ...createDefaultProjectDocument(),
    name: 'Every item kind',
    canvas: { ...CANVAS, presetId: 'landscape' },
    background: '#203040',
    nodes: [everyFieldGroup(everyItemKindItems())],
    fonts: [{ family: 'Georgia', sourceName: 'Georgia', kind: 'system' }],
  };
}
