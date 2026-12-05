import { getGenerator } from '../generators';
import { FULL_ARC_LENGTH } from './ellipseArc';
import { DEFAULT_IMAGE_ADJUSTMENTS } from './imageAdjustments';
import { DEFAULT_TEXT_PADDING } from './textPadding';

import type {
  BaseCanvasItem,
  CanvasLeafKind,
  CanvasPreset,
  CanvasSize,
  CanvasShadow,
  EllipseCanvasItem,
  GeneratorCanvasItem,
  ImageCropRect,
  ImageCanvasItem,
  NgonCanvasItem,
  PolygonCanvasItem,
  ProjectDocument,
  RectangleCanvasItem,
  TextCanvasItem,
} from './documentTypes';
import {
  polygonMinVertices,
  polygonBounds,
  rectanglePolygonVertices,
} from './polygonVertices';

/**
 * The family new text is set in: a bundled font (`Barlow-Regular.ttf` and its
 * italic and bold files), so new text exports to SVG, which a system font such
 * as Arial cannot. Startup loads its files before the editor mounts (see
 * `runEditorStartup`), so new text is never drawn in a fallback first.
 */
export const DEFAULT_FONT_FAMILY = 'Barlow';

/** The colour a text's outline has until one is chosen. New text has no outline: its width is 0. */
export const DEFAULT_TEXT_STROKE = '#000000ff';

/**
 * The thinnest a line can be, in px. A line is only its stroke, so unlike an
 * outline it cannot go to 0; this is the smallest width the inspector shows.
 */
export const MIN_LINE_STROKE_WIDTH = 0.1;

/** The width a new line's stroke has, and an open ellipse's when it had none. */
export const DEFAULT_LINE_STROKE_WIDTH = 6;

export const DEFAULT_CANVAS_NAME = 'Untitled canvas';

export const CANVAS_PRESETS: CanvasPreset[] = [
  { id: 'square-lg', label: '2048 x 2048', width: 2048, height: 2048 },
  { id: 'landscape', label: '2048 x 1024', width: 2048, height: 1024 },
  { id: 'portrait', label: '1024 x 2048', width: 1024, height: 2048 },
  { id: 'square-sm', label: '1024 x 1024', width: 1024, height: 1024 },
];

export const WEB_SAFE_FONTS = [
  'Arial',
  'Georgia',
  'Helvetica',
  'Impact',
  'Tahoma',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
] as const;

export const DEFAULT_ITEM_SHADOW: CanvasShadow = {
  color: '#000000',
  blur: 0,
  offsetX: 0,
  offsetY: 0,
  opacity: 0,
} as const;

export function createFullImageCropRect(
  originalWidth: number,
  originalHeight: number,
): ImageCropRect {
  return {
    x: 0,
    y: 0,
    width: originalWidth,
    height: originalHeight,
  };
}

/**
 * The largest canvas width or height, in pixels. Canvas sizes are whole
 * pixels between 1 and this. 16384 is the largest texture side most GPUs
 * allow (WebGL MAX_TEXTURE_SIZE), and 16384 x 16384 is the largest area
 * Chromium lets a 2D canvas have, so a canvas this size can still be exported
 * at 1x. The editor's own drawing grows with the canvas area (the checkerboard
 * behind a transparent background is one rect per 20 px cell): at 65536 x
 * 65536 every size change blocked the page for about 9 s, and at 1e6 x 1e6
 * the page stopped responding.
 */
export const MAX_CANVAS_DIMENSION = 16384;

const DEFAULT_CANVAS: CanvasSize = {
  width: 2048,
  height: 2048,
  presetId: 'square-lg',
};

// A new item's id is random unless the caller gives one (a canvas gesture
// mints the id of the item it creates once, at its press).
function createBaseItem<TKind extends CanvasLeafKind>(
  kind: TKind,
  name: string,
  id: string | undefined,
): BaseCanvasItem & { kind: TKind } {
  return {
    id: id ?? crypto.randomUUID(),
    kind,
    name,
    x: 120,
    y: 120,
    width: 240,
    height: 120,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    locked: false,
    lockAspectRatio: false,
    hidden: false,
    opacity: 1,
    shadow: { ...DEFAULT_ITEM_SHADOW },
    blurRadius: 0,
  };
}

export function createDefaultProjectDocument(): ProjectDocument {
  return {
    version: 2,
    name: DEFAULT_CANVAS_NAME,
    canvas: DEFAULT_CANVAS,
    background: '#ffffff00',
    nodes: [],
    fonts: [],
  };
}

