import { generatorOfType, type GeneratorFieldSpec, type GeneratorParams } from '../generators';
import { splitColorAlpha } from '../color/colorUtils';
import { cssColorToHex } from '../color/cssColorNames';
import { fontFamilyUseOf } from './boldWeight';
import { clampFinite } from './clampFinite';
import {
  createDefaultProjectDocument,
  createEllipseItem,
  createFullImageCropRect,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
  DEFAULT_CANVAS_NAME,
  DEFAULT_ITEM_SHADOW,
  DEFAULT_TEXT_STROKE,
  MAX_CANVAS_DIMENSION,
  MIN_LINE_STROKE_WIDTH,
} from './documentDefaults';
import { FULL_ARC_LENGTH, MIN_ARC_LENGTH } from './ellipseArc';
import { DEFAULT_IMAGE_ADJUSTMENTS, normalizeImageAdjustments } from './imageAdjustments';
import { keepIfSame } from './keepIdentity';
import type {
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
  FileTextItem,
} from './documentSchema';
import {
  collectLeafItems,
  isGroupNode,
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
 * stops: opening a file lists them in one console line (see
 * `parseProjectDocument`). The editor's own documents pass
 * `ignoreClamps`.
 *
 * `repair` is `'wrongType'` for a generator setting the file holds with a
 * value of the wrong type, or a colour field that holds no colour, which is
 * read as missing (see `normalizeParamField` and `normalizeColor`), and
 * `'renamed'` for a node whose id an earlier node already had, which is given
 * a new one (see `withUniqueNodeIds`); opening the file lists each kind in a
 * line of its own.
 */
export type NoteClamped = (field: string, repair?: 'wrongType' | 'renamed') => void;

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

/**
 * A colour field (B42). A hex colour in any of its forms, or a CSS colour
 * name, is kept as its long hex, `#rrggbb` or `#rrggbbaa` in lower case, which
 * is all the editor writes. Anything else, `rgb()` and `hsl()` included, is
 * read as missing: `fallback()`, the field's default, and noted as of the
 * wrong type when the file held something. So after a load every colour field
 * is a long hex, and every part of the editor reads it as the canvas draws it.
 */
function normalizeColor(value: unknown, fallback: () => string, note: NoteClamped, field: string): string {
  const color = typeof value === 'string' ? cssColorToHex(value) : null;
  if (color !== null) return color;
  if (value !== undefined) note(field, 'wrongType');
  return fallback();
}

/**
 * An item's stroke: a colour field (see `normalizeColor`), where an empty
 * string has always meant "no stroke" (the canvas, the SVG export and the text
 * outline skip one). It loads as fully transparent, as `transparent` does, so
 * a file holding one still draws no stroke.
 */
function normalizeStroke(value: unknown, fallback: () => string, note: NoteClamped): string {
  return value === '' ? '#00000000' : normalizeColor(value, fallback, note, 'stroke');
}

function normalizeShadow(shadow: Partial<CanvasShadow> | undefined, note: NoteClamped): CanvasShadow {
  const nextShadow = {
    ...DEFAULT_ITEM_SHADOW,
    ...(shadow ?? {}),
  };

  return {
    color: normalizeColor(nextShadow.color, () => DEFAULT_ITEM_SHADOW.color, note, 'shadow.color'),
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

/** A non-null object, whose fields can be read by name. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

/**
 * One generator setting, by the type of its field:
 * - a color is a hex colour or a CSS colour name, kept as its long hex (see
 *   `normalizeColor`);
 * - a range is a finite number, rounded when the field is whole (a decimal
 *   typed into a count's box used to be stored as typed) and moved into its
 *   `fileMin` and `fileMax`, which is noted;
 * - an optional number is a number above 0 or null. A 0 or less is null,
 *   which is noted: 0 is how the inspector shows and writes "none" (B86),
 *   and nothing below it can be typed there;
 * - an on/off setting is true or false;
 * - a choice (the Vignette's Shape) is the key of one of its options;
 * - an on/off set (Shapes' Shape Types) has every option as true or false. An
 *   option it lacks is off: a Shape Types toggle on two selected Shapes layers
 *   used to write only the option it turned as the whole set, and an option
 *   left out was not drawn, so off keeps the layer as it looked.
 *
 * Anything else takes `fallback`, the setting's default, as if it were
 * missing. A missing setting is not noted; one the file holds with a value of
 * the wrong type is (`'wrongType'`), and so is an on/off option that is neither
 * on nor off. A value already right comes back as it is: the same set object,
 * so a layer whose settings did not change is not drawn again (see
 * `normalizeGeneratorParams`).
 */
function normalizeParamField(field: GeneratorFieldSpec, value: unknown, fallback: unknown, note: NoteClamped): unknown {
  const wrongType = (): unknown => {
    if (value !== undefined) note(`generatorParams.${field.key}`, 'wrongType');
    return fallback;
  };
  switch (field.type) {
    case 'color': {
      const color = typeof value === 'string' ? cssColorToHex(value) : null;
      return color ?? wrongType();
    }
    case 'optionalNumber': {
      if (value === null) return value;
      if (!isFiniteNumber(value)) return wrongType();
      if (value > 0) return value;
      note(`generatorParams.${field.key}`);
      return null;
    }
    case 'range': {
      if (!isFiniteNumber(value)) return wrongType();
      const rounded = field.integer ? Math.round(value) : value;
      const moved = Math.max(field.fileMin ?? -Infinity, Math.min(field.fileMax ?? Infinity, rounded));
      if (moved !== rounded) note(`generatorParams.${field.key}`);
      return moved;
    }
    case 'checkbox':
      return typeof value === 'boolean' ? value : wrongType();
    case 'choice': {
      const chosen = typeof value === 'string' && (field.options ?? []).some((option) => option.key === value);
      return chosen ? value : wrongType();
    }
    case 'toggleGroup': {
      const options = field.options ?? [];
      if (value !== undefined && !isRecord(value)) wrongType();
      const set = isRecord(value) ? value : {};
      for (const option of options) {
        const on = set[option.key];
        if (on !== undefined && typeof on !== 'boolean') note(`generatorParams.${field.key}.${option.key}`, 'wrongType');
      }
      const whole =
        Object.keys(set).length === options.length && options.every((option) => typeof set[option.key] === 'boolean');
      return whole ? set : Object.fromEntries(options.map((option) => [option.key, set[option.key] === true]));
    }
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * The three settings older files lack, filled before the walk:
 *
 * Diagonal bands saved before the bands were centered on the item keep their
 * old layout, so they look the same.
 *
 * Scanlines used to carry their transparency in the color's alpha digits.
 * Opacity is now a setting of its own, so a layer saved without one takes its
 * opacity from that alpha and keeps the color opaque: it looks the same.
 *
 * A Perspective Grid's Near Point (now Front height) and Horizon (now Back
 * height): see `withLegacyPerspectiveGrid`.
 *
 * Any of these held with a value of the wrong type (or, for the Near Point, a
 * number that is not finite) is read as missing, and
 * noted (see `normalizeParamField`).
 */
function withLegacySettings(params: FileGeneratorParams, note: NoteClamped): FileGeneratorParams {
  if (params.generatorType === 'bands' && typeof params.stripeCentered !== 'boolean') {
    if (params.stripeCentered !== undefined) note('generatorParams.stripeCentered', 'wrongType');
    return { ...params, stripeCentered: false };
  }
  if (params.generatorType === 'perspectiveGrid') return withLegacyPerspectiveGrid(params, note);
  if (params.generatorType === 'scanlines' && !isFiniteNumber(params.opacity) && typeof params.scanlineColor === 'string') {
    if (params.opacity !== undefined) note('generatorParams.opacity', 'wrongType');
    // A CSS colour name is its colour here as anywhere (`normalizeColor`).
    // Anything else, read by `splitColorAlpha`, is white, unnoted: the golden
    // corpus pins that (`legacy-scanlines.json`).
    const { alpha, color } = splitColorAlpha(cssColorToHex(params.scanlineColor) ?? params.scanlineColor);
    return { ...params, scanlineColor: color, opacity: alpha };
  }
  return params;
}

/** The Horizon a Perspective Grid was drawn with when its file held none. */
const OLD_DEFAULT_HORIZON = 0.62;

/**
 * A Perspective Grid as older files hold it:
 *
 * Its Near Point (now Front height) used to default to 0. A new grid starts
 * at -1 (B85); one saved without a Near Point keeps 0, so it looks the same.
 *
 * Its horizon used to be `perspectiveHorizon`: 0 the top of the canvas, 1 the
 * bottom. It is now `perspectiveBackHeight`, the other way up and centred:
 * -1 the bottom, 0 the middle, 1 the top, so Back height = 1 - 2 x Horizon.
 * A file without a Back height takes it from its Horizon, or from the
 * Horizon a grid had when its file held none (0.62, not the new default of
 * 0). The value is rounded to 12 decimals, so a Horizon of 0.62 opens as a
 * Back height of -0.24 and not -0.24000000000000002; the horizon moves by
 * less than a billionth of a pixel either way.
 *
 * Either held with a value that is not a finite number is read as missing,
 * and noted (see `normalizeParamField`).
 */
function withLegacyPerspectiveGrid(params: FileGeneratorParams, note: NoteClamped): FileGeneratorParams {
  let legacy = params;
  if (!isFiniteNumber(legacy.perspectiveNear)) {
    if (legacy.perspectiveNear !== undefined) note('generatorParams.perspectiveNear', 'wrongType');
    legacy = { ...legacy, perspectiveNear: 0 };
  }
  if (!isFiniteNumber(legacy.perspectiveBackHeight)) {
    if (legacy.perspectiveBackHeight !== undefined) note('generatorParams.perspectiveBackHeight', 'wrongType');
    const horizon = isFiniteNumber(legacy.perspectiveHorizon) ? legacy.perspectiveHorizon : OLD_DEFAULT_HORIZON;
    legacy = { ...legacy, perspectiveBackHeight: Number((1 - 2 * horizon).toFixed(12)) };
  }
  return legacy;
}

/**
 * A generator layer's settings, each built from its field in the generator's
 * field list (see `normalizeParamField`). The keys are those of the
 * generator's defaults; one that is not a setting (bands' stripeCentered)
 * keeps a value of its default's type. Any other key is dropped. Returns
 * `saved` itself when nothing changed, so a layer whose settings did not
 * change keeps their object even when the layer itself changed (a rename, say),
 * and the canvas (PixiGeneratorContent) does not draw it again.
 */
function normalizeGeneratorParams(saved: FileGeneratorParams, note: NoteClamped): GeneratorParams {
  const generator = generatorOfType(saved.generatorType);
  const defaults = generator.createDefaultParams();
  const fields = new Map(generator.fields.map((field) => [field.key, field]));
  const values = withLegacySettings(saved, note);
  const params: Record<string, unknown> = {};
  for (const [key, fallback] of Object.entries(defaults)) {
    const field = fields.get(key);
    const value = values[key];
    if (field) {
      params[key] = normalizeParamField(field, value, fallback, note);
    } else if (typeof value === typeof fallback) {
      params[key] = value;
    } else {
      if (value !== undefined) note(`generatorParams.${key}`, 'wrongType');
      params[key] = fallback;
    }
  }
  if (!isParamsLike(params, defaults)) {
    throw new Error(`The ${generator.label} field list does not match its default settings.`);
  }
  return keepIfSame(saved, params);
}

/**
 * Whether `params` has the keys of `defaults` and nothing else, each holding a
 * value of its default's type; a number may stand where the default is null
 * (an optional number). The walk builds nothing else; this checks it.
 */
function isParamsLike(params: Readonly<Record<string, unknown>>, defaults: GeneratorParams): params is GeneratorParams {
  const entries = Object.entries(defaults);
  return (
    Object.keys(params).length === entries.length &&
    entries.every(([key, fallback]) => {
      const value = params[key];
      return typeof value === typeof fallback || (fallback === null && (value === null || isFiniteNumber(value)));
    })
  );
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

/**
 * The two fills. `defaultFill` is the fill of a new item of the kind; a
 * second fill a file leaves out, or holds as no colour, is the first.
 */
function normalizeGradientFill(
  item: {
    fill: string;
    secondaryFill?: string;
    gradientEnabled?: boolean;
    gradientAngle?: number;
  },
  defaultFill: () => string,
  note: NoteClamped,
): GradientFillItem {
  const fill = normalizeColor(item.fill, defaultFill, note, 'fill');
  return {
    fill,
    secondaryFill: normalizeColor(item.secondaryFill, () => fill, note, 'secondaryFill'),
    gradientEnabled: Boolean(item.gradientEnabled),
    gradientAngle: clampFinite(item.gradientAngle ?? 0, 0),
  };
}

function normalizeText(item: FileTextItem, note: NoteClamped): TextCanvasItem {
  return {
    ...normalizeBase(item, note, 'Text'),
    ...normalizeGradientFill(item, () => createTextItem().fill, note),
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
    stroke: normalizeStroke(item.stroke, () => DEFAULT_TEXT_STROKE, note),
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
  const tintColor = item.adjustments?.tintColor;
  const adjustments = normalizeImageAdjustments(
    item.adjustments && {
      ...item.adjustments,
      tintColor: normalizeColor(tintColor, () => DEFAULT_IMAGE_ADJUSTMENTS.tintColor, note, 'adjustments.tintColor'),
    },
  );
  noteMoved(note, 'adjustments', item.adjustments, adjustments, ['brightness', 'contrast', 'tintStrength', 'saturation']);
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
    ...normalizeGradientFill(item, () => createRectangleItem().fill, note),
    kind: 'rectangle',
    stroke: normalizeStroke(item.stroke, () => createRectangleItem().stroke, note),
    strokeWidth: clampNoted(note, 'strokeWidth', item.strokeWidth, 0, 0),
    cornerRadius: clampNoted(note, 'cornerRadius', item.cornerRadius, 0, 0),
  };
}

function normalizeEllipse(item: FileEllipseItem, note: NoteClamped): EllipseCanvasItem {
  // A file saved before arcs has neither: a whole, closed ellipse.
  const arcClosed = item.arcClosed !== false;
  return {
    ...normalizeBase(item, note, 'Ellipse'),
    ...normalizeGradientFill(item, () => createEllipseItem().fill, note),
    kind: 'ellipse',
    stroke: normalizeStroke(item.stroke, () => createEllipseItem().stroke, note),
    // An open ellipse is only its stroke, so, like a line's, it never goes to 0.
    strokeWidth: arcClosed
      ? clampNoted(note, 'strokeWidth', item.strokeWidth, 0, 0)
      : clampLineStrokeWidth(item.strokeWidth, note),
    arcLength: clampNoted(note, 'arcLength', item.arcLength, FULL_ARC_LENGTH, MIN_ARC_LENGTH, FULL_ARC_LENGTH),
    arcClosed,
  };
}

function normalizeNgon(item: FileNgonItem, note: NoteClamped): NgonCanvasItem {
  // A whole number of sides, at least 3.
  const sides = Math.max(3, Math.trunc(clampFinite(item.sides, 6, 3)));
  if (Number.isFinite(item.sides) && sides !== item.sides) note('sides');
  return {
    ...normalizeBase(item, note, 'N-gon'),
    ...normalizeGradientFill(item, () => createNgonItem().fill, note),
    kind: 'ngon',
    stroke: normalizeStroke(item.stroke, () => createNgonItem().stroke, note),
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
    ...normalizeGradientFill(item, () => createPolygonItem().fill, note),
    ...polygonBox(vertices),
    kind: 'polygon',
    stroke: normalizeStroke(item.stroke, () => (closed ? createPolygonItem() : createLineItem()).stroke, note),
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
  // The fields in the order normalizePolygon gives them, so that the polygon
  // this becomes is normal as it is (see `keepIdentity`).
  return {
    ...normalizeBase(item, note, 'Line'),
    // Part of the polygon model, never painted on an open chain.
    fill: '#f97316',
    secondaryFill: '#0840e9',
    gradientEnabled: false,
    gradientAngle: 0,
    ...polygonBox(vertices),
    kind: 'polygon',
    stroke: normalizeStroke(item.stroke, () => createLineItem().stroke, note),
    // A line saved in the old format was never drawn thinner than 1.
    strokeWidth: clampDimension(item.strokeWidth, note, 'strokeWidth'),
    vertices,
    closed: false,
    curveRadius: 0,
  };
}

function normalizeGenerator(item: FileGeneratorItem, note: NoteClamped): GeneratorCanvasItem {
  return {
    ...normalizeBase(item, note, generatorOfType(item.generatorParams.generatorType).label),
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
  return note === ignoreClamps
    ? ignoreClamps
    : (field, repair) => note(`${node.kind} ${JSON.stringify(node.name)} ${field}`, repair);
}

/**
 * Normalize one item. Also the single place a line saved in the old format
 * becomes a two-vertex open polygon. An item that was already normal comes
 * back as itself, the same object (see `keepIdentity`).
 */
export function normalizeCanvasItem(item: FileItem, note: NoteClamped = ignoreClamps): CanvasItem {
  return keepIfSame(item, buildCanvasItem(item, note));
}

function buildCanvasItem(item: FileItem, note: NoteClamped): CanvasItem {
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
      children: Array.isArray(node.children)
        ? keepIfSame(node.children, node.children.map((child) => normalizeCanvasNode(child, note)))
        : [],
    };
    return keepIfSame(node, normalizedGroupNode);
  }
  return normalizeCanvasItem(node, note);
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
 *
 * What was already normal comes back as itself: each item and group, each
 * list of nodes, the canvas, the fonts and the document, so after an edit to
 * one item every other item is the same object as before (see
 * `keepIdentity`).
 */
export function normalizeProjectDocument(
  input: ProjectInput,
  note: NoteClamped = ignoreClamps,
): ProjectDocument {
  const baseDocument = createDefaultProjectDocument();
  const projectInput = input ?? {};
  const rawNodes = projectInput.nodes ?? [];
  const canvas = keepIfSame(input?.canvas, {
    width: normalizeCanvasDimension(input?.canvas?.width ?? baseDocument.canvas.width, note, 'canvas width'),
    height: normalizeCanvasDimension(input?.canvas?.height ?? baseDocument.canvas.height, note, 'canvas height'),
    presetId:
      typeof input?.canvas?.presetId === 'string' ? input.canvas.presetId : undefined,
  });
  // A generator covers the canvas, so its box is the canvas's. One inserted
  // from a favorite, or kept in a file, may carry the size of the canvas it
  // was made on; the canvas would draw it full-size while the SVG export and
  // hit testing read the stale box.
  const normalizedNodes = keepIfSame(
    rawNodes,
    updateGeneratorItemSizes(
      rawNodes.map((node) => normalizeCanvasNode(node, note)),
      canvas.width,
      canvas.height,
    ),
  );
  const normalizedFonts = keepIfSame(
    input?.fonts,
    normalizeDocumentFonts(
      normalizedNodes,
      (input?.fonts ?? []).filter((font): font is ProjectDocument['fonts'][number] => {
        return (
          typeof font?.family === 'string' &&
          typeof font?.sourceName === 'string' &&
          (font?.kind === 'system' || font?.kind === 'bundled' || font?.kind === 'uploaded')
        );
      }),
    ),
  );

  const trimmedName =
    typeof input?.name === 'string' ? input.name.trim() : '';

  return keepIfSame(input, {
    version: 2,
    name: trimmedName.length > 0 ? trimmedName : DEFAULT_CANVAS_NAME,
    canvas,
    background: normalizeColor(input?.background, () => baseDocument.background, note, 'background'),
    nodes: normalizedNodes,
    fonts: normalizedFonts,
  });
}

/**
 * `nodes` with every id held once: a node, item or group, whose id an earlier
 * node in layer order (a group before its children) already has is given a
 * new one, and `note` hears of each as `rectangle "Logo" id "a" (now "b")`.
 * The first keeps its id. Nothing in a document refers to a node by its id
 * but the tree itself, so nothing else changes. Returns `nodes` itself where
 * no id is repeated.
 *
 * Opening a file runs it (`parseProjectDocument`, `parseCanvasNodes`): with
 * two nodes of one id, an edit, a selection or a delete by id reached both or
 * only the first, and the canvas keyed two views by one id. The editor's own
 * edits never make one, so the reducer's normalization does not look.
 */
export function withUniqueNodeIds(nodes: CanvasNode[], note: NoteClamped, seen = new Set<string>()): CanvasNode[] {
  let changed = false;
  const unique = nodes.map((node) => {
    let next = node;
    if (seen.has(node.id)) {
      const id = crypto.randomUUID();
      note(`${node.kind} ${JSON.stringify(node.name)} id ${JSON.stringify(node.id)} (now ${JSON.stringify(id)})`, 'renamed');
      next = { ...node, id };
    }
    seen.add(next.id);
    if (isGroupNode(next)) {
      const children = withUniqueNodeIds(next.children, note, seen);
      if (children !== next.children) next = { ...next, children };
    }
    if (next !== node) changed = true;
    return next;
  });
  return changed ? unique : nodes;
}
