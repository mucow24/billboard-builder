import { getGenerator, type GeneratorParams } from '../generators';
import { splitColorAlpha } from '../color/colorUtils';
import { fontFamilyUseOf } from './boldWeight';
import { clampFinite } from './clampFinite';
import {
  createDefaultProjectDocument,
  createFullImageCropRect,
  DEFAULT_CANVAS_NAME,
  DEFAULT_ITEM_SHADOW,
  DEFAULT_TEXT_STROKE,
  MAX_CANVAS_DIMENSION,
  MIN_LINE_STROKE_WIDTH,
} from './documentDefaults';
import { normalizeImageAdjustments } from './imageAdjustments';
import type {
  FileBandsParams,
  FileBaseItem,
  FileDocument,
  FileEllipseItem,
  FileGeneratorItem,
  FileGeneratorParams,
  FileImageItem,
  FileItem,
  FileLineItem,
  FileNgonItem,
  FileNode,
  FilePolygonItem,
  FileRectangleItem,
  FileScanlinesParams,
  FileTextItem,
} from './documentSchema';
import {
  collectLeafItems,
  normalizeLeafZIndices,
  updateGeneratorItemSizes,
} from './sceneGraph';
import { normalizeTextPadding } from './textPadding';
import type {
  BaseCanvasItem,
  CanvasItem,
  CanvasNode,
  CanvasShadow,
  EllipseCanvasItem,
  GeneratorCanvasItem,
  GradientFillItem,
  GroupNode,
  ImageCanvasItem,
  NgonCanvasItem,
  PolygonCanvasItem,
  PolygonVertex,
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
 * Takes note of a field whose number lay outside the range it is kept in, and
 * so was moved into it, or of an id or a name that was empty and was replaced.
 * The schema checks only the shape of a file, so this is where such a value
 * stops: opening a file lists them in one console line (decision 16 of the
 * plan to A; see `parseProjectDocument`). The editor's own documents pass
 * `ignoreClamps`.
 */
export type NoteClamped = (field: string) => void;

const ignoreClamps: NoteClamped = () => {};

/** `clampFinite`, noting `field` when a finite value had to move. A missing one takes the fallback unnoted. */
function clampNoted(
  note: NoteClamped,
  field: string,
  value: number | undefined,
  fallback: number,
  min?: number,
  max?: number,
): number {
  const clamped = clampFinite(value, fallback, min, max);
  if (value !== undefined && Number.isFinite(value) && clamped !== value) note(field);
  return clamped;
}

/** Notes each of `keys` whose finite number in `saved` is not the one it became. */
function noteMoved<K extends string>(
  note: NoteClamped,
  prefix: string,
  saved: Partial<Record<K, unknown>> | undefined,
  normalized: Record<K, number>,
  keys: readonly K[],
): void {
  for (const key of keys) {
    const value = saved?.[key];
    if (typeof value === 'number' && Number.isFinite(value) && value !== normalized[key]) {
      note(`${prefix}.${key}`);
    }
  }
}

function clampDimension(value: number, note: NoteClamped = ignoreClamps, field = ''): number {
  return clampNoted(note, field, value, 1, 1);
}

/**
 * A canvas width or height: whole pixels from 1 to `MAX_CANVAS_DIMENSION`
 * (see there for why it is capped). An infinite size is the largest one.
 */
export function normalizeCanvasDimension(value: number, note: NoteClamped = ignoreClamps, field = ''): number {
  if (value === Number.POSITIVE_INFINITY) return MAX_CANVAS_DIMENSION;
  return Math.round(clampNoted(note, field, value, 1, 1, MAX_CANVAS_DIMENSION));
}

/** A line is only its stroke, so it never goes to 0 (see `MIN_LINE_STROKE_WIDTH`). */
function clampLineStrokeWidth(value: number, note: NoteClamped): number {
  return clampNoted(note, 'strokeWidth', value, 1, MIN_LINE_STROKE_WIDTH);
}

/**
 * scaleX and scaleY say how many times its width and height an item is drawn,
 * so they are above 0. The editor writes nothing else, but a file can hold
 * anything: with a negative scale an item's box has a negative size, and the
 * code that reads the box (the selection frame, the hit area, snapping, a
 * group resize) takes its corners in the wrong order.
 *
 * A negative scale keeps its size and loses its sign: the item is as large as
 * the file says, from its x and y. It is not read as a mirror image. Nothing
 * ever drew it as one, only images can be mirrored, and only left to right. A
 * scale of 0 says nothing about the size, so it is 1, as a scale that is not
 * a number is.
 */
function normalizeScale(value: number): number {
  const scale = Math.abs(clampFinite(value, 1));
  return scale > 0 ? scale : 1;
}

function clampOpacity(value: number, note: NoteClamped, field = 'opacity', fallback = 1): number {
  return clampNoted(note, field, value, fallback, 0, 1);
}

function normalizeShadow(shadow: Partial<CanvasShadow> | undefined, note: NoteClamped): CanvasShadow {
  const nextShadow = {
    ...DEFAULT_ITEM_SHADOW,
    ...(shadow ?? {}),
  };

  return {
    color: nextShadow.color,
    blur: clampNoted(note, 'shadow.blur', nextShadow.blur, DEFAULT_ITEM_SHADOW.blur, 0),
    offsetX: clampFinite(nextShadow.offsetX, DEFAULT_ITEM_SHADOW.offsetX),
    offsetY: clampFinite(nextShadow.offsetY, DEFAULT_ITEM_SHADOW.offsetY),
    opacity: clampOpacity(nextShadow.opacity, note, 'shadow.opacity', DEFAULT_ITEM_SHADOW.opacity),
  };
}

function normalizeImageCrop(
  crop: Partial<ImageCanvasItem['crop']> | undefined,
  originalWidth: number,
  originalHeight: number,
): ImageCanvasItem['crop'] {
  const defaultCrop = createFullImageCropRect(originalWidth, originalHeight);
  const nextCrop = {
    ...defaultCrop,
    ...(crop ?? {}),
  };

  let width = clampFinite(nextCrop.width, defaultCrop.width, 1, originalWidth);
  let height = clampFinite(nextCrop.height, defaultCrop.height, 1, originalHeight);
  const x = clampFinite(nextCrop.x, defaultCrop.x, 0, originalWidth - width);
  const y = clampFinite(nextCrop.y, defaultCrop.y, 0, originalHeight - height);

  width = Math.min(width, originalWidth - x);
  height = Math.min(height, originalHeight - y);

  return {
    x,
    y,
    width: Math.max(1, width),
    height: Math.max(1, height),
  };
}

function deriveImageSourceTransformFromCrop(params: {
  crop: ImageCanvasItem['crop'];
  frameWidth: number;
  frameHeight: number;
  mirrorHorizontal: boolean;
  originalWidth: number;
  originalHeight: number;
}): ImageCanvasItem['sourceTransform'] {
  const scaleX = params.frameWidth / Math.max(params.crop.width, 1);
  const scaleY = params.frameHeight / Math.max(params.crop.height, 1);

  return {
    x: params.mirrorHorizontal
      ? -(params.originalWidth - params.crop.x - params.crop.width) * scaleX
      : -params.crop.x * scaleX,
    y: -params.crop.y * scaleY,
    width: params.originalWidth * scaleX,
    height: params.originalHeight * scaleY,
    rotation: 0,
  };
}

function normalizeImageSourceTransform(
  sourceTransform: Partial<ImageCanvasItem['sourceTransform']> | undefined,
  fallbackCrop: ImageCanvasItem['crop'],
  frameWidth: number,
  frameHeight: number,
  mirrorHorizontal: boolean,
  originalWidth: number,
  originalHeight: number,
): ImageCanvasItem['sourceTransform'] {
  const fallback = deriveImageSourceTransformFromCrop({
    crop: fallbackCrop,
    frameWidth,
    frameHeight,
    mirrorHorizontal,
    originalWidth,
    originalHeight,
  });
  const nextSourceTransform = {
    ...fallback,
    ...(sourceTransform ?? {}),
  };

  return {
    x: clampFinite(nextSourceTransform.x, fallback.x),
    y: clampFinite(nextSourceTransform.y, fallback.y),
    width: clampDimension(nextSourceTransform.width),
    height: clampDimension(nextSourceTransform.height),
    rotation: clampFinite(nextSourceTransform.rotation, fallback.rotation),
  };
}

type NumberRange = readonly [min: number, max: number];

type NumberKeys<T> = { [K in keyof T]-?: T[K] extends number ? K : never }[keyof T];

/**
 * The range each generator setting is kept in when a file opens. These are
 * the bounds the file schema checked until decision 16, when a value outside
 * them stopped the file from opening; now it opens with the value moved into
 * them. They are looser than a box's `textMin` where files could hold less: a
 * Shapes or Zigzags count of 0 draws nothing, and opens as 0. Step B4 of the
 * plan to A moves them into each generator's field list.
 */
const GENERATOR_PARAM_RANGES: {
  readonly [P in GeneratorParams as P['generatorType']]: { readonly [K in NumberKeys<P>]?: NumberRange };
} = {
  bands: {
    stripeCount: [1, Infinity],
    stripeThickness: [1, Infinity],
    stripeSpacingJitter: [0, Infinity],
    stripeSkew: [0, Infinity],
    stripeContrast: [0, 1],
    stripeGlow: [0, 1],
  },
  burst: { burstRays: [1, Infinity], burstScale: [0, Infinity], opacity: [0, 1] },
  zigzags: { count: [0, Infinity], zigzagAmplitude: [0, Infinity], thickness: [0, Infinity], opacity: [0, 1] },
  flatGrid: { gridSpacingX: [1, Infinity], gridSpacingY: [1, Infinity], thickness: [0, Infinity] },
  perspectiveGrid: {
    perspectiveDepth: [1, Infinity],
    thickness: [0, Infinity],
    perspectiveThicknessFalloff: [0, Infinity],
    perspectiveRows: [0, Infinity],
  },
  scanlines: { opacity: [0, 1], scanlineHeight: [1, Infinity], scanlineSpacing: [0, Infinity] },
  noise: { intensity: [0, 1] },
  vignette: { intensity: [0, 1] },
  shapes: {
    count: [0, Infinity],
    shapeMinSize: [0, Infinity],
    shapeMaxSize: [0, Infinity],
    rotation: [0, Infinity],
    opacity: [0, 1],
    shapeOutline: [0, Infinity],
    shapeMix: [0, 1],
  },
};

/**
 * Rounds the whole-number settings of a generator layer: the fields its
 * generator marks `integer`. A decimal typed into one used to be stored as
 * typed, so a saved canvas may hold one. A setting above the largest value its
 * box accepts is brought down to it: the counts used to take any number, and
 * a layer saved with a huge one froze the tab while drawing on every reload.
 * Then every setting is moved into its range (`GENERATOR_PARAM_RANGES`). Both
 * are noted; the rounding is not. Returns the same object when there is
 * nothing to change, so the layer is not drawn again after every edit.
 */
function repairNumberParams<T extends FileGeneratorParams>(params: T, note: NoteClamped): T {
  const saved = params as unknown as Record<string, unknown>;
  const ranges: { readonly [key: string]: NumberRange | undefined } =
    GENERATOR_PARAM_RANGES[params.generatorType];
  const integerMax = new Map(
    (getGenerator(params.generatorType)?.fields ?? []).flatMap((field): [string, number][] =>
      field.integer ? [[field.key, field.textMax ?? Infinity]] : [],
    ),
  );
  let repaired: Record<string, unknown> | null = null;
  for (const key of new Set([...integerMax.keys(), ...Object.keys(ranges)])) {
    const value = saved[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      continue;
    }
    const max = integerMax.get(key);
    const rounded = max === undefined ? value : Math.round(value);
    const [rangeMin, rangeMax] = ranges[key] ?? [-Infinity, Infinity];
    const next = Math.max(rangeMin, Math.min(rangeMax, max ?? Infinity, rounded));
    if (next !== rounded) note(`generatorParams.${key}`);
    if (next !== value) {
      repaired ??= { ...params };
      repaired[key] = next;
    }
  }
  return repaired ? (repaired as unknown as T) : params;
}

/**
 * Turns off the options a generator's on/off set (Shapes' Shape Types) lacks.
 * A Shape Types toggle on two selected Shapes layers used to write only the
 * option it turned as the whole set; an option left out was not drawn, so off
 * keeps the layer as it looked. Returns the same object when every set is
 * whole.
 */
function fillToggleGroupParams<T extends FileGeneratorParams>(params: T): T {
  let filled: Record<string, unknown> | null = null;
  for (const field of getGenerator(params.generatorType)?.fields ?? []) {
    if (field.type !== 'toggleGroup') {
      continue;
    }
    const saved = (params as unknown as Record<string, unknown>)[field.key];
    const set = typeof saved === 'object' && saved !== null ? (saved as Record<string, unknown>) : {};
    const missing = (field.options ?? []).filter((option) => typeof set[option.key] !== 'boolean');
    if (missing.length > 0) {
      filled ??= { ...params };
      filled[field.key] = { ...set, ...Object.fromEntries(missing.map((option) => [option.key, false])) };
    }
  }
  return filled ? (filled as unknown as T) : params;
}

/**
 * Numbers are rounded and moved into range (see `repairNumberParams`), and
 * on/off sets made whole (see `fillToggleGroupParams`).
 *
 * Scanlines used to carry their transparency in the color's alpha digits.
 * Opacity is now a setting of its own, so a layer saved without one takes its
 * opacity from that alpha and keeps the color opaque: it looks the same.
 *
 * Diagonal bands saved before the bands were centered on the item keep their
 * old layout, so they look the same too.
 */
function normalizeGeneratorParams(savedParams: FileGeneratorParams, note: NoteClamped): GeneratorParams {
  const params = fillToggleGroupParams(repairNumberParams(savedParams, note));
  if (params.generatorType === 'bands') {
    return hasStripeCentered(params) ? params : { ...params, stripeCentered: false };
  }
  if (params.generatorType !== 'scanlines' || hasFiniteOpacity(params)) {
    return params;
  }
  const { alpha, color } = splitColorAlpha(params.scanlineColor);
  return { ...params, scanlineColor: color, opacity: alpha };
}

// These two say a layer's settings are already whole, so it can be returned
// as it is (see `repairNumberParams` on why the same object matters).

function hasStripeCentered(params: FileBandsParams): params is FileBandsParams & { stripeCentered: boolean } {
  return typeof params.stripeCentered === 'boolean';
}

function hasFiniteOpacity(params: FileScanlinesParams): params is FileScanlinesParams & { opacity: number } {
  return typeof params.opacity === 'number' && Number.isFinite(params.opacity);
}

/**
 * The fields every item has. Each kind spreads this first and then builds the
 * rest field by field from the file, so a field the types add and nothing
 * here fills is a compile error, not a value quietly carried over.
 *
 * A polygon, a line and a generator then pin their box (see there). An empty
 * id is replaced by a new one, and an empty name by `defaultName`, the name a
 * new item of the kind gets.
 */
function normalizeBase(item: FileBaseItem, note: NoteClamped, defaultName: string): Omit<BaseCanvasItem, 'kind'> {
  return {
    id: nonEmpty(item.id, note, 'id') ?? crypto.randomUUID(),
    name: nonEmpty(item.name, note, 'name') ?? defaultName,
    x: clampFinite(item.x, 0),
    y: clampFinite(item.y, 0),
    width: clampDimension(item.width, note, 'width'),
    height: clampDimension(item.height, note, 'height'),
    rotation: clampFinite(item.rotation, 0),
    scaleX: normalizeScale(item.scaleX),
    scaleY: normalizeScale(item.scaleY),
    // A file holds no zIndex: it is the order of the document, numbered once
    // the nodes are in (`normalizeLeafZIndices`).
    zIndex: 0,
    locked: Boolean(item.locked),
    lockAspectRatio: Boolean(item.lockAspectRatio),
    hidden: Boolean(item.hidden),
    opacity: clampOpacity(item.opacity, note),
    shadow: normalizeShadow(item.shadow, note),
    blurRadius: clampNoted(note, 'blurRadius', item.blurRadius, 0, 0),
  };
}

/** The id or name, or undefined, noted, when it is empty. */
function nonEmpty(value: string, note: NoteClamped, field: string): string | undefined {
  if (typeof value === 'string' && value.length > 0) return value;
  note(field);
  return undefined;
}

function normalizeGradientFill(item: {
  fill: string;
  secondaryFill?: string;
  gradientEnabled?: boolean;
  gradientAngle?: number;
}): GradientFillItem {
  return {
    fill: item.fill,
    secondaryFill: typeof item.secondaryFill === 'string' ? item.secondaryFill : item.fill,
    gradientEnabled: Boolean(item.gradientEnabled),
    gradientAngle: clampFinite(item.gradientAngle ?? 0, 0),
  };
}

function normalizeText(item: FileTextItem, note: NoteClamped): TextCanvasItem {
  return {
    ...normalizeBase(item, note, 'Text'),
    ...normalizeGradientFill(item),
    kind: 'text',
    text: item.text,
    fontFamily: item.fontFamily,
    fontSize: clampNoted(note, 'fontSize', item.fontSize, 1, 1),
    fontStyle: item.fontStyle,
    fontWeight: item.fontWeight,
    // Text saved before it had these has neither field.
    underline: Boolean(item.underline),
    strikethrough: Boolean(item.strikethrough),
    align: item.align,
    // Text saved before it could be aligned vertically sat at the top.
    verticalAlign: item.verticalAlign ?? 'top',
    // Any finite value: 0 puts every line on the first, and a negative one
    // stacks the lines upwards.
    lineHeight: clampFinite(item.lineHeight, 1),
    letterSpacing: clampFinite(item.letterSpacing ?? 0, 0),
    padding: normalizeTextPadding(item.padding),
    // Text saved before it had an outline has neither field.
    stroke: typeof item.stroke === 'string' ? item.stroke : DEFAULT_TEXT_STROKE,
    strokeWidth: clampNoted(note, 'strokeWidth', item.strokeWidth, 0, 0),
  };
}

function normalizeImage(item: FileImageItem, note: NoteClamped): ImageCanvasItem {
  const base = normalizeBase(item, note, 'Image');
  const originalWidth = clampNoted(note, 'originalWidth', item.originalWidth, 1, 1);
  const originalHeight = clampNoted(note, 'originalHeight', item.originalHeight, 1, 1);
  const crop = normalizeImageCrop(item.crop, originalWidth, originalHeight);
  noteMoved(note, 'crop', item.crop, crop, ['x', 'y', 'width', 'height']);
  const mirrorHorizontal = Boolean(item.mirrorHorizontal);
  const sourceTransform = normalizeImageSourceTransform(
    item.sourceTransform,
    crop,
    base.width,
    base.height,
    mirrorHorizontal,
    originalWidth,
    originalHeight,
  );
  noteMoved(note, 'sourceTransform', item.sourceTransform, sourceTransform, ['width', 'height']);
  const adjustments = normalizeImageAdjustments(item.adjustments);
  noteMoved(note, 'adjustments', item.adjustments, adjustments, ['brightness', 'contrast', 'tintStrength']);
  return {
    ...base,
    kind: 'image',
    src: item.src,
    mimeType: item.mimeType,
    originalWidth,
    originalHeight,
    crop,
    sourceTransform,
    mirrorHorizontal,
    preserveAspectRatio: Boolean(item.preserveAspectRatio),
    adjustments,
  };
}

function normalizeRectangle(item: FileRectangleItem, note: NoteClamped): RectangleCanvasItem {
  return {
    ...normalizeBase(item, note, 'Rectangle'),
    ...normalizeGradientFill(item),
    kind: 'rectangle',
    stroke: item.stroke,
    strokeWidth: clampNoted(note, 'strokeWidth', item.strokeWidth, 0, 0),
    cornerRadius: clampNoted(note, 'cornerRadius', item.cornerRadius, 0, 0),
  };
}

function normalizeEllipse(item: FileEllipseItem, note: NoteClamped): EllipseCanvasItem {
  return {
    ...normalizeBase(item, note, 'Ellipse'),
    ...normalizeGradientFill(item),
    kind: 'ellipse',
    stroke: item.stroke,
    strokeWidth: clampNoted(note, 'strokeWidth', item.strokeWidth, 0, 0),
  };
}

function normalizeNgon(item: FileNgonItem, note: NoteClamped): NgonCanvasItem {
  // A whole number of sides, at least 3.
  const sides = Math.max(3, Math.trunc(clampFinite(item.sides, 6, 3)));
  if (Number.isFinite(item.sides) && sides !== item.sides) note('sides');
  return {
    ...normalizeBase(item, note, 'N-gon'),
    ...normalizeGradientFill(item),
    kind: 'ngon',
    stroke: item.stroke,
    strokeWidth: clampNoted(note, 'strokeWidth', item.strokeWidth, 0, 0),
    sides,
  };
}

/**
 * The box of a polygon or a line: the bounds of its vertices. Rotation is not
 * part of the polygon model (rotating rewrites the vertices instead), so it
 * pins at 0. Nor is a scale: the vertices are the shape as it is drawn and the
 * box is their bounds, so it pins at 1. No control sets one, and one kept from
 * a file would make the frame and the hit area a different size from the
 * shape.
 */
function polygonBox(
  vertices: PolygonVertex[],
): Pick<PolygonCanvasItem, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'scaleX' | 'scaleY'> {
  return { ...polygonBounds(vertices), rotation: 0, scaleX: 1, scaleY: 1 };
}

function normalizePolygon(item: FilePolygonItem, note: NoteClamped): PolygonCanvasItem {
  // Vertices are the geometry source of truth: clamp them finite, rebuild
  // them from the item's box if the list degenerated below the floor (a
  // rectangle ring when closed, the box's diagonal when open), and
  // re-derive the AABB in x/y/width/height.
  const closed = item.closed !== false;
  const base = normalizeBase(item, note, closed ? 'Polygon' : 'Line');
  const fallbackVertices = closed
    ? rectanglePolygonVertices(base.x, base.y, base.width, base.height)
    : [
        { x: base.x, y: base.y },
        { x: base.x + base.width, y: base.y + base.height },
      ];
  const clampedVertices = (Array.isArray(item.vertices) ? item.vertices : []).map((vertex) => ({
    x: clampFinite(vertex?.x, 0),
    y: clampFinite(vertex?.y, 0),
  }));
  const enoughVertices = clampedVertices.length >= polygonMinVertices(closed);
  if (!enoughVertices) note('vertices');
  const vertices = enoughVertices ? clampedVertices : fallbackVertices;
  return {
    ...base,
    ...normalizeGradientFill(item),
    ...polygonBox(vertices),
    kind: 'polygon',
    stroke: item.stroke,
    // A line is only its stroke, so it never goes to 0; a closed polygon
    // can drop its outline entirely.
    strokeWidth: closed
      ? clampNoted(note, 'strokeWidth', item.strokeWidth, 0, 0)
      : clampLineStrokeWidth(item.strokeWidth, note),
    vertices,
    closed,
    curveRadius: clampNoted(note, 'curveRadius', item.curveRadius, 0, 0),
  };
}

/** A line saved in the old format (start and end point, no fill), as a two-vertex open polygon. */
function normalizeLegacyLine(item: FileLineItem, note: NoteClamped): PolygonCanvasItem {
  const vertices = [
    { x: clampFinite(item.startX, item.x), y: clampFinite(item.startY, item.y) },
    { x: clampFinite(item.endX, item.x + item.width), y: clampFinite(item.endY, item.y + item.height) },
  ];
  return {
    ...normalizeBase(item, note, 'Line'),
    ...polygonBox(vertices),
    kind: 'polygon',
    // Part of the polygon model, never painted on an open chain.
    fill: '#f97316',
    secondaryFill: '#0840e9',
    gradientEnabled: false,
    gradientAngle: 0,
    stroke: item.stroke,
    // A line saved in the old format was never drawn thinner than 1.
    strokeWidth: clampDimension(item.strokeWidth, note, 'strokeWidth'),
    vertices,
    closed: false,
    curveRadius: 0,
  };
}

function normalizeGenerator(item: FileGeneratorItem, note: NoteClamped): GeneratorCanvasItem {
  return {
    ...normalizeBase(item, note, getGenerator(item.generatorParams.generatorType)?.label ?? 'Generator'),
    // A generator covers the canvas: it is drawn from the origin, unturned
    // and unscaled, so its box is pinned there. No control moves, turns or
    // scales one, but a file, a favourite or an older Duplicate can hold a
    // position, a turn or a scale, and anything that reads the box (the SVG
    // export, hit testing) would then disagree with the canvas. Its size is
    // the canvas's (see `normalizeProjectDocument`).
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    kind: 'generator',
    seed: clampFinite(item.seed, 0),
    generatorParams: normalizeGeneratorParams(item.generatorParams, note),
  };
}

/** Notes for one node: each field is named after it, as `rectangle "Logo" opacity`. */
function noteFor(node: { kind: string; name: string }, note: NoteClamped): NoteClamped {
  return note === ignoreClamps ? ignoreClamps : (field) => note(`${node.kind} ${JSON.stringify(node.name)} ${field}`);
}

/**
 * Normalize one item. Also the single place a line saved in the old format
 * becomes a two-vertex open polygon.
 */
export function normalizeCanvasItem(item: FileItem, note: NoteClamped = ignoreClamps): CanvasItem {
  const noteField = noteFor(item, note);
  switch (item.kind) {
    case 'text':
      return normalizeText(item, noteField);
    case 'image':
      return normalizeImage(item, noteField);
    case 'rectangle':
      return normalizeRectangle(item, noteField);
    case 'ellipse':
      return normalizeEllipse(item, noteField);
    case 'ngon':
      return normalizeNgon(item, noteField);
    case 'polygon':
      return normalizePolygon(item, noteField);
    case 'line':
      return normalizeLegacyLine(item, noteField);
    case 'generator':
      return normalizeGenerator(item, noteField);
  }
}

function normalizeCanvasNode(node: FileNode, note: NoteClamped): CanvasNode {
  if (node.kind === 'group') {
    const noteField = noteFor(node, note);
    const normalizedGroupNode: GroupNode = {
      id: nonEmpty(node.id, noteField, 'id') ?? crypto.randomUUID(),
      kind: 'group',
      name: nonEmpty(node.name, noteField, 'name') ?? 'Group',
      locked: Boolean(node.locked),
      hidden: Boolean(node.hidden),
      opacity: clampOpacity(node.opacity, noteField),
      children: Array.isArray(node.children) ? node.children.map((child) => normalizeCanvasNode(child, note)) : [],
    };
    return normalizedGroupNode;
  }
  return normalizeCanvasItem(node, note);
}

function normalizeCanvasNodes(nodes: FileNode[], note: NoteClamped): CanvasNode[] {
  return normalizeLeafZIndices(nodes.map((node) => normalizeCanvasNode(node, note)));
}

function normalizeDocumentFonts(
  nodes: CanvasNode[],
  fonts: ProjectDocument['fonts'],
): ProjectDocument['fonts'] {
  // A family stays referenced while text is set in it, or may be drawn in it:
  // bold text is drawn in a heavier weight of its typeface (see `boldWeight`).
  const isUsed = fontFamilyUseOf(
    nodes.flatMap(collectLeafItems).flatMap((item) => (item.kind === 'text' ? [item] : [])),
  );

  return fonts.filter((font) => isUsed(font.family));
}

// A file as the schema accepted it, or a document the editor already holds,
// which is one too. Anything left out takes the new document's value.
type ProjectInput = Partial<FileDocument> | undefined;

/**
 * The document a file or a command describes, with every value in its range.
 * `note` hears of each value that was not (see `NoteClamped`).
 */
export function normalizeProjectDocument(
  input: ProjectInput,
  note: NoteClamped = ignoreClamps,
): ProjectDocument {
  const baseDocument = createDefaultProjectDocument();
  const projectInput = input ?? {};
  const rawNodes = projectInput.nodes ?? [];
  const canvas = {
    width: normalizeCanvasDimension(input?.canvas?.width ?? baseDocument.canvas.width, note, 'canvas width'),
    height: normalizeCanvasDimension(input?.canvas?.height ?? baseDocument.canvas.height, note, 'canvas height'),
    presetId:
      typeof input?.canvas?.presetId === 'string' ? input.canvas.presetId : undefined,
  };
  // A generator covers the canvas, so its box is the canvas's. One inserted
  // from a favorite, or kept in a file, may carry the size of the canvas it
  // was made on; the canvas would draw it full-size while the SVG export and
  // hit testing read the stale box.
  const normalizedNodes = updateGeneratorItemSizes(
    normalizeCanvasNodes(rawNodes, note),
    canvas.width,
    canvas.height,
  );
  const normalizedFonts = normalizeDocumentFonts(
    normalizedNodes,
    (input?.fonts ?? []).filter((font): font is ProjectDocument['fonts'][number] => {
      return (
        typeof font?.family === 'string' &&
        typeof font?.sourceName === 'string' &&
        (font?.kind === 'system' || font?.kind === 'bundled' || font?.kind === 'uploaded')
      );
    }),
  );

  const trimmedName =
    typeof input?.name === 'string' ? input.name.trim() : '';

  return {
    version: 2,
    name: trimmedName.length > 0 ? trimmedName : DEFAULT_CANVAS_NAME,
    canvas,
    background: input?.background ?? baseDocument.background,
    nodes: normalizedNodes,
    fonts: normalizedFonts,
  };
}