export function createTextItem(position?: Partial<TextCanvasItem>): TextCanvasItem {
  return {
    ...createBaseItem('text', 'Text', position?.id),
    width: 320,
    height: 96,
    text: 'Your text here',
    fontFamily: DEFAULT_FONT_FAMILY,
    fontSize: 42,
    fontStyle: 'normal',
    fontWeight: 'normal',
    underline: false,
    strikethrough: false,
    fill: '#ffffff',
    secondaryFill: '#0840e9',
    gradientEnabled: false,
    gradientAngle: 0,
    align: 'left',
    verticalAlign: 'top',
    lineHeight: 1.1,
    letterSpacing: 0,
    padding: { ...DEFAULT_TEXT_PADDING },
    stroke: DEFAULT_TEXT_STROKE,
    strokeWidth: 0,
    ...position,
  };
}

export function createRectangleItem(
  position?: Partial<RectangleCanvasItem>
): RectangleCanvasItem {
  return {
    ...createBaseItem('rectangle', 'Rectangle', position?.id),
    fill: '#f97316',
    secondaryFill: '#0840e9',
    gradientEnabled: false,
    gradientAngle: 0,
    stroke: '#c2410cff',
    strokeWidth: 0,
    cornerRadius: 0,
    ...position,
  };
}

export function createEllipseItem(
  position?: Partial<EllipseCanvasItem>
): EllipseCanvasItem {
  return {
    ...createBaseItem('ellipse', 'Ellipse', position?.id),
    fill: '#f97316',
    secondaryFill: '#0840e9',
    gradientEnabled: false,
    gradientAngle: 0,
    stroke: '#0369a1ff',
    strokeWidth: 0,
    arcLength: FULL_ARC_LENGTH,
    arcClosed: true,
    ...position,
  };
}

export function createNgonItem(
  position?: Partial<NgonCanvasItem>
): NgonCanvasItem {
  return {
    ...createBaseItem('ngon', 'N-gon', position?.id),
    fill: '#f97316',
    secondaryFill: '#0840e9',
    gradientEnabled: false,
    gradientAngle: 0,
    stroke: '#6d28d9ff',
    strokeWidth: 0,
    sides: 6,
    ...position,
  };
}

export function createPolygonItem(
  position?: Partial<PolygonCanvasItem>
): PolygonCanvasItem {
  const item: PolygonCanvasItem = {
    ...createBaseItem('polygon', 'Polygon', position?.id),
    width: 240,
    height: 240,
    fill: '#f97316',
    secondaryFill: '#0840e9',
    gradientEnabled: false,
    gradientAngle: 0,
    stroke: '#6d28d9ff',
    strokeWidth: 0,
    vertices: [],
    closed: true,
    curveRadius: 0,
    ...position,
  };
  // Vertices are the geometry source of truth; when the caller passes only a
  // box (create tool, click-to-place), start from the default square.
  if (item.vertices.length < polygonMinVertices(item.closed)) {
    item.vertices = item.closed
      ? rectanglePolygonVertices(item.x, item.y, item.width, item.height)
      : [
          { x: item.x, y: item.y },
          { x: item.x + item.width, y: item.y + item.height },
        ];
  }
  return { ...item, ...polygonBounds(item.vertices) };
}

/**
 * A line is an open polygon that starts with two vertices. The fill fields are
 * part of the polygon model but an open chain never paints them.
 */
export function createLineItem(position?: Partial<PolygonCanvasItem>): PolygonCanvasItem {
  return createPolygonItem({
    name: 'Line',
    width: 240,
    height: 24,
    stroke: '#ffffffff',
    strokeWidth: DEFAULT_LINE_STROKE_WIDTH,
    closed: false,
    ...position,
  });
}

export function createImageItem(params: {
  x?: number;
  y?: number;
  src: string;
  mimeType: string;
  width?: number;
  height?: number;
  originalWidth: number;
  originalHeight: number;
  name?: string;
}): ImageCanvasItem {
  return {
    ...createBaseItem('image', params.name ?? 'Image', undefined),
    x: params.x ?? 120,
    y: params.y ?? 120,
    width: params.width ?? params.originalWidth,
    height: params.height ?? params.originalHeight,
    src: params.src,
    mimeType: params.mimeType,
    originalWidth: params.originalWidth,
    originalHeight: params.originalHeight,
    crop: createFullImageCropRect(params.originalWidth, params.originalHeight),
    sourceTransform: {
      x: 0,
      y: 0,
      width: params.width ?? params.originalWidth,
      height: params.height ?? params.originalHeight,
      rotation: 0,
    },
    mirrorHorizontal: false,
    preserveAspectRatio: true,
    adjustments: { ...DEFAULT_IMAGE_ADJUSTMENTS },
  };
}

export function createGeneratorItem(
  generatorType: string,
  canvasWidth: number,
  canvasHeight: number,
): GeneratorCanvasItem {
  const spec = getGenerator(generatorType);
  if (!spec) throw new Error(`Unknown generator type: ${generatorType}`);
  return {
    ...createBaseItem('generator', spec.label, undefined),
    x: 0,
    y: 0,
    width: canvasWidth,
    height: canvasHeight,
    seed: Math.floor(Math.random() * 0xffffffff),
    generatorParams: spec.createDefaultParams(),
  };
}

