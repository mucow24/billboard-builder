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
  FileDocument,
  FileGeneratorParams,
  FileItem,
  FileLineItem,
  FileNode,
  FileScanlinesParams,
} from './documentSchema';
import {
  collectLeafItems,
  normalizeLeafZIndices,
  updateGeneratorItemSizes,
} from './sceneGraph';
import { normalizeTextPadding } from './textPadding';
import type {
  CanvasItem,
  CanvasNode,
  CanvasShadow,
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
import {
  polygonMinVertices,
  polygonBounds,
  rectanglePolygonVertices,
} from './polygonVertices';

function clampDimension(value: number): number {
  return clampFinite(value, 1, 1);
}

/**
 * A canvas width or height: whole pixels from 1 to `MAX_CANVAS_DIMENSION`
 * (see there for why it is capped). An infinite size is the largest one.
 */
export function normalizeCanvasDimension(value: number): number {
  if (value === Number.POSITIVE_INFINITY) return MAX_CANVAS_DIMENSION;
  return Math.round(clampFinite(value, 1, 1, MAX_CANVAS_DIMENSION));
}

/** A line is only its stroke, so it never goes to 0 (see `MIN_LINE_STROKE_WIDTH`). */
function clampLineStrokeWidth(value: number): number {
  return clampFinite(value, 1, MIN_LINE_STROKE_WIDTH);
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

function clampOpacity(value: number, fallback = 1): number {
  return clampFinite(value, fallback, 0, 1);
}

function normalizeShadow(shadow: Partial<CanvasShadow> | undefined): CanvasShadow {
  const nextShadow = {
    ...DEFAULT_ITEM_SHADOW,
    ...(shadow ?? {}),
  };

  return {
    color: nextShadow.color,
    blur: clampFinite(nextShadow.blur, DEFAULT_ITEM_SHADOW.blur, 0),
    offsetX: clampFinite(nextShadow.offsetX, DEFAULT_ITEM_SHADOW.offsetX),
    offsetY: clampFinite(nextShadow.offsetY, DEFAULT_ITEM_SHADOW.offsetY),
    opacity: clampOpacity(nextShadow.opacity, DEFAULT_ITEM_SHADOW.opacity),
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

function normalizeGradientFill<T extends { fill: string; secondaryFill?: string; gradientEnabled?: boolean; gradientAngle?: number }>(
  item: T,
): Pick<T, 'fill'> & { secondaryFill: string; gradientEnabled: boolean; gradientAngle: number } {
  return {
    fill: item.fill,
    secondaryFill: typeof item.secondaryFill === 'string' ? item.secondaryFill : item.fill,
    gradientEnabled: Boolean(item.gradientEnabled),
    gradientAngle: clampFinite(item.gradientAngle ?? 0, 0),
  };
}

/**
 * Rounds the whole-number settings of a generator layer: the fields its
 * generator marks `integer`. A decimal typed into one used to be stored as
 * typed, so a saved canvas may hold one. A setting above the largest value its
 * box accepts is brought down to it: the counts used to take any number, and
 * a layer saved with a huge one froze the tab while drawing on every reload.
 * Returns the same object when there is nothing to change, so the layer is not
 * drawn again after every edit.
 */
function roundWholeNumberParams<T extends FileGeneratorParams>(params: T): T {
  let rounded: Record<string, unknown> | null = null;
  for (const field of getGenerator(params.generatorType)?.fields ?? []) {
    if (!field.integer) {
      continue;
    }
    const value = (params as unknown as Record<string, unknown>)[field.key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      continue;
    }
    const max = field.textMax ?? Infinity;
    const repaired = Math.min(Math.round(value), max);
    if (repaired !== value) {
      rounded ??= { ...params };
      rounded[field.key] = repaired;
    }
  }
  return rounded ? (rounded as unknown as T) : params;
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
 * Whole-number settings are rounded (see `roundWholeNumberParams`), and
 * on/off sets made whole (see `fillToggleGroupParams`).
 *
 * Scanlines used to carry their transparency in the color's alpha digits.
 * Opacity is now a setting of its own, so a layer saved without one takes its
 * opacity from that alpha and keeps the color opaque: it looks the same.
 *
 * Diagonal bands saved before the bands were centered on the item keep their
 * old layout, so they look the same too.
 */
function normalizeGeneratorParams(savedParams: FileGeneratorParams): GeneratorParams {
  const params = fillToggleGroupParams(roundWholeNumberParams(savedParams));
  if (params.generatorType === 'bands') {
    return hasStripeCentered(params) ? params : { ...params, stripeCentered: false };
  }
  if (params.generatorType !== 'scanlines') {
    return params;
  }
  if (hasFiniteOpacity(params)) {
    const opacity = Math.max(0, Math.min(1, params.opacity));
    // The same object when nothing changes, so the layer is not drawn again
    // after every edit (see `roundWholeNumberParams`).
    return opacity === params.opacity ? params : { ...params, opacity };
  }
  const { alpha, color } = splitColorAlpha(params.scanlineColor);
  return { ...params, scanlineColor: color, opacity: alpha };
}

// These two say a layer's settings are already whole, so it can be returned
// as it is (see `roundWholeNumberParams` on why the same object matters).

function hasStripeCentered(params: FileBandsParams): params is FileBandsParams & { stripeCentered: boolean } {
  return typeof params.stripeCentered === 'boolean';
}

function hasFiniteOpacity(params: FileScanlinesParams): params is FileScanlinesParams & { opacity: number } {
  return typeof params.opacity === 'number' && Number.isFinite(params.opacity);
}

/**
 * Normalize one item. Also the single place a line saved in the old format
 * (start and end point, no fill) becomes a two-vertex open polygon.
 */
export function normalizeCanvasItem(item: FileItem): CanvasItem {
  switch (item.kind) {
    case 'text': {
      const normalizedTextItem: TextCanvasItem = {
        ...item,
        ...normalizeGradientFill(item),
        x: clampFinite(item.x, 0),
        y: clampFinite(item.y, 0),
        width: clampDimension(item.width),
        height: clampDimension(item.height),
        rotation: clampFinite(item.rotation, 0),
        scaleX: normalizeScale(item.scaleX),
        scaleY: normalizeScale(item.scaleY),
        zIndex: 0,
        locked: Boolean(item.locked),
        lockAspectRatio: Boolean(item.lockAspectRatio),
        hidden: Boolean(item.hidden),
        opacity: clampOpacity(item.opacity),
        shadow: normalizeShadow(item.shadow),
        blurRadius: clampFinite(item.blurRadius ?? 0, 0, 0),
        fontSize: clampFinite(item.fontSize, 1, 1),
        // Text saved before it had these has neither field.
        underline: Boolean(item.underline),
        strikethrough: Boolean(item.strikethrough),
        // Text saved before it could be aligned vertically sat at the top.
        verticalAlign: item.verticalAlign ?? 'top',
        // Any finite value: 0 puts every line on the first, and a negative one
        // stacks the lines upwards.
        lineHeight: clampFinite(item.lineHeight, 1),
        letterSpacing: clampFinite(item.letterSpacing ?? 0, 0),
        padding: normalizeTextPadding(item.padding),
        // Text saved before it had an outline has neither field.
        stroke: typeof item.stroke === 'string' ? item.stroke : DEFAULT_TEXT_STROKE,
        strokeWidth: clampFinite(item.strokeWidth ?? 0, 0, 0),
      };
      return normalizedTextItem;
    }
    case 'image': {
      const originalWidth = clampFinite(item.originalWidth, 1, 1);
      const originalHeight = clampFinite(item.originalHeight, 1, 1);
      const width = clampDimension(item.width);
      const height = clampDimension(item.height);
      const crop = normalizeImageCrop(item.crop, originalWidth, originalHeight);
      const mirrorHorizontal = Boolean(item.mirrorHorizontal);
      const normalizedImageItem: ImageCanvasItem = {
        ...item,
        x: clampFinite(item.x, 0),
        y: clampFinite(item.y, 0),
        width,
        height,
        rotation: clampFinite(item.rotation, 0),
        scaleX: normalizeScale(item.scaleX),
        scaleY: normalizeScale(item.scaleY),
        zIndex: 0,
        locked: Boolean(item.locked),
        lockAspectRatio: Boolean(item.lockAspectRatio),
        hidden: Boolean(item.hidden),
        opacity: clampOpacity(item.opacity),
        shadow: normalizeShadow(item.shadow),
        blurRadius: clampFinite(item.blurRadius ?? 0, 0, 0),
        originalWidth,
        originalHeight,
        crop,
        sourceTransform: normalizeImageSourceTransform(
          item.sourceTransform,
          crop,
          width,
          height,
          mirrorHorizontal,
          originalWidth,
          originalHeight,
        ),
        mirrorHorizontal,
        preserveAspectRatio: Boolean(item.preserveAspectRatio),
        adjustments: normalizeImageAdjustments(item.adjustments),
      };
      return normalizedImageItem;
    }
    case 'rectangle': {
      const normalizedRectangleItem: RectangleCanvasItem = {
        ...item,
        ...normalizeGradientFill(item),
        x: clampFinite(item.x, 0),
        y: clampFinite(item.y, 0),
        width: clampDimension(item.width),
        height: clampDimension(item.height),
        rotation: clampFinite(item.rotation, 0),
        scaleX: normalizeScale(item.scaleX),
        scaleY: normalizeScale(item.scaleY),
        zIndex: 0,
        locked: Boolean(item.locked),
        lockAspectRatio: Boolean(item.lockAspectRatio),
        hidden: Boolean(item.hidden),
        opacity: clampOpacity(item.opacity),
        shadow: normalizeShadow(item.shadow),
        blurRadius: clampFinite(item.blurRadius ?? 0, 0, 0),
        strokeWidth: clampFinite(item.strokeWidth, 0, 0),
        cornerRadius: clampFinite(item.cornerRadius, 0, 0),
      };
      return normalizedRectangleItem;
    }
    case 'ellipse': {
      const normalizedEllipseItem: EllipseCanvasItem = {
        ...item,
        ...normalizeGradientFill(item),
        x: clampFinite(item.x, 0),
        y: clampFinite(item.y, 0),
        width: clampDimension(item.width),
        height: clampDimension(item.height),
        rotation: clampFinite(item.rotation, 0),
        scaleX: normalizeScale(item.scaleX),
        scaleY: normalizeScale(item.scaleY),
        zIndex: 0,
        locked: Boolean(item.locked),
        lockAspectRatio: Boolean(item.lockAspectRatio),
        hidden: Boolean(item.hidden),
        opacity: clampOpacity(item.opacity),
        shadow: normalizeShadow(item.shadow),
        blurRadius: clampFinite(item.blurRadius ?? 0, 0, 0),
        strokeWidth: clampFinite(item.strokeWidth, 0, 0),
      };
      return normalizedEllipseItem;
    }
    case 'ngon': {
      const normalizedNgonItem: NgonCanvasItem = {
        ...item,
        ...normalizeGradientFill(item),
        x: clampFinite(item.x, 0),
        y: clampFinite(item.y, 0),
        width: clampDimension(item.width),
        height: clampDimension(item.height),
        rotation: clampFinite(item.rotation, 0),
        scaleX: normalizeScale(item.scaleX),
        scaleY: normalizeScale(item.scaleY),
        zIndex: 0,
        locked: Boolean(item.locked),
        lockAspectRatio: Boolean(item.lockAspectRatio),
        hidden: Boolean(item.hidden),
        opacity: clampOpacity(item.opacity),
        shadow: normalizeShadow(item.shadow),
        blurRadius: clampFinite(item.blurRadius ?? 0, 0, 0),
        strokeWidth: clampFinite(item.strokeWidth, 0, 0),
        sides: Math.max(3, Math.trunc(clampFinite(item.sides, 6, 3))),
      };
      return normalizedNgonItem;
    }
    case 'polygon': {
      // Vertices are the geometry source of truth: clamp them finite, rebuild
      // them from the item's box if the list degenerated below the floor (a
      // rectangle ring when closed, the box's diagonal when open), and
      // re-derive the AABB in x/y/width/height.
      const closed = item.closed !== false;
      const boxX = clampFinite(item.x, 0);
      const boxY = clampFinite(item.y, 0);
      const boxWidth = clampDimension(item.width);
      const boxHeight = clampDimension(item.height);
      const fallbackVertices = closed
        ? rectanglePolygonVertices(boxX, boxY, boxWidth, boxHeight)
        : [
            { x: boxX, y: boxY },
            { x: boxX + boxWidth, y: boxY + boxHeight },
          ];
      const clampedVertices = (Array.isArray(item.vertices) ? item.vertices : []).map(
        (vertex) => ({
          x: clampFinite(vertex?.x, 0),
          y: clampFinite(vertex?.y, 0),
        }),
      );
      const vertices =
        clampedVertices.length >= polygonMinVertices(closed) ? clampedVertices : fallbackVertices;
      const normalizedPolygonItem: PolygonCanvasItem = {
        ...item,
        ...normalizeGradientFill(item),
        ...polygonBounds(vertices),
        // Rotation is not part of the polygon model (rotating rewrites the
        // vertices instead), so it pins at 0.
        rotation: 0,
        // Nor is a scale: the vertices are the shape as it is drawn and the
        // box is their bounds, so it pins at 1. No control sets one, and one
        // kept from a file would make the frame and the hit area a different
        // size from the shape.
        scaleX: 1,
        scaleY: 1,
        zIndex: 0,
        locked: Boolean(item.locked),
        lockAspectRatio: Boolean(item.lockAspectRatio),
        hidden: Boolean(item.hidden),
        opacity: clampOpacity(item.opacity),
        shadow: normalizeShadow(item.shadow),
        blurRadius: clampFinite(item.blurRadius ?? 0, 0, 0),
        // A line is only its stroke, so it never goes to 0; a closed polygon
        // can drop its outline entirely.
        strokeWidth: closed ? clampFinite(item.strokeWidth, 0, 0) : clampLineStrokeWidth(item.strokeWidth),
        vertices,
        closed,
        curveRadius: clampFinite(item.curveRadius ?? 0, 0, 0),
      };
      return normalizedPolygonItem;
    }
    case 'line': {
      const startX = clampFinite(item.startX, item.x);
      const startY = clampFinite(item.startY, item.y);
      const endX = clampFinite(item.endX, item.x + item.width);
      const endY = clampFinite(item.endY, item.y + item.height);
      // Drop the old endpoint fields; the vertices carry them from here on.
      const legacyRest: Omit<FileLineItem, 'startX' | 'startY' | 'endX' | 'endY'> &
        Partial<FileLineItem> = { ...item };
      delete legacyRest.startX;
      delete legacyRest.startY;
      delete legacyRest.endX;
      delete legacyRest.endY;
      const vertices = [
        { x: startX, y: startY },
        { x: endX, y: endY },
      ];
      const normalizedLineItem: PolygonCanvasItem = {
        ...legacyRest,
        kind: 'polygon',
        ...polygonBounds(vertices),
        // Part of the polygon model, never painted on an open chain.
        fill: '#f97316',
        secondaryFill: '#0840e9',
        gradientEnabled: false,
        gradientAngle: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        zIndex: 0,
        locked: Boolean(item.locked),
        lockAspectRatio: Boolean(item.lockAspectRatio),
        hidden: Boolean(item.hidden),
        opacity: clampOpacity(item.opacity),
        shadow: normalizeShadow(item.shadow),
        blurRadius: clampFinite(item.blurRadius ?? 0, 0, 0),
        // A line saved in the old format was never drawn thinner than 1.
        strokeWidth: clampDimension(item.strokeWidth),
        vertices,
        closed: false,
        curveRadius: 0,
      };
      return normalizedLineItem;
    }
    case 'generator': {
      const normalizedGeneratorItem: GeneratorCanvasItem = {
        ...item,
        // A generator covers the canvas: it is drawn from the origin,
        // unturned and unscaled, so its box is pinned there. No control moves,
        // turns or scales one, but a file, a favourite or an older Duplicate
        // can hold a position, a turn or a scale, and anything that reads the
        // box (the SVG export, hit testing) would then disagree with the
        // canvas. Its size is the canvas's (see `normalizeProjectDocument`).
        x: 0,
        y: 0,
        width: clampDimension(item.width),
        height: clampDimension(item.height),
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        zIndex: 0,
        locked: Boolean(item.locked),
        lockAspectRatio: Boolean(item.lockAspectRatio),
        hidden: Boolean(item.hidden),
        opacity: clampOpacity(item.opacity),
        shadow: normalizeShadow(item.shadow),
        blurRadius: clampFinite(item.blurRadius ?? 0, 0, 0),
        seed: clampFinite(item.seed, 0),
        generatorParams: normalizeGeneratorParams(item.generatorParams),
      };
      return normalizedGeneratorItem;
    }
  }
}

function normalizeCanvasNode(node: FileNode): CanvasNode {
  if (node.kind === 'group') {
    const normalizedGroupNode: GroupNode = {
      id: typeof node.id === 'string' && node.id.length > 0 ? node.id : crypto.randomUUID(),
      kind: 'group',
      name: typeof node.name === 'string' && node.name.length > 0 ? node.name : 'Group',
      locked: Boolean(node.locked),
      hidden: Boolean(node.hidden),
      opacity: clampOpacity(node.opacity),
      children: Array.isArray(node.children) ? node.children.map(normalizeCanvasNode) : [],
    };
    return normalizedGroupNode;
  }
  return normalizeCanvasItem(node);
}

function normalizeCanvasNodes(nodes: FileNode[]): CanvasNode[] {
  return normalizeLeafZIndices(nodes.map(normalizeCanvasNode));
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

export function normalizeProjectDocument(
  input: ProjectInput
): ProjectDocument {
  const baseDocument = createDefaultProjectDocument();
  const projectInput = input ?? {};
  const rawNodes = projectInput.nodes ?? [];
  const canvas = {
    width: normalizeCanvasDimension(input?.canvas?.width ?? baseDocument.canvas.width),
    height: normalizeCanvasDimension(input?.canvas?.height ?? baseDocument.canvas.height),
    presetId:
      typeof input?.canvas?.presetId === 'string' ? input.canvas.presetId : undefined,
  };
  // A generator covers the canvas, so its box is the canvas's. One inserted
  // from a favorite, or kept in a file, may carry the size of the canvas it
  // was made on; the canvas would draw it full-size while the SVG export and
  // hit testing read the stale box.
  const normalizedNodes = updateGeneratorItemSizes(
    normalizeCanvasNodes(rawNodes),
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
